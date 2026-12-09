# Lita MessagePack for JavaScript and TypeScript

Package `@lita/protocol`, version 0.1.0: numeric MessagePack, explicit special types, event validation, byte-stream framing, and lifecycle validation for independent results/subscriptions. The implementation works in Node and browsers; the core code imports no Node APIs and uses no WASM. Encoding and decoding themselves are handled by `msgpackr 2.1.4`.

The default profile is **0.5** with a numeric query AST. Source profile 0.4 is enabled explicitly. Shared contract for all three languages: [SDK_CONTRACT.md](../SDK_CONTRACT.md). The library does not include a query executor, DSL parser, server code generator, or network client: the application passes the resulting bytes to its chosen transport.

## Installation and execution

From this directory:

```bash
npm ci
npm test
npm run test:types
npm run test:browser
node examples/pizza.mjs
```

On macOS (including Apple Silicon) and Windows, install a suitable Chromium before the first browser test:

```bash
npx playwright install chromium
```

On Linux, the launcher defaults to the pinned `@sparticuz/chromium`. On every platform, `LITA_CHROMIUM_EXECUTABLE` takes precedence and specifies an existing executable.

The package is local, with `private:true`; it has not been published to npm. In Node, `./src/index.mjs` can be imported directly. When installed as a local dependency using `file:`, use `import ... from '@lita/protocol'`. The `exports` field contains paths to the TypeScript declarations and ESM implementation. A standard bundler builds the browser version using the `browser` condition of the `msgpackr` dependency; the core SDK needs no Node polyfills.

## Query and an individual WebSocket message

```js
import { Codec, Operation, branch, field, query } from '@lita/protocol';

const codec = new Codec({ profile: '0.5' });
// Negotiated SHA-256 of the published descriptor, exactly 32 bytes.
const contractHash = new Uint8Array(32);
const request = query('req-105', contractHash, [
  branch(1, 1, new Map([[1, 'order-105']]), [
    field(1),
    field(2),
    field(100, [field(2)]),
  ]),
]);

const operation = new Operation({ expectedContract: contractHash });
operation.accept('client', request);
const payload = codec.encodeEvent(request, 'client');

// payload is one binary WebSocket message.
// socket.send(payload), after negotiating codec.info.subprotocol.
// Incoming message:
// const event = codec.decodeEvent(new Uint8Array(message.data), 'server');
// operation.accept('server', event);
```

The zero hash shown here is a placeholder, not the pizza contract identifier. The application supplies the actual negotiated hash. The generic codec checks the fingerprint's structure; `Operation({expectedContract})` also checks for equality.

A regular map is always represented by `Map<number, Value>`. Objects such as `{ id: ... }`, string keys, and implicit conversion of names to numbers are unsupported. `field` uses the source field's ID; numeric keys in selected data are output slots assigned in selection order. Names and the model are needed by the application/future binding, not by the generic MessagePack parser.

## Values and ownership

```js
import {
  encode, decode, I64, U64, BigInteger, Decimal, Float64, StreamRef,
} from '@lita/protocol';

const value = new Map([
  [1, 18446744073709551615n],     // generic native uint64
  [2, new I64(-1n)],             // explicit API type, ext 4
  [3, new U64(1n)],              // explicit API type, ext 5
  [4, new BigInteger(1n << 100n)],// ext 2, distinct from native64
  [5, new Decimal(-2, 12345n)],   // 12345 × 10^-2; scale is preserved
  [6, new Float64(-0)],
  [7, new StreamRef(10, 1, 0)],   // open, source order; ext 1
]);
const bytes = encode(value);
const restored = decode(bytes);
```

The generic codec accepts `StreamRef` as a value. The event codec permits declarations only inside the `data` of `result`/`stream_item` events.

`new StreamRef(id)` uses `mode=0` (finite), `order=0` (source order). For an open subscription, such as a chat, explicitly use `new StreamRef(id, 1, 0)`.

- A generic integer decodes to `number` if it is exact within the safe range, otherwise to `bigint`. An unsafe integer `number` is rejected. uint64/int64 never pass through an imprecise intermediate `number`.
- Float64 decodes to `Float64`, including integer-valued floats and `-0`. Encode accepts explicit `Float64`; ordinary finite fractional `number` values and `-0` also encode as float64. A mathematically integral float requires `Float64(1)`.
- `I64`, `U64`, `BigInteger`, `Decimal`, and `StreamRef` retain their explicit wrappers. `BigInteger(1n)` and generic `1n` have different wire semantics.
- `encode` returns an owned `Uint8Array`. `decode` returns owned `bin` leaves. Changing the input or making another codec call does not change the result. The SDK has no borrowed API.
- Maps are sorted by numeric key on encode. Native integers use the shortest representation. This supports reproducible test vectors; it is not a canonicalization standard for signatures.

Limits: 1 MiB payload, depth 64, 100000 values/keys; BigInt magnitude 4096 bytes. Stricter `maxBytes`, `maxDepth`, and `maxValues` can be set in `Codec`. Decode first checks lengths, allowed tags, strict UTF-8, and duplicate map keys before the native decoder allocates containers or loses a repeated key. An error throws `LitaError` with a `code` and message. Message text is not part of the cross-language contract.

`msgpackr` has a **shared extension registry within its module instance**. The SDK registers Lita codes 1–5 and an internal writer class with ID99 (it writes a native scalar; extension99 is not used on the wire and is rejected). An application must not register conflicting handlers in the same dependency instance. When using several incompatible MessagePack protocols, isolate dependency instances/workers or agree on namespaces. Records, structured clone, timestamp, float32, and unspecified extensions are forbidden in Lita.

The direct raw-scalar hook of `msgpackr` is used with pinned version 2.1.4 because ordinary `number` does not preserve the integer/float distinction, and the library could otherwise encode large safe integers as float64. The public SDK handles that distinction through explicit types and validation.

## Framing for an HTTP body or pipe

```js
import { FrameEncoder, FrameDecoder } from '@lita/protocol';

const writer = new FrameEncoder({ profile: '0.5' });
const reader = new FrameDecoder({ profile: '0.5', direction: 'server' });

// The first writer.encode(event) includes prefix8 + length4 + payload.
// Subsequent calls include only length4 + payload.
// transport.write(writer.encode(event, 'server'));

// Any read fragmentation is allowed.
// for (const event of reader.feed(chunk)) consume(event);
// On EOF:
// reader.finish();
```

`feed` returns complete events immediately; an incomplete frame is kept in a bounded buffer. The length is checked before the body is allocated. `finish` rejects an incomplete prefix/header/body; further `feed` calls are forbidden after finish or an error. `Operation.finish` checks lifecycle completeness separately from byte completeness.

`encodeFrames(iterable)` conveniently collects a small finite set of events in one owned buffer. For a long-running stream, use `FrameEncoder` and the transport's backpressure. WebSocket has its own message boundaries, so it uses `encodeEvent`/`decodeEvent` without additional LITA framing.

## Streams and cancellation

One `Operation` tracks one requestId, separate client/server seq values, root outcomes, and dynamically declared streams. The application passes events from both directions in the order actually observed. For multiple WebSocket operations, it routes events by requestId to separate trackers.

```js
const cancel = new Map([
  [1, 33], [2, 'req-105'], [3, nextClientSeq],
  [11, streamId], [17, 1],
]);
operation.accept('client', cancel);
// send(codec.encodeEvent(cancel, 'client'));

// On the server after accepting the command:
// const ids = operation.activeDescendants(streamId);
// For each active ID, the application cancels its task/context and sends
// a separate stream_end. Operation does not invent terminal events.
```

Closing a parent producer does not close child streams already declared. Cancelling the parent covers active descendants even after its own `stream_end`; another cancel with a new seq is allowed. Messages already in flight are allowed after cancel until the terminal event. `complete` is allowed only after the outcomes of every root/stream and with an exact summary. `finish()` without complete/reject is `incomplete`. Cancelling a subscription and receiving `complete` do not close the WebSocket.

In credit mode, a new stream has zero permits; `credit` adds 1–65535 with total outstanding at most 65535, and each item consumes one. In transport mode, `credit` is forbidden. The tracker checks state; the actual task scheduler and backpressure remain the application's responsibility.

## Tests and launcher

- `npm test`: Node test runner; positive/negative values, malformed input, all message truncations, precision, ownership, credit, cancellation races, profiles, framing, and lifecycle.
- `npm run test:types`: TypeScript 5.7.3 checks public imports and valid/invalid calls with `tsc --noEmit`.
- `npm run test:browser`: esbuild + Playwright run the same smoke test in real Chromium. `LITA_CHROMIUM_EXECUTABLE` selects an installed browser; Linux defaults to `@sparticuz/chromium`, while macOS/Windows use Chromium installed by Playwright. The result and selected binary source are written to `test-results/browser.json`.
- `node bin/interop.mjs`: NDJSON stdin/stdout for the shared cross-language launcher. Tagged JSON is used only here, not on the application wire.

The `examples/pizza.mjs` script demonstrates independent root results, an open chat stream, and cancellation after three items through a local exchange of binary messages. It is a protocol demonstration with controlled delays, without a real database resolver or network.

Previous codec-only benchmark numbers must not be presented as this SDK's performance: mandatory profile, typed-value, and state validation has been added. Full library performance has not yet been measured separately.
