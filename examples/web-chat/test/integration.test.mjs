import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createChatServer } from '../server.mjs';
import { ChatClient } from '../client.mjs';
import { assertNoAcknowledgments, connectWire, joinDocument, joinWire,
  openWire, PIXEL_AVATAR, readProfile, saveProfile, token, until } from './helpers.mjs';

async function server(t, options = {}) {
  const app = await createChatServer({ port: 0, host: '127.0.0.1', demoDelayMs: 10, tokenTtlSeconds: 3600, ...options });
  t.after(() => app.close());
  return app;
}

async function member(t, app, options) {
  const wire = await joinWire(app, options);
  t.after(() => wire.close());
  return wire;
}

test('real sockets bind JWT identities, isolate rooms, and stream without ACK/NACK', { timeout: 10000 }, async t => {
  const app = await server(t);
  const alice = await member(t, app, { name: 'Alice', room: 'shared' });
  const bob = await member(t, app, { name: 'Bob', room: 'shared' });
  const other = await member(t, app, { name: 'Other', room: 'separate' });
  await alice.input('hello from Alice', 'alice-1');
  for (const peer of [alice, bob]) {
    const frame = await peer.wait(frame => frame.op === 19 && frame.data.clientId === 'alice-1', 'Alice message');
    assert.equal(frame.data.sender, 'Alice');
    assert.equal(frame.data.text, 'hello from Alice');
    assert.equal(frame.data.kind, 'message');
    assert.equal(frame.data.profile.name, 'Alice');
    assert.match(frame.data.timestamp, /^(0|[1-9][0-9]*)$/);
    assert(Number(frame.data.timestamp) > 0);
  }
  await other.input('separate room message', 'other-1');
  await other.wait(frame => frame.op === 19 && frame.data.clientId === 'other-1', 'separate-room echo');
  await delay(60); // More than the configured bot delay; all three socket queues have a delivery barrier.
  assert(!other.frames.some(frame => frame.op === 19 && frame.data.clientId === 'alice-1'));
  assert(!alice.frames.some(frame => frame.op === 19 && frame.data.clientId === 'other-1'));
  assert(!bob.frames.some(frame => frame.op === 19 && frame.data.clientId === 'other-1'));
  for (const peer of [alice, bob, other]) assert(!peer.frames.some(frame => frame.op === 19 && frame.data.kind === 'bot'));
  assertNoAcknowledgments([alice, bob, other]);
  await Promise.all([alice.end(), bob.end(), other.end()]);
});

test('cold discovery works; input_end drains the pending reply before graceful termination', { timeout: 10000 }, async t => {
  const app = await server(t, { demoDelayMs: 150 }), wire = await member(t, app, { name: 'Cold', discovery: true, demoReplies: true });
  await wire.input('show a demo reply', 'cold-1');
  await wire.wait(frame => frame.op === 19 && frame.data.clientId === 'cold-1' && frame.data.kind === 'message', 'input echo');
  await wire.end();
  assert(wire.frames.some(frame => frame.op === 19 && frame.data.kind === 'bot'), 'the input half-close preserves its pending output reply');
  const end = wire.frames.find(frame => frame.op === 20), complete = wire.frames.find(frame => frame.op === 21 && frame.requestId === 'chat');
  assert.equal(end.streamId, wire.streamId);
  assert.equal(end.status, 'success');
  assert.equal(complete.status, 'success');
  assert.equal(complete.reason, 'finished');
  assert.deepEqual(complete.summary, { roots: { total: 1, succeeded: 1, failed: 0, cancelled: 0 },
    streams: { opened: 1, succeeded: 1, failed: 0, cancelled: 0 } });
  assert.equal(wire.closed.code, 1000);
  assertNoAcknowledgments([wire]);
});

test('an immediate INPUT then INPUT_END preserves the final echo before stream completion', { timeout: 10000 }, async t => {
  const app = await server(t), wire = await member(t, app, { name: 'Final Message', demoReplies: false });
  await wire.input('last message before leaving', 'last-before-eof');
  // Deliberately do not wait for any server echo before half-closing the input.
  await wire.end();
  const echoes = wire.frames.filter(frame => frame.op === 19 && frame.data.clientId === 'last-before-eof');
  assert.equal(echoes.length, 1);
  assert.equal(echoes[0].data.text, 'last message before leaving');
  const echoed = wire.frames.indexOf(echoes[0]), ended = wire.frames.findIndex(frame => frame.op === 20);
  const completed = wire.frames.findIndex(frame => frame.op === 21 && frame.requestId === 'chat');
  assert(echoed < ended && ended < completed, 'accepted input is delivered before the terminal output events');
  assertNoAcknowledgments([wire]);
});

test('profiles read and update through Lita and appear in subsequent broadcasts', { timeout: 10000 }, async t => {
  const app = await server(t), alice = await member(t, app, { name: 'Profile Alice' });
  const bob = await member(t, app, { name: 'Profile Bob' });
  const original = await readProfile(alice);
  assert.equal(original.name, 'Profile Alice');
  assert.deepEqual(Object.keys(original).sort(), ['avatar', 'bio', 'location', 'name']);
  const updated = await saveProfile(alice, { avatar: PIXEL_AVATAR, bio: 'Cryptography researcher', location: 'Moscow' });
  assert.deepEqual(updated, { name: 'Profile Alice', avatar: PIXEL_AVATAR, bio: 'Cryptography researcher', location: 'Moscow' });
  assert.deepEqual(await readProfile(alice, 'profile-read-after-save'), updated);
  assert.equal((await readProfile(bob, 'profile-read-bob')).name, 'Profile Bob');
  await alice.input('my updated profile', 'profile-message');
  const delivered = await bob.wait(frame => frame.op === 19 && frame.data.clientId === 'profile-message', 'profile-bearing broadcast');
  assert.deepEqual(delivered.data.profile, updated);
  assert.equal(delivered.data.sender, 'Profile Alice');
  assertNoAcknowledgments([alice, bob]);
  await Promise.all([alice.end(), bob.end()]);
});

test('missing authentication and an invalid JWT cannot open a chat operation', { timeout: 10000 }, async t => {
  const app = await server(t);
  const unauthenticated = await openWire(app); t.after(() => unauthenticated.close());
  await connectWire(unauthenticated);
  unauthenticated.sendInvalid(joinDocument('lobby', false));
  await unauthenticated.waitClosed();
  assert(!unauthenticated.frames.some(frame => frame.op === 16 || frame.op === 17 || frame.op === 19));

  const credential = await token(app, 'Invalid Signature'), invalid = await openWire(app); t.after(() => invalid.close());
  await connectWire(invalid);
  const parts = credential.token.split('.');
  parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
  await invalid.send({ op: 3, requestId: 'control', seq: 1, token: parts.join('.') });
  await invalid.waitClosed();
  assert(!invalid.frames.some(frame => frame.op === 24 || frame.op === 19));
});

test('an expired minted JWT is rejected before authorization acknowledgment', { timeout: 10000 }, async t => {
  const app = await server(t, { tokenTtlSeconds: 1 }), credential = await token(app, 'Expired');
  await delay(Math.max(0, credential.expiresAt * 1000 - Date.now() + 30));
  const wire = await openWire(app); t.after(() => wire.close());
  await connectWire(wire);
  await wire.send({ op: 3, requestId: 'control', seq: 1, token: credential.token });
  await wire.waitClosed();
  assert(!wire.frames.some(frame => frame.op === 24 || frame.op === 19));
});

test('active token expiry closes with 4001 and fails ChatClient without a false COMPLETE or later messages', { timeout: 10000 }, async t => {
  const app = await server(t, { tokenTtlSeconds: 2 });
  const frames = [], messages = [], errors = [], statuses = [];
  let closed;
  const NativeWebSocket = globalThis.WebSocket;
  // Observe the real socket owned privately by ChatClient; transport remains native.
  globalThis.WebSocket = class ObservedWebSocket extends NativeWebSocket {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', event => frames.push(JSON.parse(event.data)));
      this.addEventListener('close', event => { closed = { code: event.code, at: Date.now() }; });
    }
  };
  t.after(() => { globalThis.WebSocket = NativeWebSocket; });
  const client = new ChatClient({ baseURL: app.url, onMessage: message => messages.push(message),
    onError: error => errors.push(error), onStatus: status => statuses.push(status) });
  t.after(() => client.leave());
  const joined = await client.join({ name: 'Active Expiry', room: 'expiry', demoReplies: false });
  await client.send('accepted before expiry');
  await until(() => messages.find(message => message.text === 'accepted before expiry'), 'pre-expiry message');
  await until(() => closed, 'active session expiration', 5000);
  await until(() => client.state === 'error' && errors.length, 'client unexpected-EOF error');
  assert.equal(closed.code, 4001);
  assert(closed.at >= joined.expiresAt * 1000, 'the server closes at the JWT deadline');
  assert.match(errors[0].message, /expired/i);
  assert(!statuses.some(status => status.state === 'closed'), 'expiration is not reported as successful completion');
  assert(!frames.some(frame => frame.op === 21 && frame.requestId === 'chat'));
  assertNoAcknowledgments([{ frames }]);
  const messageCount = messages.length, streamCount = frames.filter(frame => frame.op === 19).length;
  await assert.rejects(client.send('forbidden after expiry'));
  await delay(60);
  assert.equal(messages.length, messageCount);
  assert.equal(frames.filter(frame => frame.op === 19).length, streamCount);
  assert(!messages.some(message => message.text === 'forbidden after expiry'));
});

test('unknown input members and wrong sequence numbers terminate the socket without broadcasting', { timeout: 10000 }, async t => {
  const app = await server(t), observer = await member(t, app, { name: 'Observer' });
  for (const [name, seq, data] of [
    ['Spoof attempt', 1, { text: 'forged sender', clientId: 'spoof', sender: 'Administrator' }],
    ['Sequence attempt', 2, { text: 'wrong sequence', clientId: 'wrong-sequence' }],
  ]) {
    const attacker = await member(t, app, { name });
    attacker.sendInvalid({ op: 34, requestId: 'chat', seq, packetId: 1, data });
    await attacker.waitClosed();
    assert(!observer.frames.some(frame => frame.op === 19 && frame.data.clientId === data.clientId));
    assertNoAcknowledgments([attacker]);
  }
  await observer.input('still healthy', 'healthy');
  await observer.wait(frame => frame.op === 19 && frame.data.clientId === 'healthy', 'unaffected observer session');
  await observer.end();
});

test('profile updates cannot replace the verified subject through an unknown name field', { timeout: 10000 }, async t => {
  const app = await server(t), attacker = await member(t, app, { name: 'Profile Owner' });
  attacker.sendInvalid({ op: 4, requestId: 'spoof-profile', seq: 0, ackMode: 'none',
    select: { format: 1, branches: [{ api: 'Profile', method: 'save', args: {},
      select: { name: true, avatar: true, bio: true, location: true } }] },
    data: { name: 'Administrator', avatar: '', bio: 'forged identity', location: '' } });
  await attacker.waitClosed();
  assert(!attacker.frames.some(frame => frame.requestId === 'spoof-profile' && frame.op === 17));
  const reconnected = await member(t, app, { name: 'Profile Owner' });
  const profile = await readProfile(reconnected);
  assert.equal(profile.name, 'Profile Owner');
  assert.notEqual(profile.bio, 'forged identity');
  await reconnected.end();
});

test('invalid avatar data and oversized profile text are rejected without changing the saved profile', { timeout: 10000 }, async t => {
  const app = await server(t), wire = await member(t, app, { name: 'Profile Validation' });
  const original = await readProfile(wire);
  const invalid = [
    { avatar: PIXEL_AVATAR + '\n', bio: '', location: '' },
    { avatar: 'data:image/svg+xml;base64,PHN2Zy8+', bio: '', location: '' },
    { avatar: 'data:image/png;base64,AAAA', bio: '', location: '' },
    { avatar: '', bio: 'x'.repeat(161), location: '' },
    { avatar: '', bio: '', location: 'x'.repeat(61) },
  ];
  for (const [index, data] of invalid.entries()) {
    const id = `invalid-profile-${index}`;
    await wire.send({ op: 4, requestId: id, seq: 0, ackMode: 'none', data,
      select: { format: 1, branches: [{ api: 'Profile', method: 'save', args: {},
        select: { name: true, avatar: true, bio: true, location: true } }] } });
    const rejected = await wire.wait(frame => frame.op === 22 && frame.requestId === id, 'application profile rejection');
    assert.equal(typeof rejected.error.message, 'string');
  }
  assert.deepEqual(await readProfile(wire, 'profile-after-invalid'), original);
  assertNoAcknowledgments([wire]);
  await wire.end();
});

test('ChatClient joins, sends, edits a profile, and leaves against a real server', { timeout: 10000 }, async t => {
  const app = await server(t), received = [], profiles = [], errors = [], statuses = [];
  const first = new ChatClient({ baseURL: app.url, onStatus: status => statuses.push(status),
    onMessage: message => received.push(message), onProfile: profile => profiles.push(profile), onError: error => errors.push(error) });
  const secondMessages = [], second = new ChatClient({ baseURL: app.url, onMessage: message => secondMessages.push(message), onError: error => errors.push(error) });
  let firstLeft = false, secondLeft = false;
  t.after(async () => { if (!firstLeft) await first.leave(); if (!secondLeft) await second.leave(); });
  await first.join({ name: 'Client Alice', room: 'client-api', demoReplies: false });
  await second.join({ name: 'Client Bob', room: 'client-api', demoReplies: false });
  const profile = await first.updateProfile({ avatar: '', bio: 'Client API profile', location: 'Online' });
  assert.equal(profile.name, 'Client Alice');
  await first.send('through ChatClient');
  const message = await until(() => secondMessages.find(message => message.text === 'through ChatClient'), 'ChatClient peer broadcast');
  assert.equal(message.sender, 'Client Alice');
  assert.equal(message.profile.bio, 'Client API profile');
  assert.equal(typeof message.timestamp, 'number');
  assert(Number.isSafeInteger(message.timestamp));
  await until(() => received.some(message => message.text === 'through ChatClient'), 'ChatClient sender echo');
  assert(profiles.some(profile => profile.bio === 'Client API profile'));
  assert(statuses.length > 0);
  await first.leave(); firstLeft = true;
  await second.leave(); secondLeft = true;
  assert.deepEqual(errors, []);
});
