#!/usr/bin/env node
// Regenerate the checked-in examples with the public JavaScript SDK.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Codec, I64, U64, Op, Operation, StreamRef,
  branch, encodeFrames, field, query, toHex, toTagged,
} from '../../libs/js/src/index.mjs';
import { createEventDescriber } from './describe.mjs';
import { describeCapture, describePayload, dumpAnnotated } from './wire.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const profile = '0.5';
const contractSha256 = 'ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd';
const names = new Map(Object.entries(Op).map(([name, value]) => [value, name.toLowerCase()]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const map = entries => new Map(entries);
const event = (op, requestId, seq, entries) => map([[1, op], [2, requestId], [3, seq], ...entries]);
const step = (atMs, direction, value) => ({ atMs, direction, value });
const counts = (total, success, failure, cancelled) => map([[1, total], [2, success], [3, failure], [4, cancelled]]);

function orderBranch() {
  return branch(1, 1, map([[1, 'order-105']]), [
    field(1), field(2),
    field(100, [field(2)]),
    field(102, [field(1), field(2)]),
  ]);
}

function orderData() {
  // Result keys are selection slots, not the model's field IDs 1, 2, 100, 102.
  return map([
    [1, 'order-105'], [2, 2],
    [3, map([[1, 'Anna']])],
    [4, map([[1, new I64(129900n)], [2, 'RUB']])],
  ]);
}

function chatBranch() {
  return branch(1, 6, map([[1, 'chat-42']]), [
    field(1),
    field(4, [
      field(1), field(3),
      field(2, [field(2), field(3, [field(3)])]),
      field(4),
    ]),
  ]);
}

function scenarios(contract) {
  const orderId = 'binary-order', streamId = 'binary-chat';
  return [
    {
      name: 'order', requestId: orderId, flow: 0,
      description: 'One order with a nested customer and an exact i64 money value.',
      steps: [
        step(0, 'client', query(orderId, contract, [orderBranch()], { flow: 0 })),
        step(1, 'server', event(Op.START, orderId, 0, [[6, [1]], [7, 0]])),
        step(20, 'server', event(Op.RESULT, orderId, 1, [[8, 1], [9, orderData()]])),
        step(21, 'server', event(Op.COMPLETE, orderId, 2, [
          [14, 0], [15, 0], [16, map([[1, counts(1, 1, 0, 0)], [2, counts(0, 0, 0, 0)]])],
        ])),
      ],
    },
    {
      name: 'stream', requestId: streamId, flow: 1,
      description: 'Chat arrives before the order; two credited messages precede a stream-only cancellation.',
      steps: [
        step(0, 'client', query(streamId, contract, [orderBranch(), chatBranch()], { flow: 1 })),
        step(1, 'server', event(Op.START, streamId, 0, [[6, [1, 2]], [7, 1]])),
        step(5, 'server', event(Op.RESULT, streamId, 1, [
          [8, 2], [9, map([[1, 'chat-42'], [2, new StreamRef(7, 1, 0)]])],
        ])),
        step(6, 'client', event(Op.CREDIT, streamId, 1, [[11, 7], [18, 2]])),
        step(15, 'server', event(Op.STREAM_ITEM, streamId, 2, [
          [11, 7], [12, 0], [9, map([
            [1, 'message-1'], [2, 'Pizza is in the oven'],
            [3, map([[1, 'Anna'], [2, map([[1, 'Moscow']])]])],
            [4, new U64(1796846400000n)],
          ])],
        ])),
        step(50, 'server', event(Op.RESULT, streamId, 3, [[8, 1], [9, orderData()]])),
        step(80, 'server', event(Op.STREAM_ITEM, streamId, 4, [
          [11, 7], [12, 1], [9, map([
            [1, 'message-2'], [2, 'The courier is on the way'],
            [3, map([[1, 'Courier'], [2, null]])],
            [4, new U64(1796846401000n)],
          ])],
        ])),
        step(100, 'client', event(Op.CANCEL, streamId, 2, [[17, 1], [11, 7]])),
        step(105, 'server', event(Op.STREAM_END, streamId, 5, [
          [11, 7], [14, 2], [10, map([[1, 'CANCELLED'], [2, 'Client unsubscribed']])],
        ])),
        step(106, 'server', event(Op.COMPLETE, streamId, 6, [
          [14, 3], [15, 0], [16, map([[1, counts(2, 2, 0, 0)], [2, counts(1, 0, 0, 1)]])],
        ])),
      ],
    },
  ];
}

function build(scenario, contract, descriptor) {
  const codec = new Codec({ profile });
  const operation = new Operation({ profile, expectedContract: contract });
  const describeEvent = createEventDescriber(descriptor);
  const artifacts = new Map(), payloads = [], timeline = [];
  const offsets = { client: 8, server: 8 };
  const events = { client: [], server: [] };
  for (const [index, item] of scenario.steps.entries()) {
    const { atMs, direction, value } = item;
    const payload = Buffer.from(codec.encodeEvent(value, direction));
    const decoded = codec.decodeEvent(payload, direction);
    operation.accept(direction, decoded);
    const op = decoded.get(1), name = names.get(op);
    const payloadFile = `websocket/${String(index + 1).padStart(2, '0')}-${direction}-${name}.bin`;
    artifacts.set(payloadFile, payload);
    payloads.push({ file: payloadFile, bytes: payload, direction, name, seq: decoded.get(3), atMs,
      frameOffset: offsets[direction], payloadOffset: offsets[direction] + 4,
      segments: describePayload(payload, codec, decoded, describeEvent(decoded)) });
    timeline.push({
      atMs, direction, op, name, seq: decoded.get(3),
      payloadFile, payloadBytes: payload.length, payloadSha256: sha256(payload), payloadHex: toHex(payload),
      frameOffset: offsets[direction], payloadOffset: offsets[direction] + 4,
      event: toTagged(decoded),
    });
    offsets[direction] += 4 + payload.length;
    events[direction].push(decoded);
  }
  operation.finish();
  const channels = {}, captures = [];
  for (const direction of ['client', 'server']) {
    const file = `${direction}.bin`;
    const bytes = Buffer.from(encodeFrames(events[direction], { profile, direction }));
    if (bytes.length !== offsets[direction]) throw new Error('Frame offsets disagree with encoded capture');
    artifacts.set(file, bytes);
    captures.push({ file, bytes, segments: describeCapture(bytes, payloads.filter(item => item.direction === direction)) });
    channels[direction] = { file, bytes: bytes.length, sha256: sha256(bytes), events: events[direction].length };
  }
  const manifest = {
    format: 'lita-binary-example/1', profile,
    description: scenario.description,
    timing: 'Illustrative replay offsets in milliseconds, not measured latency or wire fields.',
    requestId: scenario.requestId, contractSha256, flow: scenario.flow,
    expectedState: operation.state, channels, timeline,
  };
  artifacts.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  const sections = [
    'Lita binary profile 0.5: exact bytes generated by generate.mjs.',
    'client.bin and server.bin: separate framed streams (8-byte prefix, then u32be length + payload).',
    'websocket/*.bin: one raw MessagePack event per binary message; no prefix or length header.',
    'Annotated hex: rows follow value boundaries; long values continue on the next row. Offsets refer to the original file bytes.',
    'Comments restore names from the descriptor and query selection. Names in comments are not extra wire fields; fieldId and output slot are distinct.',
    ...[...captures, ...payloads].map(({ file, bytes, segments }) =>
      `${file} (${bytes.length} bytes, SHA-256 ${sha256(bytes)})\n${dumpAnnotated(bytes, segments)}`),
  ];
  artifacts.set('wire.txt', Buffer.from(`${sections.join('\n\n')}\n`));
  return artifacts;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node examples/binary/generate.mjs [--check]\nWithout --check, regenerate the deterministic binary fixtures.');
    return;
  }
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) throw new Error('Expected --check or --help');
  const check = args.includes('--check');
  const descriptor = await readFile(join(directory, '../../libs/contracts/pizza-query.json'));
  if (sha256(descriptor) !== contractSha256) throw new Error('The pizza contract changed; review the example selections and update the pinned fingerprint first');
  const model = JSON.parse(descriptor.toString('utf8'));
  const contract = Uint8Array.from(Buffer.from(contractSha256, 'hex'));
  let total = 0;
  const mismatches = [];
  for (const scenario of scenarios(contract)) {
    for (const [relative, expected] of build(scenario, contract, model)) {
      const path = join(directory, scenario.name, relative);
      if (check) {
        let actual;
        try { actual = await readFile(path); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (!actual?.equals(expected)) mismatches.push(`${scenario.name}/${relative}`);
      } else {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, expected);
      }
      total++;
    }
  }
  if (mismatches.length) throw new Error(`Missing or stale fixtures: ${mismatches.join(', ')}. Run generate.mjs to regenerate them.`);
  console.log(`${check ? 'Verified' : 'Generated'} ${total} deterministic files for 2 binary scenarios.`);
}

main().catch(error => { console.error(`Binary example generation failed: ${error.message}`); process.exitCode = 1; });
