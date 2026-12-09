// Example-only name restoration for the descriptor and a decoded query plan.
// Descriptions are annotations; they are never added to the encoded payload.
import { Op, StreamRef } from '../../libs/js/src/index.mjs';

const operationNames = new Map(Object.entries(Op).map(([name, value]) => [value, name.toLowerCase()]));
const envelopeNames = new Map([
  [1, 'op'], [2, 'requestId'], [3, 'seq'], [4, 'select'], [5, 'options'],
  [6, 'branches'], [7, 'flow'], [8, 'branchId'], [9, 'data'], [10, 'error'],
  [11, 'streamId'], [12, 'itemSeq'], [13, 'position'], [14, 'status'],
  [15, 'reason'], [16, 'summary'], [17, 'target'], [18, 'items'], [255, 'meta'],
]);
const primitives = new Set(['bool', 'string', 'bytes', 'i32', 'u32', 'i64', 'u64', 'f64', 'decimal']);
const description = (label, note, children) => ({ label, ...(note ? { note } : {}), ...(children ? { children } : {}) });
const requireValue = (condition, message) => { if (!condition) throw new Error(`Example annotation: ${message}`); };
const joinNotes = (...parts) => parts.filter(Boolean).join('; ');

export function createEventDescriber(descriptor) {
  const models = new Map(descriptor.models.map(model => [model.name, model]));
  const enums = new Map(descriptor.enums.map(value => [value.name, new Map(value.values)]));
  const apis = new Map(descriptor.apis.map(api => [api.id, api]));
  const branches = new Map(), streams = new Map();

  function parseType(text) {
    text = text.trim();
    if (text.endsWith('?')) return { kind: 'nullable', inner: parseType(text.slice(0, -1)), text };
    const generic = /^(list|stream)<(.+)>$/.exec(text);
    if (generic) {
      const parts = []; let depth = 0, start = 0;
      for (let i = 0; i < generic[2].length; i++) {
        const char = generic[2][i];
        if (char === '<') depth++;
        else if (char === '>') depth--;
        else if (char === ',' && depth === 0) { parts.push(generic[2].slice(start, i).trim()); start = i + 1; }
      }
      parts.push(generic[2].slice(start).trim());
      requireValue(parts.length === (generic[1] === 'list' ? 1 : 2), `unsupported type ${text}`);
      if (generic[1] === 'stream') requireValue(['finite', 'open'].includes(parts[1]), `unknown stream mode in ${text}`);
      return { kind: generic[1], inner: parseType(parts[0]), mode: parts[1], text };
    }
    const kind = models.has(text) ? 'model' : enums.has(text) ? 'enum' : primitives.has(text) ? 'scalar' : null;
    requireValue(kind, `unknown descriptor type ${text}`);
    return { kind, name: text, text };
  }

  function itemType(type) {
    while (type.inner) type = type.inner;
    return type;
  }

  function projection(type, selection) {
    const atom = itemType(type);
    if (!selection) {
      requireValue(atom.kind !== 'model', `model ${atom.name} requires a child selection`);
      return { type };
    }
    requireValue(atom.kind === 'model', `selection requires a model, got ${type.text}`);
    const model = models.get(atom.name);
    const fields = selection.map((selected, index) => {
      const id = selected instanceof Map ? selected.get(1) : selected;
      const field = model.fields.find(field => field.id === id);
      requireValue(field, `unknown field ID ${id} in ${model.name}`);
      return { model: model.name, field, slot: index + 1,
        projection: projection(parseType(field.type), selected instanceof Map ? selected.get(2) : undefined) };
    });
    return { type, fields };
  }

  function selectionDescription(selection, plan, label) {
    const children = new Map(selection.map((selected, index) => {
      const entry = plan.fields[index], path = `${label}[${index}]`;
      const note = `fieldId=${entry.field.id} -> ${entry.model}.${entry.field.name}; output slot=${entry.slot}; type=${entry.field.type}`;
      const nested = selected instanceof Map ? new Map([
        [1, description(`${path}.field`, `fieldId=${entry.field.id} -> ${entry.model}.${entry.field.name}`)],
        [2, selectionDescription(selected.get(2), entry.projection, `${path}.selection`)],
      ]) : undefined;
      return [index, description(path, note, nested)];
    }));
    return description(label, `selection for ${plan.type.text}; output slots start at 1`, children);
  }

  function dataDescription(value, plan, label, note) {
    let type = plan.type;
    if (type.kind === 'nullable') {
      if (value === null) return description(label, joinNotes(note, `null ${type.text}`));
      return dataDescription(value, { ...plan, type: type.inner }, label, note);
    }
    if (type.kind === 'stream') {
      requireValue(value instanceof StreamRef, `expected a StreamRef for ${label}: ${type.text}`);
      requireValue(!streams.has(value.streamId), `stream ID ${value.streamId} was already described`);
      requireValue(value.mode === (type.mode === 'open' ? 1 : 0), `stream mode disagrees with ${type.text}`);
      streams.set(value.streamId, { plan: { ...plan, type: type.inner }, origin: label });
      return description(label, joinNotes(note, `items use ${type.inner.text} projection`));
    }
    if (type.kind === 'list') {
      requireValue(Array.isArray(value), `expected a list for ${label}`);
      return description(label, note, new Map(value.map((item, index) =>
        [index, dataDescription(item, { ...plan, type: type.inner }, `${label}[${index}]`, `type=${type.inner.text}`)])));
    }
    if (type.kind === 'model') {
      requireValue(value instanceof Map, `expected a projected ${type.name} map at ${label}`);
      const children = new Map();
      for (const [slot, item] of value) {
        const entry = plan.fields[slot - 1];
        requireValue(entry, `unknown output slot ${slot} in ${type.name}`);
        children.set(slot, dataDescription(item, entry.projection, `${label}.${entry.field.name}`,
          `slot ${slot} -> ${entry.model}.${entry.field.name}; fieldId=${entry.field.id}; type=${entry.field.type}`));
      }
      return description(label, note, children);
    }
    if (type.kind === 'enum') {
      const variant = enums.get(type.name).get(value);
      requireValue(variant !== undefined, `unknown ${type.name} value ${value}`);
      note = joinNotes(note, `${type.name}.${variant}`);
    }
    return description(label, note);
  }

  function branchDescription(value, index, label) {
    const api = apis.get(value.get(1));
    requireValue(api, `unknown API ID ${value.get(1)}`);
    const method = api.methods.find(method => method.id === value.get(2));
    requireValue(method, `unknown method ID ${value.get(2)} in ${api.name}`);
    const name = `${api.name}.${method.name}`, plan = projection(parseType(method.returns), value.get(4));
    branches.set(index + 1, { name, plan });
    const argumentsDescription = new Map();
    for (const [id, argumentValue] of value.get(3)) {
      const argument = method.args.find(argument => argument.id === id);
      requireValue(argument, `unknown argument ID ${id} in ${name}`);
      argumentsDescription.set(id, dataDescription(argumentValue, { type: parseType(argument.type) }, `${label}.args.${argument.name}`,
        `argumentId=${id}; type=${argument.type}`));
    }
    return description(label, `branchId=${index + 1}; ${name} -> ${method.returns}`, new Map([
      [1, description(`${label}.api`, `${api.name}; apiId=${api.id}`)],
      [2, description(`${label}.method`, `${name}; methodId=${method.id}`)],
      [3, description(`${label}.args`, undefined, argumentsDescription)],
      [4, selectionDescription(value.get(4), plan, `${label}.selection`)],
    ]));
  }

  function protocolMap(value, label, fields) {
    return description(label, undefined, new Map([...value.keys()].map(key => {
      requireValue(fields[key], `unknown protocol key ${key} in ${label}`);
      return [key, description(`${label}.${fields[key]}`)];
    })));
  }

  function branchName(id) {
    requireValue(branches.has(id), `unknown branch ID ${id}`);
    return branches.get(id).name;
  }

  function streamPlan(id) {
    requireValue(streams.has(id), `unknown stream ID ${id}`);
    return streams.get(id);
  }

  return function describeEvent(event) {
    const op = event.get(1), children = new Map();
    requireValue(operationNames.has(op), `unknown operation ${op}`);
    for (const key of event.keys()) {
      requireValue(envelopeNames.has(key), `unknown envelope key ${key}`);
      children.set(key, description(envelopeNames.get(key)));
    }
    children.set(1, description('op', operationNames.get(op)));
    children.set(3, description('seq', `${[Op.QUERY, Op.CREDIT, Op.CANCEL].includes(op) ? 'client' : 'server'} sequence`));
    if (op === Op.QUERY) {
      requireValue(branches.size === 0, 'only one query can be described per operation');
      const selected = event.get(4);
      children.set(4, description('select', 'numeric AST', new Map([
        [1, description('select.format', 'AST-v1')],
        [2, description('select.contract', 'SHA-256 of the descriptor; 32 bytes')],
        [3, description('select.branches', undefined, new Map(selected.get(3).map((branch, index) =>
          [index, branchDescription(branch, index, `select.branches[${index}]`)])))],
      ])));
    }
    if (event.has(5)) children.set(5, description('options', undefined, new Map([...event.get(5)].map(([key, value]) => {
      requireValue(key === 1, `unknown options key ${key}`);
      return [key, description('options.flow', ['transport', 'credit'][value])];
    }))));
    if (event.has(6)) children.set(6, description('branches', undefined, new Map(event.get(6).map((id, index) =>
      [index, description(`branches[${index}]`, `branchId=${id} -> ${branchName(id)}`)]))));
    if (event.has(7)) children.set(7, description('flow', ['transport', 'credit'][event.get(7)]));
    if (event.has(8)) children.set(8, description('branchId', branchName(event.get(8))));
    if (op === Op.RESULT) {
      const branch = branches.get(event.get(8));
      children.set(9, dataDescription(event.get(9), branch.plan, 'data', `branch ${event.get(8)} -> ${branch.name}; type=${branch.plan.type.text}`));
    } else if (op === Op.STREAM_ITEM) {
      const stream = streamPlan(event.get(11));
      children.set(9, dataDescription(event.get(9), stream.plan, 'data', `stream ${event.get(11)} from ${stream.origin}; type=${stream.plan.type.text}`));
    }
    if (event.has(10)) children.set(10, protocolMap(event.get(10), 'error', { 1: 'code', 2: 'message', 3: 'retryable' }));
    if (event.has(11)) {
      const stream = streamPlan(event.get(11));
      children.set(11, description('streamId', `declared at ${stream.origin}; item type=${stream.plan.type.text}`));
    }
    if (event.has(12)) children.set(12, description('itemSeq', 'item sequence within this stream'));
    if (event.has(14)) children.set(14, description('status', (op === Op.STREAM_END
      ? ['success', 'error', 'cancelled'] : ['success', 'failed', 'cancelled', 'partial'])[event.get(14)]));
    if (event.has(15)) children.set(15, description('reason', ['finished', 'deadline', 'cancelled'][event.get(15)]));
    if (event.has(16)) children.set(16, description('summary', undefined, new Map([
      [1, protocolMap(event.get(16).get(1), 'summary.roots', { 1: 'total', 2: 'succeeded', 3: 'failed', 4: 'cancelled' })],
      [2, protocolMap(event.get(16).get(2), 'summary.streams', { 1: 'opened', 2: 'succeeded', 3: 'failed', 4: 'cancelled' })],
    ])));
    if (event.has(17)) children.set(17, description('target', ['request', 'stream'][event.get(17)]));
    if (event.has(18)) children.set(18, description('items', 'additional credit permits'));
    if (event.has(255)) children.set(255, description('meta', 'application metadata with numeric extension IDs'));
    return description('event', operationNames.get(op), children);
  };
}
