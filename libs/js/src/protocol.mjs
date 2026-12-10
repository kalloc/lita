import { createValueCodec, validateValue } from './codec.mjs';
import { StreamRef, MAX_SAFE, MAX_U32, integer, fail } from './types.mjs';
import { Descriptor } from './descriptor.mjs';

export const Op = Object.freeze({ QUERY: 1, DISCOVER: 2, AUTH: 3, UPDATE: 4, CONNECT: 5, START: 16, RESULT: 17, ERROR: 18, STREAM_ITEM: 19, STREAM_END: 20, COMPLETE: 21, REJECT: 22, DISCOVERED: 23, AUTHENTICATED: 24, AUTH_ERROR: 25, ACK: 26, NACK: 27, CONNECTED: 28, CREDIT: 32, CANCEL: 33, INPUT: 34, INPUT_END: 35 });
export const CLIENT_OPS = new Set([1, 2, 3, 4, 5, 32, 33, 34, 35]);
export const SERVER_OPS = new Set([16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]);
export const DEFAULT_PROFILE = '0.5';

export function profileInfo(profile = DEFAULT_PROFILE) {
  if (!['0.4', '0.5', '0.6'].includes(profile)) fail('profile', 'unsupported Lita profile');
  return Object.freeze({ profile, prefix: Uint8Array.of(0x4c, 0x49, 0x54, 0x41, 0, Number(profile.slice(2)), 1, 0), subprotocol: `lita.v${profile}.msgpack`, mediaType: `application/vnd.lita.stream;version=${profile};codec=msgpack` });
}
function exactMap(value, required, optional = [], what = 'record') {
  if (!(value instanceof Map)) fail('event', `${what} must be a numeric Map`);
  for (const key of required) if (!value.has(key)) fail('event', `${what} missing key ${key}`);
  for (const key of value.keys()) if (!required.includes(key) && !optional.includes(key)) fail('event', `${what} has unsupported key ${String(key)}`);
  return value;
}
function text(value, nonempty = false, what = 'string') {
  if (typeof value !== 'string' || (nonempty && !value.length)) fail('event', `invalid ${what}`);
}
const uint = (value, what = 'ID') => integer(value, 1, MAX_U32, what);
const safe = (value, what = 'counter') => integer(value, 0, MAX_SAFE, what);
function errorRecord(value) {
  exactMap(value, [1, 2], [3], 'error'); text(value.get(1), true, 'error code'); text(value.get(2), false, 'error message');
  if (value.has(3) && typeof value.get(3) !== 'boolean') fail('event', 'retryable must be bool');
}
export function references(value) {
  const found = [], ancestors = new Set(); let count = 0;
  function visit(item, depth) {
    if (depth > 64 || ++count > 100000) fail('limit', 'value traversal budget exceeded');
    if (item instanceof StreamRef) { found.push(item); return; }
    if (Array.isArray(item) || item instanceof Map) {
      if (ancestors.has(item)) fail('value', 'cyclic value');
      ancestors.add(item);
      for (const child of item instanceof Map ? item.values() : item) visit(child, depth + 1);
      ancestors.delete(item);
    }
  }
  visit(value, 0); return found;
}
function selection(value, depth = 0) {
  if (depth > 64 || !Array.isArray(value) || !value.length) fail('event', 'selection must be nonempty ordered array');
  for (const item of value) {
    if (item instanceof Map) { exactMap(item, [1, 2], [], 'nested field'); uint(item.get(1), 'field ID'); selection(item.get(2), depth + 1); }
    else uint(item, 'field ID');
  }
}
function branchRecord(value, allowEmpty = false) {
  exactMap(value, [1, 2, 3, 4], [], 'branch'); uint(value.get(1), 'API ID'); uint(value.get(2), 'method ID');
  if (!(value.get(3) instanceof Map)) fail('event', 'arguments must be a numeric Map');
  if (references(value.get(3)).length) fail('event', 'StreamRef not allowed in query arguments');
  if (!(allowEmpty && Array.isArray(value.get(4)) && value.get(4).length === 0)) selection(value.get(4));
}

export function checkEvent(event, profile = DEFAULT_PROFILE, direction) {
  profileInfo(profile);
  if (direction !== undefined && direction !== 'client' && direction !== 'server') fail('direction', 'direction must be client or server');
  if (!(event instanceof Map)) fail('event', 'event must be a numeric Map');
  const op = event.get(1), rules = {
    1: [[4], [5]], 16: [[6, 7], []], 17: [[8, 9], []], 18: [[8, 10], []],
    19: [[11, 12, 9], [13]], 20: [[11, 14], [10]], 21: [[14, 15, 16], []],
    22: [[10], []], 32: [[11, 18], []], 33: [[17], [11]],
  };
  if (profile === '0.6') Object.assign(rules, {
    2: [[], [24]], 3: [[20], []], 4: [[4, 22], [5, 9]], 5: [[24], []],
    23: [[19, 24], []], 24: [[21], []], 25: [[10], []],
    26: [[23], []], 27: [[23, 10], []], 28: [[24], []], 34: [[23, 9], []], 35: [[23], []],
  });
  if (!Number.isInteger(op) || !rules[op]) fail('event', 'unknown operation');
  if (direction && !(direction === 'client' ? CLIENT_OPS : SERVER_OPS).has(op)) fail('direction', 'event has wrong direction');
  exactMap(event, [1, 2, 3, ...rules[op][0]], [...rules[op][1], 255], 'event');
  const requestId = event.get(2);
  if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 64 || /[^A-Za-z0-9._:-]/.test(requestId)) fail('event', 'invalid request ID');
  safe(event.get(3), 'seq');
  if ([1, 2, 4, 5, 16, 22, 23, 28].includes(op) && event.get(3) !== 0) fail('event', 'initial operation sequence must be zero');
  if ([3, 24, 25].includes(op) && event.get(3) !== 1) fail('event', 'authentication sequence must be one');
  if (event.has(255) && !(event.get(255) instanceof Map)) fail('event', 'meta must be a numeric Map');
  if (event.has(24) && (!(event.get(24) instanceof Uint8Array) || event.get(24).length !== 32)) fail('event', 'schema fingerprint must be bin32');
  for (const [key, value] of event) if (!(key === 9 && (op === 17 || op === 19)) && references(value).length) fail('event', 'StreamRef allowed only in result or stream_item data');
  switch (op) {
    case 1: case 4: {
      const selected = event.get(4);
      if (profile === '0.4') {
        exactMap(selected, [1, 2], [], 'select');
        if (selected.get(1) !== 'lita/0.4') fail('event', 'unsupported source notation');
        text(selected.get(2), true, 'source');
      } else {
        exactMap(selected, profile === '0.6' ? [1, 3] : [1, 2, 3], profile === '0.6' ? [2] : [], 'select');
        if (selected.get(1) !== 1) fail('event', 'unsupported AST format');
        if (selected.has(2) && (!(selected.get(2) instanceof Uint8Array) || selected.get(2).length !== 32)) fail('event', 'contract fingerprint must be bin32');
        const branches = selected.get(3);
        if (!Array.isArray(branches) || !branches.length) fail('event', 'branches must be a nonempty array');
        if (op === 4 && branches.length !== 1) fail('event', 'update requires exactly one branch');
        branches.forEach(value => branchRecord(value, op === 4));
      }
      if (event.has(5)) { exactMap(event.get(5), [], [1], 'options'); if (event.get(5).has(1)) integer(event.get(5).get(1), 0, 1, 'flow'); }
      if (op === 4) integer(event.get(22), 0, 2, 'ack mode');
      break;
    }
    case 2: case 5: case 28: break;
    case 3: {
      const token = event.get(20); text(token, true, 'JWT');
      if (token.length > 16384 || /[^\x00-\x7f]/.test(token)) fail('event', 'invalid JWT encoding or length');
      break;
    }
    case 23:
      new Descriptor(event.get(19));
      break;
    case 24: {
      const principal = exactMap(event.get(21), [1, 2, 3], [], 'principal'); text(principal.get(1), true, 'subject');
      const roles = principal.get(2);
      if (!Array.isArray(roles) || new Set(roles).size !== roles.length) fail('event', 'principal roles must be a unique array');
      roles.forEach(role => text(role, true, 'role')); safe(principal.get(3), 'expiry'); break;
    }
    case 25: errorRecord(event.get(10)); break;
    case 26: integer(event.get(23), 0, 100000, 'packet ID'); break;
    case 27: integer(event.get(23), 0, 100000, 'packet ID'); errorRecord(event.get(10)); break;
    case 34: integer(event.get(23), 1, 100000, 'packet ID'); break;
    case 35: integer(event.get(23), 0, 100000, 'last packet ID'); break;
    case 16: {
      const branches = event.get(6);
      if (!Array.isArray(branches) || !branches.length || branches.length > MAX_U32) fail('event', 'invalid start branches');
      for (let i = 0; i < branches.length; i++) if (branches[i] !== i + 1) fail('event', 'start branches must be contiguous from 1');
      integer(event.get(7), 0, 1, 'flow'); break;
    }
    case 17: uint(event.get(8), 'branch ID'); break;
    case 18: uint(event.get(8), 'branch ID'); errorRecord(event.get(10)); break;
    case 19: uint(event.get(11), 'stream ID'); safe(event.get(12), 'itemSeq'); if (event.has(13)) safe(event.get(13), 'position'); break;
    case 20: {
      uint(event.get(11), 'stream ID'); const status = integer(event.get(14), 0, 2, 'stream status');
      if (status === 0) { if (event.has(10)) fail('event', 'successful stream end cannot contain error'); }
      else { if (!event.has(10)) fail('event', 'unsuccessful stream end requires error'); errorRecord(event.get(10)); if ((event.get(10).get(1) === 'CANCELLED') !== (status === 2)) fail('event', 'stream end error code/status mismatch'); }
      break;
    }
    case 21: {
      const status = integer(event.get(14), 0, 3, 'complete status'), reason = integer(event.get(15), 0, 2, 'complete reason');
      const summary = exactMap(event.get(16), [1, 2], [], 'summary');
      let S = 0, F = 0, C = 0;
      for (const counts of [summary.get(1), summary.get(2)]) {
        exactMap(counts, [1, 2, 3, 4], [], 'summary counts'); for (const n of counts.values()) safe(n, 'summary count');
        const total = BigInt(counts.get(2)) + BigInt(counts.get(3)) + BigInt(counts.get(4));
        if (total !== BigInt(counts.get(1))) fail('event', 'summary totals do not match outcomes');
        S += counts.get(2); F += counts.get(3); C += counts.get(4);
      }
      if ((reason === 2) !== (status === 2)) fail('event', 'complete cancellation reason/status mismatch');
      if (reason !== 2 && status !== (F + C === 0 ? 0 : S > 0 ? 3 : 1)) fail('event', 'complete status disagrees with summary');
      break;
    }
    case 22: errorRecord(event.get(10)); break;
    case 32: uint(event.get(11), 'stream ID'); integer(event.get(18), 1, 65535, 'credit'); break;
    case 33: { const target = integer(event.get(17), 0, 1, 'cancel target'); if (target === 1) { if (!event.has(11)) fail('event', 'stream cancel requires stream ID'); uint(event.get(11), 'stream ID'); } else if (event.has(11)) fail('event', 'request cancel forbids stream ID'); break; }
  }
  return event;
}

export class Codec {
  constructor({ profile = DEFAULT_PROFILE, ...limits } = {}) { this.info = profileInfo(profile); this.profile = profile; this.values = createValueCodec(limits); }
  encode(value) { return this.values.encode(value); }
  decode(bytes) { return this.values.decode(bytes); }
  validateEvent(event, direction) { this.values.encode(event); return checkEvent(event, this.profile, direction); }
  encodeEvent(event, direction) { const bytes = this.values.encode(event); checkEvent(event, this.profile, direction); return bytes; }
  decodeEvent(bytes, direction) { return checkEvent(this.values.decode(bytes), this.profile, direction); }
}

export function field(id, children) {
  uint(id, 'field ID'); if (children === undefined) return id;
  const result = new Map([[1, id], [2, children]]);
  validateValue(result); selection(children); return result;
}
export function branch(api, method, args, fields) {
  const result = new Map([[1, api], [2, method], [3, args], [4, fields]]);
  validateValue(result); branchRecord(result); return result;
}
export function query(requestId, contractHash, branches, { flow } = {}) {
  if (!(contractHash instanceof Uint8Array) || contractHash.length !== 32) fail('event', 'contract fingerprint must be bin32');
  const event = new Map([[1, 1], [2, requestId], [3, 0], [4, new Map([[1, 1], [2, Uint8Array.from(contractHash)], [3, branches]])]]);
  if (flow !== undefined) event.set(5, new Map([[1, flow]]));
  validateValue(event);
  return checkEvent(event, '0.5', 'client');
}
export function sourceQuery(requestId, source, { flow } = {}) {
  const event = new Map([[1, 1], [2, requestId], [3, 0], [4, new Map([[1, 'lita/0.4'], [2, source]])]]);
  if (flow !== undefined) event.set(5, new Map([[1, flow]]));
  validateValue(event);
  return checkEvent(event, '0.4', 'client');
}

const controlEvent = (op, id, seq, entries = []) => {
  const event = new Map([[1, op], [2, id], [3, seq], ...entries]); validateValue(event); return checkEvent(event, '0.6');
};
export const discover = (id, contractHash) => controlEvent(Op.DISCOVER, id, 0,
  contractHash === undefined ? [] : [[24, contractHash]]);
export async function discovered(id, descriptor) {
  const parsed = descriptor instanceof Descriptor ? descriptor : new Descriptor(descriptor);
  return controlEvent(Op.DISCOVERED, id, 0, [[19, parsed.value], [24, await parsed.fingerprint()]]);
}
export const connect = (id, contractHash) => controlEvent(Op.CONNECT, id, 0, [[24, contractHash]]);
export const connected = (id, contractHash) => controlEvent(Op.CONNECTED, id, 0, [[24, contractHash]]);
export const auth = (id, token) => controlEvent(Op.AUTH, id, 1, [[20, token]]);
export const authenticated = (id, principal) => controlEvent(Op.AUTHENTICATED, id, 1,
  [[21, new Map([[1, principal.subject], [2, [...principal.roles]], [3, principal.expiresAt]])]]);
export function update(requestId, contractHash, branches, { flow = 0, ackMode = 0, data } = {}) {
  const selected = new Map([[1, 1], [2, contractHash], [3, branches]]);
  const event = new Map([[1, Op.UPDATE], [2, requestId], [3, 0], [4, selected], [5, new Map([[1, flow]])], [22, ackMode]]);
  if (data !== undefined) event.set(9, data);
  validateValue(event); return checkEvent(event, '0.6', 'client');
}
export function sessionQuery(requestId, branches, { flow } = {}) {
  const selected = new Map([[1, 1], [3, branches]]);
  const event = new Map([[1, Op.QUERY], [2, requestId], [3, 0], [4, selected]]);
  if (flow !== undefined) event.set(5, new Map([[1, flow]]));
  validateValue(event); return checkEvent(event, '0.6', 'client');
}
export function sessionUpdate(requestId, branches, { flow = 0, ackMode = 0, data } = {}) {
  const selected = new Map([[1, 1], [3, branches]]);
  const event = new Map([[1, Op.UPDATE], [2, requestId], [3, 0], [4, selected], [5, new Map([[1, flow]])], [22, ackMode]]);
  if (data !== undefined) event.set(9, data);
  validateValue(event); return checkEvent(event, '0.6', 'client');
}
export function updateBranch(api, method, args, fields = []) {
  const result = new Map([[1, api], [2, method], [3, args], [4, fields]]);
  validateValue(result); branchRecord(result, true); return result;
}
export const input = (id, seq, packetId, data) => controlEvent(Op.INPUT, id, seq, [[23, packetId], [9, data]]);
export const inputEnd = (id, seq, lastPacketId) => controlEvent(Op.INPUT_END, id, seq, [[23, lastPacketId]]);
export const ack = (id, seq, packetId) => controlEvent(Op.ACK, id, seq, [[23, packetId]]);
export const nack = (id, seq, packetId, code, message, retryable) => {
  const error = new Map([[1, code], [2, message]]); if (retryable !== undefined) error.set(3, retryable);
  return controlEvent(Op.NACK, id, seq, [[23, packetId], [10, error]]);
};
