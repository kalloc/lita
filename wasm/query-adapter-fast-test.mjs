import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCodec } from './codec.mjs';
import { createCodecFast } from './codec-fast.mjs';
import { createQueryAdapter } from './query-adapter-fast.mjs';
import { CONTRACT_DESCRIPTOR, CONTRACT_BYTES, CONTRACT_BASE64, makeFixtures, makeCodecs, namedQueryToIR, namedQueryFromIR, equalValue } from '../benchmarks/query-core.mjs';

const wasmBytes = await readFile(new URL('./dist/lita-codec.wasm', import.meta.url));
const module = await WebAssembly.compile(wasmBytes);
const codec = await createCodec(module), fast = await createCodecFast(module), binary = makeCodecs()[1];
const adapter = createQueryAdapter({ descriptor: CONTRACT_DESCRIPTOR, contractBytes: CONTRACT_BYTES, contractBase64: CONTRACT_BASE64 });
const direct = wire => fast.withParsedTape(wire, adapter.materializeTape);
const baseline = wire => namedQueryFromIR(codec.decodeMap(wire));
let assertions = 0, fixturesChecked = 0, mutationCases = 0, duplicateCases = 0;
function same(actual, expected, message) { assert.ok(equalValue(actual, expected), message); assertions++; }
function outcome(fn) { try { return { ok: true, value: fn() }; } catch (error) { assert.ok(!(error instanceof WebAssembly.RuntimeError)); return { ok: false }; } }
function parity(wire, expectedAccept, message) {
  const a = outcome(() => baseline(wire)), b = outcome(() => direct(wire));
  assert.equal(a.ok, expectedAccept, `baseline ${message}`); assertions++;
  assert.equal(b.ok, a.ok, `acceptance parity ${message}`); assertions++;
  if (a.ok) same(b.value, a.value, `value parity ${message}`);
}
function concat(parts) {
  const length = parts.reduce((total, part) => total + part.length, 0), output = new Uint8Array(length);
  let at = 0; for (const part of parts) { output.set(part, at); at += part.length; }
  return output;
}
class Pairs { constructor(pairs) { this.pairs = pairs; } }
class Raw { constructor(bytes) { this.bytes = Uint8Array.from(bytes); } }
function header(size, fix, extended) {
  assert.ok(size < 65536);
  return size < 16 ? Uint8Array.of(fix | size) : Uint8Array.of(extended, size >>> 8, size & 255);
}
function encode(value) {
  if (value instanceof Raw) return value.bytes;
  if (value instanceof Map || value instanceof Pairs) {
    const pairs = value instanceof Map ? [...value] : value.pairs;
    return concat([header(pairs.length, 0x80, 0xde), ...pairs.flatMap(([key, child]) => [encode(key), encode(child)])]);
  }
  if (Array.isArray(value)) return concat([header(value.length, 0x90, 0xdc), ...value.map(encode)]);
  return Uint8Array.from(binary.encodeWire(value));
}
function reverseRecords(value) {
  if (value instanceof Map) return new Map([...value].reverse().map(([key, child]) => [key, reverseRecords(child)]));
  if (Array.isArray(value)) return value.map(reverseRecords);
  return value;
}
const fixtures = makeFixtures();
for (const fixture of fixtures) for (const entry of fixture.entries) {
  const ir = namedQueryToIR(entry.value), wire = encode(ir);
  same(direct(wire), entry.value, `fixture ${fixture.id}`);
  same(direct(encode(reverseRecords(ir))), baseline(encode(reverseRecords(ir))), 'record ordering');
  const bundle = codec.parseToTape(wire), result = adapter.materializeTape(bundle);
  bundle.source.fill(0); bundle.tape.fill(0);
  same(result, entry.value, 'named result owns its data');
  fixturesChecked++;
}

for (const [method, args, selection] of [
  ['order', { id: '\ufeff\u041f\u0438\u0446\u0446\u0430 🍕 𐐷 e\u0301' }, { id: true }],
  ['orders', { kitchen_id: '' }, { id: true, events: { kind: true } }],
  ['payment', { order_id: 'a' }, { id: true, amount: { minor: true, currency: true } }],
  ['menu', { kitchen_id: 'a', size_cm: 0 }, { size_cm: true, available: true, price_minor: true }],
  ['menu', { size_cm: 0xffffffff, kitchen_id: 'a' }, { id: true }],
  ['stock', { kitchen_id: 'a' }, { on_hand: true, ingredient_name: true }],
  ['conversation', { id: 'a' }, { title: true, new_messages: { id: true } }],
  ['order_history', { order_id: 'a' }, { kind: true, status: true }],
  ['order_changes', { order_id: 'a' }, { kind: true, status: true }],
]) {
  const named = { op: 1, requestId: '\ufeff\u0000\u041f\u0438\u0446\u0446\u0430 🍕', seq: 0, select: { format: 1, contract: CONTRACT_BASE64, branches: [{ api: 'Pizza', method, args, selection }] } };
  const wire = encode(namedQueryToIR(named));
  same(direct(wire), named, `method ${method}`);
  parity(encode(reverseRecords(namedQueryToIR(named))), true, `method ${method} reordered`);
}

const fresh = () => namedQueryToIR(structuredClone(fixtures[0].entries[0].value));
const select = value => value.get(4);
const branch = value => select(value).get(3)[0];
const invalidMutations = [
  value => value.set(1, 0), value => value.set(1, true), value => value.delete(1), value => value.set(5, 0),
  value => value.set(2, 0), value => value.set(3, 1), value => value.set(4, []),
  value => select(value).set(1, 2), value => select(value).delete(1), value => select(value).set(4, 0),
  value => select(value).set(2, Uint8Array.from(CONTRACT_BYTES, (byte, i) => byte ^ Number(i === 0))),
  value => select(value).set(2, CONTRACT_BYTES.subarray(1)), value => select(value).set(2, CONTRACT_BASE64),
  value => select(value).set(3, []), value => select(value).set(3, new Map()),
  value => branch(value).set(1, 2), value => branch(value).set(1, true), value => branch(value).set(2, 100),
  value => branch(value).delete(1), value => branch(value).set(5, []), value => branch(value).set(3, []),
  value => branch(value).set(3, new Map()), value => branch(value).get(3).set(2, 'extra'),
  value => branch(value).get(3).set(1, 10), value => branch(value).get(3).set(1, null),
  value => branch(value).set(4, []), value => branch(value).set(4, new Map()),
  value => branch(value).set(4, [500]), value => branch(value).set(4, [100]),
  value => branch(value).set(4, [new Map([[1, 1], [2, [1]]])]), value => branch(value).set(4, [1, 1]),
  value => branch(value).set(4, [new Map([[1, 100], [2, []]])]),
  value => branch(value).set(4, [new Map([[1, 100], [2, new Map()]])]),
  value => branch(value).set(4, [new Map([[1, 100], [2, [1000]]])]),
  value => branch(value).set(4, [new Map([[1, '100'], [2, [1]]])]),
  value => branch(value).set(4, [new Map([[1, 100]])]),
  value => branch(value).set(4, [new Map([[1, 100], [2, [1]], [3, 0]])]),
  value => branch(value).set(4, [true]), value => branch(value).set(4, [null]),
  value => branch(value).set(4, [new Map([[1, 100], [2, [1, 1]]])]),
];
for (const mutate of invalidMutations) {
  const value = fresh(); mutate(value);
  parity(encode(value), false, `mutation ${mutationCases}`); mutationCases++;
}

// Duplicate records obey Map's last-write-wins behavior. Overwritten values
// still undergo fatal UTF-8 checking because baseline decodeMap visits them.
const badUTF8 = new Raw([0xa1, 0xff]);
const withEarlierDuplicate = (map, key, earlier) => new Pairs([[key, earlier], ...map]);
const duplicateTransforms = [
  (value, earlier) => withEarlierDuplicate(value, 1, earlier),
  (value, earlier) => withEarlierDuplicate(value, 2, earlier),
  (value, earlier) => withEarlierDuplicate(value, 4, earlier),
  (value, earlier) => { value.set(4, withEarlierDuplicate(select(value), 1, earlier)); return value; },
  (value, earlier) => { value.set(4, withEarlierDuplicate(select(value), 2, earlier)); return value; },
  (value, earlier) => { value.set(4, withEarlierDuplicate(select(value), 3, earlier)); return value; },
  (value, earlier) => { select(value).set(3, [withEarlierDuplicate(branch(value), 1, earlier)]); return value; },
  (value, earlier) => { select(value).set(3, [withEarlierDuplicate(branch(value), 2, earlier)]); return value; },
  (value, earlier) => { select(value).set(3, [withEarlierDuplicate(branch(value), 3, earlier)]); return value; },
  (value, earlier) => { select(value).set(3, [withEarlierDuplicate(branch(value), 4, earlier)]); return value; },
  (value, earlier) => { branch(value).set(3, withEarlierDuplicate(branch(value).get(3), 1, earlier)); return value; },
  (value, earlier) => { const selection = branch(value).get(4); selection[2] = withEarlierDuplicate(selection[2], 1, earlier); return value; },
  (value, earlier) => { const selection = branch(value).get(4); selection[2] = withEarlierDuplicate(selection[2], 2, earlier); return value; },
];
for (const transform of duplicateTransforms) {
  for (const earlier of [0, [new Map([[1, '\ufeffvalid overwritten value']])]]) {
    parity(encode(transform(fresh(), earlier)), true, `duplicate ${duplicateCases}`); duplicateCases++;
  }
  for (const earlier of [badUTF8, [new Map([[1, badUTF8]])]]) {
    parity(encode(transform(fresh(), earlier)), false, `invalid overwritten UTF8 ${duplicateCases}`); duplicateCases++;
  }
}
const menuNamed = { op: 1, requestId: 'args-order', seq: 0, select: { format: 1, contract: CONTRACT_BASE64, branches: [{ api: 'Pizza', method: 'menu', args: { kitchen_id: 'one', size_cm: 30 }, selection: { id: true } }] } };
const menuIR = namedQueryToIR(menuNamed);
branch(menuIR).set(3, new Pairs([[2, null], [1, 'one'], [2, 30]]));
parity(encode(menuIR), true, 'argument first insertion order, last value');

// A rejected request must not poison shared scratch state for the next call.
same(direct(encode(fresh())), fixtures[0].entries[0].value, 'reuse after failures');
assert.throws(() => adapter.materializeTape({ tape: new Uint32Array(4), source: new Uint8Array(), count: 0 })); assertions++;
console.log(JSON.stringify({ assertions, fixturesChecked, mutationCases, duplicateCases, allMethods: true, reorderedRecords: true, duplicateMapSemantics: true, fatalUTF8IncludingDiscardedValues: true, ownedNamedResults: true }, null, 2));
