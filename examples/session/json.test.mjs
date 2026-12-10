import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { I64, U64, Decimal, Float64, fromTagged, toTagged } from '../../libs/js/src/index.mjs';
import { jsonArtifacts, readableExchange, scalar } from './json.mjs';

const corpus = JSON.parse(await readFile(new URL('../../libs/conformance/v06_cases.json', import.meta.url), 'utf8'));
const exchange = name => readableExchange(name, corpus.examples[name]);

test('diagnostic values retain exact scalar types and never guess numeric map names', () => {
  assert.deepEqual(scalar(new I64(1)), { $type: 'i64', value: '1' });
  assert.deepEqual(scalar(new U64(18446744073709551615n)), { $type: 'u64', value: '18446744073709551615' });
  assert.deepEqual(scalar(new Decimal(-3, 250)), { $type: 'decimal', exponent: -3, coefficient: '250' });
  assert.deepEqual(scalar(new Float64(-0)), { $type: 'float64', bits: '8000000000000000' });
  assert.deepEqual(scalar(9007199254740993n), { $type: 'integer', value: '9007199254740993' });
  assert.deepEqual(scalar(new Map([[6, 'value']])), { $type: 'numericMap', entries: [[6, 'value']] });
});

test('duplex view separates input field IDs from projected output slots', () => {
  const { timeline } = exchange('duplex-update');
  const update = timeline.find(row => row.op === 4);
  assert.equal(update.select.branches[0].method, 'adjust_stock');
  assert.deepEqual(update.select.branches[0].select[2], { slot: 3, fieldId: 6, field: 'available', type: 'decimal' });
  assert.equal(update.ackMode, 'required');
  const input = timeline.find(row => row.op === 34);
  assert.deepEqual(input.data, { ingredient_id: 'cheese', delta: { $type: 'decimal', exponent: -3, coefficient: '250' } });
  assert.equal(input.packetId, 1);
  const balance = timeline.find(row => row.op === 19);
  assert.deepEqual(balance.data, { warehouse_id: 'kitchen-1', ingredient_id: 'cheese',
    available: { $type: 'decimal', exponent: -3, coefficient: '10250' } });
  const end = timeline.find(row => row.op === 35);
  assert.equal(end.lastPacketId, 3);
  assert.equal(Object.hasOwn(end, 'packetId'), false);
  assert(timeline.slice(timeline.indexOf(end) + 1).some(row => row.op === 19));
});

test('readable discovery explains anonymous and disabled policies with explicit grants', () => {
  const anonymousExchange = exchange('anonymous-read'), anonymous = anonymousExchange.timeline;
  const descriptor = anonymousExchange.schema.descriptor;
  assert.equal(descriptor.auth.required, false);
  assert.deepEqual(descriptor.auth.anonymousRoles, ['guest']);
  assert.equal(anonymousExchange.schema.source, 'client-cache');
  assert.equal(anonymous.some(row => row.op === 2 || row.op === 23), false);
  assert(anonymous.filter(row => row.op === 5 || row.op === 28).every(row => !Object.hasOwn(row, 'descriptor')));
  assert.equal(anonymous.some(row => row.op === 3), false);
  assert.deepEqual(descriptor.roles.find(role => role.name === 'admin').grants,
    [{ entityId: 0, entity: '*', modeCodes: [0], modes: ['*'] }]);
  const menu = anonymous.find(row => row.op === 17).data;
  assert.deepEqual(menu, [{ id: 'margherita', name: 'Margherita', price_minor: { $type: 'i64', value: '99000' } }]);
  const silentExchange = exchange('silent-update'), silent = silentExchange.timeline;
  const disabled = silentExchange.schema.descriptor;
  assert.deepEqual(disabled.auth.algorithms, []);
  assert.deepEqual(disabled.auth.anonymousRoles, ['ingest']);
  assert.equal(silent.find(row => row.op === 4).ackMode, 'none');
  assert.equal(silent.find(row => row.op === 17).data, null);
  assert.equal(silent.some(row => [3, 26, 27].includes(row.op)), false);
});

test('cold discovery and header selection are separate from compact application requests', () => {
  const cold = exchange('discovery-read');
  assert.equal(cold.schema.source, 'discovery');
  assert.equal(cold.schema.selection, 'connect');
  assert.deepEqual(cold.timeline.slice(0, 4).map(row => row.op), [2, 23, 5, 28]);
  assert.equal(cold.timeline[1].contractHex, cold.schema.hash);
  assert.notEqual(cold.timeline[0].requestId, cold.timeline[2].requestId);
  const header = exchange('header-read');
  assert.equal(header.schema.source, 'client-cache');
  assert.equal(header.schema.selection, 'transport-headers');
  assert.equal(header.binding.requested, header.schema.hash);
  assert.equal(header.binding.accepted, header.schema.hash);
  assert.equal(header.timeline.some(row => [2, 23, 5, 28].includes(row.op)), false);
  for (const name of Object.keys(corpus.examples)) {
    for (const row of exchange(name).timeline.filter(item => item.op === 1 || item.op === 4)) {
      assert.equal(Object.hasOwn(row.select, 'contractHex'), false, `${name} repeats its schema hash`);
    }
  }
});

test('JWT view preserves roles while unary results recover enums and selected field names', () => {
  const artifacts = jsonArtifacts('unary-update', corpus.examples['unary-update']);
  const auth = JSON.parse(artifacts.get('auth.json'));
  assert.equal(auth.fixtureOnly, true);
  assert.equal(auth.clock, 2000000000);
  assert.deepEqual(auth.tokens[0].header, { alg: 'HS256', kid: 'hmac-fixture', typ: 'lita+jwt' });
  assert.deepEqual(auth.tokens[0].claims.roles, ['operator']);
  assert.equal(auth.tokens[0].claims.exp, 2000003600);
  const { timeline } = JSON.parse(artifacts.get('exchange.json'));
  const request = timeline.find(row => row.op === 4), result = timeline.find(row => row.op === 17);
  assert.deepEqual(request.data, { id: 'order-105', status: { $type: 'enum', name: 'OrderStatus', code: 3, member: 'ready' } });
  assert.deepEqual(result.data, { id: 'event-1', kind: 'status_changed', status: request.data.status });
  assert.equal(timeline.find(row => row.op === 26).packetId, 0);
});

test('read stream view keeps its declaration and exact U64 items', () => {
  const { timeline } = exchange('stream-read');
  assert.deepEqual(timeline.find(row => row.op === 17).data, { $type: 'stream', streamId: 9, mode: 'finite', order: 'source' });
  const items = timeline.filter(row => row.op === 19);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(row => row.itemSeq), [0, 1]);
  assert.deepEqual(items.map(row => row.data.at_ms), [
    { $type: 'u64', value: '2000000000000' }, { $type: 'u64', value: '2000000001000' },
  ]);
  assert.deepEqual(items.map(row => row.data.status.member), ['accepted', 'preparing']);
});

test('both union variants retain stable IDs and the selected model projection', () => {
  const order = exchange('union-read').timeline.find(row => row.op === 17).data;
  const payment = exchange('union-payment-read').timeline.find(row => row.op === 17).data;
  assert.deepEqual(order, { $type: 'union', name: 'OrderLookup', variantId: 1, variant: 'order',
    value: { id: 'order-105', status: { $type: 'enum', name: 'OrderStatus', code: 2, member: 'preparing' } } });
  assert.deepEqual(payment, { $type: 'union', name: 'OrderLookup', variantId: 2, variant: 'payment',
    value: { id: 'payment-105', status: { $type: 'enum', name: 'PaymentStatus', code: 2, member: 'paid' } } });
  const selected = exchange('union-payment-read').timeline.find(row => row.op === 1).select.branches[0].select;
  assert.deepEqual(selected.map(item => item.variantId), [1, 2]);
  assert(selected.every(item => !Object.hasOwn(item, 'slot')));
});

test('all NDJSON exports preserve event count, ordering and exact diagnostic values', () => {
  for (const [name, fixture] of Object.entries(corpus.examples)) {
    const files = jsonArtifacts(name, fixture), view = JSON.parse(files.get('exchange.json'));
    assert.equal(view.representation, 'diagnostic-not-wire');
    for (const direction of ['client', 'server']) {
      const content = files.get(`${direction}.ndjson`);
      assert(content.endsWith('\n'));
      const rows = content.slice(0, -1).split('\n').map(line => JSON.parse(line));
      assert.deepEqual(rows, fixture.steps.filter(item => item.direction === direction).map(item => item.event));
      assert.deepEqual(rows.map(row => toTagged(fromTagged(row))), rows);
    }
    const readable = files.get('exchange.ndjson');
    assert(readable.endsWith('\n'));
    assert.deepEqual(readable.slice(0, -1).split('\n').map(line => JSON.parse(line)), view.timeline);
    assert.equal(view.timeline.length, fixture.steps.length);
  }
});
