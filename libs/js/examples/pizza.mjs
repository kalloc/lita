import { setTimeout as delay } from 'node:timers/promises';
import { Codec, Operation, StreamRef, query, branch, field, fromHex, toHex } from '../src/index.mjs';

const hash = fromHex('ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd');
const codec = new Codec(), operation = new Operation({ expectedContract: hash });
const requestId = 'pizza-demo'; let serverSeq = 0;
function send(direction, event) {
  const bytes = codec.encodeEvent(event, direction);
  operation.accept(direction, codec.decodeEvent(bytes, direction));
  console.log(JSON.stringify({ direction, op: event.get(1), seq: event.get(3), bytes: bytes.length, hex: toHex(bytes) }));
}
const server = (op, pairs) => send('server', new Map([[1, op], [2, requestId], [3, serverSeq++], ...pairs]));
send('client', query(requestId, hash, [
  branch(1, 1, new Map([[1, 'order-105']]), [field(1), field(2)]),
  branch(1, 6, new Map([[1, 'chat-42']]), [field(1), field(4, [field(3)])]),
]));
server(16, [[6, [1, 2]], [7, 0]]);
await Promise.all([
  (async () => { await delay(50); server(17, [[8, 1], [9, new Map([[1, 'order-105'], [2, 2]])]]); })(),
  (async () => {
    await delay(5);
    server(17, [[8, 2], [9, new Map([[1, 'chat-42'], [2, new StreamRef(1, 1, 0)]])]]);
    for (let item = 0; item < 3; item++) {
      await delay(20); server(19, [[11, 1], [12, item], [9, new Map([[1, `Chat message ${item + 1}`]])]]);
    }
    // The client explicitly cancels this subscription. The transport remains
    // available to other operations; the SDK itself never closes a connection.
    send('client', new Map([[1, 33], [2, requestId], [3, 1], [11, 1], [17, 1]]));
    if (operation.activeDescendants(1).length !== 1) throw new Error('expected active subscription');
    server(20, [[11, 1], [14, 2], [10, new Map([[1, 'CANCELLED'], [2, 'Client unsubscribed']])]]);
  })(),
]);
server(21, [[14, 3], [15, 0], [16, operation.summary()]]);
operation.finish();
