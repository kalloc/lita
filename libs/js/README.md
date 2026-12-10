# Lita JSON and MessagePack for JavaScript and TypeScript

Package `@lita/protocol`, version 0.2.0: named JSON and numeric MessagePack, discovery, optional JWT authorization, role permissions, duplex updates, typed unions, byte-stream framing, and lifecycle validation. The implementation works in Node and browsers; the core code imports no Node APIs and uses no WASM. MessagePack encoding and decoding use `msgpackr 2.1.4`; signature verification and descriptor hashing use native WebCrypto.

Use **`JSONSession` for named JSON** or **`ProtocolSession` for numeric MessagePack**, both with profile 0.6. A connection selects its schema once by content hash. Discovery is a built-in method that every server supports; a client with a cached schema can omit it. Authorization is optional and determined by the selected descriptor's policy; anonymous access receives only its configured roles. Standalone `Codec` and legacy `Operation` retain profile **0.5** by default for source compatibility, and source profile 0.4 remains explicit. `Operation({profile:'0.6'})` is rejected because the new profile requires the session gate.

Shared contracts: [JSON_0_6.md](../../spec/JSON_0_6.md), [SCHEMA_NEGOTIATION.md](../../spec/SCHEMA_NEGOTIATION.md), [PROTOCOL_0_6.md](../../spec/PROTOCOL_0_6.md), and [SDK_CONTRACT.md](../SDK_CONTRACT.md). Application handlers perform reads and writes only after validation succeeds. The library does not include a database executor, DSL parser, server code generator, or network client; the same session events can travel over WebSocket, HTTP adapters, or pipes.

## Installation and execution

From this directory:

```bash
npm ci
npm test
npm run test:types
npm run test:browser
node examples/pizza.mjs
node examples/json-session.mjs
```

On macOS (including Apple Silicon) and Windows, install a suitable Chromium before the first browser test:

```bash
npx playwright install chromium
```

On Linux, the launcher defaults to the pinned `@sparticuz/chromium`. On every platform, `LITA_CHROMIUM_EXECUTABLE` takes precedence and specifies an existing executable.

The package is local, with `private:true`; it has not been published to npm. In Node, `./src/index.mjs` can be imported directly. When installed as a local dependency using `file:`, use `import ... from '@lita/protocol'`. The `exports` field contains paths to the TypeScript declarations and ESM implementation. A standard bundler builds the browser version using the `browser` condition of the `msgpackr` dependency; the core SDK needs no Node polyfills.

## Schema selection and optional authorization

```js
import {
  Descriptor, ProtocolSession, connect, connected, auth, authenticated,
} from '@lita/protocol';

// numericDescriptor is the exported Map<number, Value> model/API/role contract.
const descriptor = new Descriptor(numericDescriptor);
const schemaHash = await descriptor.fingerprint();
const server = new ProtocolSession({
  side: 'server',
  descriptor,
  // Trusted keys are server configuration, never supplied by a token.
  keys: configuredKeys,
});

// The client already has this descriptor in its cache.
await server.accept('client', connect('control', schemaHash));
const selection = connected('control', schemaHash);
await server.accept('server', selection);
// Send server.codec.encodeEvent(selection, 'server') through the binding.
// Only the hash is exchanged; no descriptor is transmitted.

// When auth is required, or an anonymous client chooses to authenticate:
await server.accept('client', auth('control', compactJWT));
const confirmation = authenticated('control', server.principal);
await server.accept('server', confirmation);
// Send the confirmation. The session is now ready with verified role names.
```

For a cached client, construct `new ProtocolSession({side:'client', descriptor})`. Feed both its sent events and received server events to `accept` in observed order. Each side compares the requested and accepted hash with its own descriptor before allowing operations. A mismatched hash fails the session; it does not select another version automatically. The client tracks the server's principal assertion without needing a signing secret. Profile 0.6 uses prefix `4c49544100060100`, WebSocket subprotocol `lita.v0.6.msgpack`, and HTTP media type `application/vnd.lita.stream;version=0.6;codec=msgpack`.

The descriptor has exact numeric records for models, fields, methods, unions, enums, roles, and authentication policy. `new Descriptor(value)` validates all referenced types and owns its input. `descriptor.value` returns an owned copy; `await descriptor.fingerprint()` hashes the deterministic numeric MessagePack encoding. That content hash identifies a schema version. It is independent of wire profile `0.6`; hashes do not imply chronological order or compatibility. The current server session has one configured schema. A registry of multiple schemas and their handlers is future work.

With `auth.required=false`, successful connection negotiation enters `ready` using only `auth.anonymousRoles`. Empty anonymous roles grant no access. With `auth.required=true`, it enters `negotiated` and waits for authentication. An empty algorithm list disables authentication entirely. Optional authentication can upgrade an anonymous session only before its first data operation; a supplied invalid token fails the session without anonymous fallback.

### Built-in discovery for a cold client

`discover('schema')` requests the deployment's current descriptor without needing any application API definition. `discover('schema', requestedHash)` requests that exact version. The server replies with `await discovered('schema', descriptor)`; both validators check its fingerprint, and an explicit requested hash must match. A cold client starts as `new ProtocolSession({side:'client'})` and receives its descriptor this way.

Discovery uses its own request ID, separate from the connection control ID. After the response the client remains `new`: it has metadata but no selected schema or access grants. It explicitly sends `connect('control', await client.descriptor.fingerprint())` and waits for `connected`. A client that only wants metadata may call `finish()` after discovery without connecting.

Discovery also works after connection selection. It leaves the selected schema, roles, principal, and active operations unchanged; existing data can progress while the response is pending. A bound client may inspect another descriptor without installing its permissions. At most one discovery may be pending, and 64 invocations are allowed per logical session. Discovery IDs are unique and cannot collide with control or application-operation IDs. Authentication and binding wait until pending discovery completes.

### Selection through transport headers

A binding may carry the requested and accepted hash in `Lita-Schema` request/response headers, each containing exactly 64 lowercase hexadecimal characters. It records that completed exchange on each fresh SDK session:

```js
// requestedHash and acceptedHash are decoded Uint8Array values from the binding.
await session.bindContract('control', requestedHash, acceptedHash);
```

Both sides must already own the descriptor. This API snapshots and checks both hashes, preserves JWT requirements, and cannot rebind an established session. Header parsing and transport identity remain adapter responsibilities. A persistent connection selects once; separate HTTP requests establish separate logical bindings unless the adapter defines an authenticated session association.

### Requests use the selected schema

`sessionQuery(id, branches, options)` and `sessionUpdate(id, branches, options)` omit the schema hash from application requests. The session's pinned descriptor still validates every method, argument, selection, permission, and value. Existing `query(id, hash, ...)` and `update(id, hash, ...)` remain available; if a profile 0.6 request supplies a hash, it must match the selected one. Profile 0.5 keeps its required per-request hash. Changing schema requires a new logical session.

Trusted keys have `{kid, alg, key: Uint8Array}`. Supported algorithms are `Ed25519` with a 32-byte public key, and `HS256` with a secret of at least 32 bytes. Each key is pinned to one algorithm. `JwtVerifier` and `verifyJWT(token, options)` are also available independently; both require issuer, audience, known role names, and trusted keys. The protected header is exactly `{alg,kid,typ:"lita+jwt"}`; the body requires `iss`, `aud`, `sub`, `iat`, `exp`, and `roles`, with optional `nbf`. Claims are validated after signature verification, using the original signed bytes. Duplicate JSON members, invalid Unicode, fractional/exponent NumericDates, unsupported headers/algorithms, and noncanonical base64url are rejected. No token-provided key URL is fetched.

The verifier uses the current wall clock unless a test clock is supplied. Optional leeway is 0 through 60 seconds. Expiration is checked again before each new operation, input packet, and application output. Cancellation and terminal housekeeping may finish already-started work after expiration. Refresh requires a new logical session.

Role grants identify an entity and method modes: `1=read`, `2=update`. Entity `0` means any entity; modes `[0]` mean any supported mode. Verified role grants are combined. Reads require permission on the method entity and every selected model; updates require update permission on the method entity plus read permission on selected results. Input DTO fields and arguments use model field IDs, while selected output objects use projection slots. Nullable fields/arguments still require explicit values, including explicit null. Object ownership and business constraints remain handler checks.

`accept` and `bindContract` are asynchronous, serialize concurrent calls, and take owned snapshots before waiting for crypto or earlier events. Await successful acceptance before dispatching an application callback or sending a validated output. Any protocol/security violation poisons that logical session. `await session.finish()` succeeds in `ready` with no active operations or pending discovery, or in `new` after a completed metadata-only discovery. An untouched, connecting, authenticating, or incomplete session fails. Finish is a queued barrier that permanently closes the session; repeated finish, later events, and later header binding reject.

## Named JSON and NDJSON

`JSONSession` owns a normal profile 0.6 session and its per-operation naming context. It has the same constructor options, schema negotiation, authentication, permissions, and lifecycle rules. Its public `descriptor` getter returns an independent snapshot; changing a returned type definition cannot alter the pinned name map or contract hash.

```js
import { JSONSession, JSONLineDecoder, connected } from '@lita/protocol';

const json = new JSONSession({ side: 'server', descriptor, keys: configuredKeys });

// One WebSocket JSON message, supplied as UTF-8 bytes or text.
const request = await json.decodeEvent('client', incomingMessage);
// If request is connect, construct the accepted response from the chosen schema.
const response = connected(request.get(2), await descriptor.fingerprint());
const outgoingMessage = await json.encodeEvent('server', response);
// Send outgoingMessage through the negotiated JSON binding.

// For an HTTP body or pipe, retain one decoder for each incoming direction.
const lines = new JSONLineDecoder(json, 'client');
// for (const chunk of incomingBody) {
//   for (const event of await lines.feed(chunk)) await dispatch(event);
// }
// await lines.finish(); // Checks this direction's framing only.
// await json.finish();  // After both directions and all operations have ended.
```

The snippet's response branch handles a connect event. Real dispatch switches on the validated numeric `request.get(1)`; schema discovery uses `discovered`, authentication uses `authenticated`, and application operations go to handlers. `await json.bindContract(controlId, requestedHash, acceptedHash)` records a completed header negotiation when the adapter selects the schema outside messages.

| API | Result |
| --- | --- |
| `encodeEvent(direction, nativeEvent)` | Validated UTF-8 JSON bytes for one document |
| `decodeEvent(direction, bytesOrText)` | Validated native event with numeric keys and exact scalar classes |
| `encodeLine(direction, nativeEvent)` | The same document followed by LF |
| `JSONLineDecoder.feed(bytes)` | Promise of complete validated events from arbitrary byte chunks |
| `JSONLineDecoder.finish()` | Checks that this direction ends on an LF boundary |
| `JSONSession.finish()` | Permanently closes a completed logical session |

Each encode/decode call performs **one session transition**. The wrapper does not expose a mutable underlying session, and callers must not pass the resulting event through another `ProtocolSession.accept` for that same endpoint. Both directions of a conversation belong to one wrapper, so results and stream items use the request's saved projection. All mapping, parsing, serialization, and session-validation failures are terminal. Calls are queued in invocation order, and supplied events and byte arrays are owned before asynchronous work.

The JSON request and result use ordinary named dictionaries:

```json
{"op":1,"requestId":"menu","seq":0,"select":{"format":1,"branches":[{"api":"Pizza","method":"menu","args":{"kitchen_id":"kitchen-1","size_cm":30},"select":{"name":true,"price":{"field":"price_minor"}}}]}}
{"op":17,"requestId":"menu","seq":1,"branchId":1,"data":[{"name":"Margherita","price":"99000"}]}
```

API, method, argument, field, enum, and union names resolve against the selected descriptor. A selector is `true`, an empty object for a leaf, or `{field?,select?}`. Its dictionary key is the output name; `field` supplies a schema name when it is aliased. Nested models/unions require `select`. Input DTOs use schema names without aliases. Union data uses `{"variant":"payment","value":{...}}`, and variant names cannot be aliased. Fields inside the selected variant may have aliases.

On JSON request decoding, selection keys are sorted by Unicode scalar value to assign local native output slots. A native request encoder retains its original slot order and emits schema names. These local plans can differ between endpoints while the named values keep their meaning. Repeating a native field without alias context fails; a JSON-originated request may select one field under several distinct aliases. Stream references are recognized only at declared output-stream positions, and each stream retains its item projection and aliases.

`i64`/`u64` are canonical decimal strings, including small values. Decimal is `{"exponent":-3,"coefficient":"250"}` with its exact scale; bytes use canonical padded standard base64; enums use declared member names. `f64` uses a finite JSON number and preserves negative zero. Only f64 permits fractional/exponent number lexemes: protocol integers, schema IDs, i32/u32, and decimal exponents require canonical integer lexemes. Nullable members require explicit null. No tagged arrays or numeric-map fallbacks appear on the JSON wire; nonempty `meta` is rejected until an extension has an agreed name/type mapping.

The strict parser receives raw text/bytes, retaining number lexemes and rejecting duplicate keys before object construction could overwrite them. It rejects invalid UTF-8, BOM, unpaired surrogates, trailing documents, non-finite numbers, unknown fields, wrong types, and missing required members. `__proto__` and similar names remain ordinary data. Documents are at most 8 MiB with raw depth 128 and 200000 nodes, then pass the native codec and schema budgets. NDJSON additionally rejects empty lines, raw CR/CRLF, and EOF without a final LF. Its bounded buffer tolerates chunks as small as one byte, including split UTF-8 sequences.

The proposed media type is `application/x-ndjson;profile=lita-0.6` and the WebSocket subprotocol is `lita.v0.6.json`. Encoding is chosen before messages; there is no automatic fallback between JSON/MessagePack or profiles. A WebSocket document needs no LF or binary length prefix. The [JSON session example](examples/json-session.mjs) demonstrates a named alias request across two validated endpoints. [Ten complete conversations](../../examples/session/README.md) include incoming updates, JWT, anonymous access, reads, streams, and both union variants.

## Duplex updates and reply unions

```js
import { Decimal, field, updateBranch, sessionUpdate, input, inputEnd } from '@lita/protocol';

const request = sessionUpdate('stock-upload', [
  updateBranch(1, 11, new Map([[1, 'kitchen-1']]), [
    field(1), field(2), field(6),
  ]),
], { ackMode: 2, flow: 1 });
await server.accept('client', request);

// After the server's start event, accept input independently of output.
const packet = input('stock-upload', 1, 1, new Map([
  [1, 'mozzarella'], [2, new Decimal(-2, 250n)],
]));
// await server.accept('client', packet);
// await handler.apply(packet); // Application transaction/durability policy.
// Only after successful application: ack('stock-upload', nextServerSeq, 1).

const halfClose = inputEnd('stock-upload', 2, 1);
// The output stream can continue after halfClose.
```

An ordinary input type uses `sessionUpdate(..., {data: value})`, with implicit packet ID 0 and an already-closed input side. A stream input omits initial data and uses `input`/`inputEnd`. Packet IDs are positive and strictly increasing, may contain gaps, and are separate from consecutive envelope sequence numbers. Nested streams in input DTOs and arguments are forbidden; only a direct outer update input stream is supported.

The reply union is `Data<T> | Ack | Nack`, distinguished by event opcode. `result`/`stream_item` carry data; `ack(id,seq,packetId)` and `nack(id,seq,packetId,code,message,retryable?)` carry settlement. These can be interleaved. Input and output close independently, and output credit does not apply to ack/nack. The SDK never acknowledges receipt automatically.

| ackMode | Behavior |
| --- | --- |
| 0, none | Neither ack nor nack is allowed; packet outcomes remain unconfirmed |
| 1, optional | Any subset may receive one ack or nack |
| 2, required | Every ID through `lastPacketId`, or unary ID 0, must settle before normal completion |

Ack means the handler applied the packet under its documented policy. Nack means it did not apply it. `MISSING` is reserved for an unreceived ID within an observed gap or the final range; other nack codes refer to received packets. Duplicate or conflicting settlement is rejected. Data does not imply acknowledgment. Retries use new packet IDs; durable deduplication requires an application idempotency key.

`updateBranch(..., [])` suppresses application output: the root result must be null and only ack/nack replies may accompany lifecycle controls. A `void` method requires this empty selection. With ackMode 0, no application data or acknowledgment is returned, while `start`, `result(null)`, and `complete` still describe lifecycle. Complete waits for input closure, all root/stream outcomes, and required acknowledgments; explicit request cancellation allows unresolved packet outcomes to remain unknown.

Sessions bound retained state to 64 active operations, 4096 lifetime operation IDs, and 100000 tracked input packets across active updates. Packet IDs and final ranges are at most 100000. Completed operation IDs cannot be reused.

## Application union values

`variant(variantId, value)` constructs the numeric record `{1:variantId,2:value}` using an ID declared in discovery. It does not introduce another MessagePack extension. Union selections use variant IDs; fields inside a selected model variant use ordinary output slots:

```js
import { branch, field, query, variant } from '@lita/protocol';

const lookup = query('lookup', server.contract, [
  branch(1, 9, new Map([[1, 'order-105']]), [
    field(1, [field(1)]),             // OrderLookup.order -> Order.id
    field(2, [field(1), field(2)]),   // OrderLookup.payment -> Payment.id/status
  ]),
]);
const orderResult = variant(1, new Map([[1, 'order-105']]));
```

Unknown and unselected variants fail validation. Discovery fixes variant IDs; textual `A | B` notation does not change the binary discriminator.

## Legacy 0.5 query and an individual WebSocket message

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

In the numeric MessagePack API, a regular map is represented by `Map<number, Value>`. The generic `Codec` does not interpret `{ id: ... }` objects or string keys. `JSONSession` supplies the descriptor-aware conversion for named JSON. `field` uses the source field's ID; numeric keys in selected data are output slots assigned in selection order.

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

- `npm test`: Node test runner; both numeric and named JSON conformance corpora, typed mappings and aliases, strict JSON/NDJSON, cached/cold/header schema selection, metadata-only discovery, native JWT verification, async ownership, poisoned sessions, and resource limits.
- `npm run test:types`: TypeScript 5.7.3 checks public imports and valid/invalid calls with `tsc --noEmit`.
- `npm run test:browser`: esbuild + Playwright run legacy smoke checks and both complete 0.6 corpora in real Chromium, including named JSON mappings, signed zero, aliases, framing, native Ed25519/HS256 verification, discovery, role enforcement, duplex streams, and unions. `LITA_CHROMIUM_EXECUTABLE` selects an installed browser; Linux defaults to `@sparticuz/chromium`, while macOS/Windows use Playwright's installed Chromium. Results are written to `test-results/browser.json`.
- `node bin/interop.mjs`: NDJSON stdin/stdout for the shared cross-language launcher. `json_session` executes encode/decode/framing steps on the actual named codec. Tagged native values in command inputs and outputs are conformance metadata and do not appear in application JSON messages.

The `examples/pizza.mjs` script demonstrates independent root results, an open chat stream, and cancellation after three items through a local exchange of binary messages. It is a protocol demonstration with controlled delays, without a real database resolver or network.

Previous codec-only benchmark numbers must not be presented as this SDK's performance: mandatory profile, typed-value, and state validation has been added. Full library performance has not yet been measured separately.
