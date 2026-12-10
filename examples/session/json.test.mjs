import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { jsonArtifacts, readableExchange } from './json.mjs';

const corpus = JSON.parse(await readFile(new URL('../../libs/conformance/v06_cases.json', import.meta.url), 'utf8'));
const exchange = name => readableExchange(name, corpus.examples[name]);
const messages = view => view.timeline.map(row => row.message);

test('duplex JSON uses named selections, input DTOs and output DTOs', async () => {
  const timeline = messages(await exchange('duplex-update')), update = timeline.find(row => row.op === 4);
  assert.equal(update.select.branches[0].method, 'adjust_stock');
  assert.deepEqual(update.select.branches[0].args, { kitchen_id: 'kitchen-1' });
  assert.deepEqual(update.select.branches[0].select, { warehouse_id: true, ingredient_id: true, available: true });
  assert.equal(update.ackMode, 'required');
  const input = timeline.find(row => row.op === 34);
  assert.deepEqual(input.data, { ingredient_id: 'cheese', delta: { exponent: -3, coefficient: '250' } });
  assert.equal(input.packetId, 1);
  assert.deepEqual(timeline.find(row => row.op === 19).data, { warehouse_id: 'kitchen-1', ingredient_id: 'cheese',
    available: { exponent: -3, coefficient: '10250' } });
  const end = timeline.find(row => row.op === 35);
  assert.equal(end.lastPacketId, 3); assert.equal(Object.hasOwn(end, 'packetId'), false);
  assert(timeline.slice(timeline.indexOf(end) + 1).some(row => row.op === 19));
});

test('anonymous and disabled auth policies retain explicit wildcard grants', async () => {
  const view = await exchange('anonymous-read'), timeline = messages(view), descriptor = view.schema.descriptor;
  assert.equal(descriptor.auth.required, false); assert.deepEqual(descriptor.auth.anonymousRoles, ['guest']);
  assert.equal(view.schema.source, 'client-cache'); assert.equal(timeline.some(row => [2, 23, 3].includes(row.op)), false);
  assert(timeline.filter(row => row.op === 5 || row.op === 28).every(row => !Object.hasOwn(row, 'descriptor')));
  assert.deepEqual(descriptor.roles.find(role => role.name === 'admin').grants.map(grant => ({ ...grant })), [{ entity: 0, modes: ['*'] }]);
  assert.deepEqual(timeline.find(row => row.op === 17).data, [{ id: 'margherita', name: 'Margherita', price_minor: '99000' }]);
  const silent = await exchange('silent-update'), disabled = silent.schema.descriptor;
  assert.deepEqual(disabled.auth.algorithms, []); assert.deepEqual(disabled.auth.anonymousRoles, ['ingest']);
  const silentMessages = messages(silent); assert.equal(silentMessages.find(row => row.op === 4).ackMode, 'none');
  assert.equal(silentMessages.find(row => row.op === 17).data, null);
  assert.equal(silentMessages.some(row => [3, 26, 27].includes(row.op)), false);
});

test('current and versioned discovery remain separate from cached/header binding', async () => {
  const cold = await exchange('discovery-read'), current = messages(cold);
  assert.equal(cold.schema.source, 'discovery'); assert.deepEqual(current.slice(0, 4).map(row => row.op), [2, 23, 5, 28]);
  assert.equal(Object.hasOwn(current[0], 'contract'), false); assert.equal(current[1].contract, cold.schema.hash);
  assert.notEqual(current[0].requestId, current[2].requestId);
  const version = await exchange('discovery-by-hash'); assert.equal(version.timeline[0].message.contract, version.schema.hash);
  const header = await exchange('header-read'); assert.equal(header.schema.selection, 'transport-headers');
  assert.equal(header.binding.requested, header.schema.hash); assert.equal(header.binding.accepted, header.schema.hash);
  assert.equal(messages(header).some(row => [2, 23, 5, 28].includes(row.op)), false);
  for (const name of Object.keys(corpus.examples)) for (const row of messages(await exchange(name)).filter(row => row.op === 1 || row.op === 4)) {
    assert.equal(Object.hasOwn(row.select, 'contract'), false, `${name} repeats its schema hash`);
  }
});

test('JWT inspection and unary updates use enum names without diagnostic tags', async () => {
  const files = await jsonArtifacts('unary-update', corpus.examples['unary-update']);
  const auth = JSON.parse(files.get('auth.json')); assert.equal(auth.fixtureOnly, true); assert.equal(auth.clock, 2000000000);
  assert.deepEqual(auth.tokens[0].header, { alg: 'HS256', kid: 'hmac-fixture', typ: 'lita+jwt' });
  assert.deepEqual(auth.tokens[0].claims.roles, ['operator']); assert.equal(auth.tokens[0].claims.exp, 2000003600);
  const timeline = messages(JSON.parse(files.get('exchange.json')));
  assert.deepEqual(timeline.find(row => row.op === 4).data, { id: 'order-105', status: 'ready' });
  assert.deepEqual(timeline.find(row => row.op === 17).data, { id: 'event-1', kind: 'status_changed', status: 'ready' });
  assert.equal(timeline.find(row => row.op === 26).packetId, 0);
});

test('read stream items retain exact u64 strings and declared stream references', async () => {
  const timeline = messages(await exchange('stream-read'));
  assert.deepEqual(timeline.find(row => row.op === 17).data, { streamId: 9, mode: 'finite', order: 'source' });
  const items = timeline.filter(row => row.op === 19);
  assert.deepEqual(items.map(row => row.itemSeq), [0, 1]);
  assert.deepEqual(items.map(row => row.data.at_ms), ['2000000000000', '2000000001000']);
  assert.deepEqual(items.map(row => row.data.status), ['accepted', 'preparing']);
});

test('unions use variant names and nested named selection dictionaries', async () => {
  const order = messages(await exchange('union-read')).find(row => row.op === 17).data;
  const paymentView = await exchange('union-payment-read'), payment = messages(paymentView).find(row => row.op === 17).data;
  assert.deepEqual(order, { variant: 'order', value: { id: 'order-105', status: 'preparing' } });
  assert.deepEqual(payment, { variant: 'payment', value: { id: 'payment-105', status: 'paid' } });
  assert.deepEqual(messages(paymentView).find(row => row.op === 1).select.branches[0].select,
    { order: { select: { id: true, status: true } }, payment: { select: { id: true, status: true } } });
});

test('all channel exports are actual JSON documents in the same chronological exchange', async () => {
  for (const [name, fixture] of Object.entries(corpus.examples)) {
    const files = await jsonArtifacts(name, fixture), view = JSON.parse(files.get('exchange.json'));
    assert.equal(view.representation, 'named-json');
    for (const direction of ['client', 'server']) {
      const content = files.get(`${direction}.ndjson`); assert(content.endsWith('\n'));
      const rows = content.slice(0, -1).split('\n').map(line => JSON.parse(line));
      assert.deepEqual(rows, view.timeline.filter(row => row.direction === direction).map(row => row.message));
      assert(rows.every(row => Number.isInteger(row.op) && !Array.isArray(row)));
      assert.equal(content.includes('"$type"'), false);
      assert.equal(rows.length, fixture.steps.filter(row => row.direction === direction).length);
    }
    const chronological = files.get('exchange.ndjson'); assert(chronological.endsWith('\n'));
    assert.deepEqual(chronological.slice(0, -1).split('\n').map(line => JSON.parse(line)), view.timeline);
    assert.equal(view.timeline.length, fixture.steps.length);
  }
});
