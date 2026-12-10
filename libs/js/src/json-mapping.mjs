import { Op } from './protocol.mjs';
import { Decimal, Float64, I64, StreamRef, U64, MAX_U32, fail, wellFormed } from './types.mjs';
import { JSONNumber, jsonInteger } from './json-format.mjs';

const check = (condition, message) => { if (!condition) fail('json', message); };
const dictionary = entries => Object.assign(Object.create(null), Object.fromEntries(entries));
const atom = type => type.inner ? atom(type.inner) : type;
const own = (value, key) => Object.hasOwn(value, key);
function object(value, label = 'record') {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof JSONNumber), `${label} must be a named object`);
  return value;
}
function exact(value, required, optional = [], label = 'record') {
  object(value, label);
  for (const key of required) check(own(value, key), `${label} is missing ${key}`);
  for (const key of Object.keys(value)) check(required.includes(key) || optional.includes(key), `${label} has an unknown member ${key}`);
  return value;
}
const text = (value, encode) => { check(typeof value === 'string' && wellFormed(value), 'expected a well-formed string'); return value; };
const bool = value => { check(typeof value === 'boolean', 'expected a boolean'); return value; };
const count = (value, encode) => encode ? value : jsonInteger(value);
function list(convert) { return (value, encode) => { check(Array.isArray(value), 'expected an array'); return value.map(item => convert(item, encode)); }; }
function names(allowed) {
  return (value, encode) => {
    if (encode) { check(Number.isInteger(value) && value >= 0 && value < allowed.length, 'unknown numeric enumeration'); return allowed[value]; }
    check(typeof value === 'string' && allowed.includes(value), 'unknown named enumeration'); return allowed.indexOf(value);
  };
}
const flow = names(['transport', 'credit']), ackMode = names(['none', 'optional', 'required']);
const mode = names(['*', 'read', 'update']), target = names(['request', 'stream']);
const streamStatus = names(['success', 'error', 'cancelled']);
const completeStatus = names(['success', 'failed', 'cancelled', 'partial']), reason = names(['finished', 'deadline', 'cancelled']);
function record(fields) {
  return (value, encode) => {
    if (encode) {
      check(value instanceof Map, 'expected a numeric record');
      for (const key of value.keys()) check(fields.some(field => field[0] === key), 'unknown numeric record member');
      return dictionary(fields.filter(([key]) => value.has(key)).map(([key, name, convert]) => [name, convert(value.get(key), true)]));
    }
    exact(value, fields.filter(field => !field[3]).map(field => field[1]), fields.filter(field => field[3]).map(field => field[1]));
    return new Map(fields.filter(([, name]) => own(value, name)).map(([key, name, convert]) => [key, convert(value[name], false)]));
  };
}
function contract(value, encode) {
  if (encode) { check(value instanceof Uint8Array && value.length === 32, 'contract must be bin32'); return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join(''); }
  check(typeof value === 'string' && value.length === 64 && /^[0-9a-f]{64}$/.test(value), 'contract must be 64 lowercase hexadecimal characters');
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}
const error = record([[1, 'code', text], [2, 'message', text], [3, 'retryable', bool, true]]);
const principal = record([[1, 'subject', text], [2, 'roles', list(text)], [3, 'expiresAt', count]]);
const counts = first => record([[1, first, count], [2, 'succeeded', count], [3, 'failed', count], [4, 'cancelled', count]]);
const summary = record([[1, 'roots', counts('total')], [2, 'streams', counts('opened')]]);
const fieldRecord = record([[1, 'id', count], [2, 'name', text], [3, 'type', text]]);
const modelRecord = record([[1, 'id', count], [2, 'name', text], [3, 'fields', list(fieldRecord)]]);
const methodRecord = record([[1, 'id', count], [2, 'name', text], [3, 'mode', mode], [4, 'entity', count],
  [5, 'arguments', list(fieldRecord)], [6, 'result', text], [7, 'input', text, true]]);
const apiRecord = record([[1, 'id', count], [2, 'name', text], [3, 'methods', list(methodRecord)]]);
const grantRecord = record([[1, 'entity', count], [2, 'modes', list(mode)]]);
const roleRecord = record([[1, 'name', text], [2, 'grants', list(grantRecord)]]);
const authRecord = record([[1, 'required', bool], [2, 'issuer', text], [3, 'audience', text],
  [4, 'algorithms', list(text)], [5, 'anonymousRoles', list(text)], [6, 'tokenType', text]]);
const unionRecord = record([[1, 'id', count], [2, 'name', text], [3, 'variants', list(fieldRecord)]]);
const enumRecord = record([[1, 'id', count], [2, 'name', text], [3, 'members', list(record([[1, 'code', count], [2, 'name', text]]))]]);
const descriptorRecord = record([[1, 'format', count], [2, 'models', list(modelRecord)], [3, 'apis', list(apiRecord)],
  [4, 'roles', list(roleRecord)], [5, 'auth', authRecord], [6, 'unions', list(unionRecord), true], [7, 'enums', list(enumRecord), true]]);

// Used by the example fixture context as well as the actual discovery envelope.
export const descriptorJSON = value => descriptorRecord(value, true);

function base64(value, encode) {
  if (encode) {
    check(value instanceof Uint8Array, 'expected bytes');
    let binary = ''; for (let start = 0; start < value.length; start += 8192) binary += String.fromCharCode(...value.subarray(start, start + 8192));
    return btoa(binary);
  }
  check(typeof value === 'string' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value), 'invalid padded base64');
  const decoded = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  check(base64(decoded, true) === value, 'noncanonical base64'); return decoded;
}
function bigint(value, maximumDigits = 9866) {
  check(typeof value === 'string' && value.length <= maximumDigits && /^(?:0|-?[1-9][0-9]*)(?![\s\S])/.test(value), 'expected a canonical integer string');
  return BigInt(value);
}
function scalar(type, value, encode) {
  if (type.kind === 'enum') {
    const member = encode ? type.definition.members.get(value) : [...type.definition.members.values()].find(item => item.name === value);
    check(member, 'unknown enum member'); return encode ? member.name : member.id;
  }
  switch (type.name) {
    case 'string': return text(value);
    case 'bool': return bool(value);
    case 'bytes': return base64(value, encode);
    case 'i32': case 'u32':
      if (!encode) return jsonInteger(value, type.name === 'i32' ? -2147483648 : 0, type.name === 'i32' ? 2147483647 : MAX_U32);
      check(Number.isSafeInteger(value) && !Object.is(value, -0) && value >= (type.name === 'i32' ? -2147483648 : 0) && value <= (type.name === 'i32' ? 2147483647 : MAX_U32), 'integer outside its declared type'); return value;
    case 'i64': case 'u64': {
      const Class = type.name === 'i64' ? I64 : U64;
      if (!encode) return new Class(bigint(value, 20));
      check(value instanceof Class, 'expected exact 64-bit integer'); return String(value.value);
    }
    case 'f64':
      if (!encode) { check(value instanceof JSONNumber, 'expected a JSON number'); return new Float64(Number(value.raw)); }
      check(value instanceof Float64, 'expected Float64'); return value.value;
    case 'decimal':
      if (!encode) { exact(value, ['exponent', 'coefficient']); return new Decimal(jsonInteger(value.exponent, -2147483648, 2147483647), bigint(value.coefficient)); }
      check(value instanceof Decimal, 'expected Decimal'); return { exponent: value.exponent, coefficient: String(value.coefficient) };
    default: fail('json', 'unsupported application scalar');
  }
}
function numericRecord(value, keys) {
  check(value instanceof Map && value.size === keys.length && keys.every(key => value.has(key)), 'numeric object has missing or unknown fields');
}

// A projection carries its output names beside the ordinary descriptor plan.
// Native result keys are selection slots; input keys remain model field IDs.
function application(type, value, encode, plan, streams, depth = 0) {
  check(depth <= 64, 'application value nesting exceeds limit');
  if (type.kind === 'nullable') { if (value === null) return null; return application(type.inner, value, encode, plan && { ...plan, type: type.inner }, streams, depth + 1); }
  if (type.kind === 'list') {
    check(Array.isArray(value), 'expected a list'); return value.map(item => application(type.inner, item, encode, plan && { ...plan, type: type.inner }, streams, depth + 1));
  }
  if (type.kind === 'stream') {
    check(plan && streams, 'input values cannot introduce stream references');
    let ref = value;
    if (!encode) { exact(value, ['streamId', 'mode', 'order']); ref = new StreamRef(jsonInteger(value.streamId, 1, MAX_U32), names(['finite', 'open'])(value.mode, false), names(['source', 'readiness'])(value.order, false)); }
    check(ref instanceof StreamRef && ref.mode === type.mode, 'stream reference does not match declared mode');
    check(!streams.has(ref.streamId), 'stream ID was already declared'); streams.set(ref.streamId, { ...plan, type: type.inner });
    return encode ? { streamId: ref.streamId, mode: ['finite', 'open'][ref.mode], order: ['source', 'readiness'][ref.order] } : ref;
  }
  if (type.kind === 'model') {
    const fields = plan ? plan.fields.map((field, index) => ({ native: index + 1, key: field.key, type: field.plan.type, plan: field.plan }))
      : [...type.definition.members.values()].map(field => ({ native: field.id, key: field.name, type: field.type }));
    if (encode) numericRecord(value, fields.map(field => field.native)); else exact(value, fields.map(field => field.key), [], 'application object');
    const entries = fields.map(field => [encode ? field.key : field.native,
      application(field.type, encode ? value.get(field.native) : value[field.key], encode, field.plan, streams, depth + 1)]);
    return encode ? dictionary(entries) : new Map(entries);
  }
  if (type.kind === 'union') {
    if (encode) numericRecord(value, [1, 2]); else exact(value, ['variant', 'value']);
    const member = encode ? type.definition.members.get(value.get(1)) : [...type.definition.members.values()].find(member => member.name === value.variant);
    check(member, 'unknown union variant'); const selected = plan?.fields.find(field => field.id === member.id);
    check(!plan || selected, 'union variant was not selected');
    const payload = application(member.type, encode ? value.get(2) : value.value, encode, selected?.plan, streams, depth + 1);
    return encode ? { variant: member.name, value: payload } : new Map([[1, member.id], [2, payload]]);
  }
  return scalar(type, value, encode);
}

function unicodeOrder(a, b) {
  const left = Array.from(a, char => char.codePointAt(0)), right = Array.from(b, char => char.codePointAt(0));
  for (let index = 0; index < Math.min(left.length, right.length); index++) if (left[index] !== right[index]) return left[index] - right[index];
  return left.length - right.length;
}
function decodeSelection(type, value, depth = 0) {
  check(depth <= 64, 'selection nesting exceeds limit'); object(value, 'selection'); const base = atom(type);
  const entries = Object.keys(value).sort(unicodeOrder), fields = [], native = [];
  if (!entries.length) return { native, fields };
  check(base.kind === 'model' || base.kind === 'union', 'selection requires a model or union');
  for (const key of entries) {
    check(key.length > 0 && wellFormed(key), 'selection aliases must be nonempty Unicode strings');
    const selector = value[key]; if (selector !== true) exact(selector, [], ['field', 'select'], 'selector');
    const fieldName = selector === true || !own(selector, 'field') ? key : text(selector.field);
    check(base.kind !== 'union' || fieldName === key, 'union variants cannot be aliased');
    const member = [...base.definition.members.values()].find(field => field.name === fieldName); check(member, 'unknown selected field or variant');
    const nested = selector !== true && own(selector, 'select') ? decodeSelection(member.type, selector.select, depth + 1) : undefined;
    native.push(nested ? new Map([[1, member.id], [2, nested.native]]) : member.id);
    fields.push({ id: member.id, key, fields: nested?.fields });
  }
  return { native, fields };
}
function namedPlan(plan, aliases) {
  if (!plan) return null;
  if (!plan.fields) return { ...plan };
  const base = atom(plan.type), keys = new Set();
  return { ...plan, fields: plan.fields.map((field, index) => {
    const key = aliases ? aliases[index].key : base.definition.members.get(field.id).name;
    check(!keys.has(key), 'repeated native field requires an explicit JSON alias'); keys.add(key);
    return { id: field.id, key, plan: namedPlan(field.plan, aliases?.[index].fields) };
  }) };
}
function encodeSelection(plan) {
  if (!plan) return dictionary([]);
  const base = atom(plan.type);
  return dictionary(plan.fields.map(field => {
    const name = base.definition.members.get(field.id).name, selector = dictionary([]);
    if (field.key !== name) selector.field = name;
    if (field.plan.fields) selector.select = encodeSelection(field.plan);
    return [field.key, Object.keys(selector).length ? selector : true];
  }));
}

const envelope = [[1, 'op', count], [2, 'requestId', text], [3, 'seq', count], [5, 'options', record([[1, 'flow', flow, true]])],
  [6, 'branches', list(count)], [7, 'flow', flow], [8, 'branchId', count], [10, 'error', error], [11, 'streamId', count],
  [12, 'itemSeq', count], [13, 'position', count], [15, 'reason', reason], [16, 'summary', summary], [17, 'target', target],
  [18, 'items', count], [19, 'descriptor', descriptorRecord], [20, 'token', text], [21, 'principal', principal],
  [22, 'ackMode', ackMode], [24, 'contract', contract], [255, 'meta', (value, encode) => {
    if (encode) check(value instanceof Map && value.size === 0, 'nonempty metadata has no named JSON mapping');
    else exact(value, [], [], 'metadata'); return encode ? dictionary([]) : new Map();
  }]];

export class JSONMapping {
  #session; #operations = new Map();
  constructor(session) { this.#session = session; }
  method(apiKey, methodKey, encode) {
    const descriptor = this.#session.descriptor; check(descriptor, 'application JSON requires a selected descriptor');
    const api = descriptor.value.get(3).find(api => api.get(encode ? 1 : 2) === apiKey); check(api, 'unknown API name or ID');
    const raw = api.get(3).find(method => method.get(encode ? 1 : 2) === methodKey); check(raw, 'unknown method name or ID');
    return { api, raw, result: descriptor.parseType(raw.get(6)), input: raw.has(7) ? descriptor.parseType(raw.get(7)) : undefined,
      args: raw.get(5).map(arg => ({ id: arg.get(1), name: arg.get(2), type: descriptor.parseType(arg.get(3)) })) };
  }
  request(value, encode, event) {
    if (encode) {
      const plans = this.#session.descriptor.bind(event, this.#session.roles).map(bound => ({ ...bound, output: namedPlan(bound.output) }));
      const selected = value, branches = selected.get(3).map((branch, index) => {
        const method = this.method(branch.get(1), branch.get(2), true);
        return { api: method.api.get(2), method: method.raw.get(2),
          args: dictionary(method.args.map(arg => [arg.name, application(arg.type, branch.get(3).get(arg.id), true)])), select: encodeSelection(plans[index].output) };
      });
      const result = { format: selected.get(1), branches }; if (selected.has(2)) result.contract = contract(selected.get(2), true);
      return { value: result, context: { plans, streams: new Map() } };
    }
    exact(value, ['format', 'branches'], ['contract'], 'request selection'); check(Array.isArray(value.branches), 'branches must be an array');
    const aliases = [], methods = [];
    const branches = value.branches.map(branch => {
      exact(branch, ['api', 'method', 'args', 'select'], [], 'branch'); text(branch.api); text(branch.method);
      const method = this.method(branch.api, branch.method, false); methods.push(method);
      exact(branch.args, method.args.map(arg => arg.name), [], 'arguments'); const selected = decodeSelection(method.result, branch.select); aliases.push(selected.fields);
      return new Map([[1, method.api.get(1)], [2, method.raw.get(1)], [3, new Map(method.args.map(arg => [arg.id, application(arg.type, branch.args[arg.name], false)]))], [4, selected.native]]);
    });
    const selected = new Map([[1, jsonInteger(value.format)], [3, branches]]); if (own(value, 'contract')) selected.set(2, contract(value.contract, false));
    return { value: selected, methods, aliases };
  }
  convert(input, encode) {
    const op = encode ? input.get(1) : jsonInteger(exact(input, ['op', 'requestId', 'seq'],
      [...envelope.map(field => field[1]), 'select', 'data', 'status', 'packetId', 'lastPacketId']).op);
    const fields = [...envelope, [14, 'status', op === Op.COMPLETE ? completeStatus : streamStatus],
      [23, op === Op.INPUT_END ? 'lastPacketId' : 'packetId', count]];
    if (!encode) {
      const allowed = new Set([...fields.map(field => field[1]), 'select', 'data']);
      for (const key of Object.keys(input)) check(allowed.has(key), 'unknown envelope member');
    }
    const output = encode ? dictionary([]) : new Map();
    for (const [key, name, convert] of fields) if (encode ? input.has(key) : own(input, name)) {
      const value = convert(encode ? input.get(key) : input[name], encode); if (encode) output[name] = value; else output.set(key, value);
    }
    let context, request;
    if (encode ? input.has(4) : own(input, 'select')) {
      check(op === Op.QUERY || op === Op.UPDATE, 'selection is only valid on requests');
      request = this.request(encode ? input.get(4) : input.select, encode, input);
      if (encode) { output.select = request.value; context = request.context; } else output.set(4, request.value);
    }
    const native = encode ? input : output, current = context ?? this.#operations.get(native.get(2));
    if (encode ? input.has(9) : own(input, 'data')) {
      const data = encode ? input.get(9) : input.data; let type, plan, streams;
      if (op === Op.UPDATE) type = encode ? context?.plans[0].method.input : request?.methods[0]?.input;
      else if (op === Op.INPUT) { check(current?.plans[0].method.input.kind === 'stream', 'input has no open typed operation'); type = current.plans[0].method.input.inner; }
      else if (op === Op.RESULT) {
        const branch = current?.plans[native.get(8) - 1]; check(branch, 'result has no request projection');
        if (branch.suppressed) { check(data === null, 'suppressed update result must be null'); if (encode) output.data = null; else output.set(9, null); }
        else { plan = branch.output; type = plan.type; streams = current.streams; }
      } else if (op === Op.STREAM_ITEM) {
        plan = current?.streams.get(native.get(11)); check(plan, 'stream item has no declared type'); type = plan.type; streams = current.streams;
      } else fail('json', 'data is not permitted on this event');
      if (type) { const converted = application(type, data, encode, plan, streams); if (encode) output.data = converted; else output.set(9, converted); }
      else check(op === Op.RESULT && data === null, 'data has no declared type');
    }
    if (!encode && request) {
      const plans = this.#session.descriptor.bind(output, this.#session.roles).map((bound, index) => ({ ...bound, output: namedPlan(bound.output, request.aliases[index]) }));
      context = { plans, streams: new Map() };
    }
    return { output, context };
  }
  commit(event, context) {
    if (context) this.#operations.set(event.get(2), context);
    if (event.get(1) === Op.COMPLETE || event.get(1) === Op.REJECT) this.#operations.delete(event.get(2));
  }
}
