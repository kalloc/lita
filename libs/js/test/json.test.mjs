import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runV06Smoke } from './v06-smoke.mjs';
import {
  Codec, Decimal, Descriptor, Float64, I64, JSONLineDecoder, JSONSession, StreamRef, U64,
  connect, connected, discover, discovered, fromHex, fromTagged, sessionQuery, toTagged,
} from '../src/index.mjs';

const corpus = JSON.parse(await readFile(new URL('../../conformance/v06_cases.json', import.meta.url), 'utf8'));
const jsonCorpus = JSON.parse(await readFile(new URL('../../conformance/json_cases.json', import.meta.url), 'utf8'));
const utf8 = new TextEncoder(), text = bytes => new TextDecoder().decode(bytes);
const m = entries => new Map(entries), event = (op, id, seq, entries = []) => m([[1, op], [2, id], [3, seq], ...entries]);
const options = (fixture, side = 'server') => ({ side, now: () => fixture.now,
  ...(side === 'server' || fixture.client_cached ? { descriptor: fromTagged(fixture.descriptor) } : {}),
  keys: fixture.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
async function binding(session, fixture) {
  if (fixture.binding) await session.bindContract(fixture.binding.control_id, fromHex(fixture.binding.requested), fromHex(fixture.binding.accepted));
}
const declaration = (id, name, fields) => m([[1, id], [2, name], [3, fields]]);
const field = (id, name, type) => m([[1, id], [2, name], [3, type]]);
const rawSchema = m([[1, 1], [2, [declaration(1, 'Value', [
  field(1, 'label', 'string'), field(2, 'real', 'f64'), field(3, 'signed', 'i64'), field(4, 'unsigned', 'u64'),
  field(5, 'amount', 'decimal'), field(6, 'bytes', 'bytes'), field(7, 'state', 'State'), field(8, 'child', 'Child?'),
  field(9, 'many', 'list<Child>'), field(10, 'branch', 'Choice'), field(11, 'events', 'stream<Child,finite>'),
]), declaration(2, 'Child', [field(1, 'id', 'string'), field(2, 'seq', 'u64')])]],
  [3, [declaration(1, 'API', [m([[1, 1], [2, 'read'], [3, 1], [4, 1], [5, []], [6, 'Value']])])]],
  [4, [m([[1, 'anonymous'], [2, [m([[1, 0], [2, [0]]])]]])]],
  [5, m([[1, false], [2, ''], [3, ''], [4, []], [5, ['anonymous']], [6, 'lita+jwt']])],
  [6, [declaration(1, 'Choice', [field(1, 'child', 'Child'), field(2, 'text', 'string')])]],
  [7, [declaration(1, 'State', [m([[1, 1], [2, 'ready']]), m([[1, 2], [2, 'done']])])]]]);
const schema = new Descriptor(rawSchema), hash = await schema.fingerprint();
async function fresh() { const session = new JSONSession({ descriptor: schema, now: () => 0 }); await session.bindContract('control', hash, hash); return session; }
const request = select => ({ op: 1, requestId: 'read', seq: 0, select: { format: 1, branches: [{ api: 'API', method: 'read', args: {}, select }] } });
async function selected(select) {
  const session = await fresh(), native = await session.decodeEvent('client', JSON.stringify(request(select)));
  await session.encodeEvent('server', event(16, 'read', 0, [[6, [1]], [7, 0]])); return { session, native };
}
const result = data => JSON.stringify({ op: 17, requestId: 'read', seq: 1, branchId: 1, data });

test('all independent named JSON vectors pass with semantic number and map comparisons', async () => {
  const result = await runV06Smoke(jsonCorpus); assert.equal(result.assertions, jsonCorpus.commands.length); assert(result.namedJSON);
});

test('all ten complete sessions use actual named documents through independent endpoint plans', async () => {
  for (const [name, fixture] of Object.entries(corpus.examples)) {
    const source = new JSONSession(options(fixture)), receiver = new JSONSession(options(fixture, 'client'));
    const reply = new JSONSession(options(fixture));
    await binding(source, fixture); await binding(receiver, fixture); await binding(reply, fixture);
    for (const step of fixture.steps) {
      const bytes = await source.encodeEvent(step.direction, fromTagged(step.event));
      const document = JSON.parse(text(bytes)), decoded = await receiver.decodeEvent(step.direction, bytes);
      assert.equal(document.op, fromTagged(step.event).get(1), name);
      assert.equal(Array.isArray(document), false); assert.equal(Object.hasOwn(document, '1'), false);
      if (step.direction === 'client') await reply.decodeEvent('client', bytes);
      else assert.deepEqual(JSON.parse(text(await reply.encodeEvent('server', decoded))), document, name);
    }
    for (const session of [source, receiver, reply]) assert.equal(await session.finish(), 'ready', name);
  }
});

test('aliases use Unicode scalar ordering, keep repeated fields and treat __proto__ as data', async () => {
  const projection = JSON.parse('{"𐀀":{"field":"label"},"\ue000":{"field":"label"},"z":{"field":"label"},"__proto__":{"field":"label"},"a":{"field":"label"}}');
  const { session, native } = await selected(projection);
  assert.deepEqual(native.get(4).get(3)[0].get(4), [1, 1, 1, 1, 1]);
  const decoded = await session.decodeEvent('server', '{"op":17,"requestId":"read","seq":1,"branchId":1,"data":{"𐀀":"astral","z":"zee","a":"aye","__proto__":"ordinary","\ue000":"bmp"}}');
  assert.deepEqual([...decoded.get(9).values()], ['ordinary', 'aye', 'zee', 'bmp', 'astral']);
  assert.equal({}.ordinary, undefined);

  const { session: writer } = await selected(projection);
  const json = JSON.parse(text(await writer.encodeEvent('server', event(17, 'read', 1, [[8, 1], [9, decoded.get(9)]]))));
  assert.equal(json.data.__proto__, 'ordinary'); assert.equal(json.data['𐀀'], 'astral');
});

test('native request order determines its local slots and duplicate native names fail', async () => {
  const session = await fresh(), query = sessionQuery('read', [m([[1, 1], [2, 1], [3, m([])], [4, [7, 1, 3]]])]);
  const document = JSON.parse(text(await session.encodeEvent('client', query)));
  assert.deepEqual(document.select.branches[0].select, { state: true, label: true, signed: true });
  await session.encodeEvent('server', event(16, 'read', 0, [[6, [1]], [7, 0]]));
  const result = JSON.parse(text(await session.encodeEvent('server', event(17, 'read', 1, [[8, 1], [9, m([[1, 2], [2, 'item'], [3, new I64(7)]])]]))));
  assert.deepEqual(result.data, { state: 'done', label: 'item', signed: '7' });
  const duplicate = await fresh(); query.get(4).get(3)[0].set(4, [1, 1]);
  await assert.rejects(duplicate.encodeEvent('client', query), /alias/); assert.equal(duplicate.state, 'failed');
});

test('exact scalars decode by declared type; f64 preserves a negative zero lexeme', async () => {
  const { session } = await selected({ real: true, signed: true, unsigned: true, amount: true, bytes: true, state: true });
  const native = await session.decodeEvent('server', '{"op":17,"requestId":"read","seq":1,"branchId":1,"data":{"real":-0,"signed":"-9223372036854775808","unsigned":"18446744073709551615","amount":{"exponent":-3,"coefficient":"250"},"bytes":"AAH/","state":"ready"}}');
  const data = native.get(9);
  assert.deepEqual(data.get(1), new Decimal(-3, 250)); assert.deepEqual([...data.get(2)], [0, 1, 255]);
  assert(Object.is(data.get(3).value, -0)); assert.equal(data.get(4).value, -(1n << 63n));
  assert.equal(data.get(5), 1); assert.equal(data.get(6).value, (1n << 64n) - 1n);
  const { session: writer } = await selected({ real: true, signed: true, unsigned: true, amount: true, bytes: true, state: true });
  assert.match(text(await writer.encodeEvent('server', event(17, 'read', 1, [[8, 1], [9, data]]))), /"real":-0(?:,|})/);
  const { session: fractional } = await selected({ real: true });
  assert.equal((await fractional.decodeEvent('server', result({ real: 1.25e-3 }))).get(9).get(1).value, 0.00125);
});

test('nullable, list, nested union and stream plans keep their own aliases', async () => {
  const projection = { child: { select: { name: { field: 'id' } } }, many: { select: { counter: { field: 'seq' } } },
    branch: { select: { child: { select: { name: { field: 'id' } } }, text: true } }, events: { select: { name: { field: 'id' } } } };
  const { session } = await selected(projection);
  const root = await session.decodeEvent('server', result({ child: null, many: [{ counter: '1' }], branch: { variant: 'child', value: { name: 'child-1' } }, events: { streamId: 7, mode: 'finite', order: 'source' } }));
  assert.equal(root.get(9).get(1).get(1), 1); assert.equal(root.get(9).get(1).get(2).get(1), 'child-1');
  assert.equal(root.get(9).get(2), null); assert(root.get(9).get(3) instanceof StreamRef); assert(root.get(9).get(4)[0].get(1) instanceof U64);
  const item = await session.decodeEvent('server', '{"op":19,"requestId":"read","seq":2,"streamId":7,"itemSeq":0,"data":{"name":"event-1"}}');
  assert.equal(item.get(9).get(1), 'event-1');
});

test('typed scalar and projection errors are terminal', async () => {
  const cases = [
    ['signed', '1'], ['signed', '"01"'], ['signed', '"-0"'], ['signed', '"1\\n"'], ['unsigned', '"-1"'], ['unsigned', '"18446744073709551616"'],
    ['real', '"1.5"'], ['real', '1e9999'], ['amount', '{"exponent":-3.0,"coefficient":"250"}'],
    ['amount', '{"exponent":-3,"coefficient":"+250"}'], ['amount', '{"exponent":-3,"coefficient":"250\\r"}'], ['bytes', '"AB=="'], ['bytes', '"AA"'], ['state', '1'],
    ['child', '{}'],
  ];
  for (const [field, value] of cases) {
    const { session } = await selected({ [field]: field === 'child' ? { select: { id: true } } : true });
    await assert.rejects(session.decodeEvent('server', `{"op":17,"requestId":"read","seq":1,"branchId":1,"data":{"${field}":${value}}}`));
    assert.equal(session.state, 'failed'); await assert.rejects(session.finish());
  }
  const { session } = await selected({ branch: { select: { text: true } } });
  await assert.rejects(session.decodeEvent('server', result({ branch: { variant: 'child', value: { id: 'hidden' } } })), /not selected/);
});

test('strict document parser rejects malformed Unicode, duplicate escaped keys, number lexemes and unknown members', async () => {
  const valid = '{"op":2,"requestId":"schema","seq":0}', bad = [
    valid.replace('"op":2', '"op":2.0'), valid.replace('"op":2', '"op":2e0'), valid.replace('"seq":0', '"seq":-0'),
    valid.replace('"seq":0', '"seq":9007199254740993'), valid.replace('"seq":0', '"seq":0,"\\u0073eq":0'),
    valid.replace('"seq":0', '"seq":0,"1":2'), valid + valid, '\ufeff' + valid,
    valid.replace('schema', '\\ud800'), valid.replace('schema', '\ud800'), valid.replace('"seq":0', '"seq":01'),
    valid.replace('"seq":0', '"seq":NaN'), new Uint8Array([0x7b, 0xc0, 0xaf, 0x7d]),
  ];
  for (const document of bad) {
    const session = new JSONSession({ side: 'client' });
    await assert.rejects(session.decodeEvent('client', document)); assert.equal(session.state, 'failed');
    await assert.rejects(session.decodeEvent('client', valid)); await assert.rejects(session.finish());
  }
  const session = new JSONSession({ side: 'client' });
  await assert.rejects(session.decodeEvent('client', ' '.repeat(8 * 1024 * 1024 + 1)), /8 MiB/);
});

test('unknown DTO members, missing fields, union aliases and nonempty metadata never fall back to numeric keys', async () => {
  for (const data of [{}, { label: 'ok', '1': 'extra' }, { label: 'ok', extra: 1 }]) {
    const { session } = await selected({ label: true }); await assert.rejects(session.decodeEvent('server', result(data)));
  }
  const union = await fresh(); await assert.rejects(union.decodeEvent('client', JSON.stringify(request({ branch: { select: { renamed: { field: 'text' } } } }))), /aliased/);
  const named = new JSONSession({ side: 'client' }); await assert.rejects(named.decodeEvent('client', '{"op":2,"requestId":"schema","seq":0,"meta":{"anything":1}}'));
  const numeric = new JSONSession({ side: 'client' }), discovery = discover('schema'); discovery.set(255, m([[1, 'value']]));
  await assert.rejects(numeric.encodeEvent('client', discovery), /metadata/);
  const empty = new JSONSession({ side: 'client' }); await empty.decodeEvent('client', '{"op":2,"requestId":"schema","seq":0,"meta":{}}');
});

test('discovery uses predefined named records and preserves the native descriptor fingerprint', async () => {
  const server = new JSONSession({ descriptor: schema }), client = new JSONSession({ side: 'client' });
  const request = await server.encodeEvent('client', discover('schema')); await client.decodeEvent('client', request);
  const bytes = await server.encodeEvent('server', await discovered('schema', schema));
  const document = JSON.parse(text(bytes)); assert.equal(document.descriptor.auth.required, false);
  assert.deepEqual(document.descriptor.roles[0].grants[0], { entity: 0, modes: ['*'] });
  const native = await client.decodeEvent('server', bytes);
  assert.deepEqual(await new Descriptor(native.get(19)).fingerprint(), hash); assert.deepEqual(client.roles, []);
  assert.equal(await client.finish(), 'new'); assert.equal(await server.finish(), 'new');
});

test('public descriptor snapshots cannot alter the pinned JSON name or alias mapping', async () => {
  const session = await fresh(), snapshot = session.descriptor;
  snapshot.parseType('Value').definition.members.get(1).name = 'unexpected_name';
  const query = sessionQuery('read', [m([[1, 1], [2, 1], [3, m([])], [4, [1]]])]);
  const document = JSON.parse(text(await session.encodeEvent('client', query)));
  assert.deepEqual(document.select.branches[0].select, { label: true }); assert.deepEqual(session.contract, hash);
  const receiver = await fresh(); receiver.descriptor.parseType('Value').definition.members.get(1).name = 'changed';
  const native = await receiver.decodeEvent('client', JSON.stringify(request({ alias: { field: 'label' } })));
  assert.deepEqual(native.get(4).get(3)[0].get(4), [1]); assert.equal(receiver.descriptor.parseType('Value').definition.members.get(1).name, 'label');
});

test('canonical hash, integer, decimal and base64 strings reject trailing line terminators', async () => {
  const hex = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
  for (const suffix of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
    const session = new JSONSession({ descriptor: schema });
    await assert.rejects(session.decodeEvent('client', JSON.stringify({ op: 5, requestId: 'control', seq: 0, contract: hex + suffix })), /64 lowercase/);
    for (const [field, value] of [['signed', '1' + suffix], ['unsigned', '1' + suffix],
      ['amount', { exponent: -3, coefficient: '250' + suffix }], ['bytes', 'AA==' + suffix]]) {
      const { session: scalarSession } = await selected({ [field]: true });
      await assert.rejects(scalarSession.decodeEvent('server', result({ [field]: value })));
      assert.equal(scalarSession.state, 'failed');
    }
  }
});

test('async calls own input events, bytes and header hashes and honor the finish barrier', async () => {
  const fixture = corpus.examples['anonymous-read'], encoder = new JSONSession(options(fixture));
  const wire = [];
  for (const step of fixture.steps) wire.push(await encoder.encodeEvent(step.direction, fromTagged(step.event)));
  const receiver = new JSONSession(options(fixture, 'client'));
  const queued = wire.map((bytes, index) => { const pending = receiver.decodeEvent(fixture.steps[index].direction, bytes); bytes.fill(0); return pending; });
  const end = receiver.finish(); await Promise.all(queued); assert.equal(await end, 'ready');
  await assert.rejects(receiver.bindContract('later', hash, hash), /finished/); await assert.rejects(receiver.finish());
  const session = new JSONSession({ descriptor: schema }), first = Uint8Array.from(hash), second = Uint8Array.from(hash);
  const bound = session.bindContract('control', first, second); first.fill(0); second.fill(0); await bound;
  const closed = session.finish(), after = session.encodeEvent('client', discover('after'));
  assert.equal(await closed, 'ready'); await assert.rejects(after, /finished/);
  const snapshots = new JSONSession({ descriptor: schema }), request = connect('control', hash), response = connected('control', hash);
  const firstCall = snapshots.encodeEvent('client', request), secondCall = snapshots.encodeEvent('server', response);
  request.clear(); response.clear(); await Promise.all([firstCall, secondCall]); assert.equal(await snapshots.finish(), 'ready');
});

test('NDJSON accepts arbitrary byte splits and multiple lines, owns chunks and queues before session finish', async () => {
  const server = new JSONSession({ descriptor: schema }), receiver = new JSONSession({ side: 'client' });
  const request = await server.encodeLine('client', discover('schema')); const response = await server.encodeLine('server', await discovered('schema', schema));
  const clientLines = new JSONLineDecoder(receiver, 'client'), serverLines = new JSONLineDecoder(receiver, 'server');
  const accepted = [];
  for (const byte of request) accepted.push(...await clientLines.feed(Uint8Array.of(byte)));
  for (const byte of response) accepted.push(...await serverLines.feed(Uint8Array.of(byte)));
  assert.equal(accepted.length, 2); await clientLines.finish(); await serverLines.finish(); assert.equal(await receiver.finish(), 'new');
  const session = await fresh(), lines = new JSONLineDecoder(session, 'client');
  const bytes = utf8.encode('{"op":2,"requestId":"schema","seq":0}\n');
  const pending = lines.feed(bytes); bytes.fill(0); assert.equal((await pending)[0].get(1), 2);
  await session.encodeEvent('server', await discovered('schema', schema));
  const framing = lines.finish(), finished = session.finish(); await framing; assert.equal(await finished, 'ready');
});

test('NDJSON preserves a split UTF-8 code point and processes multiple records before queued EOF', async () => {
  const source = await fresh(), receiver = await fresh(), lines = new JSONLineDecoder(receiver, 'server');
  const query = sessionQuery('read', [m([[1, 1], [2, 1], [3, m([])], [4, [1]]])]);
  await receiver.decodeEvent('client', await source.encodeEvent('client', query));
  const records = [await source.encodeLine('server', event(16, 'read', 0, [[6, [1]], [7, 0]])),
    await source.encodeLine('server', event(17, 'read', 1, [[8, 1], [9, m([[1, 'Сыр 🧀']])]])),
    await source.encodeLine('server', event(21, 'read', 2, [[14, 0], [15, 0], [16, m([[1, m([[1, 1], [2, 1], [3, 0], [4, 0]])], [2, m([[1, 0], [2, 0], [3, 0], [4, 0]])]])]]))];
  const all = new Uint8Array(records.reduce((length, record) => length + record.length, 0));
  let offset = 0; for (const record of records) { all.set(record, offset); offset += record.length; }
  const split = all.findIndex(byte => byte === 0xd0) + 1;
  assert.equal((await lines.feed(all.subarray(0, split))).length, 1);
  const tail = all.slice(split), pending = lines.feed(tail); tail.fill(0);
  const framing = lines.finish(), finished = receiver.finish(), events = await pending;
  assert.equal(events.length, 2); assert.equal(events[0].get(9).get(1), 'Сыр 🧀');
  await framing; assert.equal(await finished, 'ready'); await source.finish();
});

test('NDJSON framing errors poison the codec and cannot be repaired at EOF', async () => {
  const good = '{"op":2,"requestId":"schema","seq":0}';
  for (const bytes of [utf8.encode('\n'), utf8.encode(' \t\n'), utf8.encode(good + '\r\n'), utf8.encode('{broken}\n')]) {
    const session = new JSONSession({ side: 'client' }), lines = new JSONLineDecoder(session, 'client');
    await assert.rejects(lines.feed(bytes)); assert.equal(session.state, 'failed');
    await assert.rejects(lines.feed(utf8.encode(good + '\n'))); await assert.rejects(lines.finish()); await assert.rejects(session.finish());
  }
  const session = new JSONSession({ side: 'client' }), lines = new JSONLineDecoder(session, 'client');
  assert.deepEqual(await lines.feed(utf8.encode(good)), []); await assert.rejects(lines.finish(), /final LF/); await assert.rejects(session.finish());
});

test('one-byte NDJSON fragmentation grows a bounded buffer instead of retaining one object per byte', async () => {
  const session = new JSONSession({ side: 'client' }), lines = new JSONLineDecoder(session, 'client');
  const NativeBytes = globalThis.Uint8Array, allocations = [], prefixLength = 20000;
  // Observe only backing stores larger than an input chunk. The parser is not
  // entered until after restoring the native constructor at the final line.
  globalThis.Uint8Array = class extends NativeBytes {
    constructor(...args) { super(...args); if (typeof args[0] === 'number' && this.length > 1) allocations.push(this.length); }
  };
  try {
    const space = Uint8Array.of(32);
    for (let index = 0; index < prefixLength; index++) assert.deepEqual(await lines.feed(space), []);
    assert(allocations.length > 0 && allocations.length < 20);
    assert(allocations.reduce((sum, size) => sum + size, 0) <= prefixLength * 4);
  } finally { globalThis.Uint8Array = NativeBytes; }
  const restored = await lines.feed(utf8.encode('{"op":2,"requestId":"schema","seq":0}\n'));
  assert.equal(restored.length, 1); assert.equal(restored[0].get(1), 2);
});
