import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Codec, Descriptor, JSONSession, ProtocolSession, StreamRef } from '@lita/protocol';
import { chatDescriptor } from '../contract.mjs';

export const descriptor = chatDescriptor instanceof Descriptor ? chatDescriptor : new Descriptor(chatDescriptor);
export const profileSelection = { name: true, avatar: true, bio: true, location: true };
export const messageSelection = { id: true, sender: true, text: true, timestamp: true, kind: true,
  profile: { select: profileSelection } };
const map = entries => new Map(entries);
const metadata = descriptor.value;

// Test-owned native construction keeps the MessagePack checks independent of
// the application's WireSession adapter and its DTO conversion helpers.
function nativeSelection(modelName, selection) {
  const fields = metadata.get(2).find(model => model.get(2) === modelName).get(3);
  return Object.entries(selection).map(([name, selector]) => {
    const field = fields.find(field => field.get(2) === name);
    assert(field, `unknown test projection field ${name}`);
    return selector === true ? field.get(1) : map([[1, field.get(1)], [2, nativeSelection(field.get(3), selector.select)]]);
  });
}

function nativeClient(document) {
  const value = map([[1, document.op], [2, document.requestId], [3, document.seq]]);
  if ('contract' in document) value.set(24, Uint8Array.from(Buffer.from(document.contract, 'hex')));
  if ('token' in document) value.set(20, document.token);
  if ('packetId' in document || 'lastPacketId' in document) value.set(23, document.packetId ?? document.lastPacketId);
  if ('ackMode' in document) value.set(22, ['none', 'optional', 'required'].indexOf(document.ackMode));
  if ('options' in document) value.set(5, map([[1, ['transport', 'credit'].indexOf(document.options.flow)]]));
  if ('select' in document) value.set(4, map([[1, document.select.format], [3, document.select.branches.map(branch => {
    const api = metadata.get(3).find(api => api.get(2) === branch.api);
    const method = api.get(3).find(method => method.get(2) === branch.method);
    const args = map(method.get(5).map(arg => [arg.get(1), branch.args[arg.get(2)]]));
    return map([[1, api.get(1)], [2, method.get(1)], [3, args],
      [4, nativeSelection(branch.api === 'Chat' ? 'ChatMessage' : 'Profile', branch.select)]]);
  })]]));
  if ('data' in document) {
    const modelName = document.op === 34 ? 'ChatInput' : 'ProfileUpdate';
    const fields = metadata.get(2).find(model => model.get(2) === modelName).get(3);
    assert.deepEqual(Object.keys(document.data).sort(), fields.map(field => field.get(2)).sort());
    value.set(9, map(fields.map(field => [field.get(1), document.data[field.get(2)]])));
  }
  return value;
}

const profileData = value => ({ name: value.get(1), avatar: value.get(2), bio: value.get(3), location: value.get(4) });
const messageData = value => ({ id: value.get(1), sender: value.get(2), text: value.get(3),
  timestamp: String(value.get(4).value), kind: ['message', 'bot', 'notice'][value.get(5) - 1], profile: profileData(value.get(6)) });
const summaryData = value => ({ roots: Object.fromEntries(['total', 'succeeded', 'failed', 'cancelled'].map((name, i) => [name, value.get(1).get(i + 1)])),
  streams: Object.fromEntries(['opened', 'succeeded', 'failed', 'cancelled'].map((name, i) => [name, value.get(2).get(i + 1)])) });

function serverDocument(native) {
  const op = native.get(1), result = { op, requestId: native.get(2), seq: native.get(3) };
  for (const [key, name] of [[6, 'branches'], [8, 'branchId'], [11, 'streamId'], [12, 'itemSeq'], [23, 'packetId']])
    if (native.has(key)) result[name] = native.get(key);
  if (native.has(7)) result.flow = ['transport', 'credit'][native.get(7)];
  if (native.has(24)) result.contract = Buffer.from(native.get(24)).toString('hex');
  if (native.has(19)) result.descriptor = { apis: native.get(19).get(3).map(api => ({ id: api.get(1), name: api.get(2) })) };
  if (native.has(21)) result.principal = { subject: native.get(21).get(1), roles: native.get(21).get(2), expiresAt: native.get(21).get(3) };
  if (native.has(9)) {
    const data = native.get(9);
    result.data = data instanceof StreamRef ? { streamId: data.streamId, mode: ['finite', 'open'][data.mode], order: ['source', 'readiness'][data.order] }
      : op === 19 ? messageData(data) : profileData(data);
  }
  if (native.has(14)) result.status = (op === 20 ? ['success', 'error', 'cancelled'] : ['success', 'failed', 'cancelled', 'partial'])[native.get(14)];
  if (native.has(15)) result.reason = ['finished', 'deadline', 'cancelled'][native.get(15)];
  if (native.has(16)) result.summary = summaryData(native.get(16));
  if (native.has(10)) result.error = { code: native.get(10).get(1), message: native.get(10).get(2) };
  return result;
}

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

export async function openWire(app, { cold = false, encoding = 'json' } = {}) {
  const url = new URL('/lita', app.url); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const protocol = `lita.v0.6.${encoding}`, socket = new WebSocket(url, protocol);
  socket.binaryType = 'arraybuffer';
  const Session = encoding === 'json' ? JSONSession : ProtocolSession;
  const codec = new Session({ side: 'client', ...(cold ? {} : { descriptor }) });
  const binary = new Codec({ profile: '0.6' });
  const wire = { socket, codec, encoding, frames: [], sent: [], receivedKinds: [], sentKinds: [],
    error: null, closed: null, nextSeq: 1, packetId: 0 };
  let queue = Promise.resolve();
  socket.addEventListener('message', event => {
    queue = queue.then(async () => {
      let frame;
      if (encoding === 'json') {
        assert.equal(typeof event.data, 'string', 'the JSON WebSocket subprotocol sends text frames');
        frame = JSON.parse(event.data);
        await codec.decodeEvent('server', event.data);
      } else {
        assert(event.data instanceof ArrayBuffer, 'the MessagePack subprotocol sends binary frames');
        const native = binary.decodeEvent(new Uint8Array(event.data), 'server');
        await codec.accept('server', native);
        frame = serverDocument(native);
      }
      wire.receivedKinds.push(typeof event.data === 'string' ? 'text' : 'binary');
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
    let payload = text;
    if (encoding === 'json') await codec.decodeEvent('client', text);
    else {
      const native = nativeClient(document);
      payload = binary.encodeEvent(native, 'client');
      await codec.accept('client', native);
    }
    wire.sent.push(JSON.parse(text));
    wire.sentKinds.push(typeof payload === 'string' ? 'text' : 'binary');
    socket.send(payload);
  };
  wire.sendInvalid = document => {
    const payload = encoding === 'json' ? (typeof document === 'string' ? document : JSON.stringify(document))
      : document instanceof Uint8Array ? document
      : binary.encodeEvent(document instanceof Map ? document : nativeClient(document), 'client');
    socket.send(payload); // Deliberately bypass this test peer's session gate.
  };
  wire.input = text => wire.send({ op: 34, requestId: 'chat',
    seq: wire.nextSeq++, packetId: ++wire.packetId, data: { text } });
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
  assert.equal(socket.protocol, protocol);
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

export async function joinWire(app, { name, room = 'lobby', demoReplies = false, discovery = false, encoding = 'json' }) {
  const credential = await token(app, name), wire = await openWire(app, { cold: discovery, encoding });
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
