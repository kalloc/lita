// Human-readable views of validated session fixtures; these are not a wire codec.
import { createHash } from 'node:crypto';
import { Codec, Descriptor, Op, StreamRef, fromTagged, toTagged, toHex } from '../../libs/js/src/index.mjs';

const names = new Map(Object.entries(Op).map(([name, value]) => [value, name.toLowerCase()]));
const modes = ['*', 'read', 'update'];
const flow = ['transport', 'credit'];
const atom = type => type.inner ? atom(type.inner) : type;
const record = (value, fields) => Object.fromEntries([...value].map(([key, child]) => {
  if (!fields[key]) throw new Error(`Unknown diagnostic record key ${key}`);
  return [fields[key], scalar(child)];
}));

// Keep exact types visible, including small i64/u64 values and decimal scale.
// Numeric maps without a known descriptor mapping remain explicit map entries.
export function scalar(value) {
  const [tag, first, second, third] = toTagged(value);
  switch (tag) {
    case 'null': return null;
    case 'bool': case 'str': return first;
    case 'int': return typeof value === 'number' ? value : { $type: 'integer', value: first };
    case 'i64': case 'u64': case 'bigint': return { $type: tag, value: first };
    case 'decimal': return { $type: tag, exponent: first, coefficient: second };
    case 'float64': return { $type: tag, bits: first };
    case 'bin': return { $type: 'bytes', hex: first };
    case 'stream': return { $type: tag, streamId: first, mode: ['finite', 'open'][second], order: ['source', 'readiness'][third] };
    case 'array': return value.map(scalar);
    case 'map': return { $type: 'numericMap', entries: [...value].map(([key, child]) => [key, scalar(child)]) };
    default: throw new Error(`Unsupported diagnostic type ${tag}`);
  }
}

function memberValue(type, value) {
  if (type.kind !== 'enum') return scalar(value);
  const member = type.definition.members.get(value);
  if (!member) throw new Error(`Unknown ${type.name} enum member ${value}`);
  return { $type: 'enum', name: type.name, code: value, member: member.name };
}

function put(output, name, value) {
  if (Object.hasOwn(output, name)) throw new Error(`Duplicate selected name ${name} cannot be shown as one JSON member`);
  // defineProperty also handles names such as __proto__ as ordinary data.
  Object.defineProperty(output, name, { value, enumerable: true, configurable: true, writable: true });
}

function fullValue(type, value) {
  if (type.kind === 'nullable') return value === null ? null : fullValue(type.inner, value);
  if (type.kind === 'list') return value.map(item => fullValue(type.inner, item));
  if (type.kind === 'model') {
    const output = {};
    for (const [id, child] of value) {
      const field = type.definition.members.get(id);
      if (!field) throw new Error(`Unknown ${type.name} input field ${id}`);
      put(output, field.name, fullValue(field.type, child));
    }
    return output;
  }
  if (type.kind === 'union') {
    const variantId = value.get(1), variant = type.definition.members.get(variantId);
    if (!variant) throw new Error(`Unknown ${type.name} variant ${variantId}`);
    return { $type: 'union', name: type.name, variantId, variant: variant.name, value: fullValue(variant.type, value.get(2)) };
  }
  if (type.kind === 'stream' || type.kind === 'void') throw new Error('No stream or void values in input DTOs');
  return memberValue(type, value);
}

function outputValue(plan, value, streams) {
  const { type } = plan;
  if (type.kind === 'nullable') return value === null ? null : outputValue({ ...plan, type: type.inner }, value, streams);
  if (type.kind === 'list') return value.map(item => outputValue({ ...plan, type: type.inner }, item, streams));
  if (type.kind === 'stream') {
    if (!(value instanceof StreamRef) || streams.has(value.streamId)) throw new Error('Invalid diagnostic stream declaration');
    streams.set(value.streamId, { ...plan, type: type.inner });
    return scalar(value);
  }
  if (type.kind === 'model') {
    const output = {};
    for (const [index, selected] of plan.fields.entries()) {
      const field = type.definition.members.get(selected.id);
      if (!field || !value.has(index + 1)) throw new Error('Missing selected field or output slot');
      put(output, field.name, outputValue(selected.plan, value.get(index + 1), streams));
    }
    return output;
  }
  if (type.kind === 'union') {
    const variantId = value.get(1), variant = type.definition.members.get(variantId);
    const selected = plan.fields.find(field => field.id === variantId);
    if (!variant || !selected) throw new Error('Unknown or unselected diagnostic union variant');
    return { $type: 'union', name: type.name, variantId, variant: variant.name,
      value: outputValue(selected.plan, value.get(2), streams) };
  }
  return memberValue(type, value);
}

function selection(plan) {
  if (!plan) return [];
  const type = atom(plan.type);
  return plan.fields.map((selected, index) => {
    const member = type.definition.members.get(selected.id);
    const result = type.kind === 'union'
      ? { variantId: member.id, variant: member.name, type: member.type.text }
      : { slot: index + 1, fieldId: member.id, field: member.name, type: member.type.text };
    if (selected.plan.fields) result.select = selection(selected.plan);
    return result;
  });
}

export function readableDescriptor(value) {
  const models = value.get(2), entities = new Map(models.map(model => [model.get(1), model.get(2)]));
  const fields = list => list.map(field => ({ id: field.get(1), name: field.get(2), type: field.get(3) }));
  const auth = value.get(5);
  return {
    format: value.get(1),
    models: models.map(model => ({ id: model.get(1), name: model.get(2), fields: fields(model.get(3)) })),
    apis: value.get(3).map(api => ({ id: api.get(1), name: api.get(2), methods: api.get(3).map(method => ({
      id: method.get(1), name: method.get(2), mode: modes[method.get(3)], entityId: method.get(4), entity: entities.get(method.get(4)),
      arguments: fields(method.get(5)), result: method.get(6), ...(method.has(7) ? { input: method.get(7) } : {}),
    })) })),
    roles: value.get(4).map(role => ({ name: role.get(1), grants: role.get(2).map(grant => ({
      entityId: grant.get(1), entity: grant.get(1) === 0 ? '*' : entities.get(grant.get(1)),
      modeCodes: grant.get(2), modes: grant.get(2).map(mode => modes[mode]),
    })) })),
    auth: { required: auth.get(1), issuer: auth.get(2), audience: auth.get(3), algorithms: auth.get(4), anonymousRoles: auth.get(5), tokenType: auth.get(6) },
    unions: (value.get(6) ?? []).map(union => ({ id: union.get(1), name: union.get(2), variants: fields(union.get(3)) })),
    enums: (value.get(7) ?? []).map(item => ({ id: item.get(1), name: item.get(2), members: item.get(3).map(member => ({ code: member.get(1), name: member.get(2) })) })),
  };
}

export function readableExchange(name, fixture) {
  const descriptor = new Descriptor(fromTagged(fixture.descriptor)), raw = descriptor.value;
  const apis = new Map(raw.get(3).map(api => [api.get(1), api.get(2)]));
  let roles = [...descriptor.auth.anonymousRoles];
  const operations = new Map(), timeline = [];
  for (const item of fixture.steps) {
    const event = fromTagged(item.event), op = event.get(1), requestId = event.get(2);
    const row = { direction: item.direction, op, event: names.get(op), requestId, seq: event.get(3) };
    if (op === Op.AUTHENTICATED) roles = [...event.get(21).get(2)];
    if (op === Op.QUERY || op === Op.UPDATE) operations.set(requestId, { branches: descriptor.bind(event, roles), streams: new Map() });
    const operation = operations.get(requestId);
    for (const [key, value] of event) {
      switch (key) {
        case 1: case 2: case 3: break;
        case 4: row.select = { format: value.get(1), ...(value.has(2) ? { contractHex: toHex(value.get(2)) } : {}), branches: value.get(3).map((branch, index) => {
          const bound = operation.branches[index], args = {};
          for (const [id, arg] of branch.get(3)) {
            const field = bound.method.args.get(id);
            put(args, field.name, fullValue(field.type, arg));
          }
          return { branchId: index + 1, apiId: branch.get(1), api: apis.get(branch.get(1)), methodId: bound.method.id,
            method: bound.method.name, arguments: args, resultType: bound.method.result.text,
            ...(bound.method.input ? { inputType: bound.method.input.text } : {}), select: selection(bound.output) };
        }) }; break;
        case 5: row.options = value.has(1) ? { flow: flow[value.get(1)] } : {}; break;
        case 6: row.branches = scalar(value); break;
        case 7: row.flow = flow[value]; break;
        case 8: row.branchId = value; break;
        case 9: {
          if (!operation) throw new Error('Data has no bound operation');
          if (op === Op.INPUT || op === Op.UPDATE) {
            const input = operation.branches[0].method.input;
            row.data = fullValue(op === Op.INPUT ? input.inner : input, value);
          } else if (op === Op.RESULT) {
            const bound = operation.branches[event.get(8) - 1];
            row.data = bound.suppressed ? null : outputValue(bound.output, value, operation.streams);
          } else if (op === Op.STREAM_ITEM) {
            const plan = operation.streams.get(event.get(11));
            if (!plan) throw new Error('Stream item has no declared output plan');
            row.data = outputValue(plan, value, operation.streams);
          } else throw new Error('Unsupported event data');
          break;
        }
        case 10: row.error = record(value, { 1: 'code', 2: 'message', 3: 'retryable' }); break;
        case 11: row.streamId = value; break;
        case 12: row.itemSeq = value; break;
        case 13: row.position = value; break;
        case 14: row.status = (op === Op.STREAM_END ? ['success', 'error', 'cancelled'] : ['success', 'failed', 'cancelled', 'partial'])[value]; break;
        case 15: row.reason = ['finished', 'deadline', 'cancelled'][value]; break;
        case 16: row.summary = { roots: record(value.get(1), { 1: 'total', 2: 'succeeded', 3: 'failed', 4: 'cancelled' }),
          streams: record(value.get(2), { 1: 'opened', 2: 'succeeded', 3: 'failed', 4: 'cancelled' }) }; break;
        case 17: row.target = ['request', 'stream'][value]; break;
        case 18: row.items = value; break;
        case 19: row.descriptor = readableDescriptor(value); break;
        case 20: row.token = value; break;
        case 21: row.principal = record(value, { 1: 'subject', 2: 'roles', 3: 'expiresAt' }); break;
        case 22: row.ackMode = ['none', 'optional', 'required'][value]; break;
        case 23: row[op === Op.INPUT_END ? 'lastPacketId' : 'packetId'] = value; break;
        case 24: row.contractHex = toHex(value); break;
        case 255: row.meta = scalar(value); break;
        default: throw new Error(`Unknown diagnostic envelope key ${key}`);
      }
    }
    timeline.push(row);
  }
  return { format: 'lita-session-readable/1', profile: '0.6', representation: 'diagnostic-not-wire', scenario: name,
    fixtureOnly: true, clock: fixture.now,
    note: 'Schema metadata below is fixture context, not transmitted by connect or application requests. Names are restored from the selected descriptor and projection. MessagePack is the wire format; client.ndjson and server.ndjson preserve exact numeric records and types.',
    schema: { hash: createHash('sha256').update(new Codec({ profile: '0.6' }).encode(raw)).digest('hex'),
      source: fixture.client_cached ? 'client-cache' : 'discovery', selection: fixture.binding ? 'transport-headers' : 'connect', descriptor: readableDescriptor(raw) },
    ...(fixture.binding ? { binding: fixture.binding } : {}),
    timeline };
}

export function jsonArtifacts(name, fixture) {
  const exchange = readableExchange(name, fixture), artifacts = new Map();
  for (const direction of ['client', 'server']) {
    const rows = fixture.steps.filter(item => item.direction === direction).map(item => item.event);
    artifacts.set(`${direction}.ndjson`, rows.map(row => JSON.stringify(row) + '\n').join(''));
  }
  artifacts.set('exchange.json', JSON.stringify(exchange, null, 2) + '\n');
  artifacts.set('exchange.ndjson', exchange.timeline.map(row => JSON.stringify(row) + '\n').join(''));
  const tokens = exchange.timeline.filter(row => row.op === Op.AUTH).map(({ token }) => {
    const [header, claims] = token.split('.').map(part => Buffer.from(part, 'base64url').toString('utf8'));
    return { token, header: JSON.parse(header), claims: JSON.parse(claims) };
  });
  if (tokens.length) artifacts.set('auth.json', JSON.stringify({ format: 'lita-jwt-fixture/1', fixtureOnly: true,
    clock: fixture.now, note: 'Public fixture tokens. The generator verifies signatures with the manifest fixture keys and fixed clock; decoding these claims alone is not verification.',
    policy: readableDescriptor(fromTagged(fixture.descriptor)).auth, tokens }, null, 2) + '\n');
  return artifacts;
}
