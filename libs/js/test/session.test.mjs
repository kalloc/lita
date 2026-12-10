import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runV06Smoke } from './v06-smoke.mjs';
import {
  Codec, Descriptor, Operation, ProtocolSession, StreamRef,
  ack, authenticated, auth, connect, connected, discover, discovered, fromHex, fromTagged,
  input, inputEnd, nack, sessionQuery, sessionUpdate, toHex, update, updateBranch, variant,
} from '../src/index.mjs';

const corpus = JSON.parse(await readFile(new URL('../../conformance/v06_cases.json', import.meta.url), 'utf8'));
const keysFor = command => command.keys.map(key => ({ ...key, key: fromHex(key.key) }));
const create = command => new ProtocolSession({ descriptor: fromTagged(command.descriptor), keys: keysFor(command), now: () => command.now });
const run = async (session, steps) => { for (const step of steps) await session.accept(step.direction, fromTagged(step.event)); };
const event = (op, id, seq, entries = []) => new Map([[1, op], [2, id], [3, seq], ...entries]);

test('all shared profile 0.6 vectors pass using native Node WebCrypto', async () => {
  const result = await runV06Smoke(corpus);
  assert.equal(result.passed, true); assert.equal(result.assertions, corpus.commands.length);
});

test('queued async authentication owns events, descriptor and key inputs', async () => {
  const command = corpus.commands.find(item => item.id === 'session/optional-auth').request;
  const descriptor = fromTagged(command.descriptor), keys = keysFor(command);
  const session = new ProtocolSession({ descriptor, keys, now: () => command.now });
  descriptor.clear(); for (const key of keys) key.key.fill(0);
  const pending = command.steps.map(step => {
    const message = fromTagged(step.event), result = session.accept(step.direction, message);
    message.clear(); return result;
  });
  await Promise.all(pending); assert.equal(await session.finish(), 'ready');
  assert.equal(session.subject, 'user-42'); assert.deepEqual(session.roles, ['operator']);
  const external = session.descriptor.value; external.clear();
  assert.equal(session.descriptor.value.get(1), 1);
  const roles = session.roles; roles.push('admin'); assert.deepEqual(session.roles, ['operator']);
  assert.throws(() => session.principal.roles.push('admin'));
  assert.throws(() => { session.descriptor.auth = {}; });
});

test('queued events cannot revive a failed authentication attempt', async () => {
  const command = corpus.commands.find(item => item.id === 'session/optional-auth').request;
  const session = create(command);
  const pending = command.steps.map(step => {
    const message = fromTagged(step.event);
    if (message.get(1) === 3) message.set(20, 'not.a.token');
    return session.accept(step.direction, message);
  });
  const outcomes = await Promise.allSettled(pending);
  assert.deepEqual(outcomes.map(outcome => outcome.status), ['fulfilled', 'fulfilled', 'rejected', 'rejected']);
  assert.equal(session.state, 'failed'); assert.equal(session.subject, null);
  await assert.rejects(session.finish());
});

test('authenticated acknowledgment validates its current clock before installing the principal', async () => {
  const command = corpus.commands.find(item => item.id === 'session/optional-auth').request;
  const response = command.steps.find(step => fromTagged(step.event).get(1) === 24);
  const expiresAt = fromTagged(response.event).get(21).get(3);
  for (const side of ['server', 'client']) {
    for (const [at, leeway, accepted] of [[expiresAt - 1, 0, true], [expiresAt, 0, false],
      [expiresAt + 1, 2, true], [expiresAt + 2, 2, false]]) {
      let now = command.now;
      const session = new ProtocolSession({ side, descriptor: fromTagged(command.descriptor),
        keys: keysFor(command), leeway, now: () => now });
      await run(session, command.steps.slice(0, command.steps.indexOf(response)));
      now = at;
      if (accepted) {
        assert.equal(await session.accept(response.direction, fromTagged(response.event)), 'ready');
        assert.equal(session.subject, 'user-42');
        assert.equal(await session.finish(), 'ready');
      } else {
        await assert.rejects(session.accept(response.direction, fromTagged(response.event)));
        assert.equal(session.state, 'failed');
        assert.equal(session.subject, null);
      }
    }
  }
  let now = command.now;
  const rollback = new ProtocolSession({ descriptor: fromTagged(command.descriptor), keys: keysFor(command), now: () => now });
  await run(rollback, command.steps.slice(0, command.steps.indexOf(response)));
  now -= 120;
  await assert.rejects(rollback.accept(response.direction, fromTagged(response.event)));
  assert.equal(rollback.subject, null);
  assert.equal(rollback.state, 'failed');
});

test('session limits concurrent operations before accepting another request', async () => {
  const command = corpus.examples['anonymous-read'], session = create(command);
  await run(session, command.steps.slice(0, 2));
  const template = fromTagged(command.steps.find(step => fromTagged(step.event).get(1) === 1).event);
  for (let index = 0; index < 64; index++) { const request = new Map(template); request.set(2, `active-${index}`); await session.accept('client', request); }
  assert.equal(session.activeOperations, 64);
  const overflow = new Map(template); overflow.set(2, 'active-overflow');
  await assert.rejects(session.accept('client', overflow), /budget/); assert.equal(session.state, 'failed');
});

test('completed IDs remain bounded tombstones and cannot be reused', async () => {
  const command = corpus.examples['anonymous-read'], session = create(command);
  await run(session, command.steps.slice(0, 2));
  const template = fromTagged(command.steps.find(step => fromTagged(step.event).get(1) === 1).event);
  for (let index = 0; index < 4096; index++) {
    const id = `done-${index}`, request = new Map(template); request.set(2, id);
    await session.accept('client', request);
    await session.accept('server', event(22, id, 0, [[10, new Map([[1, 'DECLINED'], [2, 'No handler result']])]]));
  }
  assert.equal(session.activeOperations, 0);
  const overflow = new Map(template); overflow.set(2, 'done-overflow');
  await assert.rejects(session.accept('client', overflow), /budget/);
});

test('public builders construct native numeric events and explicit unions', async () => {
  const descriptor = new Descriptor(fromTagged(corpus.descriptor)), contract = await descriptor.fingerprint();
  const codec = new Codec({ profile: '0.6' });
  assert.equal(toHex(contract), corpus.contract);
  const selection = [updateBranch(1, 13, new Map([[1, 'order-105']]))];
  const messages = [discover('schema'), discover('version', contract), await discovered('schema', descriptor),
    connect('control', contract), connected('control', contract), auth('control', 'a.b.c'),
    authenticated('control', { subject: 'subject', roles: ['operator'], expiresAt: corpus.now + 100 }),
    update('write', contract, selection, { ackMode: 2 }), input('write', 1, 1, new Map([[1, 'r'], [2, true]])),
    inputEnd('write', 2, 1), ack('write', 1, 1), nack('write', 2, 2, 'MISSING', 'Packet was not received'),
    sessionQuery('read', [updateBranch(1, 1, new Map([[1, 'order-105']]), [1])]),
    sessionUpdate('compact-write', selection, { ackMode: 2 })];
  for (const message of messages) assert.deepEqual(codec.decodeEvent(codec.encodeEvent(message)), message);
  for (const message of messages.slice(-2)) {
    assert.equal(message.get(4).has(2), false);
    assert.throws(() => new Codec({ profile: '0.5' }).encodeEvent(message));
  }
  assert.deepEqual(codec.decode(codec.encode(variant(7, new Map([[1, 'value']])))), new Map([[1, 7], [2, new Map([[1, 'value']])]]));
  assert.throws(() => new Operation({ profile: '0.6' }), /ProtocolSession/);
  assert.throws(() => new Codec({ profile: '0.5' }).encodeEvent(messages[0]));
  assert.throws(() => input('write', 1, 1, new StreamRef(7)), /StreamRef/);
});
