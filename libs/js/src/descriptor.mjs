import { createValueCodec } from './codec.mjs';
import { Decimal, Float64, I64, StreamRef, U64, MAX_U32, integer, fail } from './types.mjs';

const values = createValueCodec();
const scalars = new Set(['bool', 'string', 'bytes', 'i32', 'u32', 'i64', 'u64', 'f64', 'decimal']);
const check = (condition, message) => { if (!condition) fail('descriptor', message); };
const nonempty = value => typeof value === 'string' && value.length > 0;
function exact(value, required, optional = [], label = 'record') {
  check(value instanceof Map, `${label} must be a numeric map`);
  for (const key of required) check(value.has(key), `${label} is missing key ${key}`);
  for (const key of value.keys()) check(required.includes(key) || optional.includes(key), `${label} has an unknown key`);
  return value;
}
function array(value, label) { check(Array.isArray(value), `${label} must be an array`); return value; }
function uniqueNames(items, label) {
  const found = new Set();
  for (const name of items) { check(nonempty(name) && !found.has(name), `invalid or duplicate ${label}`); found.add(name); }
  return found;
}
function records(items, label, nameKey = 2) {
  array(items, label); const ids = new Set(), names = new Set();
  for (const item of items) {
    check(item instanceof Map, `${label} item must be a map`);
    integer(item.get(1), 1, MAX_U32, `${label} ID`);
    check(!ids.has(item.get(1)) && nonempty(item.get(nameKey)) && !names.has(item.get(nameKey)), `duplicate or invalid ${label} ID/name`);
    ids.add(item.get(1)); names.add(item.get(nameKey));
  }
}
function hasVoid(type) { return type.kind === 'void' || (type.inner && hasVoid(type.inner)); }
function atom(type) { while (type.inner) type = type.inner; return type; }

/** A validated, owned numeric discovery descriptor. */
export class Descriptor {
  #value; #models = new Map(); #types = new Map(); #apis = new Map(); #roles = new Map(); #auth;
  constructor(value) {
    this.#value = values.decode(values.encode(value));
    exact(this.#value, [1, 2, 3, 4, 5], [6, 7], 'descriptor');
    check(this.#value.get(1) === 1, 'unsupported descriptor format');
    const models = array(this.#value.get(2), 'models'), apis = array(this.#value.get(3), 'APIs');
    const unions = array(this.#value.get(6) ?? [], 'unions'), enums = array(this.#value.get(7) ?? [], 'enums');
    records(models, 'model'); records(apis, 'API'); records(unions, 'union'); records(enums, 'enum');
    for (const [kind, declarations] of [['model', models], ['union', unions], ['enum', enums]]) {
      for (const item of declarations) {
        exact(item, [1, 2, 3], [], kind);
        const name = item.get(2);
        check(!scalars.has(name) && name !== 'void' && !this.#types.has(name), 'type names must be distinct');
        const entry = { kind, id: item.get(1), name, raw: item, members: new Map() };
        this.#types.set(name, entry); if (kind === 'model') this.#models.set(entry.id, entry);
      }
    }
    for (const entry of this.#types.values()) {
      const members = array(entry.raw.get(3), `${entry.kind} members`); records(members, `${entry.kind} member`);
      let previous = 0;
      for (const member of members) {
        exact(member, entry.kind === 'enum' ? [1, 2] : [1, 2, 3], [], `${entry.kind} member`);
        if (entry.kind === 'model') { check(member.get(1) > previous, 'model field IDs must increase'); previous = member.get(1); }
        const item = { id: member.get(1), name: member.get(2) };
        if (entry.kind !== 'enum') { item.type = this.parseType(member.get(3)); check(!hasVoid(item.type), 'void is only a method result'); }
        entry.members.set(item.id, item);
      }
      if (entry.kind === 'union' || entry.kind === 'enum') check(members.length > 0, `${entry.kind} must have members`);
    }
    for (const api of apis) {
      exact(api, [1, 2, 3], [], 'API'); const methods = array(api.get(3), 'methods'); records(methods, 'method');
      const entry = { id: api.get(1), name: api.get(2), methods: new Map() };
      for (const method of methods) {
        const mode = method.get(3); check(mode === 1 || mode === 2, 'unsupported method mode');
        exact(method, mode === 2 ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6], [], 'method');
        check(this.#models.has(method.get(4)), 'method entity must reference a model');
        const args = array(method.get(5), 'arguments'); records(args, 'argument');
        const argumentTypes = new Map();
        for (const arg of args) {
          exact(arg, [1, 2, 3], [], 'argument'); const type = this.parseType(arg.get(3));
          check(!hasVoid(type) && !this.containsStream(type), 'arguments cannot contain void or streams'); argumentTypes.set(arg.get(1), { name: arg.get(2), type });
        }
        const result = this.parseType(method.get(6));
        check(!hasVoid(result) || result.kind === 'void', 'void cannot be wrapped');
        if (mode === 1) check(['model', 'union'].includes(atom(result).kind), 'read result must have a model or union projection');
        let input;
        if (mode === 2) {
          input = this.parseType(method.get(7)); check(!hasVoid(input), 'update input cannot be void');
          check(!this.containsStream(input.kind === 'stream' ? input.inner : input), 'update input allows only a direct outer stream');
        }
        entry.methods.set(method.get(1), { id: method.get(1), name: method.get(2), mode, entity: method.get(4), args: argumentTypes, result, input });
      }
      this.#apis.set(entry.id, entry);
    }
    const roles = array(this.#value.get(4), 'roles');
    uniqueNames(roles.map(role => { exact(role, [1, 2], [], 'role'); return role.get(1); }), 'role name');
    for (const role of roles) {
      const grants = array(role.get(2), 'grants').map(grant => {
        exact(grant, [1, 2], [], 'grant'); const entity = grant.get(1), modes = array(grant.get(2), 'grant modes');
        integer(entity, 0, MAX_U32, 'grant entity'); check(entity === 0 || this.#models.has(entity), 'grant references an unknown entity');
        check(modes.length > 0 && new Set(modes).size === modes.length, 'grant modes must be nonempty and unique');
        check(modes.every(mode => mode === 1 || mode === 2) || (modes.length === 1 && modes[0] === 0), 'invalid wildcard or method mode');
        return { entity, modes: [...modes] };
      });
      this.#roles.set(role.get(1), grants);
    }
    const auth = exact(this.#value.get(5), [1, 2, 3, 4, 5, 6], [], 'auth');
    check(typeof auth.get(1) === 'boolean', 'auth.required must be boolean');
    const algorithms = array(auth.get(4), 'algorithms'), anonymousRoles = array(auth.get(5), 'anonymous roles');
    uniqueNames(algorithms, 'algorithm'); uniqueNames(anonymousRoles, 'anonymous role');
    check(algorithms.every(alg => alg === 'HS256' || alg === 'Ed25519'), 'unsupported JWT algorithm');
    check(auth.get(6) === 'lita+jwt', 'unsupported JWT token type');
    check(anonymousRoles.every(role => this.#roles.has(role)), 'unknown anonymous role');
    if (auth.get(1)) check(anonymousRoles.length === 0, 'required auth forbids anonymous roles');
    if (!algorithms.length) check(auth.get(1) === false && auth.get(2) === '' && auth.get(3) === '', 'disabled auth must have empty issuer/audience');
    else check(nonempty(auth.get(2)) && nonempty(auth.get(3)), 'enabled auth requires issuer and audience');
    this.#auth = Object.freeze({ required: auth.get(1), issuer: auth.get(2), audience: auth.get(3),
      algorithms: Object.freeze([...algorithms]), anonymousRoles: Object.freeze([...anonymousRoles]), tokenType: auth.get(6) });
  }
  get value() { return values.decode(values.encode(this.#value)); }
  get auth() { return this.#auth; }
  get roleNames() { return [...this.#roles.keys()]; }
  containsStream(type, visited = new Set()) {
    if (type.kind === 'stream') return true;
    if (type.inner) return this.containsStream(type.inner, visited);
    if (type.kind !== 'model' && type.kind !== 'union') return false;
    if (visited.has(type.name)) return false; visited.add(type.name);
    return [...type.definition.members.values()].some(member => this.containsStream(member.type, visited));
  }
  async fingerprint() {
    if (!globalThis.crypto?.subtle) fail('crypto', 'WebCrypto is required for discovery fingerprints');
    return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', values.encode(this.#value)));
  }
  parseType(text, depth = 0) {
    check(typeof text === 'string' && text.length > 0 && text.length <= 4096 && depth <= 64, 'invalid type expression');
    text = text.trim();
    if (text.endsWith('?')) return { kind: 'nullable', inner: this.parseType(text.slice(0, -1), depth + 1), text };
    const generic = /^(list|stream)<(.+)>$/.exec(text);
    if (generic) {
      const parts = []; let level = 0, start = 0;
      for (let i = 0; i < generic[2].length; i++) {
        const char = generic[2][i]; if (char === '<') level++; else if (char === '>') level--;
        else if (char === ',' && level === 0) { parts.push(generic[2].slice(start, i).trim()); start = i + 1; }
        check(level >= 0, 'unbalanced type expression');
      }
      check(level === 0, 'unbalanced type expression'); parts.push(generic[2].slice(start).trim());
      check(parts.length === (generic[1] === 'list' ? 1 : 2), 'invalid type parameters');
      if (generic[1] === 'stream') check(parts[1] === 'finite' || parts[1] === 'open', 'invalid stream mode');
      return { kind: generic[1], inner: this.parseType(parts[0], depth + 1), mode: parts[1] === 'open' ? 1 : 0, text };
    }
    if (text === 'void') return { kind: 'void', text };
    if (scalars.has(text)) return { kind: 'scalar', name: text, text };
    const named = this.#types.get(text); check(named, 'unknown named type');
    return { kind: named.kind, name: text, definition: named, text };
  }
  requireRoles(roles) {
    check(Array.isArray(roles), 'roles must be an array'); uniqueNames(roles, 'role');
    check(roles.every(role => this.#roles.has(role)), 'unknown role');
  }
  authorize(roles, entity, mode) {
    this.requireRoles(roles);
    if (!roles.some(role => this.#roles.get(role).some(grant =>
      (grant.entity === 0 || grant.entity === entity) && (grant.modes.includes(0) || grant.modes.includes(mode))))) {
      fail('forbidden', 'role permissions do not allow this entity and mode');
    }
  }
  projection(type, selection, roles, depth = 0) {
    check(depth <= 64 && Array.isArray(selection) && selection.length > 0, 'invalid projection');
    const base = atom(type); check(base.kind === 'model' || base.kind === 'union', 'projection requires a model or union');
    if (base.kind === 'model') this.authorize(roles, base.definition.id, 1);
    const fields = selection.map(selected => {
      const id = selected instanceof Map ? selected.get(1) : selected;
      const member = base.definition.members.get(id); check(member, 'projection references an unknown field or variant');
      const child = selected instanceof Map ? selected.get(2) : undefined;
      let plan;
      if (child) plan = this.projection(member.type, child, roles, depth + 1);
      else { check(!['model', 'union'].includes(atom(member.type).kind), 'nested model or union requires a selection'); plan = { type: member.type }; }
      return { id, plan };
    });
    if (base.kind === 'union') check(new Set(fields.map(field => field.id)).size === fields.length, 'duplicate union selection variant');
    return { type, fields };
  }
  bind(event, roles) {
    const updating = event.get(1) === 4;
    return event.get(4).get(3).map(branch => {
      const api = this.#apis.get(branch.get(1)); check(api, 'unknown API');
      const method = api.methods.get(branch.get(2)); check(method, 'unknown method');
      check(method.mode === (updating ? 2 : 1), 'method mode does not match operation');
      this.authorize(roles, method.entity, method.mode);
      const args = branch.get(3);
      for (const [id, value] of args) { const arg = method.args.get(id); check(arg, 'unknown argument'); this.validateFull(arg.type, value); }
      for (const id of method.args.keys()) check(args.has(id), 'missing required argument');
      const fields = branch.get(4), suppressed = updating && fields.length === 0;
      if (method.result.kind === 'void') check(suppressed, 'void result requires an empty selection');
      const output = suppressed ? null : this.projection(method.result, fields, roles);
      if (updating) {
        if (method.input.kind === 'stream') check(!event.has(9), 'stream input forbids initial data');
        else { check(event.has(9), 'unary update requires input data'); this.validateFull(method.input, event.get(9)); }
      }
      return { method, output, suppressed };
    });
  }
  validateFull(type, value, depth = 0) {
    check(depth <= 64, 'input type nesting exceeds limit');
    if (type.kind === 'nullable') { if (value === null) return; return this.validateFull(type.inner, value, depth + 1); }
    if (type.kind === 'list') { check(Array.isArray(value), 'expected input list'); for (const item of value) this.validateFull(type.inner, item, depth + 1); return; }
    if (type.kind === 'stream' || type.kind === 'void') fail('type', 'input values cannot contain stream references or void');
    if (type.kind === 'model') {
      check(value instanceof Map, 'expected input object');
      for (const [id, item] of value) { const field = type.definition.members.get(id); check(field, 'unknown input field'); this.validateFull(field.type, item, depth + 1); }
      for (const id of type.definition.members.keys()) check(value.has(id), 'missing required input field');
      return;
    }
    if (type.kind === 'union') {
      exact(value, [1, 2], [], 'union value'); const variant = type.definition.members.get(value.get(1)); check(variant, 'unknown union variant');
      this.validateFull(variant.type, value.get(2), depth + 1); return;
    }
    this.scalar(type, value);
  }
  scalar(type, value) {
    if (type.kind === 'enum') { check(type.definition.members.has(value), 'invalid enum value'); return; }
    const nativeInteger = typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0);
    const valid = { bool: typeof value === 'boolean', string: typeof value === 'string', bytes: value instanceof Uint8Array,
      i32: nativeInteger && value >= -2147483648 && value <= 2147483647,
      u32: nativeInteger && value >= 0 && value <= MAX_U32, i64: value instanceof I64, u64: value instanceof U64,
      f64: value instanceof Float64, decimal: value instanceof Decimal };
    check(valid[type.name] === true, 'value does not match its declared scalar type');
  }
  validateOutput(plan, value, register, depth = 0) {
    check(depth <= 64, 'output type nesting exceeds limit'); const type = plan.type;
    if (type.kind === 'nullable') { if (value === null) return; return this.validateOutput({ ...plan, type: type.inner }, value, register, depth + 1); }
    if (type.kind === 'stream') {
      check(value instanceof StreamRef && value.mode === type.mode, 'stream reference does not match declared mode');
      register(value, { ...plan, type: type.inner }); return;
    }
    if (type.kind === 'list') { check(Array.isArray(value), 'expected output list'); for (const item of value) this.validateOutput({ ...plan, type: type.inner }, item, register, depth + 1); return; }
    if (type.kind === 'model') {
      check(value instanceof Map && value.size === plan.fields.length, 'projected output must contain every selected slot');
      for (let i = 0; i < plan.fields.length; i++) { check(value.has(i + 1), 'missing output slot'); this.validateOutput(plan.fields[i].plan, value.get(i + 1), register, depth + 1); }
      return;
    }
    if (type.kind === 'union') {
      exact(value, [1, 2], [], 'union value'); const selected = plan.fields.find(field => field.id === value.get(1)); check(selected, 'unknown or unselected union variant');
      this.validateOutput(selected.plan, value.get(2), register, depth + 1); return;
    }
    this.scalar(type, value);
  }
}

export function variant(id, value) {
  integer(id, 1, MAX_U32, 'variant ID'); const result = new Map([[1, id], [2, value]]);
  values.encode(result); return result;
}
