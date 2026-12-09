import * as msgpackr from 'msgpackr';
import { createCodec } from '../wasm/codec.mjs';
import { createCodecFast } from '../wasm/codec-fast.mjs';
import { createQueryAdapter } from '../wasm/query-adapter-fast.mjs';
import {
  makeFixtures, namedQueryToIR, namedQueryFromIR,
  equalValue, assertNumericKeys, MESSAGEPACK_OPTIONS,
  CONTRACT_DESCRIPTOR, CONTRACT_BYTES, CONTRACT_BASE64,
} from './query-core.mjs';

// Every factory, compilation, instantiation, contract lookup table, and corpus
// preparation is outside the sampler. Only per-message work is timed.
export async function makeSuite(wasmBytes) {
  const bytes = Uint8Array.from(wasmBytes);
  const module = await WebAssembly.compile(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const old = await createCodec(module);
  const fast = await createCodecFast(module);
  const adapter = createQueryAdapter({
    descriptor: CONTRACT_DESCRIPTOR,
    contractBytes: CONTRACT_BYTES,
    contractBase64: CONTRACT_BASE64,
  });
  const options = { ...MESSAGEPACK_OPTIONS, copyBuffers: true };
  const packer = new msgpackr.Packr(options);
  const unpacker = new msgpackr.Unpackr(options);
  const codecs = [
    {
      id: 'msgpackr',
      encodeMap: value => Uint8Array.from(packer.pack(value)),
      encodeMapView: value => packer.pack(value),
      decodeMap: wire => unpacker.unpack(wire),
      decodeNamed: wire => namedQueryFromIR(unpacker.unpack(wire)),
      metadata: {
        implementation: 'msgpackr',
        nativeAcceleration: Boolean(msgpackr.isNativeAccelerationEnabled),
        options,
        encodeScope: 'prepared numeric Map -> pack -> stable owned Uint8Array copy',
        decodeScope: 'wire -> owned numeric Map; copyBuffers:true copies binary leaves',
        namedScope: 'wire -> owned numeric Map -> existing contract-driven named AST adapter',
        borrowedScope: 'prepared numeric Map -> pack view, synchronously consumed before the next encode; no ownership copy',
      },
    },
    {
      id: 'wasm-old',
      encodeMap: value => old.encodeMap(value),
      decodeMap: wire => old.decodeMap(wire),
      decodeNamed: wire => namedQueryFromIR(old.decodeMap(wire)),
      metadata: {
        implementation: 'Frozen Lita WASM wrapper, unchanged kernel',
        encodeScope: 'prepared numeric Map -> temporary JS tape/source -> arena staging -> WASM build -> stable owned wire copy',
        decodeScope: 'wire staging copy -> WASM parse -> owned numeric Map/string/bin materialization from resident tape',
        namedScope: 'wire -> owned numeric Map -> existing contract-driven named AST adapter',
      },
    },
    {
      id: 'wasm-fast',
      encodeMap: value => fast.encodeMap(value),
      encodeMapView: value => fast.encodeMapView(value),
      decodeMap: wire => fast.decodeMap(wire),
      decodeNamed: wire => fast.withParsedTape(wire, adapter.materializeTape),
      metadata: {
        implementation: 'Lita direct-arena JS wrapper, unchanged WASM kernel',
        encodeScope: 'prepared numeric Map -> direct resident tape/payload with encodeInto -> WASM build -> stable owned wire copy',
        decodeScope: 'wire staging copy -> WASM parse -> owned numeric Map/string/bin materialization from resident tape',
        namedScope: 'wire staging copy -> WASM parse -> final named AST directly from resident tape, with contract validation',
        borrowedScope: 'prepared numeric Map -> direct arena writer -> WASM build -> resident Uint8Array view; synchronously consumed before next arena operation',
        tapeReservationTokens: fast.encodeTapeCapacityTokens,
        tapeReservationBytes: fast.encodeTapeReservationBytes,
        encodeSourceOffset: fast.encodeSourceOffset,
      },
    },
  ];
  return {
    codecs, fixtures: makeFixtures(), old, fast,
    module: {
      rawBytes: bytes.byteLength,
      sha256: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''),
      imports: WebAssembly.Module.imports(module),
      exports: WebAssembly.Module.exports(module),
      memoryInitialBytes: { old: old.memory.buffer.byteLength, fast: fast.memoryBytes },
      pageBytes: 65536,
      fastTapeReservationTokens: fast.encodeTapeCapacityTokens,
      fastTapeReservationBytes: fast.encodeTapeReservationBytes,
      fastEncodeSourceOffset: fast.encodeSourceOffset,
    },
    initialization: {
      compilationCount: 1,
      instantiatedCodecs: ['wasm-old', 'wasm-fast'],
      excludedFromAllSamples: true,
      reusedInstances: true,
      contractAdapterCreatedBeforeWarmup: true,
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

export function newChecks() {
  return {
    passed: true, semanticChecks: 0, numericTrees: 0, retainedOutputs: 0,
    ownershipChecks: 0, identicalWires: 0, borrowedChecks: 0,
  };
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
      // References must survive every prior encode. Copying in the harness here
      // would hide an incorrectly borrowed return value from an owned API.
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
      if (codec.encodeMapView) {
        const borrowed = codec.encodeMapView(numeric[i]);
        assertEqual(borrowed, encoded[c][i], fixture.id + '/' + codec.id + '/borrowed/' + i);
        checks.borrowedChecks += 1;
      }
    }
    const damagedWire = retainBytes(encoded[c][0]);
    const independentMap = codec.decodeMap(damagedWire);
    const independentNamed = codec.decodeNamed(damagedWire);
    damagedWire.fill(0);
    assertEqual(independentMap, numeric[0], fixture.id + '/' + codec.id + '/owned-bin');
    assertEqual(independentNamed, entries[0].value, fixture.id + '/' + codec.id + '/owned-named');
    checks.ownershipChecks += 2;
    // Contract fingerprints are identical across corpus variants. Decode a
    // changed fingerprint to catch bin leaves borrowed from reusable arenas.
    const retainedMap = codec.decodeMap(encoded[c][0]);
    const retainedNamed = codec.decodeNamed(encoded[c][0]);
    const changedIR = new Map(numeric[0]);
    const changedSelect = new Map(changedIR.get(4));
    changedSelect.set(2, Uint8Array.from(changedSelect.get(2), byte => byte ^ 0xff));
    changedIR.set(4, changedSelect);
    codec.decodeMap(codec.encodeMap(changedIR));
    assertEqual(retainedMap, numeric[0], fixture.id + '/' + codec.id + '/owned-after-reuse');
    assertEqual(retainedNamed, entries[0].value, fixture.id + '/' + codec.id + '/named-after-reuse');
    checks.ownershipChecks += 2;
  }
  for (let i = 0; i < entries.length; i += 1) {
    for (let c = 1; c < codecs.length; c += 1) {
      assertEqual(encoded[0][i], encoded[c][i], fixture.id + '/exact-wire/' + codecs[c].id + '/' + i);
      checks.identicalWires += 1;
    }
  }
  return { fixture, entries, numeric, payloads: encoded.map(records => records.map(retainBytes)) };
}

export async function selfCheck(wasmBytes) {
  const suite = await makeSuite(wasmBytes);
  const checks = newChecks();
  for (const fixture of suite.fixtures) prepareFixture(fixture, suite.codecs, checks);
  return {
    checks,
    initialization: suite.initialization,
    module: {
      ...suite.module,
      memoryAfterBytes: { old: suite.old.memory.buffer.byteLength, fast: suite.fast.memoryBytes },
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
