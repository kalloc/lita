#!/usr/bin/env node
// Generate profile 0.6 exchanges through both real session validators.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Codec, Op, ProtocolSession, encodeFrames, fromHex, fromTagged, toHex,
} from '../../libs/js/src/index.mjs';
import { describeCapture, describePayload, dumpAnnotated } from '../binary/wire.mjs';
import { jsonArtifacts } from './json.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const names = new Map(Object.entries(Op).map(([name, value]) => [value, name.toLowerCase()]));
const envelope = new Map([[1, 'op'], [2, 'requestId'], [3, 'seq'], [4, 'select'], [5, 'options'],
  [6, 'branches'], [7, 'flow'], [8, 'branchId'], [9, 'data'], [10, 'error'], [11, 'streamId'],
  [12, 'itemSeq'], [13, 'position'], [14, 'status'], [15, 'reason'], [16, 'summary'], [17, 'target'],
  [18, 'items'], [19, 'descriptor'], [20, 'token'], [21, 'principal'], [22, 'ackMode'], [23, 'packetId'], [24, 'contract'], [255, 'meta']]);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const record = (value, label, fields) => ({ label, children: new Map([...value].map(([key]) => [key, { label: `${label}.${fields[key] ?? key}` }])) });

function describe(event) {
  const op = event.get(1), children = new Map([...event].map(([key]) => [key, { label: envelope.get(key) }]));
  children.get(1).note = names.get(op);
  if (event.has(22)) children.get(22).note = ['none', 'optional', 'required'][event.get(22)];
  if (op === Op.INPUT_END) children.set(23, { label: 'lastPacketId', note: 'input half-close; output may continue' });
  if (op === Op.ACK) children.get(23).note = 'applied input packet';
  if (op === Op.NACK) children.get(23).note = 'input packet not applied';
  if (event.has(10)) children.set(10, record(event.get(10), 'error', { 1: 'code', 2: 'message', 3: 'retryable' }));
  if (event.has(21)) children.set(21, record(event.get(21), 'principal', { 1: 'subject', 2: 'roles', 3: 'expiresAt' }));
  if (event.has(19)) {
    const schema = event.get(19), described = record(schema, 'descriptor', { 1: 'format', 2: 'models', 3: 'apis', 4: 'roles', 5: 'auth', 6: 'unions', 7: 'enums' });
    described.children.set(5, record(schema.get(5), 'descriptor.auth', { 1: 'required', 2: 'issuer', 3: 'audience', 4: 'algorithms', 5: 'anonymousRoles', 6: 'tokenType' }));
    for (const [key, name] of [[2, 'models'], [3, 'apis'], [4, 'roles'], [6, 'unions'], [7, 'enums']]) {
      if (!schema.has(key)) continue;
      described.children.get(key).children = new Map(schema.get(key).map((item, index) => {
        const label = `descriptor.${name}[${index}]`;
        return [index, record(item, label, key === 4 ? { 1: 'name', 2: 'grants' } : { 1: 'id', 2: 'name', 3: key === 3 ? 'methods' : key === 2 ? 'fields' : 'members' })];
      }));
    }
    children.set(19, described);
  }
  if (event.has(4)) children.set(4, record(event.get(4), 'select', { 1: 'format', 2: 'contract', 3: 'branches' }));
  return { label: 'event', note: names.get(op), children };
}

async function build(name, fixture) {
  const codec = new Codec({ profile: '0.6' });
  const options = { descriptor: fromTagged(fixture.descriptor), keys: fixture.keys.map(key => ({ ...key, key: fromHex(key.key) })), now: () => fixture.now };
  const server = new ProtocolSession({ ...options, side: 'server' });
  const client = new ProtocolSession({ side: 'client', now: options.now,
    ...(fixture.client_cached ? { descriptor: options.descriptor } : {}) });
  if (fixture.binding) {
    const { control_id: id, requested, accepted } = fixture.binding;
    await server.bindContract(id, fromHex(requested), fromHex(accepted));
    await client.bindContract(id, fromHex(requested), fromHex(accepted));
  }
  const frames = [], timeline = [], offsets = { client: 8, server: 8 }, events = { client: [], server: [] };
  for (const [index, item] of fixture.steps.entries()) {
    const event = fromTagged(item.event), bytes = Buffer.from(codec.encodeEvent(event, item.direction));
    const decoded = codec.decodeEvent(bytes, item.direction);
    await server.accept(item.direction, decoded);
    await client.accept(item.direction, decoded);
    const frame = { name: names.get(decoded.get(1)), direction: item.direction, seq: decoded.get(3), atMs: index,
      frameOffset: offsets[item.direction], payloadOffset: offsets[item.direction] + 4, bytes,
      segments: describePayload(bytes, codec, decoded, describe(decoded)) };
    frames.push(frame); events[item.direction].push(decoded); offsets[item.direction] += 4 + bytes.length;
    timeline.push({ direction: item.direction, name: frame.name, requestId: decoded.get(2), seq: frame.seq,
      frameOffset: frame.frameOffset, payloadOffset: frame.payloadOffset,
      payloadBytes: bytes.length, payloadHex: toHex(bytes), event: item.event });
  }
  await server.finish(); await client.finish();
  const artifacts = new Map(), channels = {}, sections = [
    'Lita 0.6 session: schema selection by hash, optional discovery and authorization, typed operations.',
    'Fixture keys and tokens are public test data; the fixed clock makes replay deterministic.',
    'Offsets and annotations identify the exact encoded bytes. Frame t values are illustrative row indices.',
  ];
  for (const direction of ['client', 'server']) {
    const bytes = Buffer.from(encodeFrames(events[direction], { profile: '0.6', direction }));
    const file = `${direction}.bin`;
    artifacts.set(file, bytes);
    channels[direction] = { file, bytes: bytes.length, sha256: sha256(bytes), events: events[direction].length };
    sections.push(`${file} (${bytes.length} bytes, SHA-256 ${sha256(bytes)})\n${dumpAnnotated(bytes, describeCapture(bytes, frames.filter(frame => frame.direction === direction)))}`);
  }
  const manifest = { format: 'lita-session-example/1', profile: '0.6', scenario: name, fixtureOnly: true,
    clock: fixture.now, descriptor: fixture.descriptor, clientCached: fixture.client_cached === true,
    ...(fixture.binding ? { binding: fixture.binding } : {}), keys: fixture.keys, expectedState: 'ready', channels, timeline };
  artifacts.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  artifacts.set('wire.txt', Buffer.from(`${sections.join('\n\n')}\n`));
  for (const [file, text] of await jsonArtifacts(name, fixture)) artifacts.set(file, Buffer.from(text));
  return artifacts;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') { console.log('Usage: node examples/session/generate.mjs [--check]'); return; }
  if (args.some(arg => arg !== '--check') || args.length > 1) throw new Error('Expected only --check or --help');
  const check = args.includes('--check'), corpus = JSON.parse(await readFile(join(directory, '../../libs/conformance/v06_cases.json'), 'utf8'));
  let count = 0;
  for (const [name, fixture] of Object.entries(corpus.examples)) {
    for (const [file, bytes] of await build(name, fixture)) {
      const path = join(directory, name, file);
      if (check) {
        if (!(await readFile(path)).equals(bytes)) throw new Error(`Stale fixture: ${name}/${file}`);
      } else { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); }
      count++;
    }
  }
  console.log(`${check ? 'Verified' : 'Generated'} ${count} files; all ${Object.keys(corpus.examples).length} exchanges validated by both client and server sessions.`);
}

main().catch(error => { console.error(`Session example generation failed: ${error.message}`); process.exitCode = 1; });
