# Exchange examples

## Runnable web chat

[web-chat/](web-chat/README.md) is a real browser application using the JavaScript
SDK over JSON or binary MessagePack WebSockets, selected at login. Sign in with
a display name to receive a signed token,
join a room, and send/receive messages through one duplex update with
`ackMode: "none"`. Profiles include an avatar, name, bio, and location; reads and
edits also use Lita. It includes a local optional responder, multiple-user room
exchange across both encodings, real socket tests, and Chromium checks. Start with `npm ci && npm start`
in that directory.

## Session profile 0.6

[session/](session/README.md) contains ten executable examples of schema selection
by content hash, optional discovery and JWT authorization, role permissions,
ordinary/streamed reads, unary/streamed updates, ack/nack, silent replies, and
both named union variants. Each exchange includes actual named JSON 0.6
`client.ndjson` and `server.ndjson` streams, an annotated `exchange.json` and
`exchange.ndjson` timeline, retained MessagePack captures, a manifest, and adjacent
hex annotations. All three SDKs implement the encoder, decoder, and incremental
NDJSON helpers described in [JSON_0_6.md](../spec/JSON_0_6.md).
Authenticated examples also include decoded JWT headers and claims in `auth.json`.
Start with the [cached anonymous read](session/anonymous-read/exchange.json),
[discovery of the current schema](session/discovery-read/exchange.json),
[discovery by exact hash](session/discovery-by-hash/exchange.json), or
[selection through headers](session/header-read/exchange.json). The
[incoming stock packets](session/duplex-update/client.ndjson),
[stock update replies](session/duplex-update/server.ndjson), and
[finite read stream](session/stream-read/server.ndjson) show the actual records in
both directions. Client records enter the server; server records enter the client.

Discovery is a predefined method supported by every server. A hashless call
retrieves the current schema; a call with a hash retrieves that exact version.
It returns metadata without binding the connection. Cached clients select their
schema through hash-only `connect`/`connected` messages or transport headers.
Application requests then use the selected schema without repeating its hash.
The annotated exchange's top-level `schema` is fixture context, including a
descriptor for inspection; it is not part of connect messages or application
requests. Timeline rows wrap an actual `message` with its `direction`; the
client/server files contain only the messages, each followed by LF.

Requests use named API/method/argument records and selection dictionaries, with
optional field aliases. Input DTOs and output models are ordinary dictionaries.
The `JSONSession` encoder/decoder resolves the selected descriptor and projection,
checks exact types, permissions, and lifecycle, and accepts each event once.
Decoding orders selection keys by Unicode scalar values; encoding a native
request retains its original slot order. Remembered keys preserve meaning when
the two endpoints use different local slots. Unions use named variants, integer
widths and decimal scale remain exact, and stream items use the previously
declared stream projection.

The generator validates both session sides, and
[check_json.py](session/check_json.py) decodes and replays the committed named
JSON through the Go, JS, and Python SDKs. Binary captures and manifests retain
their original numeric events and bytes. Native fixtures remain in
[v06_cases.json](../libs/conformance/v06_cases.json); tagged arrays are confined
to test configuration. The independent [JSON corpus](../libs/conformance/json_cases.json)
and [runner](../libs/conformance/run_json.py) also check mixed endpoint mappings,
aliases, exact values, strict parsing, and NDJSON fragmentation. The standard
test launcher includes that third corpus and the example checks.

## Implemented binary profile 0.5

[binary/](binary/README.md) contains complete MessagePack requests and responses for the pizza service:

| Scenario | Contents |
| --- | --- |
| [Order](binary/order/manifest.json) | A finite query with nested customer and money data |
| [Order and chat](binary/stream/manifest.json) | Independent results, an open message stream, credit, explicit unsubscribe, and completion |

Each scenario includes framed `client.bin` and `server.bin`, individual WebSocket binary-message payloads, a readable manifest, and annotated hex dumps with decoded meanings beside the bytes. [generate.mjs](binary/generate.mjs) regenerates the captures and annotations, [read.mjs](binary/read.mjs) decodes or replays them, and [check.py](binary/check.py) verifies the exchanges through the Go, JS, and Python SDKs. Commands and the exact event timeline are in the [binary examples guide](binary/README.md).

## Historical named JSON profile 0.3

[current-json-stream.ndjson](current-json-stream.ndjson), [websocket-request.json](websocket-request.json), and [websocket-response.jsonl](websocket-response.jsonl) illustrate the historical [JSON 0.3 design](../spec/JSON_STREAM.md). The [WebSocket walkthrough](../spec/WEBSOCKET_EXAMPLE.md) explains that exchange. Its aliases and value tags belong to that design; current implemented JSON 0.6 examples are in `session/`. Earlier benchmark reports likewise retain their original codec/profile scope.

## Historical draft 0.1

These illustrate the proposed protocol. The server, filter parser, and client described by this historical draft are not implemented. All records and values are fictional.

### Request

[request.json](request.json) contains three root selections:

| Alias | Requested data | Distinction |
| --- | --- | --- |
| `offers` | Two active offers in TON priced from 100, ordered by ascending price and ID | The filter runs on the server; `status` is excluded from the response |
| `profile` | User ID, name, and nested reputation score | Demonstrates a nested structure within one branch |
| `statistics` | Active-offer count and volume over a day | A deliberately slow independent branch |

`example-infix/0` is an illustrative language name used to demonstrate the envelope, not an actual dependency. The expression receives `row` and decoded `params`; parameters are declared as `Int` and `String`. The `Int` values in this example are small and transferred exactly.

The predicate checks price, currency, and status. Given the following server-side rows, the complete filter followed by `first: 2` must return `offer-2` and `offer-4`:

| ID | username | price | currency | status |
| --- | --- | --- | --- | --- |
| `offer-0` | `demo_zero` | 50 | TON | active |
| `offer-1` | `demo_one` | 110 | USDT | active |
| `offer-2` | `demo_two` | 150 | TON | active |
| `offer-3` | `demo_three` | 200 | TON | sold |
| `offer-4` | `demo_four` | 320 | TON | active |
| `offer-5` | `demo_five` | 500 | TON | active |

Applying `first: 2` before filtering would produce an incorrect result: the first two source records do not match. The server uses `status` internally, but the field is absent from `result` data.

### Successful stream

[response.ndjson](response.ndjson) shows one valid ordering:

1. `start` announces all three branches.
2. `profile` arrives even though `offers` appeared first in the request.
3. The filtered `offers` arrives.
4. `statistics` arrives later.
5. `complete` confirms three successes and no errors.

The file does not encode pauses between lines. It is an example of stream contents, not a timing measurement. Proving early delivery requires the barrier-based test below.

### Failure of one branch

[partial-error.ndjson](partial-error.ndjson) is an alternative response to the same demonstration request. Profile and offers succeed, statistics reaches its execution deadline, and the overall `complete.status` is `partial`.

This is a separate scenario, not a continuation of the first file. For an actual repeated execution, the client uses a new `requestId`.

The error retains `branchId: statistics`; data already received from neighboring branches remains valid. If the connection broke before `complete`, request status would be `incomplete` even though some results had arrived.

### Ten-entity scenario

The JSON uses three branches for readability. The required check of the original idea uses ten:

1. Create ten independent root selections with separate controlled barriers and a sufficient concurrency limit.
2. Confirm that all resolvers have started.
3. Release nine barriers, leaving the tenth closed.
4. Receive nine terminal results through an actual client stream. At that point, the tenth barrier is still closed and `complete` has not arrived.
5. Release the final barrier and receive the tenth result, followed by exactly one `complete`.

The check must observe client-side events, not merely server-side enqueueing. A global timeout may guard against a hung test, but success is determined by event order rather than speed comparisons or `sleep`.

Future delivery of ten rows within one collection needs a separate check: this example establishes independence of root selections.
