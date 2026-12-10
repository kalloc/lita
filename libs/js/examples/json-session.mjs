#!/usr/bin/env node
// Local named JSON exchange with a caller-provided output alias.
import { readFile } from 'node:fs/promises';
import { Descriptor, I64, JSONSession, connect, connected, fromHex, fromTagged } from '../src/index.mjs';

const corpus = JSON.parse(await readFile(new URL('../../conformance/v06_cases.json', import.meta.url), 'utf8'));
const fixture = corpus.examples['anonymous-read'], descriptor = new Descriptor(fromTagged(fixture.descriptor));
const client = new JSONSession({ side: 'client', descriptor, now: () => fixture.now });
const server = new JSONSession({ side: 'server', descriptor, now: () => fixture.now,
  keys: fixture.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
const m = entries => new Map(entries), event = (op, seq, entries) => m([[1, op], [2, 'menu'], [3, seq], ...entries]);

async function send(direction, native) {
  const sender = direction === 'client' ? client : server, receiver = direction === 'client' ? server : client;
  const bytes = await sender.encodeEvent(direction, native);
  await receiver.decodeEvent(direction, bytes);
  console.log(JSON.stringify({ direction, message: JSON.parse(new TextDecoder().decode(bytes)) }));
}
const hash = await descriptor.fingerprint();
await send('client', connect('control', hash));
await send('server', connected('control', hash));

// An ordinary dictionary written by a JSON client. Both endpoints accept it
// once through their owned codec, assigning the same local alias order here.
const query = { op: 1, requestId: 'menu', seq: 0, select: { format: 1, branches: [{
  api: 'Pizza', method: 'menu', args: { kitchen_id: 'kitchen-1', size_cm: 30 },
  select: { name: true, price: { field: 'price_minor' } },
}] } };
const bytes = new TextEncoder().encode(JSON.stringify(query));
await client.decodeEvent('client', bytes); await server.decodeEvent('client', bytes);
console.log(JSON.stringify({ direction: 'client', message: query }));

await send('server', event(16, 0, [[6, [1]], [7, 0]]));
// The decoded projection sorts aliases as name, price. Native result slots
// therefore contain those two values; the JSON response restores both names.
await send('server', event(17, 1, [[8, 1], [9, [m([[1, 'Margherita'], [2, new I64(99000)]])]]]));
const counts = total => m([[1, total], [2, total], [3, 0], [4, 0]]);
await send('server', event(21, 2, [[14, 0], [15, 0], [16, m([[1, counts(1)], [2, counts(0)]])]]));
await client.finish(); await server.finish();
