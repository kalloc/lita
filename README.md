# Lita — data selection with results delivered as they become ready

**Status:** protocol-core SDK `0.2.0` is implemented for Go, JavaScript/TypeScript, and Python. Session profile `0.6` supports named JSON and numeric MessagePack, built-in discovery, connection-scoped schema selection by content hash, optional JWT authorization, roles, duplex updates, and unions. Legacy numeric AST `0.5` and explicit source profile `0.4` remain available. **Updated:** 2026-12-10.

`Lita` is a working name that requires confirmation. This is a query library and protocol project: the client describes the required data structure and selection conditions, and the server executes the query and delivers independent ready parts of the response as they become available.

## Why? Because I can.

GraphQL is [transport-agnostic](https://graphql.org/learn/response/), supports [custom scalars](https://graphql.org/learn/schema/#scalar-types) and [resolvers](https://graphql.org/learn/execution/), and has implementations of incremental delivery with [`@defer` and `@stream`](https://github.com/graphql/graphql-wg/blob/main/rfcs/DeferStream.md). Its core leaves [acknowledgments, buffering, and delivery policy](https://spec.graphql.org/September2026/#sec-Subscription) to implementations. Lita brings typed, bidirectional streams and schema agreement into one protocol contract:

- **Ready parts and nested streams.** Independent roots can arrive before the slowest result. Nested `Stream<T>` values have their own lifetime, errors, and cancellation.
- **Duplex operations.** Stream input while receiving results; input and output progress and close independently.
- **Flow control and acknowledgments.** Per-stream output credit, packet-specific ACK/NACK, and explicit completion. Handlers determine when a write is applied and durable.
- **Exact values, two encodings.** Named JSON and numeric MessagePack share schema validation for 64-bit integers, decimals, bytes, enums, and unions.
- **One agreed schema.** Pin the contract by content hash once per session, skip discovery when cached, and enforce explicit anonymous or authenticated role grants.
- **Composable processing.** Selection, filtering, and transformation pipelines are a design goal; their textual DSL and executor are still planned.

The Go, JavaScript/TypeScript, and Python SDKs implement the codecs and session rules. The [web chat](examples/web-chat/README.md) connects the JavaScript SDK to real application handlers through a small WebSocket adapter. General-purpose execution, generated adapters, and reusable network bindings remain [next work](#next-work); the [SDK contract](libs/SDK_CONTRACT.md) defines the implemented core boundary.

## Protocol and SDKs

The [requirements](spec/REQUIREMENTS.md), [generated adapter design](spec/SERVER_ADAPTER.md), [named JSON representation](spec/JSON_0_6.md), and [binary profile without key names](spec/NUMERIC_WIRE.md) define the project. JSON uses ordinary dictionaries with schema names and projection aliases. MessagePack maps have numeric keys; names are not transmitted through a hidden dictionary. A generic binary decoder parses that structure without a model, and the [selection plan](spec/NUMERIC_PROJECTIONS.md) restores the selected data's names. The representations share value semantics, logical events, and lifecycle; [transport bindings](spec/TRANSPORTS.md) define channel behavior.

[libs/](libs/README.md) contains three compatible SDKs with a standard MessagePack codec and a schema-aware `JSONSession` encoder/decoder. They preserve exact types, bind descriptors and projections, enforce roles, validate session/stream lifecycle, and provide incremental binary and NDJSON framing. Three shared cross-language corpora, individual launchers, and a unified run with real Chromium verify these paths. The exact implementation scope is described in [SDK_CONTRACT.md](libs/SDK_CONTRACT.md). Application handlers perform reads and writes after successful validation; the database executor, DSL parser, server adapter generator, and general-purpose network bindings are not yet implemented.

The runnable [web chat example](examples/web-chat/README.md) provides name-based token issuance, JSON or binary MessagePack selected at login, an authenticated duplex message stream without ACK/NACK, shared rooms, optional local replies, and profiles with avatars, bios, and locations. Participants using different encodings can share a room. Profile reads and edits travel over the same Lita connection. It includes real socket integration tests and desktop/mobile Chromium checks. Run `npm ci && npm start` in `examples/web-chat`.

[Binary exchange examples](examples/binary/README.md) include complete order and chat requests/responses, framed byte streams, individual WebSocket payloads, hex dumps, a local reader/replayer, and verification through all three SDKs.

[Ten session examples](examples/session/README.md) demonstrate profile 0.6 cached-schema connections, discovery of the current schema or a particular hash, header binding, anonymous reads, signed-token authentication, finite read streams, duplex updates with acknowledgments, silent updates, and both named union variants. Start with the [incoming stock stream](examples/session/duplex-update/client.ndjson), [server replies](examples/session/duplex-update/server.ndjson), or the annotated [duplex exchange](examples/session/duplex-update/exchange.json); [decoded JWT claims](examples/session/duplex-update/auth.json) show the role-bearing token. `client.ndjson` and `server.ndjson` contain actual named JSON 0.6 events produced and consumed by the SDKs. Retained MessagePack captures and their manifests preserve the original numeric events. Cross-language checks validate both representations through their own projection contexts. The exported [pizza session descriptor](libs/contracts/pizza-session.json) includes models, methods, role grants, authentication policy, enums, and union variants as numeric records.

Project documentation, comments, examples, and user-facing text are in English. Intentional Unicode test values use escapes to preserve their original values and encoded bytes.

```bash
cd lita/libs
python3 bootstrap.py
./run-tests
```

## Implemented in profile 0.6

| Capability | Behavior |
| --- | --- |
| Built-in discovery | Every server supports this predefined metadata method; clients can fetch the current schema or request a particular hash, and cached clients can omit discovery |
| Schema selection | `connect` / `connected`, or completed transport-header negotiation, pins one SHA-256 schema version; subsequent compact queries and updates omit the repeated hash |
| Named JSON | Ordinary model and selection dictionaries, explicit field aliases, exact typed values, and incremental NDJSON; the encoder/decoder maps names and validates each event through the session gate |
| Optional authorization | The descriptor can permit configured anonymous roles, require a JWT, or disable authentication; a supplied invalid token never silently falls back to anonymous access |
| Roles | Signed role names select server-configured grants for entities and read/update modes; explicit wildcards permit any entity or mode |
| Duplex updates | Input packets and output data streams progress and close independently; empty result selections suppress application data |
| Reply union | `Data<T> | Ack | Nack`; ack modes are none, optional, and required, with packet-specific settlement and explicit missing-packet nacks |
| Application unions | Stable numeric variant IDs and typed payloads, with selection and permission checks for model variants |

JWT verification supports Ed25519 and HS256 with pinned trusted keys, issuer/audience checks, expiry, and bounded strict JSON parsing. Discovery publishes policy metadata; it never supplies verification secrets or grants access by itself. Field and argument types, required values, selected output slots, and role permissions are checked before application dispatch. Row ownership, transaction semantics, durable deduplication, and transport security belong to the application/binding.

The new session API defaults to 0.6. Legacy standalone codecs and operation trackers keep their 0.5 defaults for source compatibility; a 0.6 operation must use the negotiation/authorization session gate. Discovery retrieves a descriptor independently and does not bind a connection. A cached client negotiates only its hash, while a cold client discovers metadata before selecting it. Schema versions are content hashes, separate from the wire-profile version; hashes imply neither an ordering nor compatibility. Selection remains fixed for the logical connection. A registry of multiple versions is future work; the current server session uses one configured descriptor. The complete rules are in [SCHEMA_NEGOTIATION.md](spec/SCHEMA_NEGOTIATION.md), with authorization, updates, and acknowledgment semantics in [PROTOCOL_0_6.md](spec/PROTOCOL_0_6.md).

`JSONSession` accepts each event exactly once through encoding or decoding, including schema selection, authorization, types, and lifecycle. Decoding a selection dictionary sorts its output keys by Unicode scalar order; encoding a native request retains its original slot order. Remembered names and aliases keep results meaningful across endpoints with different local slot orders. The full format is in [JSON_0_6.md](spec/JSON_0_6.md), and [run_json.py](libs/conformance/run_json.py) checks the independent named JSON corpus and producer/consumer exchanges as part of the standard test run.

The historical [JSON 0.3 design](spec/JSON_STREAM.md) and its [WebSocket example](spec/WEBSOCKET_EXAMPLE.md) remain separate from implemented JSON 0.6. The older response.ndjson and partial-error.ndjson examples belong to 0.1. Completed [codec measurements](benchmarks/reports/BENCHMARKS.md) predate the numeric wire profile and do not measure the new SDK's performance with full validation or its JSON 0.6 codec.

A new [numeric MessagePack versus JSON benchmark](benchmarks/reports/NUMERIC_BENCHMARKS.md) was run in Node.js and Chromium: for structured data, raw payload is 50–61.5% smaller, while full encoding of large orders with the current Map adapter costs more than JSON. The tables separately show prepared representations, the full path with name restoration, JSON UTF-8, and JSON text; the measurement excludes query execution and networking.

A separate [comparison of JSON text and a fully binary query](benchmarks/reports/QUERY_BENCHMARKS.md) removes DSL text from binary: methods, arguments, and nested selections use numeric IDs. The average order-and-chat query occupies 192.69 bytes with a full 32-byte contract fingerprint; the previous JSON with DSL occupies 567.69 bytes. A matched pair of named JSON AST and binary AST occupies 850.69 and 192.69 bytes. [Experimental AST profile 0.5](spec/BINARY_QUERY.md) is separate from source profile 0.4; its adapter and measurements are already implemented, while the executor and DSL parser are not.

A [WASM parser/builder was implemented and measured](benchmarks/reports/WASM_BENCHMARKS.md) for the same numeric MessagePack. The [core](wasm/README.md) occupies 2867 bytes, has no imports, and runs in Node and Chromium. The initial JS wrapper adds 12 284 bytes of source; fixed linear memory is 8 MiB. In the first run, the full path through JS Map was slower than msgpackr: for order and chat in Chromium, encode took 14.44 versus 2.69 µs, and decode to Map took 4.02 versus 1.62 µs. Parsing data already placed in memory is a separate diagnostic path: 0.69 µs per query in a batch of 64.

A [JS/WASM optimization was then implemented and measured](benchmarks/reports/WASM_FAST_BENCHMARKS.md): writing tape/UTF-8 directly to module memory and creating the final named AST without an intermediate Map. With an unchanged core, a large query in Chromium encodes in 6.05 µs versus 14.54 µs for the old wrapper in the same run; named decode takes 3.24 versus 5.87 µs. A control Node run also showed an approximately 2.4-fold encode speedup. msgpackr still encodes these queries faster; final named decode in Node has a lower median with the new version, while Chromium results are close. Compilation and instantiation are excluded from all measurements. The [new API](wasm/FAST_README.md) explicitly separates stable owned results and temporary borrowed views; the adapter generator and executor are not yet implemented.

## Original task

The user specified three required properties:

1. **Request a data structure.** Select entities, fields, and nested relationships in one query.
2. **Specify a server-side filter with extensible syntax.** The condition is sent with the selection and executed on the server. Filter notation must allow different variants.
3. **Receive the response in parts.** If ten independent entities are requested, ready results must arrive before the slowest one finishes.

The discussion added these directions: **binary representation without key names, a `Stream<T>` type, and schemaless decoding on the server and in the browser**. The API schema, field checks, and filter typing remain. String values are allowed; the source query form contains names within DSL text, while the experimental numeric AST removes that text as well.

Standard MessagePack and three languages were selected for the SDK: Go, JavaScript/TypeScript, and Python. The executor, filter dialects, and adapter generator remain the next engineering stages. The protocol remains transport-independent.

## Intended experience for a library user

In one query, the client requests a profile, sale offers, and statistics. It specifies a price and currency condition for the offers and selects only the necessary fields. The server validates the query, starts independent computations, and immediately sends ready results.

For example, the profile is ready in 30 ms, offers in 120 ms, and statistics in 4 seconds. The client receives the profile and offers before the statistics. These numbers illustrate a scenario; they are not measurements or a promised SLA.

A statistics error does not destroy the profile already received. The client can see which parts are ready, which failed, and whether the whole query has finished.

## Three separate contracts

| Layer | Responsibility |
| --- | --- |
| Selection | Result structure, arguments, types, field and relationship names |
| Filters | Expression syntax, parameters, type checking, evaluation rules, and permitted optimizations |
| Delivery | Part identification, data and error events, ordering, and completion |

Adding a new filter language must not require changing the response event format. Replacing the transport must not change selection semantics.

## Proposed initial implementation scope

A root selection has a unique alias and resolves independently of sibling selections. Ordinary data is returned as soon as it is ready; a value of type **`Stream<T>`** is represented by a reference to a separate stream that continues to produce items.

A stream can be a root value, an object field, or a field of an item in another stream. `result` resolves the root value; the global `complete` also waits for every declared stream to end. [spec/NUMERIC_WIRE.md](spec/NUMERIC_WIRE.md) defines stream ownership, ordering, credit, cancellation, and completion; [spec/SERVER_ADAPTER.md](spec/SERVER_ADAPTER.md) describes how execution connects to them.

The SDK uses MessagePack in ordinary map mode: `msgpackr` in JS, `vmihailenco/msgpack/v5` in Go, and `msgpack` in Python. CBOR remains a documented project option; SDK 0.2 does not implement it. Measurements did not show a universal speedup over JSON. Detailed timings, sizes, settings, and limits of the earlier comparison are in [benchmarks/reports/BENCHMARKS.md](benchmarks/reports/BENCHMARKS.md). Those historical codec/AST measurements do not measure the new session, discovery, authorization, or update path.

For filters, a registry of server-side adapters is proposed: the query specifies the dialect, version, expression, and parameters. No particular textual language has been chosen yet. One server may support several dialects.

## Custom model and notation

GraphQL is not a syntax reference for Lita. Models use explicit fields with increasing numbers, and nested selections use `{ ... }` blocks. Binary carries a numeric selection tree; textual notation, model values, and transport have separate versions. The rules are described in [spec/NOTATION.md](spec/NOTATION.md) and [spec/BINARY_QUERY.md](spec/BINARY_QUERY.md).

## Documents

| File | Contents |
| --- | --- |
| [libs/README.md](libs/README.md) | Completed Go / JS / Python SDKs, installation, and shared test launcher |
| [libs/SDK_CONTRACT.md](libs/SDK_CONTRACT.md) | SDK 0.2 contract: JSON/MessagePack sessions 0.6, legacy AST 0.5/source 0.4, types, framing, lifecycle |
| [spec/PROTOCOL_0_6.md](spec/PROTOCOL_0_6.md) | Built-in discovery, schema negotiation, optional JWT authorization, role grants, duplex updates, acknowledgment policies, and unions |
| [spec/SCHEMA_NEGOTIATION.md](spec/SCHEMA_NEGOTIATION.md) | Independent current/by-hash discovery, cached-schema connect, header binding, and compact requests |
| [spec/JSON_0_6.md](spec/JSON_0_6.md) | Implemented named dictionaries, aliases, exact values, discovery descriptors, and incremental NDJSON |
| [libs/contracts/pizza-session.json](libs/contracts/pizza-session.json) | Exported numeric pizza descriptor and its MessagePack fingerprint |
| [libs/TEST_RESULTS.md](libs/TEST_RESULTS.md) | Final run, cross-language matrix, and verified packages |
| [benchmarks/reports/WASM_FAST_BENCHMARKS.md](benchmarks/reports/WASM_FAST_BENCHMARKS.md) | Measured direct writer and materializer, old/new WASM and msgpackr, initialization outside the timer |
| [wasm/FAST_README.md](wasm/FAST_README.md) | New API, direct memory access, owned/borrowed results, and limits |
| [benchmarks/WASM_FAST_README.md](benchmarks/WASM_FAST_README.md) | Reproducing the new comparison and control run |
| [benchmarks/reports/WASM_BENCHMARKS.md](benchmarks/reports/WASM_BENCHMARKS.md) | Completed WASM and msgpackr comparison with identical data and buffer ownership |
| [wasm/README.md](wasm/README.md) | Small WASM core, JS API, tape, batch, types, and limits |
| [benchmarks/WASM_README.md](benchmarks/WASM_README.md) | Reproducing WASM measurements in Node and Chromium |
| [benchmarks/reports/QUERY_BENCHMARKS.md](benchmarks/reports/QUERY_BENCHMARKS.md) | JSON text versus a fully numeric binary AST: sizes and CPU in Node.js and Chromium |
| [spec/BINARY_QUERY.md](spec/BINARY_QUERY.md) | Implemented numeric AST profile 0.5, contract, exact JSON/hex examples, and support limits |
| [benchmarks/QUERY_README.md](benchmarks/QUERY_README.md) | Repeating the fully binary query benchmark |
| [benchmarks/reports/NUMERIC_BENCHMARKS.md](benchmarks/reports/NUMERIC_BENCHMARKS.md) | Completed numeric MessagePack and JSON comparison, sizes and CPU |
| [benchmarks/NUMERIC_README.md](benchmarks/NUMERIC_README.md) | Commands to repeat the new benchmark and measurement limits |
| [spec/NUMERIC_WIRE.md](spec/NUMERIC_WIRE.md) | Shared wire types and lifecycle, source 0.4 / AST 0.5 envelopes, numeric keys, and exact hex examples |
| [spec/NUMERIC_PROJECTIONS.md](spec/NUMERIC_PROJECTIONS.md) | Model field IDs, output slots, aliases, and nested results |
| [spec/NOTATION.md](spec/NOTATION.md) | Notation 0.6 for models, queries, updates, roles, and unions |
| [spec/SERVER_ADAPTER.md](spec/SERVER_ADAPTER.md) | Generated application adapter and execution plan |
| [spec/TRANSPORTS.md](spec/TRANSPORTS.md) | HTTP/RPC, pipe, WebSocket, and representation selection |
| [spec/JSON_STREAM.md](spec/JSON_STREAM.md) | Historical JSON 0.3 design with its own aliases and value tags |
| [spec/REQUIREMENTS.md](spec/REQUIREMENTS.md) | Requirements with identifiers, first-stage scope, and acceptance criteria |
| [benchmarks/reports/BENCHMARKS.md](benchmarks/reports/BENCHMARKS.md) | Completed JSON/MessagePack/CBOR comparison in Node.js and Chromium |
| [benchmarks/README.md](benchmarks/README.md) | Source files and measurement reproduction instructions |
| [spec/DECISIONS.md](spec/DECISIONS.md) | Proposals, open questions, and next-step order |
| [examples/README.md](examples/README.md) | How to read the examples and check the main scenario |
| [examples/web-chat/README.md](examples/web-chat/README.md) | Runnable authenticated duplex chat, profiles with avatars, startup instructions, and real socket/browser tests |
| [examples/binary/README.md](examples/binary/README.md) | Binary order/chat captures, framing, WebSocket payloads, regeneration, and cross-language checks |
| [examples/session/README.md](examples/session/README.md) | Profile 0.6 JSON/NDJSON and binary examples for discovery, authorization, anonymous access, reads, updates, and unions |
| [examples/request.json](examples/request.json) | Selection with a nested structure and filter |
| [examples/response.ndjson](examples/response.ndjson) | Sequential delivery of three successful results |
| [examples/partial-error.ndjson](examples/partial-error.ndjson) | Two successful results and a slow-branch error |

## Next work

The next stage is to connect the completed protocol core to application handlers with controlled resolvers and a server adapter generator. Named JSON and numeric MessagePack codecs, descriptor binding, role authorization, update input validation, selected output validation, unions, stream lifecycle, and cross-language conformance are implemented. The textual parser, first filter dialect, database execution layer, and generated adapters remain future work.

The main criterion is: **the client receives nine ready results while the tenth resolver is still held by a barrier**. The check must not depend on random network delays or an exact number of milliseconds.

Early delivery of nine frames over HTTP was verified previously. A separate SDK corpus now also checks an early second-branch result, nested streams, independent termination, cancellation, and incomplete EOF. These protocol checks do not run ten real resolvers and do not fully satisfy the executor criterion.

## Primary sources

Checked on 2026-12-04. They support information about existing technologies; these sources do not describe Lita's design decisions.

1. [CEL Overview](https://cel.dev/overview/cel-overview) — a candidate for a separate expression language: the server defines the environment, and an expression is parsed, checked, and evaluated.
2. [CEL specification](https://github.com/cel-expr/cel-spec) — the language and expression representation specification.
