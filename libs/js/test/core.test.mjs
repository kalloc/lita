import test from 'node:test';
import assert from 'node:assert/strict';
import { runSmoke } from './smoke.mjs';
import { Codec, Operation, query, sourceQuery, branch, field, StreamRef, fromHex, fromTagged, Float64, BigInteger, I64, LitaError } from '../src/index.mjs';

test('shared browser/Node smoke exercises codec, profile, framing and lifecycle', () => {
  const result = runSmoke(); assert.equal(result.passed, true); assert.ok(result.assertions >= 70);
});

test('credit and cancellation races', () => {
  const q = query('credit', new Uint8Array(32), [branch(1, 1, new Map(), [field(1)])], { flow: 1 });
  const e = (op, seq, pairs = []) => new Map([[1, op], [2, 'credit'], [3, seq], ...pairs]);
  const make = () => { const tracker = new Operation(); tracker.accept('client', q); tracker.accept('server', e(16, 0, [[6, [1]], [7, 1]])); tracker.accept('server', e(17, 1, [[8, 1], [9, new StreamRef(1)]])); return tracker; };
  const denied = make(); assert.throws(() => denied.accept('server', e(19, 2, [[11, 1], [12, 0], [9, 'no credit']])));
  const allowed = make(); allowed.accept('client', e(32, 1, [[11, 1], [18, 1]])); allowed.accept('client', e(33, 2, [[17, 0]]));
  allowed.accept('server', e(19, 2, [[11, 1], [12, 0], [9, 'already in flight']])); allowed.accept('server', e(20, 3, [[11, 1], [14, 0]]));
  allowed.accept('server', e(21, 4, [[14, 0], [15, 0], [16, allowed.summary()]])); assert.equal(allowed.finish(), 'complete');
  const overflow = make(); overflow.accept('client', e(32, 1, [[11, 1], [18, 65535]])); assert.throws(() => overflow.accept('client', e(32, 2, [[11, 1], [18, 1]])));
});

test('all truncations rejected and malformed state cannot be reused', () => {
  const codec = new Codec(), wire = codec.encode(new Map([[1, ['\u041f\u0440\u0438\u0432\u0435\u0442', 18446744073709551615n, new Float64(-0)]], [2, Uint8Array.of(1, 2)]]));
  for (let end = 0; end < wire.length; end++) assert.throws(() => codec.decode(wire.subarray(0, end)), String(end));
  const tracker = new Operation(); assert.throws(() => tracker.accept('server', new Map())); assert.throws(() => tracker.finish());
});

test('duplicate keys across integer encodings and float/bool keys fail', () => {
  const codec = new Codec();
  for (const hex of ['820100cf000000000000000101', '81c301', '81cb3ff000000000000001']) assert.throws(() => codec.decode(fromHex(hex)));
  assert.deepEqual(codec.decode(fromHex('81cf000000000000000101')), new Map([[1, 1]]));
});

test('byte budgets include headers and explicit types before native allocation', () => {
  const three = new Codec({ maxBytes: 3 });
  assert.equal(three.encode('ab').length, 3);
  assert.equal(three.encode(Uint8Array.of(1)).length, 3);
  assert.throws(() => three.encode('abc'));
  assert.throws(() => three.encode(new Float64(1)));
  assert.throws(() => three.encode(new BigInteger(42n)));
  const forged = Object.create(I64.prototype); forged.value = 1n << 65n;
  assert.throws(() => new Codec().encode(forged));
  const input = Buffer.from(new Codec().encode(Uint8Array.of(1, 2)));
  const output = new Codec().decode(input); input.fill(0);
  assert.deepEqual([...output], [1, 2]);
});

test('builders apply wire budgets before recursive selection semantics', () => {
  const children = [], nested = new Map([[1, 1], [2, children]]); children.push(nested);
  const rawBranch = fields => new Map([[1, 1], [2, 1], [3, new Map()], [4, fields]]);
  for (const fields of [children, Array(100000).fill(1)]) {
    assert.throws(() => field(1, fields), LitaError);
    assert.throws(() => branch(1, 1, new Map(), fields), LitaError);
    assert.throws(() => query('bounded', new Uint8Array(32), [rawBranch(fields)]), LitaError);
  }
  assert.throws(() => branch(1, 1, new Map([[1, 'x'.repeat(1048576)]]), [1]), LitaError);
  assert.throws(() => sourceQuery('bounded', 'x'.repeat(1048576)), LitaError);
  assert.throws(() => branch(1, 1, new Map([['1', 1]]), [1]), LitaError);
});

test('request IDs and diagnostic integers/hex reject every final line terminator', () => {
  const codec = new Codec(), digest = new Uint8Array(32), branches = [branch(1, 1, new Map(), [1])];
  for (const suffix of ['\n', '\r', '\u2028', '\u2029']) {
    const invalidId = 'id' + suffix, event = query('id', digest, branches); event.set(2, invalidId);
    assert.throws(() => query(invalidId, digest, branches), LitaError);
    assert.throws(() => codec.encodeEvent(event, 'client'), LitaError);
    assert.throws(() => codec.decodeEvent(codec.encode(event), 'client'), LitaError);
    assert.throws(() => fromHex('f' + suffix), LitaError);
    assert.throws(() => fromTagged(['int', '1' + suffix]), LitaError);
    assert.throws(() => fromTagged(['decimal', -2, '1' + suffix]), LitaError);
  }
});
