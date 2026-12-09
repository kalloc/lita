import * as msgpackr from 'msgpackr';

// Benchmark adapter for the documented numeric wire 0.4 / named JSON 0.3.
// Fixtures are trusted and validated outside timing. This is not a production
// decoder for malformed input, a DSL parser, or a generated application adapter.

export class I64 {
  constructor(value) {
    this.value = BigInt(value);
    if (this.value < -(1n << 63n) || this.value >= (1n << 63n)) throw new RangeError('I64');
  }
  toJSON() { return { $lita: ['i64', this.value.toString()] }; }
}

export class U64 {
  constructor(value) {
    this.value = BigInt(value);
    if (this.value < 0n || this.value >= (1n << 64n)) throw new RangeError('U64');
  }
  toJSON() { return { $lita: ['u64', this.value.toString()] }; }
}

export class StreamRef {
  constructor(streamId, mode = 1, order = 0) {
    if (!Number.isInteger(streamId) || streamId < 1 || streamId > 0xffffffff) throw new RangeError('streamId');
    if ((mode !== 0 && mode !== 1) || (order !== 0 && order !== 1)) throw new RangeError('stream flags');
    this.streamId = streamId; this.mode = mode; this.order = order;
  }
  toJSON() { return { $lita: ['stream', this.streamId, this.mode, this.order] }; }
}

function view(bytes, size) {
  if (bytes.byteLength !== size) throw new RangeError('extension size');
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

// Installed once when this ESM module loads, independently in Node and browser.
msgpackr.addExtension({
  Class: StreamRef, type: 1,
  pack(value) {
    const bytes = new Uint8Array(6);
    new DataView(bytes.buffer).setUint32(0, value.streamId, false);
    bytes[4] = value.mode; bytes[5] = value.order;
    return bytes;
  },
  unpack(bytes) { return new StreamRef(view(bytes, 6).getUint32(0, false), bytes[4], bytes[5]); },
});
msgpackr.addExtension({
  Class: I64, type: 4,
  pack(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigInt64(0, value.value, false);
    return bytes;
  },
  unpack(bytes) { return new I64(view(bytes, 8).getBigInt64(0, false)); },
});
msgpackr.addExtension({
  Class: U64, type: 5,
  pack(value) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, value.value, false);
    return bytes;
  },
  unpack(bytes) { return new U64(view(bytes, 8).getBigUint64(0, false)); },
});

const scalar = (type) => Object.freeze({ kind: 'scalar', type });
const record = (...fields) => Object.freeze({ kind: 'record', fields: Object.freeze(fields.map(
  ([name, fieldId, shape], index) => Object.freeze({ name, fieldId, slot: index + 1, shape }),
)) });
const list = (item) => Object.freeze({ kind: 'list', item });
const stream = (item) => Object.freeze({ kind: 'stream', item });
const nullable = (item) => Object.freeze({ kind: 'nullable', item });
const str = scalar('string');
const u32 = scalar('u32');
const i64 = scalar('i64');
const u64 = scalar('u64');

// Model IDs follow pizza-model.lita. Slot IDs follow the explicit selection.
const moneyShape = record(['minor', 1, i64], ['currency', 2, str]);
const profileShape = record(['avatar_url', 1, nullable(str)], ['bio', 2, nullable(str)], ['city', 3, nullable(str)]);
const userShape = record(['id', 1, str], ['name', 2, str], ['profile', 3, nullable(profileShape)]);
const customerShape = record(['id', 1, str], ['name', 2, str], ['user', 3, userShape]);
const itemShape = record(['id', 1, str], ['name', 2, str], ['quantity', 3, u32], ['unit_price', 4, moneyShape]);
const orderShape = record(['id', 1, str], ['status', 2, scalar('OrderStatus')],
  ['customer', 100, customerShape], ['items', 101, list(itemShape)], ['total', 102, moneyShape]);
const messageShape = record(['id', 1, str], ['sender', 2, userShape], ['text', 3, str], ['sent_at_ms', 4, u64]);
const participantShape = record(['user', 1, userShape], ['joined_at_ms', 2, u64]);
const conversationShape = record(['id', 1, str], ['title', 2, nullable(str)],
  ['participants', 3, list(participantShape)], ['new_messages', 4, stream(messageShape)]);

function plan(branches, roots = {}, streams = {}) {
  return Object.freeze({ branches: Object.freeze(branches), roots: Object.freeze(roots), streams: Object.freeze(streams),
    branchIds: Object.freeze(Object.fromEntries(branches.map((name, index) => [name, index + 1]))) });
}
const ORDER_PLAN = plan(['order'], { order: nullable(orderShape) });
const CHAT_PLAN = plan(['chat'], { chat: nullable(conversationShape) }, { 1: messageShape });
const SCREEN_PLAN = plan(['order', 'chat'], { order: nullable(orderShape), chat: nullable(conversationShape) }, { 1: messageShape });
const CONTROL_PLAN = plan(['order', 'payment', 'chat']);

function toNumericData(value, shape) {
  if (shape.kind === 'nullable') return value === null ? null : toNumericData(value, shape.item);
  if (shape.kind === 'record') {
    const output = new Map();
    for (const field of shape.fields) output.set(field.slot, toNumericData(value[field.name], field.shape));
    return output;
  }
  if (shape.kind === 'list') return value.map(item => toNumericData(item, shape.item));
  return value; // Scalars and typed StreamRef already have a codec representation.
}

function fromNumericData(value, shape) {
  if (shape.kind === 'nullable') return value === null ? null : fromNumericData(value, shape.item);
  if (shape.kind === 'record') {
    const output = {};
    for (const field of shape.fields) output[field.name] = fromNumericData(value.get(field.slot), field.shape);
    return output;
  }
  if (shape.kind === 'list') return value.map(item => fromNumericData(item, shape.item));
  return value;
}

const FLOW = ['transport', 'credit'];
const TARGET = ['request', 'stream'];
const STREAM_STATUS = ['success', 'error', 'cancelled'];
const COMPLETE_STATUS = ['success', 'failed', 'cancelled', 'partial'];
const REASON = ['finished', 'deadline', 'cancelled'];

function encodeError(error) {
  const output = new Map([[1, error.code], [2, error.message]]);
  if (error.retryable !== undefined) output.set(3, error.retryable);
  return output;
}
function decodeError(error) {
  const output = { code: error.get(1), message: error.get(2) };
  if (error.has(3)) output.retryable = error.get(3);
  return output;
}
function encodeCounts(value, first) {
  return new Map([[1, value[first]], [2, value.succeeded], [3, value.failed], [4, value.cancelled]]);
}
function decodeCounts(value, first) {
  return { [first]: value.get(1), succeeded: value.get(2), failed: value.get(3), cancelled: value.get(4) };
}

function numericEvent(entry) {
  const v = entry.value, p = entry.plan;
  const output = new Map([[1, v.op], [2, v.requestId], [3, v.seq]]);
  switch (v.op) {
    case 1:
      output.set(4, new Map([[1, v.select.notation], [2, v.select.source]]));
      if (v.options !== undefined) output.set(5, new Map(v.options.flow === undefined ? [] : [[1, FLOW.indexOf(v.options.flow)]]));
      break;
    case 16: output.set(6, v.branches.map(name => p.branchIds[name])); output.set(7, FLOW.indexOf(v.flow)); break;
    case 17: output.set(8, p.branchIds[v.branchId]); output.set(9, toNumericData(v.data, p.roots[v.branchId])); break;
    case 18: output.set(8, p.branchIds[v.branchId]); output.set(10, encodeError(v.error)); break;
    case 19:
      output.set(9, toNumericData(v.data, p.streams[v.streamId]));
      output.set(11, v.streamId); output.set(12, v.itemSeq);
      if (v.position !== undefined) output.set(13, v.position);
      break;
    case 20:
      if (v.error !== undefined) output.set(10, encodeError(v.error));
      output.set(11, v.streamId); output.set(14, STREAM_STATUS.indexOf(v.status)); break;
    case 21:
      output.set(14, COMPLETE_STATUS.indexOf(v.status)); output.set(15, REASON.indexOf(v.reason));
      output.set(16, new Map([[1, encodeCounts(v.summary.roots, 'total')], [2, encodeCounts(v.summary.streams, 'opened')]])); break;
    case 22: output.set(10, encodeError(v.error)); break;
    case 32: output.set(11, v.streamId); output.set(18, v.items); break;
    case 33:
      if (v.target === 'stream') output.set(11, v.streamId);
      output.set(17, TARGET.indexOf(v.target)); break;
    default: throw new Error('Unsupported benchmark op ' + v.op);
  }
  return output;
}

function namedEvent(raw, entry) {
  const p = entry.plan;
  const output = { op: raw.get(1), requestId: raw.get(2), seq: raw.get(3) };
  switch (output.op) {
    case 1:
      output.select = { notation: raw.get(4).get(1), source: raw.get(4).get(2) };
      if (raw.has(5)) output.options = raw.get(5).has(1) ? { flow: FLOW[raw.get(5).get(1)] } : {};
      break;
    case 16: output.branches = raw.get(6).map(id => p.branches[id - 1]); output.flow = FLOW[raw.get(7)]; break;
    case 17:
      output.branchId = p.branches[raw.get(8) - 1];
      output.data = fromNumericData(raw.get(9), p.roots[output.branchId]); break;
    case 18: output.branchId = p.branches[raw.get(8) - 1]; output.error = decodeError(raw.get(10)); break;
    case 19:
      output.streamId = raw.get(11); output.itemSeq = raw.get(12);
      output.data = fromNumericData(raw.get(9), p.streams[output.streamId]);
      if (raw.has(13)) output.position = raw.get(13); break;
    case 20:
      output.streamId = raw.get(11); output.status = STREAM_STATUS[raw.get(14)];
      if (raw.has(10)) output.error = decodeError(raw.get(10)); break;
    case 21:
      output.status = COMPLETE_STATUS[raw.get(14)]; output.reason = REASON[raw.get(15)];
      output.summary = { roots: decodeCounts(raw.get(16).get(1), 'total'), streams: decodeCounts(raw.get(16).get(2), 'opened') }; break;
    case 22: output.error = decodeError(raw.get(10)); break;
    case 32: output.streamId = raw.get(11); output.items = raw.get(18); break;
    case 33:
      output.target = TARGET[raw.get(17)];
      if (output.target === 'stream') output.streamId = raw.get(11); break;
    default: throw new Error('Unsupported benchmark op ' + output.op);
  }
  return output;
}

function jsonReady(value) {
  if (value instanceof I64 || value instanceof U64 || value instanceof StreamRef) return value.toJSON();
  if (Array.isArray(value)) return value.map(jsonReady);
  if (value !== null && typeof value === 'object') {
    const output = {};
    for (const key of Object.keys(value)) output[key] = jsonReady(value[key]);
    return output;
  }
  return value;
}

// Restore typed values in place; ordinary named object branches need no copies.
function restoreJson(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = restoreJson(value[i]);
    return value;
  }
  if (Object.hasOwn(value, '$lita')) {
    const [tag, ...args] = value.$lita;
    if (tag === 'i64') return new I64(args[0]);
    if (tag === 'u64') return new U64(args[0]);
    if (tag === 'stream') return new StreamRef(...args);
    throw new Error('Unsupported benchmark JSON tag ' + tag);
  }
  for (const key of Object.keys(value)) value[key] = restoreJson(value[key]);
  return value;
}

export function makeCodecs() {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const options = {
    useRecords: false, mapsAsObjects: false, sequential: false, structuredClone: false,
    bundleStrings: false, useFloat32: 0, variableMapSize: true, moreTypes: false,
    useBigIntExtension: false, largeBigIntToFloat: false, largeBigIntToString: false,
    int64AsType: 'bigint', copyBuffers: false,
  };
  const packr = new msgpackr.Packr({ ...options });
  const unpackr = new msgpackr.Unpackr({ ...options });
  const json = {
    id: 'json', label: 'Named JSON lita-0.3', format: 'JSON UTF-8', nativeAcceleration: false,
    options: { encoding: 'UTF-8', reusedTextCodecs: true, fatalUtf8: true,
      preparedWire: 'plain named objects with prebuilt exact I64/U64/StreamRef tags',
      semanticEncode: 'JSON.stringify canonical objects; typed wrappers implement toJSON; no full-tree pre-clone',
      semanticDecode: 'JSON.parse then in-place restoration of typed tags',
      scope: 'trusted fixture subset; no full duplicate-key/UTF-8-surrogate/limit validation' },
    prepare: entry => jsonReady(entry.value),
    encodeWire: prepared => encoder.encode(JSON.stringify(prepared)),
    decodeWire: bytes => JSON.parse(decoder.decode(bytes)),
    materialize: raw => restoreJson(raw),
    encode: entry => encoder.encode(JSON.stringify(entry.value)),
    decode: bytes => restoreJson(JSON.parse(decoder.decode(bytes))),
    encodeWireText: prepared => JSON.stringify(prepared),
    decodeWireText: text => JSON.parse(text),
    encodeText: entry => JSON.stringify(entry.value),
    decodeText: text => restoreJson(JSON.parse(text)),
  };
  const binary = {
    id: 'msgpack', label: 'Numeric MessagePack wire-0.4', format: 'MessagePack',
    nativeAcceleration: Boolean(msgpackr.isNativeAccelerationEnabled),
    options: { ...options, reusedInstances: true, extensions: { StreamRef: 1, I64: 4, U64: 5 },
      semanticEncode: 'fixed protocol/selection plan builds numeric Maps; then generic MessagePack encode',
      semanticDecode: 'generic decode to numeric Maps/typed extensions; then plan restores named objects',
      scope: 'trusted fixture subset; no full duplicate-key/limit/lifecycle validation' },
    prepare: numericEvent,
    encodeWire: prepared => packr.pack(prepared),
    decodeWire: bytes => unpackr.unpack(bytes),
    materialize: namedEvent,
    encode: entry => packr.pack(numericEvent(entry)),
    decode: (bytes, entry) => namedEvent(unpackr.unpack(bytes), entry),
  };
  return [json, binary];
}

const USER_SELECTION = 'id, name, profile { avatar_url, bio, city }';
const ORDER_SELECTION = `id, status, customer { id, name, user { ${USER_SELECTION} } }, items { id, name, quantity, unit_price { minor, currency } }, total { minor, currency }`;
const MESSAGE_SELECTION = `id, sender { ${USER_SELECTION} }, text, sent_at_ms`;
const CONVERSATION_SELECTION = `id, title, participants { user { ${USER_SELECTION} }, joined_at_ms }, new_messages { ${MESSAGE_SELECTION} }`;
const NAME = ['Anna', 'Nikita', 'Mikhail', 'Sofia', 'Lena', 'Oleg', 'Ivan', 'Daria'];
const PIZZA = ['Margherita', 'Pepperoni', 'Four cheese', 'Mushrooms', 'Vegetarian', 'Diablo'];
const TEXT = [
  '\u0417\u0430\u043a\u0430\u0437 \u043f\u0440\u0438\u043d\u044f\u0442. \u041f\u0438\u0446\u0446\u0430 \u0433\u043e\u0442\u043e\u0432\u0438\u0442\u0441\u044f 🍕',
  'Delivery address confirmed. Please call when you arrive.',
  '\u53ef\u4ee5\u5c11\u653e\u4e00\u70b9\u8fa3\u6912\u5417？\u8c22\u8c22！',
  'Code: "pizza-42"; details: \\entrance\t2\nThank you!',
];

function makeUser(index) {
  return { id: `user-${String(index).padStart(6, '0')}`, name: NAME[index % NAME.length],
    profile: index % 7 === 0 ? null : { avatar_url: index % 3 === 0 ? null : `https://example.test/a/${index}.webp`,
      bio: index % 5 === 0 ? null : `Pizza customer ${index}`, city: ['Moscow', 'Helsinki', 'Kazan'][index % 3] } };
}

function makeOrder(index, itemCount) {
  const user = makeUser(index + 11);
  const items = Array.from({ length: itemCount }, (_, at) => ({
    id: `item-${index}-${at}`, name: PIZZA[(index + at) % PIZZA.length], quantity: (index + at) % 3 + 1,
    unit_price: { minor: new I64(35_000n + BigInt((index * 17 + at * 13) % 650) * 100n), currency: 'RUB' },
  }));
  return { id: `order-${String(index).padStart(6, '0')}`, status: index % 6 + 1,
    customer: { id: `customer-${index}`, name: user.name, user }, items,
    total: { minor: new I64(items.reduce((total, item) => total + item.unit_price.minor.value * BigInt(item.quantity), 0n)), currency: 'RUB' } };
}

function makeMessage(index, long = false) {
  return { id: `msg-${String(index).padStart(6, '0')}`, sender: makeUser(index + 5),
    text: long ? Array.from({ length: 240 }, (_, line) => `${index}:${line} ${TEXT[(line + index) % TEXT.length]}`).join('\n') : TEXT[index % TEXT.length],
    sent_at_ms: new U64(1_797_000_000_000n + BigInt(index) * 1000n) };
}

function entry(value, selectedPlan) { return { value, plan: selectedPlan }; }
function corpus(id, description, count, make, selectionSource) {
  return { id, description, entries: Array.from({ length: count }, (_, i) => make(i)), selectionSource };
}

export function makeFixtures() {
  return [
    corpus('query', 'Source-form request; identical DSL text in both representations', 64, i => entry({
      op: 1, requestId: `req-query-${i}`, seq: 0,
      select: { notation: 'lita/0.4', source: `request Screen { order = Pizza.order(id: "order-${String(i).padStart(6, '0')}") { ${ORDER_SELECTION} }; chat = Pizza.conversation(id: "chat-${i}") { ${CONVERSATION_SELECTION} }; }` },
    }, SCREEN_PLAN)),
    corpus('cancel', 'Per-stream cancellation with string request identifier retained', 64, i => entry({
      op: 33, requestId: `req-cancel-${i}`, seq: 1, target: 'stream', streamId: 1,
    }, CONTROL_PLAN)),
    corpus('order_small', 'Order result with three line items, customer/profile and exact I64 money', 64, i => entry({
      op: 17, requestId: `req-order-${i}`, seq: 1, branchId: 'order', data: makeOrder(i, 3),
    }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-000000") { ${ORDER_SELECTION} }; }`),
    corpus('chat_open', 'Conversation result with three participants and an open StreamRef', 64, i => entry({
      op: 17, requestId: `req-chat-${i}`, seq: 1, branchId: 'chat', data: {
        id: `chat-${i}`, title: i % 4 === 0 ? null : `Order chat ${i}`,
        participants: Array.from({ length: 3 }, (_, at) => ({ user: makeUser(i * 3 + at), joined_at_ms: new U64(1_797_000_000_000n + BigInt(at * 1000)) })),
        new_messages: new StreamRef(1, 1, 0),
      },
    }, CHAT_PLAN), `request Chat { chat = Pizza.conversation(id: "chat-0") { ${CONVERSATION_SELECTION} }; }`),
    corpus('chat_item', 'One chat stream item with nested sender/profile and exact U64 timestamp', 64, i => entry({
      op: 19, requestId: `req-chat-${i}`, seq: i + 2, streamId: 1, itemSeq: i, data: makeMessage(i),
    }, CHAT_PLAN), `new_messages { ${MESSAGE_SELECTION} }`),
    corpus('order_items10', 'One valid Order result with ten OrderItem values; not list<Order>', 8, i => entry({
      op: 17, requestId: `req-order10-${i}`, seq: 1, branchId: 'order', data: makeOrder(100 + i, 10),
    }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-000100") { ${ORDER_SELECTION} }; }`),
    corpus('order_items100', 'One valid Order result with 100 OrderItem values; not batched protocol events', 8, i => entry({
      op: 17, requestId: `req-order100-${i}`, seq: 1, branchId: 'order', data: makeOrder(1000 + i, 100),
    }, ORDER_PLAN), `request One { order = Pizza.order(id: "order-001000") { ${ORDER_SELECTION} }; }`),
    corpus('unicode_chat', 'Long multilingual chat item with quotes, slashes, newlines and emoji', 8, i => entry({
      op: 19, requestId: `req-long-${i}`, seq: i + 2, streamId: 1, itemSeq: i, data: makeMessage(i, true),
    }, CHAT_PLAN), `new_messages { ${MESSAGE_SELECTION} }`),
  ];
}

export function equalValue(left, right) {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null || typeof left !== 'object') return false;
  if (left instanceof I64 || left instanceof U64) return left.constructor === right.constructor && left.value === right.value;
  if (left instanceof StreamRef) return right instanceof StreamRef && left.streamId === right.streamId && left.mode === right.mode && left.order === right.order;
  if (left instanceof Uint8Array) return right instanceof Uint8Array && left.length === right.length && left.every((value, i) => value === right[i]);
  if (left instanceof Map) {
    if (!(right instanceof Map) || left.size !== right.size) return false;
    for (const [key, value] of left) if (!right.has(key) || !equalValue(value, right.get(key))) return false;
    return true;
  }
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length && left.every((value, i) => equalValue(value, right[i]));
  if (Object.getPrototypeOf(left) !== Object.prototype || Object.getPrototypeOf(right) !== Object.prototype) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && equalValue(left[key], right[key]));
}

export function assertNumericKeys(value) {
  if (value instanceof I64 || value instanceof U64 || value instanceof StreamRef || value instanceof Uint8Array) return true;
  if (value instanceof Map) {
    for (const [key, child] of value) {
      if (!Number.isInteger(key) || key < 1 || key > 0xffffffff) throw new Error('Non-numeric/out-of-range binary key');
      assertNumericKeys(child);
    }
  } else if (Array.isArray(value)) {
    for (const child of value) assertNumericKeys(child);
  } else if (value !== null && typeof value === 'object') {
    throw new Error('Plain object reached numeric wire tree');
  }
  return true;
}

export function selfTest() {
  const codecs = makeCodecs();
  let checks = 0;
  for (const fixture of makeFixtures()) for (const sample of fixture.entries) for (const codec of codecs) {
    const bytes = Uint8Array.from(codec.encode(sample));
    const raw = codec.decodeWire(bytes);
    if (codec.id === 'msgpack') assertNumericKeys(raw);
    if (!equalValue(codec.materialize(raw, sample), sample.value)) throw new Error('Semantic mismatch: ' + fixture.id + '/' + codec.id);
    if (!equalValue(codec.decode(Uint8Array.from(codec.encodeWire(codec.prepare(sample))), sample), sample.value)) throw new Error('Prepared mismatch');
    checks += 2;
  }

  const aliasShape = record(['first', 1, str], ['second', 1, str], ['profile', 3, record(['city', 3, str])]);
  const alias = entry({ op: 17, requestId: 'alias-case', seq: 1, branchId: 'user',
    data: { first: 'user-7', second: 'user-7', profile: { city: 'Moscow' } } }, plan(['user'], { user: aliasShape }));
  for (const codec of codecs) {
    if (!equalValue(codec.decode(Uint8Array.from(codec.encode(alias)), alias), alias.value)) throw new Error('Alias mismatch');
    checks++;
  }

  const binary = codecs.find(codec => codec.id === 'msgpack');
  for (const value of [new I64(0n), new I64(-(1n << 63n)), new I64((1n << 63n) - 1n), new U64(0n), new U64((1n << 64n) - 1n), new StreamRef(0xffffffff, 1, 0)]) {
    const wire = new Map([[1, value]]);
    const bytes = Uint8Array.from(binary.encodeWire(wire));
    if (!equalValue(binary.decodeWire(bytes), wire)) throw new Error('Typed boundary mismatch');
    if (!equalValue(restoreJson(jsonReady(value)), value)) throw new Error('Typed JSON boundary mismatch');
    checks += 2;
  }

  const cancel = entry({ op: 33, requestId: 'req-ws-1', seq: 1, target: 'stream', streamId: 1 }, CONTROL_PLAN);
  const expectedHex = '85012102a87265712d77732d3103010b011101';
  const actualHex = Array.from(binary.encode(cancel), value => value.toString(16).padStart(2, '0')).join('');
  if (actualHex !== expectedHex) throw new Error('Cancel golden bytes mismatch: ' + actualHex);
  checks++;
  return { passed: true, checks, fixtures: makeFixtures().map(f => ({ id: f.id, entries: f.entries.length })),
    aliasRepeatedField: true, typedBoundaries: true, numericKeys: true, cancellationGolden19Bytes: true,
    scope: 'valid fixture semantic equality and listed boundary cases; not full malformed-input or lifecycle conformance' };
}
