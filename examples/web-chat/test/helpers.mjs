import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Descriptor, JSONSession } from '@lita/protocol';
import { chatDescriptor } from '../contract.mjs';

export const descriptor = chatDescriptor instanceof Descriptor ? chatDescriptor : new Descriptor(chatDescriptor);
export const profileSelection = { name: true, avatar: true, bio: true, location: true };
export const messageSelection = { id: true, sender: true, text: true, timestamp: true, kind: true,
  clientId: true, profile: { select: profileSelection } };

export async function until(read, label, timeout = 4000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = read();
    if (value) return value;
    await delay(10);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

export async function token(app, name) {
  const response = await fetch(new URL('/api/token', app.url), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(typeof result.token, 'string');
  assert.equal(typeof result.name, 'string');
  assert(Number.isSafeInteger(result.expiresAt));
  return result;
}

export async function openWire(app, { cold = false } = {}) {
  const url = new URL('/lita', app.url); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url, 'lita.v0.6.json');
  const codec = new JSONSession({ side: 'client', ...(cold ? {} : { descriptor }) });
  const wire = { socket, codec, frames: [], error: null, closed: null, nextSeq: 1, packetId: 0 };
  let queue = Promise.resolve();
  socket.addEventListener('message', event => {
    queue = queue.then(async () => {
      assert.equal(typeof event.data, 'string', 'the JSON WebSocket subprotocol sends text frames');
      const frame = JSON.parse(event.data);
      await codec.decodeEvent('server', event.data);
      wire.frames.push(frame);
    }).catch(error => { wire.error = error; socket.close(); });
  });
  socket.addEventListener('close', event => { wire.closed = { code: event.code, reason: event.reason }; });
  socket.addEventListener('error', event => { wire.error ??= event.error ?? new Error('WebSocket transport error'); });
  wire.wait = (predicate, label, timeout) => until(() => {
    if (wire.error) throw wire.error;
    const found = wire.frames.find(predicate);
    if (!found && wire.closed) assert.fail(`Socket closed before ${label}: ${JSON.stringify(wire.closed)}`);
    return found;
  }, label, timeout);
  wire.waitClosed = timeout => until(() => wire.closed, 'WebSocket close', timeout);
  wire.send = async document => {
    const text = JSON.stringify(document);
    await codec.decodeEvent('client', text);
    socket.send(text);
  };
  wire.sendInvalid = document => socket.send(typeof document === 'string' ? document : JSON.stringify(document));
  wire.input = (text, clientId = `client-${wire.packetId + 1}`) => wire.send({ op: 34, requestId: 'chat',
    seq: wire.nextSeq++, packetId: ++wire.packetId, data: { text, clientId } });
  wire.end = async () => {
    await wire.send({ op: 35, requestId: 'chat', seq: wire.nextSeq++, lastPacketId: wire.packetId });
    await wire.wait(frame => frame.op === 21 && frame.requestId === 'chat', 'chat completion');
    await codec.finish();
    await wire.waitClosed();
  };
  wire.close = async () => {
    if (!wire.closed) socket.close();
    await wire.waitClosed();
  };
  await until(() => {
    if (wire.error) throw wire.error;
    return socket.readyState === WebSocket.OPEN;
  }, 'WebSocket open');
  assert.equal(socket.protocol, 'lita.v0.6.json');
  return wire;
}

export async function connectWire(wire, { discovery = false } = {}) {
  const hash = Buffer.from(await descriptor.fingerprint()).toString('hex');
  if (discovery) {
    await wire.send({ op: 2, requestId: 'schema', seq: 0 });
    const metadata = await wire.wait(frame => frame.op === 23 && frame.requestId === 'schema', 'schema discovery');
    assert.equal(metadata.contract, hash);
    assert.equal(metadata.descriptor.apis[0].name, 'Chat');
    assert.equal(wire.codec.state, 'new');
  }
  await wire.send({ op: 5, requestId: 'control', seq: 0, contract: hash });
  const accepted = await wire.wait(frame => frame.op === 28, 'connection acknowledgment');
  assert.equal(accepted.contract, hash);
  assert.equal(wire.codec.state, 'negotiated');
}

export async function authenticateWire(wire, credential) {
  await wire.send({ op: 3, requestId: 'control', seq: 1, token: credential.token });
  const accepted = await wire.wait(frame => frame.op === 24, 'JWT acknowledgment');
  assert.equal(accepted.principal.subject, credential.name);
  assert.equal(accepted.principal.expiresAt, credential.expiresAt);
  assert.equal(wire.codec.subject, credential.name);
}

export function joinDocument(room, demoReplies) {
  return { op: 4, requestId: 'chat', seq: 0, ackMode: 'none', options: { flow: 'transport' },
    select: { format: 1, branches: [{ api: 'Chat', method: 'join', args: { room, demoReplies }, select: messageSelection }] } };
}

export async function joinWire(app, { name, room = 'lobby', demoReplies = false, discovery = false }) {
  const credential = await token(app, name), wire = await openWire(app, { cold: discovery });
  await connectWire(wire, { discovery });
  await authenticateWire(wire, credential);
  await wire.send(joinDocument(room, demoReplies));
  const root = await wire.wait(frame => frame.op === 17 && frame.requestId === 'chat', 'chat output stream');
  assert.equal(root.data.mode, 'open');
  assert.equal(root.data.order, 'source');
  wire.streamId = root.data.streamId;
  wire.name = credential.name;
  return wire;
}

export async function readProfile(wire, id = 'profile-read') {
  await wire.send({ op: 1, requestId: id, seq: 0,
    select: { format: 1, branches: [{ api: 'Profile', method: 'me', args: {}, select: profileSelection }] } });
  await wire.wait(frame => frame.op === 21 && frame.requestId === id, 'profile read completion');
  return wire.frames.find(frame => frame.op === 17 && frame.requestId === id).data;
}

export async function saveProfile(wire, data, id = 'profile-save') {
  await wire.send({ op: 4, requestId: id, seq: 0, ackMode: 'none', data,
    select: { format: 1, branches: [{ api: 'Profile', method: 'save', args: {}, select: profileSelection }] } });
  await wire.wait(frame => frame.op === 21 && frame.requestId === id, 'profile update completion');
  return wire.frames.find(frame => frame.op === 17 && frame.requestId === id).data;
}

export function assertNoAcknowledgments(wires) {
  for (const wire of wires) assert.deepEqual(wire.frames.filter(frame => frame.op === 26 || frame.op === 27), [],
    'ackMode=none forbids ACK and NACK frames');
}

export const PIXEL_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwnvn/PwAFmQLLFOU//QAAAABJRU5ErkJggg==', 'base64');
export const PIXEL_AVATAR = `data:image/png;base64,${PIXEL_PNG.toString('base64')}`;
