import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  Descriptor, ProtocolSession, auth, branch, connect, connected, discover, discovered,
  fromHex, fromTagged, sessionQuery, toHex,
} from '../src/index.mjs';

const corpus = JSON.parse(await readFile(new URL('../../conformance/v06_cases.json', import.meta.url), 'utf8'));
const descriptor = () => new Descriptor(fromTagged(corpus.descriptor));
const keys = () => corpus.keys.map(key => ({ ...key, key: fromHex(key.key) }));
const server = () => new ProtocolSession({ descriptor: descriptor(), keys: keys(), now: () => corpus.now });
const client = cached => new ProtocolSession({ side: 'client', ...(cached ? { descriptor: descriptor() } : {}), now: () => corpus.now });
const hash = fromHex(corpus.contract);
const menu = () => sessionQuery('menu', [branch(1, 4, new Map([[1, 'kitchen-1'], [2, 30]]), [1, 2, 4])]);
const menuResponses = corpus.examples['anonymous-read'].steps.filter(step => {
  const event = fromTagged(step.event);
  return event.get(2) === 'menu' && step.direction === 'server';
});
const send = async (sessions, direction, event) => {
  for (const session of sessions) await session.accept(direction, event);
};
const bind = async sessions => {
  await send(sessions, 'client', connect('control', hash));
  await send(sessions, 'server', connected('control', hash));
};
const finishMenu = async sessions => {
  for (const step of menuResponses) await send(sessions, step.direction, fromTagged(step.event));
};

test('discovery may finish as metadata but does not bind or grant anonymous access', async () => {
  const sessions = [server(), client(false)];
  await send(sessions, 'client', discover('schema', hash));
  await send(sessions, 'server', await discovered('schema', descriptor()));
  for (const session of sessions) {
    assert.equal(session.state, 'new');
    assert.equal(session.contract, undefined);
    assert.deepEqual(session.roles, []);
    assert.equal(toHex(await session.descriptor.fingerprint()), corpus.contract);
    assert.equal(await session.finish(), 'new');
  }
  const unbound = server();
  await unbound.accept('client', discover('schema'));
  await unbound.accept('server', await discovered('schema', descriptor()));
  await assert.rejects(unbound.accept('client', menu()), /negotiation/);
  await assert.rejects(client(false).finish(), /incomplete|ended/);
});

test('finish closes metadata sessions against otherwise valid connect and header binding', async () => {
  for (const create of [server, () => client(false)]) {
    for (const action of [
      session => session.accept('client', connect('control', hash)),
      session => session.bindContract('control', hash, hash),
      session => session.accept('client', discover('another-schema')),
      session => session.finish(),
    ]) {
      const session = create();
      await session.accept('client', discover('schema'));
      await session.accept('server', await discovered('schema', descriptor()));
      assert.equal(await session.finish(), 'new');
      await assert.rejects(action(session), /finished/);
      assert.equal(session.contract, undefined);
      assert.equal(session.activeOperations, 0);
    }
  }
});

test('finish closes ready sessions against new data, discovery, and repeated EOF', async () => {
  for (const create of [server, () => client(true)]) {
    for (const action of [
      session => session.accept('client', menu()),
      session => session.accept('client', discover('inspect')),
      session => session.finish(),
    ]) {
      const session = create();
      await session.bindContract('control', hash, hash);
      assert.equal(await session.finish(), 'ready');
      await assert.rejects(action(session), /finished/);
      assert.equal(session.activeOperations, 0);
      assert.equal(toHex(session.contract), corpus.contract);
    }
  }
});

test('queued finish waits for earlier negotiation and blocks later work in invocation order', async () => {
  const information = await discovered('schema', descriptor());
  for (const create of [server, () => client(false)]) {
    const session = create();
    const discovery = session.accept('client', discover('schema'));
    const response = session.accept('server', information);
    const eof = session.finish();
    const lateBinding = session.bindContract('control', hash, hash);
    const outcomes = await Promise.allSettled([discovery, response, eof, lateBinding]);
    assert.deepEqual(outcomes.map(outcome => outcome.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected']);
    assert.equal(outcomes[2].value, 'new');
    assert.match(outcomes[3].reason.message, /finished/);
    assert.equal(session.contract, undefined);
  }
  for (const create of [server, () => client(true)]) {
    const session = create();
    const negotiation = session.bindContract('control', hash, hash);
    const eof = session.finish();
    const lateData = session.accept('client', menu());
    const outcomes = await Promise.allSettled([negotiation, eof, lateData]);
    assert.deepEqual(outcomes.map(outcome => outcome.status), ['fulfilled', 'fulfilled', 'rejected']);
    assert.equal(outcomes[1].value, 'ready');
    assert.match(outcomes[2].reason.message, /finished/);
    assert.equal(session.activeOperations, 0);
  }
});

test('an incomplete queued finish cannot be repaired by output submitted after EOF', async () => {
  for (const create of [server, () => client(true)]) {
    const session = create();
    await session.bindContract('control', hash, hash);
    await session.accept('client', menu());
    for (const step of menuResponses.slice(0, -1)) await session.accept(step.direction, fromTagged(step.event));
    const eof = session.finish();
    const last = menuResponses.at(-1);
    const lateComplete = session.accept(last.direction, fromTagged(last.event));
    const outcomes = await Promise.allSettled([eof, lateComplete]);
    assert.deepEqual(outcomes.map(outcome => outcome.status), ['rejected', 'rejected']);
    assert.match(outcomes[0].reason.message, /ended/);
    assert.match(outcomes[1].reason.message, /failed/);
    assert.equal(session.state, 'failed');
  }
});

test('cold clients explicitly connect after discovery while cached clients omit it', async () => {
  for (const cached of [false, true]) {
    const sessions = [server(), client(cached)];
    if (!cached) {
      await send(sessions, 'client', discover('schema'));
      await send(sessions, 'server', await discovered('schema', descriptor()));
    }
    await bind(sessions);
    for (const session of sessions) {
      assert.equal(session.state, 'ready');
      assert.deepEqual(session.roles, ['guest']);
      assert.equal(toHex(session.contract), corpus.contract);
    }
    await send(sessions, 'client', menu());
    await finishMenu(sessions);
    for (const session of sessions) assert.equal(await session.finish(), 'ready');
  }
  await assert.rejects(client(false).accept('client', connect('control', hash)), /local descriptor/);
});

test('header binding snapshots both hashes and is atomic relative to queued requests', async () => {
  const sessions = [server(), client(true)];
  for (const session of sessions) {
    const requested = Uint8Array.from(hash), accepted = Uint8Array.from(hash);
    const negotiation = session.bindContract('control', requested, accepted);
    requested.fill(0); accepted.fill(0);
    const request = session.accept('client', menu());
    assert.deepEqual(await Promise.all([negotiation, request]), ['ready', 'ready']);
    assert.equal(session.activeOperations, 1);
    const exposed = session.contract; exposed.fill(0);
    assert.equal(toHex(session.contract), corpus.contract);
  }
  await finishMenu(sessions);
  for (const session of sessions) assert.equal(await session.finish(), 'ready');
});

test('header negotiation rejects mismatches, missing local schemas, and rebinding', async () => {
  for (const session of [server(), client(true)]) {
    await assert.rejects(session.bindContract('control', hash, new Uint8Array(32)), /accepted schema/);
    assert.equal(session.state, 'failed');
    await assert.rejects(session.bindContract('control', hash, hash), /failed/);
  }
  await assert.rejects(client(false).bindContract('control', hash, hash), /local descriptor/);
  const bound = server();
  await bound.bindContract('control', hash, hash);
  await assert.rejects(bound.bindContract('new-control', hash, hash), /not allowed/);
  const required = descriptor().value;
  required.get(5).set(1, true); required.get(5).set(5, []);
  const schema = new Descriptor(required), requiredHash = await schema.fingerprint();
  const session = new ProtocolSession({ descriptor: schema, keys: keys(), now: () => corpus.now });
  assert.equal(await session.bindContract('control', requiredHash, requiredHash), 'negotiated');
  assert.deepEqual(session.roles, []);
  await assert.rejects(session.accept('client', menu()), /authorization/);
});

test('post-connection discovery allows active data operations without changing binding', async () => {
  const sessions = [server(), client(true)];
  await bind(sessions);
  await send(sessions, 'client', menu());
  await send(sessions, 'client', discover('inspect', hash));
  await finishMenu(sessions);
  for (const session of sessions) {
    assert.equal(session.state, 'ready');
    assert.equal(session.activeOperations, 0);
    assert.deepEqual(session.roles, ['guest']);
  }
  await send(sessions, 'server', await discovered('inspect', descriptor()));
  for (const session of sessions) assert.equal(await session.finish(), 'ready');

  const pending = server();
  await pending.bindContract('control', hash, hash);
  await pending.accept('client', discover('inspect'));
  await assert.rejects(pending.finish(), /discovery/);
});

test('bound client discovery may inspect another schema without installing its permissions', async () => {
  const session = client(true);
  await session.bindContract('control', hash, hash);
  const other = descriptor().value;
  other.get(5).set(5, ['admin']);
  const schema = new Descriptor(other), otherHash = await schema.fingerprint();
  await session.accept('client', discover('other-schema', otherHash));
  await session.accept('server', await discovered('other-schema', schema));
  assert.deepEqual(session.roles, ['guest']);
  assert.deepEqual(session.descriptor.auth.anonymousRoles, ['guest']);
  assert.equal(toHex(session.contract), corpus.contract);
  assert.equal(toHex(await session.descriptor.fingerprint()), corpus.contract);
  assert.equal(await session.finish(), 'ready');
});

test('discovery IDs and budgets stay independent of the connection and data IDs', async () => {
  const reused = server();
  await reused.accept('client', discover('schema'));
  await reused.accept('server', await discovered('schema', descriptor()));
  await assert.rejects(reused.accept('client', connect('schema', hash)), /already used/);

  const pending = server();
  await bind([pending]);
  await pending.accept('client', discover('inspect'));
  await assert.rejects(pending.accept('client', auth('control', 'a.b.c')), /not allowed/);

  const bounded = server(), schema = descriptor();
  for (let index = 0; index < 64; index++) {
    await bounded.accept('client', discover(`schema-${index}`));
    await bounded.accept('server', await discovered(`schema-${index}`, schema));
  }
  await assert.rejects(bounded.accept('client', discover('schema-overflow')), /budget/);
});
