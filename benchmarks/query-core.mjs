import * as msgpackr from 'msgpackr';

// Experimental Lita query AST profile 0.5. This benchmark covers method calls
// with string/u32 arguments and pure, nested projections. It does not parse DSL,
// execute methods, implement filters/stages, or validate hostile input fully.
// Model IDs come from pizza-model.lita; API/method/argument IDs are assigned
// explicitly by the contract below. The same named query is the semantic input
// and output of both codecs. Raw codec measurements are separate from adapters.

const fields = (...items) => items.map(([id, name, type]) => ({ id, name, type }));
const args = (...items) => fields(...items);

export const CONTRACT_DESCRIPTOR = {
  profile: 'lita/query-ast/0.5',
  format: 1,
  supported: ['pure-projection', 'string-argument', 'u32-argument'],
  envelope: { op: 1, requestId: 2, seq: 3, select: 4 },
  select: { format: 1, contract: 2, branches: 3 },
  branch: { api: 1, method: 2, args: 3, selection: 4 },
  nestedSelection: { field: 1, selection: 2 },
  selectionOrder: 'one-based-output-slots',
  models: [
    { name: 'Money', fields: fields([1, 'minor', 'i64'], [2, 'currency', 'string']) },
    { name: 'Profile', fields: fields([1, 'avatar_url', 'string?'], [2, 'bio', 'string?'], [3, 'city', 'string?']) },
    { name: 'User', fields: fields([1, 'id', 'string'], [2, 'name', 'string'], [3, 'profile', 'Profile?']) },
    { name: 'Customer', fields: fields([1, 'id', 'string'], [2, 'name', 'string'], [3, 'user', 'User']) },
    { name: 'OrderItem', fields: fields([1, 'id', 'string'], [2, 'name', 'string'], [3, 'quantity', 'u32'], [4, 'unit_price', 'Money']) },
    { name: 'OrderEvent', fields: fields([1, 'id', 'string'], [2, 'order_id', 'string'], [3, 'kind', 'string'], [4, 'status', 'OrderStatus?'], [5, 'at_ms', 'u64']) },
    { name: 'Order', fields: fields([1, 'id', 'string'], [2, 'status', 'OrderStatus'], [100, 'customer', 'Customer'], [101, 'items', 'list<OrderItem>'], [102, 'total', 'Money'], [103, 'events', 'stream<OrderEvent,open>']) },
    { name: 'Payment', fields: fields([1, 'id', 'string'], [2, 'status', 'PaymentStatus'], [3, 'amount', 'Money']) },
    { name: 'PizzaVariant', fields: fields([1, 'id', 'string'], [2, 'name', 'string'], [3, 'size_cm', 'u32'], [4, 'price_minor', 'i64'], [5, 'currency', 'string'], [6, 'available', 'bool']) },
    { name: 'StockBalance', fields: fields([1, 'warehouse_id', 'string'], [2, 'ingredient_id', 'string'], [3, 'ingredient_name', 'string'], [4, 'on_hand', 'decimal'], [5, 'reserved', 'decimal'], [6, 'available', 'decimal'], [7, 'reorder_point', 'decimal'], [8, 'unit', 'string']) },
    { name: 'Message', fields: fields([1, 'id', 'string'], [2, 'sender', 'User'], [3, 'text', 'string'], [4, 'sent_at_ms', 'u64']) },
    { name: 'ConversationParticipant', fields: fields([1, 'user', 'User'], [2, 'joined_at_ms', 'u64']) },
    { name: 'Conversation', fields: fields([1, 'id', 'string'], [2, 'title', 'string?'], [3, 'participants', 'list<ConversationParticipant>'], [4, 'new_messages', 'stream<Message,open>']) },
  ],
  enums: [
    { name: 'OrderStatus', values: [[1, 'accepted'], [2, 'preparing'], [3, 'ready'], [4, 'delivering'], [5, 'delivered'], [6, 'cancelled']] },
    { name: 'PaymentStatus', values: [[1, 'pending'], [2, 'paid'], [3, 'failed'], [4, 'refunded']] },
  ],
  apis: [{
    id: 1, name: 'Pizza', methods: [
      { id: 1, name: 'order', args: args([1, 'id', 'string']), returns: 'Order?' },
      { id: 2, name: 'orders', args: args([1, 'kitchen_id', 'string']), returns: 'stream<Order,finite>' },
      { id: 3, name: 'payment', args: args([1, 'order_id', 'string']), returns: 'Payment?' },
      { id: 4, name: 'menu', args: args([1, 'kitchen_id', 'string'], [2, 'size_cm', 'u32']), returns: 'list<PizzaVariant>' },
      { id: 5, name: 'stock', args: args([1, 'kitchen_id', 'string']), returns: 'list<StockBalance>' },
      { id: 6, name: 'conversation', args: args([1, 'id', 'string']), returns: 'Conversation?' },
      { id: 7, name: 'order_history', args: args([1, 'order_id', 'string']), returns: 'stream<OrderEvent,finite>' },
      { id: 8, name: 'order_changes', args: args([1, 'order_id', 'string']), returns: 'stream<OrderEvent,open>' },
    ],
  }],
};

// Published query-contract.json contains exactly these UTF-8 bytes, without LF.
// The runner verifies SHA256(file bytes) before any timings. Hashing and lookup
// table creation are initialization costs, not per-request codec work.
export const CONTRACT_JSON = JSON.stringify(CONTRACT_DESCRIPTOR);
export const CONTRACT_BASE64 = 'rOLUzMywVkv9//NlFXNbo5JAjMMRUye+tb393DYVdL0=';
export const CONTRACT_BYTES = Uint8Array.from([172, 226, 212, 204, 204, 176, 86, 75, 253, 255, 243, 101, 21, 115, 91, 163, 146, 64, 140, 195, 17, 83, 39, 190, 181, 189, 253, 220, 54, 21, 116, 189]);

const modelNames = new Set(CONTRACT_DESCRIPTOR.models.map(model => model.name));
function referencedModel(type) {
  let base = type.endsWith('?') ? type.slice(0, -1) : type;
  if (base.startsWith('list<')) base = base.slice(5, -1);
  if (base.startsWith('stream<')) base = base.slice(7, -1).split(',')[0];
  return modelNames.has(base) ? base : null;
}
const MODELS = new Map(CONTRACT_DESCRIPTOR.models.map(model => {
  const resolved = model.fields.map(field => ({ ...field, model: referencedModel(field.type) }));
  return [model.name, { byName: new Map(resolved.map(field => [field.name, field])), byId: new Map(resolved.map(field => [field.id, field])) }];
}));
const APIs = CONTRACT_DESCRIPTOR.apis.map(api => {
  const methods = api.methods.map(method => ({ ...method, model: referencedModel(method.returns),
    argsByName: new Map(method.args.map(arg => [arg.name, arg])), argsById: new Map(method.args.map(arg => [arg.id, arg])) }));
  return { ...api, byName: new Map(methods.map(method => [method.name, method])), byId: new Map(methods.map(method => [method.id, method])) };
});
const API_BY_NAME = new Map(APIs.map(api => [api.name, api]));
const API_BY_ID = new Map(APIs.map(api => [api.id, api]));

const EVENT_NAMES = ['op', 'requestId', 'seq', 'select'];
const SELECT_NAMES = ['format', 'contract', 'branches'];
const BRANCH_NAMES = ['api', 'method', 'args', 'selection'];

function plainObject(value) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}
function namedKeys(value, expected, what) {
  if (!plainObject(value)) throw new TypeError(`${what}: expected object`);
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some(key => !expected.includes(key))) throw new TypeError(`${what}: unsupported or missing key`);
}
function mapKeys(value, expected, what) {
  if (!(value instanceof Map) || value.size !== expected.length) throw new TypeError(`${what}: unsupported or missing key`);
  for (const key of value.keys()) if (!expected.includes(key)) throw new TypeError(`${what}: unsupported key`);
}
function checkContractBytes(value) {
  if (!(value instanceof Uint8Array) || value.byteLength !== CONTRACT_BYTES.byteLength) throw new TypeError('contract fingerprint mismatch');
  for (let i = 0; i < CONTRACT_BYTES.byteLength; i++) if (value[i] !== CONTRACT_BYTES[i]) throw new TypeError('contract fingerprint mismatch');
}
function checkHeader(op, requestId, seq, format) {
  if (op !== 1 || typeof requestId !== 'string' || seq !== 0 || format !== 1) throw new TypeError('unsupported query header');
}
function checkArgument(value, arg) {
  if (arg.type === 'string' && typeof value === 'string') return;
  if (arg.type === 'u32' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff) return;
  throw new TypeError(`unsupported argument type/value: ${arg.name}`);
}
function namedMethod(branch) {
  namedKeys(branch, BRANCH_NAMES, 'branch');
  const api = API_BY_NAME.get(branch.api);
  const method = api?.byName.get(branch.method);
  if (!method) throw new TypeError('unknown API or method');
  return { api, method };
}
function numericMethod(branch) {
  mapKeys(branch, [1, 2, 3, 4], 'branch');
  const api = API_BY_ID.get(branch.get(1));
  const method = api?.byId.get(branch.get(2));
  if (!method) throw new TypeError('unknown API or method ID');
  return { api, method };
}

function namedSelectionToIR(selection, modelName) {
  if (!plainObject(selection)) throw new TypeError('expected named selection');
  const model = MODELS.get(modelName);
  if (!model) throw new TypeError('unsupported result type');
  const output = [];
  for (const [name, child] of Object.entries(selection)) {
    const field = model.byName.get(name);
    if (!field) throw new TypeError(`unknown field or unsupported stage: ${modelName}.${name}`);
    if (field.model) {
      if (!plainObject(child)) throw new TypeError(`nested selection required: ${name}`);
      output.push(new Map([[1, field.id], [2, namedSelectionToIR(child, field.model)]]));
    } else {
      if (child !== true) throw new TypeError(`scalar selection must be true: ${name}`);
      output.push(field.id);
    }
  }
  if (!output.length) throw new TypeError('empty selection');
  return output;
}
function selectionFromIR(selection, modelName) {
  if (!Array.isArray(selection) || !selection.length) throw new TypeError('expected nonempty numeric selection');
  const model = MODELS.get(modelName);
  if (!model) throw new TypeError('unsupported result type');
  const output = {};
  for (const item of selection) {
    let fieldId, child;
    if (Number.isInteger(item)) fieldId = item;
    else {
      mapKeys(item, [1, 2], 'nested selection');
      fieldId = item.get(1); child = item.get(2);
    }
    const field = model.byId.get(fieldId);
    if (!field) throw new TypeError(`unknown field ID: ${modelName}.${fieldId}`);
    // The ordered binary AST can carry repeated selections. The compact named
    // benchmark AST has unique object keys, so this adapter rejects duplicates
    // instead of silently collapsing them or claiming alias support.
    if (Object.hasOwn(output, field.name)) throw new TypeError('duplicate selection requires an extended named AST');
    if (field.model) {
      if (child === undefined) throw new TypeError(`nested selection required: ${field.name}`);
      output[field.name] = selectionFromIR(child, field.model);
    } else {
      if (child !== undefined) throw new TypeError(`scalar cannot have nested selection: ${field.name}`);
      output[field.name] = true;
    }
  }
  return output;
}

// A deliberately small semantic guard for the native JSON named-output path.
// Lookup/projection conversion happens only in the separately measured IR path.
// Unknown branch stages are rejected; complete hostile-input validation is not
// part of this benchmark for either codec.
function checkNamedHeader(value) {
  namedKeys(value, EVENT_NAMES, 'event');
  namedKeys(value.select, SELECT_NAMES, 'select');
  checkHeader(value.op, value.requestId, value.seq, value.select.format);
  if (value.select.contract !== CONTRACT_BASE64) throw new TypeError('contract fingerprint mismatch');
  if (!Array.isArray(value.select.branches) || !value.select.branches.length) throw new TypeError('expected branches');
  for (const branch of value.select.branches) namedMethod(branch);
  return value;
}
function checkIRHeader(value) {
  mapKeys(value, [1, 2, 3, 4], 'event');
  const select = value.get(4);
  mapKeys(select, [1, 2, 3], 'select');
  checkHeader(value.get(1), value.get(2), value.get(3), select.get(1));
  checkContractBytes(select.get(2));
  const branches = select.get(3);
  if (!Array.isArray(branches) || !branches.length) throw new TypeError('expected branches');
  for (const branch of branches) numericMethod(branch);
  return value;
}

export function namedQueryToIR(value) {
  checkNamedHeader(value);
  const branches = value.select.branches.map(branch => {
    const { api, method } = namedMethod(branch);
    if (!plainObject(branch.args) || Object.keys(branch.args).length !== method.args.length) throw new TypeError('missing or unsupported argument');
    const numberedArgs = new Map();
    for (const [name, argumentValue] of Object.entries(branch.args)) {
      const arg = method.argsByName.get(name);
      if (!arg) throw new TypeError('unknown argument');
      checkArgument(argumentValue, arg);
      numberedArgs.set(arg.id, argumentValue);
    }
    return new Map([[1, api.id], [2, method.id], [3, numberedArgs], [4, namedSelectionToIR(branch.selection, method.model)]]);
  });
  return new Map([[1, value.op], [2, value.requestId], [3, value.seq], [4,
    new Map([[1, value.select.format], [2, CONTRACT_BYTES], [3, branches]])]]);
}
export function namedQueryFromIR(value) {
  checkIRHeader(value);
  const select = value.get(4);
  const branches = select.get(3).map(branch => {
    const { api, method } = numericMethod(branch);
    const numberedArgs = branch.get(3);
    if (!(numberedArgs instanceof Map) || numberedArgs.size !== method.args.length) throw new TypeError('missing or unsupported argument');
    const namedArgs = {};
    for (const [id, argumentValue] of numberedArgs) {
      const arg = method.argsById.get(id);
      if (!arg) throw new TypeError('unknown argument ID');
      checkArgument(argumentValue, arg);
      namedArgs[arg.name] = argumentValue;
    }
    return { api: api.name, method: method.name, args: namedArgs, selection: selectionFromIR(branch.get(4), method.model) };
  });
  return { op: value.get(1), requestId: value.get(2), seq: value.get(3), select: { format: select.get(1), contract: CONTRACT_BASE64, branches } };
}

export const MESSAGEPACK_OPTIONS = Object.freeze({
  useRecords: false, mapsAsObjects: false, sequential: false,
  structuredClone: false, bundleStrings: false, useFloat32: 0,
  variableMapSize: true, moreTypes: false,
  useBigIntExtension: false, largeBigIntToFloat: false,
  largeBigIntToString: false, int64AsType: 'bigint', copyBuffers: false,
});

export function makeCodecs() {
  const packer = new msgpackr.Packr(MESSAGEPACK_OPTIONS);
  const unpacker = new msgpackr.Unpackr(MESSAGEPACK_OPTIONS);
  const prepareJSON = entry => checkNamedHeader(entry.value);
  const encodeJSONWire = value => JSON.stringify(value);
  const decodeJSONWire = text => JSON.parse(text);
  const json = {
    id: 'json', label: 'JSON text / named query AST', format: 'JSON text',
    nativeAcceleration: false,
    options: { nativeStringify: true, nativeParse: true, textTransport: true, namedQueryAST: true, contract: 'base64-sha256' },
    prepare: prepareJSON,
    encodeWire: encodeJSONWire,
    decodeWire: decodeJSONWire,
    materialize: value => checkNamedHeader(value),
    encode: entry => encodeJSONWire(prepareJSON(entry)),
    decode: text => checkNamedHeader(decodeJSONWire(text)),
    decodeToIR: text => namedQueryToIR(decodeJSONWire(text)),
    encodeText: entry => encodeJSONWire(prepareJSON(entry)),
    decodeText: text => checkNamedHeader(decodeJSONWire(text)),
    encodeWireText: encodeJSONWire,
    decodeWireText: decodeJSONWire,
  };
  const binary = {
    id: 'msgpack', label: 'MessagePack / numeric query AST', format: 'MessagePack bytes',
    nativeAcceleration: Boolean(msgpackr.isNativeAccelerationEnabled), options: MESSAGEPACK_OPTIONS,
    prepare: entry => namedQueryToIR(entry.value),
    encodeWire: value => packer.pack(value),
    decodeWire: bytes => unpacker.unpack(bytes),
    materialize: value => namedQueryFromIR(value),
    encode: entry => packer.pack(namedQueryToIR(entry.value)),
    decode: bytes => namedQueryFromIR(unpacker.unpack(bytes)),
    decodeToIR: bytes => checkIRHeader(unpacker.unpack(bytes)),
  };
  return [json, binary];
}

const USER_SELECTION = 'id, name, profile { avatar_url, bio, city }';
const ORDER_SELECTION = `id, status, customer { id, name, user { ${USER_SELECTION} } }, items { id, name, quantity, unit_price { minor, currency } }, total { minor, currency }`;
const MESSAGE_SELECTION = `id, sender { ${USER_SELECTION} }, text, sent_at_ms`;
const CONVERSATION_SELECTION = `id, title, participants { user { ${USER_SELECTION} }, joined_at_ms }, new_messages { ${MESSAGE_SELECTION} }`;

const userSelection = () => ({ id: true, name: true, profile: { avatar_url: true, bio: true, city: true } });
const orderSelection = () => ({ id: true, status: true, customer: { id: true, name: true, user: userSelection() }, items: { id: true, name: true, quantity: true, unit_price: { minor: true, currency: true } }, total: { minor: true, currency: true } });
const conversationSelection = () => ({ id: true, title: true, participants: { user: userSelection(), joined_at_ms: true }, new_messages: { id: true, sender: userSelection(), text: true, sent_at_ms: true } });

function queryValue(requestId, branches) {
  return { op: 1, requestId, seq: 0, select: { format: 1, contract: CONTRACT_BASE64, branches } };
}
function sourceValue(requestId, source) {
  return { op: 1, requestId, seq: 0, select: { notation: 'lita/0.4', source } };
}

export function makeFixtures() {
  const small = [], full = [];
  for (let i = 0; i < 64; i++) {
    const requestId = `req-query-${i}`;
    const orderId = `order-${String(i).padStart(6, '0')}`;
    const chatId = `chat-${i}`;
    small.push({
      value: queryValue(requestId, [{ api: 'Pizza', method: 'order', args: { id: orderId }, selection: { id: true, status: true, customer: { name: true } } }]),
      sourceValue: sourceValue(requestId, `request SmallOrder { order = Pizza.order(id: "${orderId}") { id, status, customer { name } }; }`),
      localAliases: ['order'],
    });
    full.push({
      value: queryValue(requestId, [
        { api: 'Pizza', method: 'order', args: { id: orderId }, selection: orderSelection() },
        { api: 'Pizza', method: 'conversation', args: { id: chatId }, selection: conversationSelection() },
      ]),
      sourceValue: sourceValue(requestId, `request Screen { order = Pizza.order(id: "${orderId}") { ${ORDER_SELECTION} }; chat = Pizza.conversation(id: "${chatId}") { ${CONVERSATION_SELECTION} }; }`),
      localAliases: ['order', 'chat'],
    });
  }
  return [
    { id: 'small_order', description: 'One order: id, status, customer.name; 64 argument/request-ID variants', branchCount: 1, entries: small },
    { id: 'full_screen', description: 'Order and conversation with nested profiles, items and new_messages projection; 64 variants', branchCount: 2, entries: full },
  ];
}

export function equalValue(a, b) {
  if (Object.is(a, b)) return true;
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.byteLength !== b.byteLength) return false;
    for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    const ae = Array.from(a.entries()), be = Array.from(b.entries());
    return ae.every(([key, value], i) => equalValue(key, be[i][0]) && equalValue(value, be[i][1]));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => equalValue(value, b[i]));
  }
  if (plainObject(a) && plainObject(b)) {
    const ak = Object.keys(a), bk = Object.keys(b);
    return ak.length === bk.length && ak.every((key, i) => key === bk[i] && equalValue(a[key], b[key]));
  }
  return false;
}

export function assertNumericKeys(value) {
  if (value instanceof Uint8Array) return;
  if (value instanceof Map) {
    for (const [key, child] of value) {
      if (!Number.isInteger(key) || key < 1) throw new TypeError('binary map key is not a positive integer');
      assertNumericKeys(child);
    }
    return;
  }
  if (Array.isArray(value)) { value.forEach(assertNumericKeys); return; }
  if (value !== null && typeof value === 'object') throw new TypeError('named object in binary AST');
}

function collectStrings(value, output = []) {
  if (typeof value === 'string') output.push(value);
  else if (value instanceof Map) for (const [key, child] of value) { collectStrings(key, output); collectStrings(child, output); }
  else if (Array.isArray(value)) value.forEach(child => collectStrings(child, output));
  return output;
}
function assertThrows(fn, message) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  if (!threw) throw new Error(message);
}

export function selfTest() {
  if (CONTRACT_BYTES.byteLength !== 32) throw new Error('contract must be SHA256 bytes');
  const fixtures = makeFixtures(), [json, binary] = makeCodecs();
  let messages = 0;
  for (const fixture of fixtures) for (const entry of fixture.entries) {
    const jsonText = json.encode(entry);
    const bytes = Uint8Array.from(binary.encode(entry));
    if (typeof jsonText !== 'string' || !(bytes instanceof Uint8Array)) throw new Error('wrong primary transport type');
    const ir = binary.prepare(entry);
    assertNumericKeys(ir);
    const allowedStrings = [entry.value.requestId, ...entry.value.select.branches.flatMap(branch => Object.values(branch.args).filter(value => typeof value === 'string'))];
    if (!equalValue(collectStrings(ir), allowedStrings)) throw new Error('binary contains source DSL or names');
    for (const [codec, wire] of [[json, jsonText], [binary, bytes]]) {
      if (!equalValue(codec.decode(wire, entry), entry.value)) throw new Error(`named semantic roundtrip: ${fixture.id}/${codec.id}`);
      if (!equalValue(codec.materialize(codec.decodeWire(wire), entry), entry.value)) throw new Error(`raw/materialize roundtrip: ${fixture.id}/${codec.id}`);
      if (!equalValue(codec.decodeToIR(wire, entry), ir)) throw new Error(`IR roundtrip: ${fixture.id}/${codec.id}`);
    }
    messages++;
  }
  const first = fixtures[0].entries[0];
  const wrongContract = structuredClone(first.value);
  wrongContract.select.contract = 'wrong-contract';
  assertThrows(() => json.decode(JSON.stringify(wrongContract)), 'JSON accepted another contract');
  assertThrows(() => binary.prepare({ value: wrongContract }), 'numeric compile accepted another contract');
  const badIR = binary.prepare(first);
  badIR.get(4).set(2, Uint8Array.from(CONTRACT_BYTES, (byte, i) => i === 0 ? byte ^ 1 : byte));
  assertThrows(() => binary.decode(Uint8Array.from(binary.encodeWire(badIR))), 'binary accepted another contract');
  const withStage = structuredClone(first.value);
  withStage.select.branches[0].stages = [{ limit: 1 }];
  assertThrows(() => json.decode(JSON.stringify(withStage)), 'JSON ignored unsupported stages');
  assertThrows(() => binary.prepare({ value: withStage }), 'numeric compile ignored unsupported stages');
  const badStageIR = binary.prepare(first);
  badStageIR.get(4).get(3)[0].set(5, []);
  assertThrows(() => binary.decode(Uint8Array.from(binary.encodeWire(badStageIR))), 'binary ignored unsupported stage tag');
  const badField = structuredClone(first.value);
  badField.select.branches[0].selection.nonexistent = true;
  assertThrows(() => binary.prepare({ value: badField }), 'numeric compile accepted unknown field');
  const duplicateIR = binary.prepare(first);
  duplicateIR.get(4).get(3)[0].get(4).push(1);
  assertThrows(() => namedQueryFromIR(duplicateIR), 'named adapter silently collapsed repeated field');
  return { messages, codecs: 2, namedRoundtrips: messages * 2, irRoundtrips: messages * 2, numericMapKeys: true, noSourceDSLOrNamesInBinary: true, contractMismatchRejected: true, unsupportedStagesRejected: true, duplicateSelectionsRejectedByNamedAdapter: true };
}
