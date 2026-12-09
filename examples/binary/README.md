# Binary exchange examples

These are complete, deterministic exchanges for the implemented **MessagePack wire profile 0.5**. Requests contain a numeric selection AST; responses contain numeric output slots. Every map key on the wire is a number. String values such as request IDs, order IDs, names, and message text remain strings.

The examples use the [pizza-service descriptor](../../libs/contracts/pizza-query.json) and the existing [Go, JavaScript/TypeScript, and Python SDKs](../../libs/README.md). The descriptor's exact bytes have SHA-256 `ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd`; each query carries those 32 bytes as MessagePack `bin`.

All records are fictional. The files are locally generated protocol captures: no database, resolver, HTTP server, or WebSocket connection is started. Times in the manifests describe an illustrative replay schedule, not measurements.

## Scenarios

| Scenario | Request and behavior | Files |
| --- | --- | --- |
| Order | One order with its status, nested customer name, and exact money value; `start`, `result`, then successful `complete` | [Manifest](order/manifest.json), [client bytes](order/client.bin), [server bytes](order/server.bin), [hex dumps](order/wire.txt), [WebSocket payloads](order/websocket/) |
| Order and chat | Two independent roots; the chat resolves first, messages arrive around the slower order result, and the client cancels only the chat subscription | [Manifest](stream/manifest.json), [client bytes](stream/client.bin), [server bytes](stream/server.bin), [hex dumps](stream/wire.txt), [WebSocket payloads](stream/websocket/) |

Each directory contains two representations of the same exchange:

- `client.bin` and `server.bin`: a framed byte stream for each direction, suitable for the byte format used by HTTP bodies or pipes.
- `websocket/*.bin`: one encoded event per file, suitable as the payload of one WebSocket binary message.
- `manifest.json`: timeline, decoded tagged values, payload hex, sizes, SHA-256 hashes, and frame offsets.
- `wire.txt`: annotated hex dumps of both framed streams and every individual payload, with decoded meanings beside the bytes.

`manifest.json` uses the SDK's tagged diagnostic JSON so that numeric keys, `I64`, `U64`, and `StreamRef` survive inspection exactly. It is not a JSON transport binding. The `.bin` files contain MessagePack bytes, not JSON or a hexadecimal string.

## Read and reproduce

Run these commands from the repository root. Install the SDK dependencies first; Go, Node.js/npm, and Python must already be available:

```bash
python3 libs/bootstrap.py

# Verify that the committed captures match the generator.
node examples/binary/generate.mjs --check

# Incrementally decode a complete server byte stream.
node examples/binary/read.mjs examples/binary/order/server.bin --direction server

# Feed the request decoder one byte at a time.
node examples/binary/read.mjs examples/binary/order/client.bin --direction client --chunk-size 1

# Decode one WebSocket binary-message payload.
node examples/binary/read.mjs examples/binary/stream/websocket/01-client-query.bin --payload --direction client

# Replay both directions in timeline order and validate the operation lifecycle.
node examples/binary/read.mjs --replay examples/binary/stream/manifest.json

# Use the illustrative delays during the same local replay.
node examples/binary/read.mjs --replay examples/binary/stream/manifest.json --delay

# Verify these captures through all three SDKs.
python3 examples/binary/check.py
```

The reader prints decoded events in tagged JSON. Replay interleaves client and server events; simply processing all client frames before all server frames would apply credit before the stream is declared.

To regenerate the reference files after editing [generate.mjs](generate.mjs):

```bash
node examples/binary/generate.mjs
node examples/binary/generate.mjs --check
python3 examples/binary/check.py
```

For a selected implementation, use `python3 examples/binary/check.py --languages js` or `--languages go python`. The checker uses the shared SDK launcher; `LITA_GO`, `LITA_NODE`, and `LITA_PYTHON` select executables as described in the [SDK setup instructions](../../libs/README.md). A missing requested runtime fails the check instead of silently skipping that language.

The checker verifies event encode/decode, framing and byte-by-byte fragmentation, the recorded bytes and hashes, and complete session replay in Go, JS, and Python. Negative cases cover truncated frames, unfinished operations, and missing stream credit. It also checks that sending cancel alone leaves the stream active until the server's terminal event arrives.

## Framing and WebSocket payloads

The eight-byte prefix for this profile is:

```text
4c 49 54 41 00 05 01 00
```

Each framed direction starts with that prefix once. Every subsequent event is preceded by its payload length as an unsigned, four-byte big-endian integer. `frameOffset` in the manifest points to this length; `payloadOffset` points four bytes later. The first frame starts at offset 8 and its payload at offset 12. Offsets are relative to the corresponding `client.bin` or `server.bin`.

The HTTP representation is `application/vnd.lita.stream;version=0.5;codec=msgpack`. A WebSocket connection negotiates `lita.v0.5.msgpack` and sends one MessagePack event per binary message. The WebSocket files contain only that event: no Lita stream prefix and no length header. These files are payload captures, not complete RFC 6455 network frames.

For a direct byte view:

```bash
xxd -g 1 examples/binary/order/client.bin
xxd -g 1 examples/binary/stream/websocket/01-client-query.bin
```

See [SDK_CONTRACT.md](../../libs/SDK_CONTRACT.md) for the implemented framing and validation rules, and [TRANSPORTS.md](../../spec/TRANSPORTS.md) for the broader transport design.

### Read the annotations

Each row in `wire.txt` contains the original byte offset, hex bytes, an ASCII view, and a `#` comment. Rows follow MessagePack value boundaries; a value longer than 16 encoded bytes continues on subsequent rows. Every byte appears exactly once within its file's section, including the stream prefix and frame lengths.

Comments identify numeric keys, operations, API methods, arguments, selected model fields, result values, enums, and stream references. For example, the order result labels slot 3 as `data.customer`, with model field ID 100, and its nested slot 1 as `data.customer.name`, with model field ID 2. Chat items use the projection associated with their earlier stream declaration. Exact scalar annotations retain `I64`, `U64`, and their extension IDs; `StreamRef` shows its ID, mode, and ordering.

Field names in comments come from the descriptor and query selection. The names are diagnostic annotations; the binary maps keep their numeric keys. [describe.mjs](describe.mjs) provides example-specific name restoration, while [wire.mjs](wire.mjs) derives byte spans by re-encoding decoded values with the existing SDK. The generator verifies that those spans reproduce the original payload and cover the entire capture without gaps or overlaps.

Run `node examples/binary/generate.mjs` to refresh both the captures and their adjacent explanations, or add `--check` to verify the committed output.

## Model IDs and output slots

The `order` branch calls API `Pizza` (1), method `order` (1), with argument `id` (1) equal to `order-105`. Its ordered selection is:

| Requested value | Model field ID | Result slot |
| --- | --- | --- |
| `Order.id` | 1 | 1 |
| `Order.status` | 2 | 2 |
| `Order.customer` | 100 | 3 |
| `Order.total` | 102 | 4 |

The nested customer selects `name` (model field 2), which occupies slot 1 inside the customer result. The nested money selects `minor` (1) and `currency` (2), producing slots 1 and 2. Thus model field 100 becomes result slot 3; result keys are not copies of model field IDs.

The example returns `OrderStatus.preparing` as numeric enum value 2. `Money.minor` uses the explicit `I64` extension, even though its value fits within JavaScript's safe integer range; `currency` is the string `RUB`.

The conversation branch calls `Pizza.conversation` (API 1, method 6) with `id` (1) equal to `chat-42`. It selects `Conversation.id` (1) and `new_messages` (4). The latter occupies result slot 2 and declares the stream. Each message selects `id` (1), `text` (3), `sender` (2), and `sent_at_ms` (4), in that order. Its result slots are therefore 1, 2, 3, and 4. The sender selects `name` (2) and `profile` (3); the profile selects `city` (3). Each nested selection starts its output slots at 1. The second message includes a null profile, and timestamps retain the explicit `U64` type.

A decoder can read the numeric container without loading the model. Interpreting a model ID as `customer`, validating the application schema, or restoring names requires the descriptor and selection plan. The generic SDK checks wire structure and the expected fingerprint; it does not execute this selection or bind every ID to a model.

## Stream lifecycle

The stream scenario uses explicit credit flow (`flow=1`). Client and server sequence numbers are independent:

| Time, ms | Direction | Seq | Event | Effect |
| --- | --- | --- | --- | --- |
| 0 | Client | 0 | `query` | Select order as branch 1 and conversation as branch 2 |
| 1 | Server | 0 | `start` | Announce both branches and credit flow |
| 5 | Server | 1 | `result` | Resolve branch 2 and declare open stream 7 |
| 6 | Client | 1 | `credit` | Permit two items on stream 7 |
| 15 | Server | 2 | `stream_item` | Deliver message 0 before the order is ready |
| 50 | Server | 3 | `result` | Resolve the slower order branch 1 |
| 80 | Server | 4 | `stream_item` | Deliver message 1 |
| 100 | Client | 2 | `cancel` | Request cancellation of stream 7 only |
| 105 | Server | 5 | `stream_end` | Confirm stream 7 ended with cancelled status |
| 106 | Server | 6 | `complete` | Finish the operation after every root and stream has an outcome |

`new StreamRef(7, 1, 0)` means stream ID 7, open mode, and source order. The query's selected model field already has type `stream<Message,open>`; the response declares the particular stream instance. Two credits permit two items; exhausting those credits does not itself end the subscription.

`cancel` has target 1 and stream ID 7. It records cancellation intent. The stream remains active until `stream_end`; the server then reports status 2 and error code `CANCELLED`. Both roots succeeded and one stream was cancelled, so `complete` has status 3 (`partial`), reason 0 (`finished`), two successful roots, and one cancelled stream. This is a stream cancellation, not cancellation of the whole request.

The reader reports operation state `complete` once all outcomes are accounted for. That lifecycle state does not replace the final event's `partial` outcome.

`complete` ends this operation. It does not close a WebSocket connection or prevent other requests from using it. In this example the client chooses when to unsubscribe; receiving a root result does not close the chat stream.
