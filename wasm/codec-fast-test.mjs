import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createCodecFast, TOKEN } from './codec-fast.mjs';
import { createCodec } from './codec.mjs';
import { makeFixtures, makeCodecs, equalValue } from '../benchmarks/query-core.mjs';

const wasmBytes = await readFile(new URL('./dist/lita-codec.wasm', import.meta.url));
const module = await WebAssembly.compile(wasmBytes);
const fast = await createCodecFast(module), old = await createCodec(module);
const binary = makeCodecs()[1];
let assertions = 0, fixturesChecked = 0, truncatedPrefixes = 0;
function same(actual, expected, what) { assert.ok(equalValue(actual, expected), what); assertions++; }
function fails(fn, code, what = 'must reject') {
  let error;
  try { fn(); } catch (caught) { error = caught; }
  assert.ok(error, what);
  assert.ok(!(error instanceof WebAssembly.RuntimeError), `unexpected WASM trap: ${error}`);
  if (code !== undefined) assert.equal(error.code, code, what);
  assertions++;
}

assert.equal(fast.memoryBytes, 8 * 1024 * 1024); assertions++;
assert.equal(fast.encodeTapeReservationBytes, 1024 * 1024); assertions++;
assert.equal(fast.instance, undefined); assertions++;
assert.equal(fast.memory, undefined); assertions++;

const retained = [];
for (const fixture of makeFixtures()) for (const entry of fixture.entries) {
  const numeric = binary.prepare(entry), wire = Uint8Array.from(binary.encodeWire(numeric));
  const encoded = fast.encodeMap(numeric);
  same(encoded, wire, 'owned bytes equal msgpackr');
  same(encoded, old.encodeMap(numeric), 'owned bytes equal frozen wrapper');
  retained.push({ encoded, wire });
  same(fast.decodeMap(wire), numeric, 'numeric roundtrip');
  same(fast.encodeMapView(numeric), wire, 'borrowed bytes equal msgpackr');
  same(fast.decodeMap(fast.encodeMapView(numeric)), numeric, 'borrowed output can be input before overwrite');
  const owned = fast.decodeMap(wire);
  const saved = wire.slice();
  wire.fill(0);
  fast.encodeMap(new Map([[1, new Uint8Array(32).fill(255)]]));
  same(owned, numeric, 'owned decoded bytes survive input mutation and arena reuse');
  wire.set(saved);
  const tape = fast.withParsedTape(wire, ({ tape, source, count }) => ({ tape: tape.slice(), source: source.slice(), count }));
  assert.deepEqual(tape, old.parseToTape(wire), 'borrowed tape callback has exact baseline layout'); assertions++;
  for (let length = 0; length < wire.length; length++) {
    fails(() => fast.withParsedTape(wire.subarray(0, length), () => null));
    truncatedPrefixes++;
  }
  fixturesChecked++;
}
for (const { encoded, wire } of retained) same(encoded, wire, 'owned output retained after all later encodes');

const scalars = [null, false, true, 0, 1, 127, 128, 255, 256, 65535, 65536, 0xffffffff,
  '', '\ufeffpizza', '\u041f\u0438\u0446\u0446\u0430 🍕 𐐷 e\u0301', [], [1, null, true], new Map(), new Map([[0xffffffff, 'max key']]),
  ...[0, 1, 31, 32, 255, 256, 65535, 65536].map(length => 'a'.repeat(length)),
  ...[0, 1, 255, 256, 65535, 65536].map(length => Uint8Array.from({ length }, (_, i) => i & 255)),
  Array.from({ length: 16 }, (_, i) => i), new Map(Array.from({ length: 16 }, (_, i) => [i + 1, i])),
];
for (const value of scalars) {
  const wire = fast.encodeMap(value);
  same(wire, Uint8Array.from(binary.encodeWire(value)), 'scalar/header byte parity');
  same(fast.decodeMap(wire), value, 'scalar/header roundtrip');
}

// Every wire length prefix is exercised, including large flat containers.
const wider = await createCodecFast(module, { tapeCapacityTokens: 131073 });
for (const value of [Array.from({ length: 65536 }, () => null), new Map(Array.from({ length: 65536 }, (_, i) => [i + 1, null]))]) {
  const wire = wider.encodeMap(value);
  same(wire, Uint8Array.from(binary.encodeWire(value)), 'array32/map32 byte parity');
  same(wider.decodeMap(wire), value, 'array32/map32 roundtrip');
}

for (const value of [-1, -0, 0.5, 0x100000000, NaN, Infinity, 1n, undefined, {}, new Date(), '\ud800', '\udc00', 'x\ud800y']) fails(() => fast.encodeMap(value));
for (const key of [0, -0, -1, 0.5, 0x100000000, NaN, '1']) fails(() => fast.encodeMap(new Map([[key, 1]])), -7);
const cyclicArray = []; cyclicArray.push(cyclicArray);
fails(() => fast.encodeMap(cyclicArray));
const cyclicMap = new Map(); cyclicMap.set(1, cyclicMap);
fails(() => fast.encodeMap(cyclicMap));
const shared = [1]; same(fast.decodeMap(fast.encodeMap([shared, shared])), [[1], [1]], 'repeated non-cyclic object allowed');
let nested = 1; for (let depth = 0; depth < 64; depth++) nested = [nested];
same(fast.decodeMap(fast.encodeMap(nested)), nested, 'depth 64 allowed');
fails(() => fast.encodeMap([nested]), -4);
fails(() => fast.decodeMap(Uint8Array.from([...Array(65).fill(0x91), 1])), -4);
fails(() => fast.decodeMap(Uint8Array.of(0x81, 0, 1)), -7);
fails(() => fast.decodeMap(Uint8Array.of(1, 2)), -9);
fails(() => fast.decodeMap(Uint8Array.of(0xa1, 0xff)));
assert.equal(fast.withParsedTape(Uint8Array.of(0xa1, 0xff), ({ count }) => count), 1); assertions++;

const tiny = await createCodecFast(module, { tapeCapacityTokens: 1 });
same(tiny.encodeMap(null), Uint8Array.of(0xc0), 'one token capacity succeeds');
fails(() => tiny.encodeMap([null]), -5);
same(tiny.encodeMap(1), Uint8Array.of(1), 'failure leaves instance reusable');
fails(() => fast.decodeMap(new Uint8Array(fast.memoryBytes)), -1);
fails(() => fast.encodeMap(new Uint8Array(fast.memoryBytes)), -1);
// Only 32 payload/output bytes remain. Four-byte UTF-8 needs two UTF-16 units;
// encodeInto must detect partial input rather than silently truncate.
const tight = await createCodecFast(module, { tapeCapacityTokens: (fast.memoryBytes - fast.arenaBase - 32) / 16 });
same(tight.encodeMap('🍕🍕'), Uint8Array.from(binary.encodeWire('🍕🍕')), 'encodeInto checks UTF-16 read units');
fails(() => tight.encodeMap('🍕'.repeat(9)), -1, 'encodeInto partial write rejected');
same(tight.encodeMap('ok'), Uint8Array.from(binary.encodeWire('ok')), 'partial encode failure recovers');
fails(() => tight.encodeMap('a'.repeat(20)), -1, 'payload plus output capacity enforced');

const firstView = fast.encodeMapView(new Map([[1, 'a']])), firstSnapshot = firstView.slice();
const secondView = fast.encodeMapView(new Map([[1, 'b']]));
assert.equal(firstView.buffer, secondView.buffer); assertions++;
assert.notDeepEqual(firstView, firstSnapshot); assertions++;
fails(() => fast.encodeMap(secondView), undefined, 'aliased borrowed bin leaf rejected');
same(fast.decodeMap(fast.encodeMap(new Map([[1, 'ok']]))), new Map([[1, 'ok']]), 'alias failure recovers');

fast.withParsedTape(Uint8Array.of(1), ({ tape, count, source }) => {
  assert.equal(count, 1); assert.equal(tape[0], TOKEN.UINT); assert.equal(source[0], 1); assertions += 3;
  fails(() => fast.encodeMap(2), undefined, 'reentrant owned encode rejected');
  fails(() => fast.encodeMapView(2), undefined, 'reentrant borrowed encode rejected');
  fails(() => fast.decodeMap(Uint8Array.of(2)), undefined, 'reentrant decode rejected');
  fails(() => fast.withParsedTape(Uint8Array.of(2), () => null), undefined, 'reentrant callback rejected');
  assert.equal(tape[1], 1); assertions++;
});
fails(() => fast.withParsedTape(Uint8Array.of(1), () => Promise.resolve(1)), undefined, 'async consumer rejected');
fails(() => fast.withParsedTape(Uint8Array.of(1), () => { throw new Error('consumer failure'); }));
same(fast.decodeMap(Uint8Array.of(1)), 1, 'callback failure clears busy guard');

for (const tapeCapacityTokens of [0, -1, 0.5, NaN, Infinity, 0xffffffff]) {
  await assert.rejects(() => createCodecFast(module, { tapeCapacityTokens }), RangeError); assertions++;
}

process.stdout.write(JSON.stringify({
  ok: true,
  moduleSha256: createHash('sha256').update(wasmBytes).digest('hex'),
  fixturesChecked,
  truncatedPrefixes,
  assertions,
  memoryBytes: fast.memoryBytes,
  encodeTapeReservationBytes: fast.encodeTapeReservationBytes,
  initialization: 'compiled once and all instances created before their operations; this file is correctness-only, no timing claims',
}, null, 2) + '\n');
