#!/usr/bin/env node
// Decode actual binary files; tagged JSON below is diagnostic output only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Codec, FrameDecoder, Op, Operation, fromHex, toHex, toTagged } from '../../libs/js/src/index.mjs';

const profile = '0.5';
const names = new Map(Object.entries(Op).map(([name, value]) => [value, name.toLowerCase()]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const print = value => console.log(JSON.stringify(value));

function usage() {
  console.log(`Usage:
  node examples/binary/read.mjs FILE [--direction client|server] [--chunk-size N]
  node examples/binary/read.mjs FILE --payload [--direction client|server]
  node examples/binary/read.mjs --replay MANIFEST [--delay]

FILE defaults to a framed profile 0.5 stream, read in 7-byte chunks.
--payload reads one raw MessagePack event, as carried by a binary WebSocket message.
--replay interleaves the manifest's payloads and validates their lifecycle.
--delay follows illustrative offsets from the manifest (at most 60 seconds).
Output is one diagnostic JSON record per event, followed by a summary.`);
}

function options(args) {
  const out = { chunkSize: 7 };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help') { out.help = true; continue; }
    if (arg === '--payload') { out.payload = true; continue; }
    if (arg === '--delay') { out.delay = true; continue; }
    if (['--direction', '--chunk-size', '--replay'].includes(arg)) {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      if (arg === '--direction') out.direction = value;
      if (arg === '--replay') out.replay = value;
      if (arg === '--chunk-size') {
        if (!/^[1-9][0-9]*$/.test(value) || Number(value) > 65536) throw new Error('Chunk size must be an integer from 1 to 65536');
        out.chunkSize = Number(value); out.explicitChunkSize = true;
      }
      continue;
    }
    if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    if (out.file) throw new Error('Expected only one input file');
    out.file = arg;
  }
  if (out.help) return out;
  if (out.direction !== undefined && !['client', 'server'].includes(out.direction)) throw new Error('Direction must be client or server');
  if (out.replay) {
    if (out.file || out.payload || out.direction || out.explicitChunkSize) throw new Error('--replay accepts only a manifest and optional --delay');
  } else {
    if (!out.file) throw new Error('Expected an input file or --replay MANIFEST');
    if (out.delay) throw new Error('--delay requires --replay');
    if (out.payload && out.explicitChunkSize) throw new Error('--chunk-size applies only to framed streams');
  }
  return out;
}

function payloadPath(directory, file) {
  if (typeof file !== 'string' || !file || isAbsolute(file)) throw new Error('Expected a relative payload filename');
  const path = resolve(directory, file), child = relative(directory, path);
  if (child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) throw new Error('Payload path must stay inside the scenario directory');
  return path;
}

async function replay(path, withDelay) {
  const manifestPath = resolve(path);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (manifest.format !== 'lita-binary-example/1' || manifest.profile !== profile) throw new Error('Unsupported example manifest or profile');
  if (typeof manifest.contractSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.contractSha256)) throw new Error('Expected a SHA-256 contract fingerprint');
  if (!Array.isArray(manifest.timeline) || !manifest.timeline.length) throw new Error('Expected a nonempty timeline');
  const codec = new Codec({ profile });
  const operation = new Operation({ profile, expectedContract: fromHex(manifest.contractSha256) });
  const start = performance.now();
  let previous = 0;
  for (const [index, item] of manifest.timeline.entries()) {
    if (!Number.isSafeInteger(item.atMs) || item.atMs < previous) throw new Error('Timeline offsets must be nonnegative and ordered');
    if (withDelay && item.atMs > 60000) throw new Error('Delayed replay is limited to 60 seconds');
    const bytes = await readFile(payloadPath(dirname(manifestPath), item.payloadFile));
    if (bytes.length !== item.payloadBytes || sha256(bytes) !== item.payloadSha256 || toHex(bytes) !== item.payloadHex) throw new Error(`Payload bytes disagree with manifest: ${item.payloadFile}`);
    const value = codec.decodeEvent(bytes, item.direction);
    assert.deepEqual(toTagged(value), item.event, `Decoded event disagrees with manifest: ${item.payloadFile}`);
    if (value.get(1) !== item.op || names.get(item.op) !== item.name || value.get(3) !== item.seq || value.get(2) !== manifest.requestId) throw new Error(`Event metadata disagrees with manifest: ${item.payloadFile}`);
    if (withDelay) await delay(Math.max(0, item.atMs - (performance.now() - start)));
    operation.accept(item.direction, value);
    if (index === 0 && operation.flow !== manifest.flow) throw new Error('Query flow disagrees with manifest');
    print({ atMs: item.atMs, direction: item.direction, op: item.name, seq: item.seq,
      state: operation.state, activeStreams: operation.activeStreams, value: toTagged(value) });
    previous = item.atMs;
  }
  operation.finish();
  if (operation.state !== manifest.expectedState) throw new Error('Final operation state disagrees with manifest');
  print({ format: 'replay', events: manifest.timeline.length, state: operation.state, summary: toTagged(operation.summary()) });
}

async function main() {
  const args = options(process.argv.slice(2));
  if (args.help) { usage(); return; }
  if (args.replay) { await replay(args.replay, args.delay); return; }
  const bytes = await readFile(args.file);
  let count = 0;
  const emit = value => print({ index: count++, direction: args.direction,
    op: names.get(value.get(1)), seq: value.get(3), value: toTagged(value) });
  if (args.payload) emit(new Codec({ profile }).decodeEvent(bytes, args.direction));
  else {
    const decoder = new FrameDecoder({ profile, direction: args.direction });
    for (let offset = 0; offset < bytes.length; offset += args.chunkSize) {
      for (const value of decoder.feed(bytes.subarray(offset, offset + args.chunkSize))) emit(value);
    }
    decoder.finish();
  }
  print({ format: args.payload ? 'payload' : 'framed', events: count });
}

main().catch(error => { console.error(`Binary example read failed: ${error.message}`); process.exitCode = 1; });
