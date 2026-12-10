#!/usr/bin/env node
// Replay committed bytes, checking both roles and state transitions.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Codec, FrameDecoder, ProtocolSession, JSONSession, JSONLineDecoder, fromHex, fromTagged, toTagged } from '../../libs/js/src/index.mjs';

function sameJSON(left, right) {
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return Object.is(left, right);
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameJSON(left[key], right[key]));
}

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
  const serverOptions = { side: 'server', descriptor: fromTagged(manifest.descriptor),
    keys: manifest.keys.map(key => ({ ...key, key: fromHex(key.key) })), now: () => manifest.clock };
  const server = new ProtocolSession(serverOptions);
  if (typeof manifest.clientCached !== 'boolean') throw new Error('Manifest must declare whether the client has a cached schema');
  const clientOptions = { side: 'client', now: () => manifest.clock,
    ...(manifest.clientCached ? { descriptor: fromTagged(manifest.descriptor) } : {}) };
  const client = new ProtocolSession(clientOptions), namedSource = new JSONSession(serverOptions);
  const namedServer = new JSONSession(serverOptions), namedClient = new JSONSession(clientOptions);
  const jsonCaptures = {}, jsonOffsets = { client: 0, server: 0 }, jsonDecoders = {};
  for (const direction of ['client', 'server']) {
    jsonCaptures[direction] = await readFile(resolve(dirname(path), `${direction}.ndjson`));
    jsonDecoders[direction] = [new JSONLineDecoder(namedServer, direction), new JSONLineDecoder(namedClient, direction)];
  }
  if (manifest.binding) {
    const { control_id: id, requested, accepted } = manifest.binding;
    for (const session of [server, client, namedSource, namedServer, namedClient]) await session.bindContract(id, fromHex(requested), fromHex(accepted));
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
    const jsonBytes = jsonCaptures[entry.direction], start = jsonOffsets[entry.direction], end = jsonBytes.indexOf(10, start);
    if (end < 0) throw new Error('Named JSON capture ended without its required LF');
    const line = jsonBytes.subarray(start, end + 1);
    for (const decoder of jsonDecoders[entry.direction]) {
      const restored = await decoder.feed(line); if (restored.length !== 1) throw new Error('Expected exactly one named event per line');
    }
    const message = JSON.parse(line.toString('utf8'));
    const expected = JSON.parse(new TextDecoder().decode(await namedSource.encodeEvent(entry.direction, event)));
    if (!sameJSON(message, expected)) throw new Error('Named JSON message disagrees with the numeric capture meaning');
    jsonOffsets[entry.direction] = end + 1;
    console.log(JSON.stringify({ direction: entry.direction, message, state: namedServer.state }));
    offsets[entry.direction] = entry.payloadOffset + entry.payloadBytes; counts[entry.direction]++;
  }
  for (const direction of ['client', 'server']) {
    if (offsets[direction] !== captures[direction].length || counts[direction] !== manifest.channels[direction].events) throw new Error('Timeline must account for every frame');
    if (jsonOffsets[direction] !== jsonCaptures[direction].length) throw new Error('Timeline must account for every JSON line');
    for (const decoder of jsonDecoders[direction]) await decoder.finish();
  }
  for (const session of [server, client, namedSource, namedServer, namedClient]) await session.finish();
  if (server.state !== manifest.expectedState) throw new Error('Unexpected final state');
  console.log(JSON.stringify({ state: server.state, activeOperations: server.activeOperations, roles: server.roles, subject: server.subject }));
}

main().catch(error => { console.error(`Session replay failed: ${error.message}`); process.exitCode = 1; });
