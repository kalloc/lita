// Actual named JSON documents, produced and consumed by the session codec.
import { Descriptor, JSONSession, Op, fromHex, fromTagged, toHex } from '../../libs/js/src/index.mjs';
import { descriptorJSON } from '../../libs/js/src/json-mapping.mjs';
import { stringifyJSON } from '../../libs/js/src/json-format.mjs';

const utf8 = new TextDecoder();
const compact = value => utf8.decode(stringifyJSON(value));
export const readableDescriptor = descriptorJSON;

// Keep -0 intact in the review artifact too; JSON.stringify would turn it into 0.
function pretty(value, depth = 0) {
  if (value === null || typeof value !== 'object') return typeof value === 'number' && Object.is(value, -0) ? '-0' : JSON.stringify(value);
  const array = Array.isArray(value), entries = array ? value.map(child => pretty(child, depth + 1))
    : Object.entries(value).map(([key, child]) => JSON.stringify(key) + ': ' + pretty(child, depth + 1));
  if (!entries.length) return array ? '[]' : '{}';
  const indent = '  '.repeat(depth), nested = indent + '  ';
  return (array ? '[' : '{') + '\n' + nested + entries.join(',\n' + nested) + '\n' + indent + (array ? ']' : '}');
}

export async function readableExchange(name, fixture) {
  const descriptor = new Descriptor(fromTagged(fixture.descriptor));
  const server = new JSONSession({ side: 'server', descriptor, now: () => fixture.now,
    keys: fixture.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
  const client = new JSONSession({ side: 'client', now: () => fixture.now,
    ...(fixture.client_cached ? { descriptor } : {}) });
  if (fixture.binding) {
    const { control_id: id, requested, accepted } = fixture.binding;
    await server.bindContract(id, fromHex(requested), fromHex(accepted));
    await client.bindContract(id, fromHex(requested), fromHex(accepted));
  }
  const timeline = [];
  for (const step of fixture.steps) {
    const bytes = await server.encodeEvent(step.direction, fromTagged(step.event));
    // The client decodes names into its own canonical local projection slots.
    await client.decodeEvent(step.direction, bytes);
    timeline.push({ direction: step.direction, message: JSON.parse(utf8.decode(bytes)) });
  }
  await server.finish(); await client.finish();
  return { format: 'lita-session-json/1', profile: '0.6', representation: 'named-json', scenario: name,
    fixtureOnly: true, clock: fixture.now,
    note: 'Each timeline message is an actual named JSON document. The top-level schema is fixture context; connect and application requests do not transmit it. MessagePack captures and their manifest retain their original numeric projection slots.',
    schema: { hash: toHex(await descriptor.fingerprint()), source: fixture.client_cached ? 'client-cache' : 'discovery',
      selection: fixture.binding ? 'transport-headers' : 'connect', descriptor: readableDescriptor(descriptor.value) },
    ...(fixture.binding ? { binding: fixture.binding } : {}), timeline };
}

export async function jsonArtifacts(name, fixture) {
  const exchange = await readableExchange(name, fixture), artifacts = new Map();
  for (const direction of ['client', 'server']) {
    const rows = exchange.timeline.filter(row => row.direction === direction);
    artifacts.set(`${direction}.ndjson`, rows.map(row => compact(row.message) + '\n').join(''));
  }
  artifacts.set('exchange.json', pretty(exchange) + '\n');
  artifacts.set('exchange.ndjson', exchange.timeline.map(row => compact(row) + '\n').join(''));
  const tokens = exchange.timeline.filter(row => row.message.op === Op.AUTH).map(({ message: { token } }) => {
    const [header, claims] = token.split('.').map(part => Buffer.from(part, 'base64url').toString('utf8'));
    return { token, header: JSON.parse(header), claims: JSON.parse(claims) };
  });
  if (tokens.length) artifacts.set('auth.json', pretty({ format: 'lita-jwt-fixture/1', fixtureOnly: true,
    clock: fixture.now, note: 'Public fixture tokens. The generator verifies signatures with the manifest fixture keys and fixed clock; decoding these claims alone is not verification.',
    policy: readableDescriptor(fromTagged(fixture.descriptor)).auth, tokens }) + '\n');
  return artifacts;
}
