import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createCodec, CodecError, prepareMap, TOKEN } from './codec.mjs';
import { makeFixtures, makeCodecs, equalValue } from '../benchmarks/query-core.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const moduleBytes = await readFile(join(root, 'dist/lita-codec.wasm'));
const codec = await createCodec(moduleBytes), binary = makeCodecs()[1];
const wasm = codec.instance.exports;
const bytes = new Uint8Array(codec.memory.buffer), words = new Uint32Array(codec.memory.buffer);
const base = codec.arenaBase, sourcePointer = base, tapePointer = base + 1024 * 1024;
const outputPointer = base + 4 * 1024 * 1024, descriptorPointer = base + 6 * 1024 * 1024;
let assertions = 0, prefixes = 0, fixturesChecked = 0;
function same(actual, expected, message) { assert.ok(equalValue(actual, expected), message); assertions++; }
function negative(fn, code, message) {
  let error;
  try { fn(); } catch (caught) { error = caught; }
  assert.ok(error, message ?? 'operation must throw');
  assert.ok(!(error instanceof WebAssembly.RuntimeError), `unexpected WASM trap: ${error}`);
  if (code !== undefined) assert.equal(error.code, code);
  assertions++;
}
function negativeRaw(fn, expected, message) {
  let result;
  assert.doesNotThrow(() => { result = fn(); }, message ?? 'raw API must not trap');
  assert.ok(result < 0, message ?? `expected negative status, got ${result}`);
  if (expected !== undefined) assert.equal(result, expected);
  assertions++;
}
function rawParse(input, capacity = Math.max(input.length, 1)) {
  bytes.set(input, sourcePointer);
  return wasm.parse(sourcePointer, input.length, tapePointer, capacity);
}
function rawEncode(bundle, capacity = 1024 * 1024) {
  bytes.set(bundle.source, sourcePointer);
  words.set(bundle.tape, tapePointer / 4);
  return wasm.encode(tapePointer, bundle.count, sourcePointer, bundle.source.length, outputPointer, capacity);
}

assert.deepEqual(WebAssembly.Module.imports(codec.module), []); assertions++;
assert.equal(codec.memory.buffer.byteLength, 128 * 65536); assertions++;
const published = JSON.parse(await readFile(join(root, 'dist/build-info.json'), 'utf8'));
assert.equal(published.moduleSha256, createHash('sha256').update(moduleBytes).digest('hex')); assertions++;

const allInputs = [], allBundles = [];
for (const fixture of makeFixtures()) for (const entry of fixture.entries) {
  const value = binary.prepare(entry), wire = Uint8Array.from(binary.encodeWire(value));
  same(codec.encodeMap(value), wire, `encode ${fixture.id}`);
  same(codec.decodeMap(wire), value, `decode ${fixture.id}`);
  const bundle = codec.parseToTape(wire);
  same(codec.encodeTape(bundle), wire, `tape roundtrip ${fixture.id}`);
  const decoded = codec.decodeMap(wire);
  codec.encodeMap(new Map([[1, 0]]));
  same(decoded, value, 'decoded bin must survive arena reuse');
  allInputs.push(wire); allBundles.push(bundle);
  for (let length = 0; length < wire.length; length++) {
    negative(() => codec.parseToTape(wire.subarray(0, length)), undefined, `truncated ${fixture.id}/${length}`);
    prefixes++;
  }
  fixturesChecked++;
}

for (const inputs of [allInputs.slice(0, 64), allInputs.slice(64), allInputs]) {
  const handle = codec.stageWireBatch(inputs);
  const count = codec.runParseBatch(handle);
  const bundles = codec.copyTapeBatch(handle);
  assert.equal(count, bundles.reduce((total, bundle) => total + bundle.count, 0)); assertions++;
  assert.equal(codec.runParseBatch(handle), count); assertions++;
  const build = codec.stageTapeBatch(bundles);
  assert.equal(codec.runBuildBatch(build), inputs.reduce((total, wire) => total + wire.length, 0)); assertions++;
  const actual = codec.copyWireBatch(build);
  for (let i = 0; i < inputs.length; i++) same(actual[i], inputs[i], 'batch exact bytes');
}

// Every supported scalar/container transition and length boundary. The large
// string/bin cases exercise str32/bin32; large containers exercise array32/map32
// through raw encoder/parser spans without an oversized wrapper reservation.
const simpleValues = [null, false, true, 0, 1, 127, 128, 255, 256, 65535, 65536, 0xffffffff,
  '', '\ufeffpizza', '\u041f\u0438\u0446\u0446\u0430 🍕 𐐷 e\u0301', [], [1, null, true], new Map(), new Map([[0xffffffff, 'max key']]),
  ...[0, 1, 31, 32, 255, 256, 65535, 65536].map(length => 'a'.repeat(length)),
  ...[0, 1, 255, 256, 65535, 65536].map(length => Uint8Array.from({ length }, (_, i) => i & 255)),
  Array.from({ length: 16 }, (_, i) => i), new Map(Array.from({ length: 16 }, (_, i) => [i + 1, i])),
];
for (const value of simpleValues) {
  const wire = codec.encodeMap(value), expected = Uint8Array.from(binary.encodeWire(value));
  same(wire, expected, 'scalar/length encoded parity');
  same(codec.decodeMap(wire), value, 'scalar/length roundtrip');
  same(binary.decodeWire(wire), value, 'msgpackr scalar/length decode parity');
}
for (const value of [Array.from({ length: 65536 }, () => null), new Map(Array.from({ length: 65536 }, (_, i) => [i + 1, null]))]) {
  const bundle = prepareMap(value), count = rawEncode(bundle, 1024 * 1024);
  assert.ok(count > 0); assertions++;
  const wire = bytes.slice(outputPointer, outputPointer + count);
  same(wire, Uint8Array.from(binary.encodeWire(value)), '32-bit container encoding');
  const parsed = rawParse(wire, bundle.count);
  assert.equal(parsed, bundle.count); assertions++;
}

for (const value of [-1, -0, 0.5, 0x100000000, NaN, Infinity, 1n, undefined, {}, new Date(), '\ud800', '\udc00', 'x\ud800y']) negative(() => codec.encodeMap(value));
negative(() => codec.encodeMap(new Map([[0, 1]])), -7);
negative(() => codec.encodeMap(new Map([['1', 1]])), -7);
const cycle = []; cycle.push(cycle); negative(() => codec.encodeMap(cycle));

for (const tag of [0xc1, 0xc7, 0xc8, 0xc9, 0xca, 0xcb, 0xcf, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xe0, 0xff]) negative(() => codec.parseToTape(Uint8Array.of(tag)), -3);
for (const malformed of [[], [0xcc], [0xcd, 0], [0xce, 0, 0, 0], [0xd9], [0xd9, 1], [0xda, 0], [0xdb, 255, 255, 255, 255], [0xc6, 255, 255, 255, 255], [0xdc, 0], [0xdd, 255, 255, 255, 255], [0xdf, 255, 255, 255, 255], [0x91], [0x81, 1]]) negative(() => codec.parseToTape(Uint8Array.from(malformed)));
negative(() => codec.parseToTape(Uint8Array.of(0x81, 0, 1)), -7);
negative(() => codec.parseToTape(Uint8Array.of(0x81, 0xa1, 0x78, 1)), -7);
negative(() => codec.parseToTape(Uint8Array.of(1, 2)), -9);
negative(() => codec.decodeMap(Uint8Array.of(0xa1, 0xff))); // JS materializer checks UTF-8.
assert.equal(codec.parseToTape(Uint8Array.of(0xa1, 0xff)).count, 1); assertions++; // kernel is structural.

const depth64 = Uint8Array.from([...Array(64).fill(0x91), 1]);
assert.equal(codec.parseToTape(depth64).count, 65); assertions++;
negative(() => codec.parseToTape(Uint8Array.from([...Array(65).fill(0x91), 1])), -4);
let nested = 1; for (let i = 0; i < 65; i++) nested = [nested];
negative(() => codec.encodeMap(nested), -4);
negativeRaw(() => rawParse(Uint8Array.of(0x92, 1, 2), 1), -5);
negativeRaw(() => wasm.parse(base - 1, 1, tapePointer, 1), -1);
negativeRaw(() => wasm.parse(bytes.length, 1, tapePointer, 1), -1);
negativeRaw(() => wasm.parse(0xfffffff0, 0x40, tapePointer, 1), -1);
negativeRaw(() => wasm.parse(sourcePointer, 1, tapePointer + 1, 1), -1);
negativeRaw(() => wasm.parse(sourcePointer, 1, tapePointer, 0xffffffff), -1);
negativeRaw(() => wasm.parse(sourcePointer, 1, sourcePointer, 1), -10);
negativeRaw(() => rawEncode(prepareMap(128), 0), -6);
negativeRaw(() => rawEncode(prepareMap(128), 1), -6);
negativeRaw(() => wasm.encode(tapePointer, 0, sourcePointer, 0, outputPointer, 1), -1);
negativeRaw(() => wasm.encode(tapePointer, 1, sourcePointer, 0, tapePointer, 16), -10);
negativeRaw(() => wasm.encode(tapePointer + 1, 1, sourcePointer, 0, outputPointer, 16), -1);
negativeRaw(() => wasm.encode(tapePointer, 0xffffffff, sourcePointer, 0, outputPointer, 16), -1);

const invalidTapes = [
  [7, 0, 0, 1], [TOKEN.UINT, 1, 0, 0], [TOKEN.UINT, 1, 0, 2],
  [TOKEN.BOOL, 2, 0, 1], [TOKEN.NIL, 1, 0, 1], [TOKEN.STR, 1, 1, 1],
  [TOKEN.ARRAY, 1, 0, 1], [TOKEN.MAP, 0xffffffff, 0, 1],
  [TOKEN.ARRAY, 0, 0, 2, TOKEN.UINT, 1, 0, 2],
  [TOKEN.MAP, 1, 0, 3, TOKEN.UINT, 0, 0, 2, TOKEN.UINT, 1, 0, 3],
];
for (const tape of invalidTapes) negativeRaw(() => rawEncode({ source: new Uint8Array(), tape: Uint32Array.from(tape), count: tape.length / 4 }));

// Descriptor-region overlaps must reject before any descriptor/result write.
words.set([descriptorPointer, 1, tapePointer, 1, 0, 0], descriptorPointer / 4);
negativeRaw(() => wasm.parse_batch(descriptorPointer, 1), -10);
words.set([sourcePointer, 1, descriptorPointer, 1, 0, 0], descriptorPointer / 4);
negativeRaw(() => wasm.parse_batch(descriptorPointer, 1), -10);
for (const record of [
  [descriptorPointer, 1, sourcePointer, 0, outputPointer, 16, 0, 0],
  [tapePointer, 1, descriptorPointer, 1, outputPointer, 16, 0, 0],
  [tapePointer, 1, sourcePointer, 0, descriptorPointer, 16, 0, 0],
]) {
  words.set(record, descriptorPointer / 4);
  negativeRaw(() => wasm.encode_batch(descriptorPointer, 1), -10);
}
negativeRaw(() => wasm.parse_batch(descriptorPointer, 0xffffffff), -1);
negativeRaw(() => wasm.encode_batch(descriptorPointer, 0xffffffff), -1);

// Failed/incomplete operations must never expose stale or signed-error lengths.
let handle = codec.stageWire(Uint8Array.of(1));
negative(() => codec.copyTape(handle));
codec.runParse(handle); bytes[base] = 0xc1;
negative(() => codec.runParse(handle), -3);
negative(() => codec.copyTape(handle));
handle = codec.stageTape(prepareMap(1));
codec.runBuild(handle); words[base / 4] = 7; // empty source => tape starts at arena base
negative(() => codec.runBuild(handle), -8);
negative(() => codec.copyWire(handle));
handle = codec.stageWireBatch([Uint8Array.of(1), Uint8Array.of(0xc1)]);
negative(() => codec.runParseBatch(handle), -3);
negative(() => codec.copyTapeBatch(handle));
handle = codec.stageTapeBatch([prepareMap(1), { source: new Uint8Array(), tape: Uint32Array.of(7, 0, 0, 1), count: 1 }]);
negative(() => codec.runBuildBatch(handle), -8);
negative(() => codec.copyWireBatch(handle));
handle = codec.stageWireBatch([Uint8Array.of(1)]); codec.runParseBatch(handle);
bytes[words[base / 4]] = 0xc1;
negative(() => codec.runParseBatch(handle), -3);
negative(() => codec.copyTapeBatch(handle));
handle = codec.stageTapeBatch([prepareMap(1)]); codec.runBuildBatch(handle);
words[words[base / 4] / 4] = 7;
negative(() => codec.runBuildBatch(handle), -8);
negative(() => codec.copyWireBatch(handle));
handle = codec.stageWire(Uint8Array.of(1)); codec.runParse(handle);
codec.stageWire(Uint8Array.of(2));
negative(() => codec.copyTape(handle));
const foreign = await createCodec(moduleBytes);
negative(() => foreign.runParse(handle));

// Owned copy retained across later calls, including bin views from decodeMap.
const original = new Map([[1, Uint8Array.of(1, 2, 3)]]);
const ownedWire = codec.encodeMap(original), savedWire = ownedWire.slice();
const ownedValue = codec.decodeMap(ownedWire), ownedTape = codec.parseToTape(ownedWire);
codec.encodeMap(new Map([[1, new Uint8Array(300).fill(7)]]));
same(ownedWire, savedWire, 'owned encoded bytes survive reuse');
same(ownedValue, original, 'owned decoded bin survives reuse');
same(codec.encodeTape(ownedTape), savedWire, 'owned tape and source survive reuse');
negative(() => codec.stageWire(new Uint8Array(codec.memory.buffer.byteLength)), -1);
assert.equal(codec.memory.buffer.byteLength, 128 * 65536); assertions++;

const report = {
  format: 'lita-wasm-self-test-v1', moduleBytes: moduleBytes.length,
  moduleSha256: createHash('sha256').update(moduleBytes).digest('hex'),
  fixturesChecked, exhaustiveTruncatedPrefixes: prefixes, assertions,
  exactByteParity: true, batchRoundtrips: true, numericMapKeysEnforced: true,
  noUnexpectedTraps: true, imports: [], fixedMemoryBytes: codec.memory.buffer.byteLength,
  tests: ['u32/length boundaries', 'str32/bin32/array32/map32', 'BOM/Cyrillic/non-BMP', 'unpaired UTF16 rejected', 'unsupported tags', 'truncated prefixes', 'depth64', 'bounds/overflow', 'tape/output capacities', 'malformed tape subtrees', 'descriptor overlaps', 'failed batch and stale handles', 'owned byte lifetimes'],
  limitation: 'Structural WASM parse does not validate UTF-8, schema semantics, or duplicate map keys; the JS materializer uses fatal UTF-8 decoding.',
};
await writeFile(join(root, 'dist/self-test.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
