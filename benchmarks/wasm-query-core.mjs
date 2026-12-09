import * as msgpackr from 'msgpackr';
import { createCodec } from '../wasm/codec.mjs';
import {
  makeFixtures, namedQueryToIR, namedQueryFromIR,
  equalValue, assertNumericKeys, MESSAGEPACK_OPTIONS,
} from './query-core.mjs';

// This experiment reuses the already measured query fixtures unchanged.
// Primary operations have matching input/output representations and ownership:
// prepared numeric Map -> owned bytes; bytes -> owned numeric Map or named AST.
// It measures these particular JS/WASM adapters, not an intrinsic format speed.

export async function makeSuite(wasmBytes) {
  const bytes = Uint8Array.from(wasmBytes);
  const module = await WebAssembly.compile(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const wasm = await createCodec(bytes);
  const options = { ...MESSAGEPACK_OPTIONS, copyBuffers: true };
  const packer = new msgpackr.Packr(options);
  const unpacker = new msgpackr.Unpackr(options);
  const codecs = [
    {
      id: 'msgpackr',
      encodeMap: value => Uint8Array.from(packer.pack(value)),
      decodeMap: wire => unpacker.unpack(wire),
      decodeNamed: wire => namedQueryFromIR(unpacker.unpack(wire)),
      metadata: {
        implementation: 'msgpackr',
        nativeAcceleration: Boolean(msgpackr.isNativeAccelerationEnabled),
        options,
        encodeScope: 'prepared numeric Map -> msgpackr.pack -> owned Uint8Array copy',
        decodeScope: 'owned numeric Map; copyBuffers:true copies binary leaves',
      },
    },
    {
      id: 'wasm',
      encodeMap: value => wasm.encodeMap(value),
      decodeMap: wire => wasm.decodeMap(wire),
      decodeNamed: wire => namedQueryFromIR(wasm.decodeMap(wire)),
      metadata: {
        implementation: 'Lita bounded MessagePack subset in WebAssembly',
        encodeScope: 'prepared numeric Map -> JS tape/source construction -> WASM build -> owned wire copy',
        decodeScope: 'wire copy -> WASM parse -> JS Map/string/bin materialization; binary leaves owned',
        subset: ['nil', 'bool', 'u32', 'utf8-string', 'bin', 'array', 'positive-u32-map-key'],
        notSupported: ['DSL parsing', 'all MessagePack types', 'generated model adapter'],
      },
    },
  ];
  return {
    codecs,
    fixtures: makeFixtures(),
    wasm,
    createWasm: () => createCodec(bytes),
    module: {
      rawBytes: bytes.byteLength,
      sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
      imports: WebAssembly.Module.imports(module),
      exports: WebAssembly.Module.exports(module),
      memoryInitialBytes: wasm.memory.buffer.byteLength,
      memoryInitialPages: wasm.memory.buffer.byteLength / 65536,
      pageBytes: 65536,
    },
  };
}

export function assertEqual(actual, expected, label) {
  if (!equalValue(actual, expected)) throw new Error('Semantic mismatch: ' + label);
}

export function retainBytes(value) {
  if (!(value instanceof Uint8Array)) throw new TypeError('Expected Uint8Array wire');
  return Uint8Array.from(value);
}

export function prepareFixture(fixture, codecs, checks) {
  const entries = fixture.entries;
  const numeric = entries.map(entry => namedQueryToIR(entry.value));
  for (const value of numeric) {
    assertNumericKeys(value);
    checks.numericTrees += 1;
  }
  const encoded = codecs.map(codec => entries.map((entry, i) => codec.encodeMap(numeric[i])));
  for (let c = 0; c < codecs.length; c += 1) {
    const codec = codecs[c];
    for (let i = 0; i < entries.length; i += 1) {
      if (!(encoded[c][i] instanceof Uint8Array)) throw new TypeError('Expected owned Uint8Array');
      // These references survive every encode above: a codec which reuses its
      // output storage fails here rather than being hidden by a harness copy.
      assertEqual(codec.decodeMap(encoded[c][i]), numeric[i], fixture.id + '/' + codec.id + '/retained/' + i);
      checks.retainedOutputs += 1;
      for (let producer = 0; producer < codecs.length; producer += 1) {
        const wire = encoded[producer][i];
        const decoded = codec.decodeMap(wire);
        assertNumericKeys(decoded);
        assertEqual(decoded, numeric[i], fixture.id + '/' + codec.id + '/map/' + producer + '/' + i);
        assertEqual(codec.decodeNamed(wire), entries[i].value, fixture.id + '/' + codec.id + '/named/' + producer + '/' + i);
        checks.numericTrees += 1;
        checks.semanticChecks += 2;
      }
    }
    const damagedWire = retainBytes(encoded[c][0]);
    const independentMap = codec.decodeMap(damagedWire);
    damagedWire.fill(0);
    assertEqual(independentMap, numeric[0], fixture.id + '/' + codec.id + '/owned-bin');
    checks.ownershipChecks += 1;
    // The real corpus shares a contract fingerprint. A second decode with a
    // different bin value catches leaves borrowed from reusable WASM memory,
    // which input-wire mutation alone would not reveal.
    const retainedMap = codec.decodeMap(encoded[c][0]);
    const changedIR = new Map(numeric[0]);
    const changedSelect = new Map(changedIR.get(4));
    changedSelect.set(2, Uint8Array.from(changedSelect.get(2), byte => byte ^ 0xff));
    changedIR.set(4, changedSelect);
    codec.decodeMap(codec.encodeMap(changedIR));
    assertEqual(retainedMap, numeric[0], fixture.id + '/' + codec.id + '/owned-after-reuse');
    checks.ownershipChecks += 1;
  }
  for (let i = 0; i < entries.length; i += 1) {
    // Both encoders currently use the same shortest MessagePack forms on this
    // corpus. Exact equality is checked, not assumed for all MessagePack data.
    assertEqual(encoded[0][i], encoded[1][i], fixture.id + '/canonical-wire/' + i);
    checks.identicalWires += 1;
  }
  return { fixture, entries, numeric, payloads: encoded.map(records => records.map(retainBytes)) };
}

export function newChecks() {
  return { passed: true, semanticChecks: 0, numericTrees: 0, retainedOutputs: 0, ownershipChecks: 0, identicalWires: 0, tapeChecks: 0 };
}

export async function prepareDiagnostics(suite, prepared, checks) {
  const wires = prepared.payloads[0];
  const tapes = wires.map(wire => suite.wasm.parseToTape(wire));
  for (let i = 0; i < wires.length; i += 1) {
    assertEqual(suite.wasm.encodeTape(tapes[i]), wires[i], prepared.fixture.id + '/tape/' + i);
    checks.tapeChecks += 1;
  }
  // Resident handles belong to separate instances. Primary codec calls and
  // input staging cannot invalidate the parse/build diagnostic handles.
  const parseCodec = await suite.createWasm();
  const buildCodec = await suite.createWasm();
  const stageCodec = await suite.createWasm();
  const parseHandle = parseCodec.stageWireBatch(wires);
  const parseCount = parseCodec.runParseBatch(parseHandle);
  const parsedTapes = parseCodec.copyTapeBatch(parseHandle);
  const buildHandle = buildCodec.stageTapeBatch(tapes);
  const buildCount = buildCodec.runBuildBatch(buildHandle);
  const builtWires = buildCodec.copyWireBatch(buildHandle);
  if (parseHandle.count !== wires.length || buildHandle.count !== wires.length) throw new Error('Wrong diagnostic batch size');
  for (let i = 0; i < wires.length; i += 1) {
    assertEqual(suite.wasm.encodeTape(parsedTapes[i]), wires[i], prepared.fixture.id + '/batch-parse/' + i);
    assertEqual(builtWires[i], wires[i], prepared.fixture.id + '/batch-build/' + i);
    checks.tapeChecks += 2;
  }
  return {
    tapes, wires, parseCodec, buildCodec, stageCodec, parseHandle, buildHandle,
    parseCount, buildCount,
    instances: [parseCodec, buildCodec, stageCodec],
  };
}

export async function selfCheck(wasmBytes, { diagnostics = true } = {}) {
  const suite = await makeSuite(wasmBytes);
  const checks = newChecks();
  for (const fixture of suite.fixtures) {
    const prepared = prepareFixture(fixture, suite.codecs, checks);
    if (diagnostics) await prepareDiagnostics(suite, prepared, checks);
  }
  return {
    checks,
    module: {
      ...suite.module,
      memoryAfterBytes: suite.wasm.memory.buffer.byteLength,
      memoryAfterPages: suite.wasm.memory.buffer.byteLength / 65536,
    },
    codecs: suite.codecs.map(codec => ({ id: codec.id, ...codec.metadata })),
  };
}

export async function exportCrossVectors(wasmBytes) {
  const suite = await makeSuite(wasmBytes);
  return suite.fixtures.flatMap(fixture => suite.codecs.map(codec => ({
    fixture: fixture.id, producer: codec.id, variant: 0,
    bytes: Array.from(codec.encodeMap(namedQueryToIR(fixture.entries[0].value))),
  })));
}

export async function checkCrossVectors(vectors, wasmBytes) {
  const suite = await makeSuite(wasmBytes);
  const fixtures = new Map(suite.fixtures.map(fixture => [fixture.id, fixture]));
  return vectors.flatMap(vector => {
    const entry = fixtures.get(vector.fixture)?.entries[vector.variant];
    if (!entry) throw new Error('Unknown cross-runtime fixture');
    const ir = namedQueryToIR(entry.value);
    const wire = Uint8Array.from(vector.bytes);
    return suite.codecs.map(codec => {
      const decoded = codec.decodeMap(wire);
      assertNumericKeys(decoded);
      assertEqual(decoded, ir, 'cross-map/' + vector.fixture + '/' + codec.id);
      assertEqual(codec.decodeNamed(wire), entry.value, 'cross-named/' + vector.fixture + '/' + codec.id);
      return { fixture: vector.fixture, variant: vector.variant, producer: vector.producer, consumer: codec.id, bytes: wire.byteLength, passed: true };
    });
  });
}
