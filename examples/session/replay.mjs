#!/usr/bin/env node
// Replay committed bytes, checking both roles and state transitions.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Codec, FrameDecoder, ProtocolSession, fromHex, fromTagged, toTagged } from '../../libs/js/src/index.mjs';

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: node examples/session/replay.mjs PATH/manifest.json');
  const path = resolve(process.argv[2]), manifest = JSON.parse(await readFile(path, 'utf8'));
  if (manifest.format !== 'lita-session-example/1' || manifest.profile !== '0.6' || manifest.fixtureOnly !== true) throw new Error('Expected a profile 0.6 fixture manifest');
  const codec = new Codec({ profile: '0.6' }), captures = {};
  for (const direction of ['client', 'server']) {
    const channel = manifest.channels[direction];
    if (channel.file !== `${direction}.bin`) throw new Error('Unexpected capture filename');
    const bytes = await readFile(resolve(dirname(path), channel.file));
    if (bytes.length !== channel.bytes || createHash('sha256').update(bytes).digest('hex') !== channel.sha256) throw new Error('Capture bytes disagree with manifest');
    const decoder = new FrameDecoder({ profile: '0.6', direction });
    let count = 0;
    for (let offset = 0; offset < bytes.length; offset += 7) count += decoder.feed(bytes.subarray(offset, offset + 7)).length;
    decoder.finish();
    if (count !== channel.events) throw new Error('Capture event count disagrees with manifest');
    captures[direction] = bytes;
  }
  const server = new ProtocolSession({ side: 'server', descriptor: fromTagged(manifest.descriptor),
    keys: manifest.keys.map(key => ({ ...key, key: fromHex(key.key) })), now: () => manifest.clock });
  if (typeof manifest.clientCached !== 'boolean') throw new Error('Manifest must declare whether the client has a cached schema');
  const client = new ProtocolSession({ side: 'client', now: () => manifest.clock,
    ...(manifest.clientCached ? { descriptor: fromTagged(manifest.descriptor) } : {}) });
  if (manifest.binding) {
    const { control_id: id, requested, accepted } = manifest.binding;
    await server.bindContract(id, fromHex(requested), fromHex(accepted));
    await client.bindContract(id, fromHex(requested), fromHex(accepted));
  }
  const offsets = { client: 8, server: 8 }, counts = { client: 0, server: 0 };
  for (const entry of manifest.timeline) {
    const bytes = captures[entry.direction];
    if (!bytes || entry.frameOffset !== offsets[entry.direction] || bytes.readUInt32BE(entry.frameOffset) !== entry.payloadBytes || entry.payloadOffset !== entry.frameOffset + 4) throw new Error('Frame boundaries disagree with manifest');
    const payload = bytes.subarray(entry.payloadOffset, entry.payloadOffset + entry.payloadBytes);
    if (payload.toString('hex') !== entry.payloadHex) throw new Error('Frame payload disagrees with manifest');
    const event = codec.decodeEvent(payload, entry.direction);
    if (JSON.stringify(toTagged(event)) !== JSON.stringify(entry.event)) throw new Error('Decoded event disagrees with manifest');
    await server.accept(entry.direction, event); await client.accept(entry.direction, event);
    const record = { direction: entry.direction, op: entry.name, requestId: event.get(2), seq: event.get(3), state: server.state };
    if (event.has(23)) record.packetId = event.get(23);
    if (event.has(9)) record.data = toTagged(event.get(9));
    if (event.has(10)) record.error = toTagged(event.get(10));
    console.log(JSON.stringify(record));
    offsets[entry.direction] = entry.payloadOffset + entry.payloadBytes; counts[entry.direction]++;
  }
  for (const direction of ['client', 'server']) {
    if (offsets[direction] !== captures[direction].length || counts[direction] !== manifest.channels[direction].events) throw new Error('Timeline must account for every frame');
  }
  await server.finish(); await client.finish();
  if (server.state !== manifest.expectedState) throw new Error('Unexpected final state');
  console.log(JSON.stringify({ state: server.state, activeOperations: server.activeOperations, roles: server.roles, subject: server.subject }));
}

main().catch(error => { console.error(`Session replay failed: ${error.message}`); process.exitCode = 1; });
