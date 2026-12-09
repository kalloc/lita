import { Codec, StreamRef, I64, U64, BigInteger, Decimal, Float64, Operation, FrameDecoder, encodeFrames, field, branch, query, sourceQuery, fromHex, toHex, toTagged } from '../src/index.mjs';

export function runSmoke() {
  let assertions = 0;
  const check = (condition, name) => { assertions++; if (!condition) throw new Error(name); };
  const same = (left, right, name) => check(JSON.stringify(toTagged(left)) === JSON.stringify(toTagged(right)), name);
  const fails = (invoke, name) => { let failed = false; try { invoke(); } catch { failed = true; } check(failed, name); };
  const codec = new Codec(), digest = new Uint8Array(32).fill(17);
  const values = [null, true, false, 0, 127, 128, -33, 65536, 4294967296, Number.MAX_SAFE_INTEGER,
    -9223372036854775808n, 18446744073709551615n, '\u041f\u0440\u0438\u0432\u0435\u0442 🍕', '\ufeff' + 'x'.repeat(200),
    new Float64(1), new Float64(-0), new Float64(1.25), new Float64(Number.MAX_VALUE),
    new I64(1n), new I64(-9223372036854775808n), new U64(18446744073709551615n),
    new BigInteger(0n), new BigInteger(1n << 100n), new Decimal(-2, -12345n), new StreamRef(7, 1, 0),
    Uint8Array.of(0, 255), new Map([[100, [new Float64(-0), '\ufeff' + '\u0430'.repeat(500)]], [1, null]])];
  for (const value of values) same(codec.decode(codec.encode(value)), value, 'value roundtrip');
  same(new StreamRef(7), new StreamRef(7, 0, 0), 'StreamRef defaults to finite source order');
  same(codec.decode(codec.encode(new StreamRef(7))), new StreamRef(7, 0, 0), 'default StreamRef wire value');
  check(toHex(codec.encode(4294967296)) === 'cf0000000100000000', 'native integer retains integer kind');
  check(toHex(codec.encode(new Float64(1))) === 'cb3ff0000000000000', 'integer-valued float retained');
  for (const bytes of ['820101cc0102', '81a13101', '810001', '81cb3ff000000000000001', 'a1ff', 'ca3f800000', 'cb7ff0000000000000', 'd4ff00', 'd40201', 'c702020000', '0102', 'ddffffffff', 'df7fffffff']) fails(() => codec.decode(fromHex(bytes)), 'malformed message rejected: ' + bytes);
  for (const value of [undefined, {}, new Date(), NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '\ud800', new Map([[0, 1]]), new Map([['1', 1]])]) fails(() => codec.encode(value), 'unsupported JS value');
  const cycle = []; cycle.push(cycle); fails(() => codec.encode(cycle), 'cycle rejected');
  let deep = 1; for (let i = 0; i < 65; i++) deep = [deep]; fails(() => codec.encode(deep), 'depth rejected');
  const leaf = Uint8Array.of(1, 2, 3), held = codec.encode(new Map([[1, leaf]])); leaf.fill(9); codec.encode('reuse');
  same(codec.decode(held), new Map([[1, Uint8Array.of(1, 2, 3)]]), 'encode owns result');
  const input = codec.encode(Uint8Array.of(4, 5)), decoded = codec.decode(input); input.fill(0); codec.encode('next'); same(decoded, Uint8Array.of(4, 5), 'decode owns binary leaves');
  const q = query('req-js', digest, [branch(1, 1, new Map([[1, 'order-1']]), [field(1), field(100, [field(2)])]), branch(1, 6, new Map([[1, 'chat-1']]), [field(4, [field(3)])])]);
  same(codec.decodeEvent(codec.encodeEvent(q, 'client'), 'client'), q, 'query roundtrip');
  fails(() => codec.encodeEvent(q, 'server'), 'wrong direction');
  const legacy = sourceQuery('legacy', 'request Q { x = Pizza.order(id: "1") { id }; }');
  same(new Codec({ profile: '0.4' }).decodeEvent(new Codec({ profile: '0.4' }).encodeEvent(legacy)), legacy, 'explicit source profile');
  fails(() => codec.encodeEvent(legacy), 'profile not guessed');
  const event = (op, seq, pairs = []) => new Map([[1, op], [2, 'req-js'], [3, seq], ...pairs]);
  const streamEvents = [event(16, 0, [[6, [1, 2]], [7, 0]]), event(17, 1, [[8, 2], [9, new StreamRef(10, 1, 0)]]),
    event(19, 2, [[11, 10], [12, 0], [9, new Map([[1, 'hello'], [2, new StreamRef(20, 0, 1)]])]]),
    event(20, 3, [[11, 10], [14, 0]]), event(17, 4, [[8, 1], [9, new Map([[1, 'order ready']])]])];
  const tracker = new Operation({ expectedContract: digest }); tracker.accept('client', q);
  for (const e of streamEvents) tracker.accept('server', e);
  check(JSON.stringify(tracker.activeDescendants(10)) === '[20]', 'closed parent retains active child');
  tracker.accept('client', event(33, 1, [[17, 1], [11, 10]]));
  check(JSON.stringify(tracker.activeDescendants(10)) === '[20]', 'cancel does not fabricate terminal');
  const cancelled = event(20, 5, [[11, 20], [14, 2], [10, new Map([[1, 'CANCELLED'], [2, 'subscription cancelled']])]]);
  tracker.accept('server', cancelled);
  const complete = event(21, 6, [[14, 3], [15, 0], [16, tracker.summary()]]);
  tracker.accept('server', complete); check(tracker.finish() === 'complete', 'partial complete after stream cancel');
  fails(() => tracker.accept('server', complete), 'terminal event ends operation');
  const frames = encodeFrames([q, ...streamEvents, cancelled, complete]);
  const fragmented = new FrameDecoder(), found = [];
  for (const byte of frames) found.push(...fragmented.feed(Uint8Array.of(byte)));
  fragmented.finish(); check(found.length === 8, 'one-byte framing');
  check(toHex(frames.subarray(0, 8)) === '4c49544100050100', 'explicit profile prefix');
  const together = new FrameDecoder(); check(together.feed(frames).length === 8, 'multiple frames in one chunk'); together.finish();
  fails(() => together.feed(new Uint8Array()), 'feed after finish');
  const truncated = new FrameDecoder(); truncated.feed(frames.subarray(0, frames.length - 1)); fails(() => truncated.finish(), 'incomplete frame');
  const badLength = new FrameDecoder(); fails(() => badLength.feed(fromHex('4c49544100050100ffffffff')), 'reject length before allocation'); fails(() => badLength.feed(frames), 'decoder poisoned after failure');
  const incomplete = new Operation(); incomplete.accept('client', q); incomplete.accept('server', streamEvents[0]); fails(() => incomplete.finish(), 'EOF without complete');
  return { passed: true, assertions, specialTypes: true, duplicateKeys: true, ownedBuffers: true, framing: true, lifecycle: true };
}
