# Lita JSON and MessagePack: Go, JavaScript/TypeScript, and Python libraries

Three compatible protocol-core libraries, version **0.2.0**, are implemented. Session profile **0.6** supports ordinary named JSON dictionaries and standard MessagePack with numeric map keys. Both representations use built-in discovery, connection-scoped schema selection by content hash, optional JWT authorization, role grants, duplex updates, and named unions; legacy MessagePack profiles 0.4/0.5 remain available.

| Library | Package / module | MessagePack implementation | Environment |
| --- | --- | --- | --- |
| [Go](go/README.md) | `lita.local/sdk`, package `lita` | `vmihailenco/msgpack/v5 v5.4.1` | Go 1.22+ |
| [JavaScript / TypeScript](js/README.md) | `@lita/protocol` | `msgpackr 2.1.4` | Node 20+, browser; ESM + `.d.ts` |
| [Python](python/README.md) | `lita-protocol`, import `lita` | `msgpack 1.2.4` | Python 3.10+ |

The packages are installed locally from these directories. External publication and a GitHub/PyPI/npm association are not required for use or testing.

[Final run results](TEST_RESULTS.md): all stages passed; the report includes the cross-language matrix, runtime versions, package installation checks, and coverage limits.

## Run all tests

Go compiler, Node.js/npm, and Python are required. From the `lita/libs` directory:

```bash
python3 bootstrap.py
./run-tests
```

Equivalent launcher invocation without a shell:

```bash
python3 run_tests.py
```

Bootstrap installs the JS dependencies from `package-lock.json`, creates a local Python `.venv` and installs the package, and downloads the Go dependencies from `go.mod`/`go.sum`. It does not replace system language runtimes. On macOS/Windows, it also installs Chromium through Playwright; Linux uses the pinned Chromium dev dependency. An existing browser can be selected with `LITA_CHROMIUM_EXECUTABLE`.

If the compiler has a different name or is not in PATH, set `LITA_GO=/absolute/path/to/go`. The launcher verifies that it is a Go compiler. `LITA_PYTHON`, `LITA_NODE`, and `LITA_NPM` explicitly select the other executables. The code contains no runtime paths specific to the machine used to develop the library.

If `LITA_PYTHON` is set, bootstrap installs the Python package and its dependencies in that environment, and the tests use the same interpreter. Without this setting, a local `.venv` is created and used.

The full launcher runs Go unit tests, Node unit tests, TypeScript declaration checks, real browser tests, Python unit tests, three shared cross-language corpora, and the [JSON session example checks](../examples/session/README.md). The example checks validate actual named JSON streams and retained MessagePack captures through the selected SDKs. The `conformance-json` stage verifies the independent named JSON corpus and producer/consumer sessions. A missing runtime or a failed step produces a nonzero exit code. Languages are not skipped automatically. Output includes `test-results/summary.json`, the preserved legacy report `test-results/conformance.json`, the numeric session report `test-results/conformance-v06.json`, the named JSON report `test-results/conformance-json.json`, the example report `test-results/session-json.json`, and each stage's log. Running again with the same output directory updates these files; use `--output` for a separate run.

## Individual launcher commands

```bash
python3 run_tests.py --language go
python3 run_tests.py --language js
python3 run_tests.py --language python
python3 run_tests.py --conformance-only
python3 run_tests.py --output test-results/my-run
```

`--language` runs unit tests and shared cases for the selected implementation. Exchange across all nine producer/consumer pairs runs by default when all languages are selected. Explicit `--skip-browser` skips only the browser stage and records that in the report; a normal run does not skip it.

The packages' own launcher commands also work:

```bash
# From lita/libs:
./go/test.sh
npm --prefix js test
npm --prefix js run test:types
npm --prefix js run test:browser
.venv/bin/python python/run_tests.py
```

On Windows, use `.venv/Scripts/python.exe`; the shared Python launcher selects the correct path automatically.

## What each library includes

- Generic numeric-map codec: arrays, strings, bin, null, bool, exact native64 integers, and float64 preserving `-0`.
- Explicit `StreamRef`, `I64`, `U64`, `BigInt`, and `Decimal`; API types and scale are preserved.
- Validation of the envelope, operation-specific fields, direction, query version, and optional expected fingerprint.
- Numeric selection helpers: field, nested selection, branch, and query. Function names follow each language's conventions.
- Byte framing: prefix + length + event, with an incremental decoder that accepts arbitrary fragmentation and returns complete frames immediately.
- A tracker for one operation: independent directional seq values, root outcomes, stream declarations and termination, itemSeq, credit, cancel, complete/reject, summary validation, and EOF.
- A profile 0.6 session gate: hash-only connection negotiation or header binding, optional discovery invocation, optional/required/disabled JWT authorization, anonymous roles, multiple operation IDs, and bounded retained state.
- Compact session query/update helpers that omit the pinned schema hash; existing explicit-hash requests remain valid when their hash matches the selected descriptor.
- A `JSONSession` encoder/decoder that maps named model and projection dictionaries to native events, retains aliases and stream item plans, and validates each event through the session gate exactly once.
- Incremental NDJSON helpers with strict UTF-8/JSON parsing, bounded records, arbitrary chunk splits, required LF termination, and permanent failure on malformed input.
- Server-configured role grants, wildcard entities/modes, query/argument/input binding, selected output validation, stable union variant IDs, and named JSON discriminators.
- Ed25519 and HS256 JWT verification with pinned keys, strict JSON/base64url, claim checks, and expiration checks before application data is accepted or delivered.
- Unary and streaming updates with independent input/output completion, packet IDs, none/optional/required acknowledgment policies, and `Data<T> | Ack | Nack` replies.
- Owned results: subsequent calls or changes to the input buffer do not corrupt previously returned bytes/values.

Detailed rules: [SDK_CONTRACT.md](SDK_CONTRACT.md), [JSON_0_6.md](../spec/JSON_0_6.md), [SCHEMA_NEGOTIATION.md](../spec/SCHEMA_NEGOTIATION.md), and [PROTOCOL_0_6.md](../spec/PROTOCOL_0_6.md). New session APIs use **wire0.6**. Standalone MessagePack codecs and legacy operation trackers keep **wire0.5** as their default for source compatibility; source **wire0.4** remains explicitly selected. Versions and representations are not inferred from message contents, and legacy operation-only trackers reject profile 0.6.

For MessagePack over WebSocket, one event is sent per binary message without an additional prefix/length; byte streams use binary framing. JSON uses one document per WebSocket message, or LF-terminated NDJSON records for byte streams, without a binary prefix. The session SDK routes logical operations by requestId and enforces schema negotiation, authentication policy, permissions, and lifecycle. Network I/O, associating a transport with a logical session, queue backpressure, application transactions, row ownership, and starting computations remain the binding/handler's responsibility.

## Schema selection, discovery, authorization, and updates

The [pizza session descriptor](contracts/pizza-session.json) contains the exported numeric contract for profile 0.6. Its `descriptor` member uses tagged diagnostic JSON; decode it with the SDK's diagnostic helper before creating a descriptor/session. Its `contract` member is the SHA-256 of the descriptor's deterministic MessagePack encoding. The JSON file itself is not the hashed payload.

The hash identifies a schema version independently of the wire-profile version. A cached client sends `connect` with that hash and waits for `connected` accepting the same hash. Both peers validate it against their own descriptor. The exchange carries no full descriptor; compact application requests then omit the hash. An adapter may perform the equivalent negotiation in `Lita-Schema` request/response headers and record the completed exchange through `bindContract` / `BindContract` / `bind_contract`. The SDK does not perform header I/O or authenticate a user through those headers.

`discover` is a predefined method that every server supports. A call without a hash retrieves the current descriptor; a call with a hash requests that particular version. Clients may use it before or after binding, but it does not select a schema or grant application access. A cold client verifies the discovery response, then explicitly connects using its hash. Metadata-only discovery can also complete without a connection. Selected schema and permissions remain fixed during a logical connection; changing versions requires a new session. The current server session uses one configured descriptor and rejects unknown hashes. A registry for serving several versions is future work; hashes do not establish an ordering or automatic compatibility.

After successful schema selection, optional authentication grants exactly the descriptor's configured anonymous roles; required authentication waits in `negotiated` for a verified JWT. An empty algorithm list disables authentication. Tokens carry role names, and server-configured grants determine access to entities and read/update modes. Wildcards are explicit. Empty roles grant no access, and an invalid supplied token never falls back to anonymous access.

An update may carry one ordinary input value or accept a stream of input packets. The reply is `Data<T> | Ack | Nack`: data and settlement can arrive independently. Acknowledgment modes are none, optional, and required. Required mode settles every packet ID through the declared final range, including missing packets reported by nack. Input completion does not close output; output completion does not close input. An empty result selection suppresses application data, and ackMode 0 suppresses acknowledgments. Lifecycle control events still complete the operation.

The SDK validates method/field/argument IDs, declared types, required input values, selected output slots, union variants, role grants, packet sequencing, and settlement. Application handlers decide whether a packet was durably applied and only then emit ack. See the [ten session examples](../examples/session/README.md) for actual named JSON client/server streams, MessagePack captures, annotated exchanges, and decoded JWT claims; the language README files provide idiomatic APIs. They cover cached, current-discovery, requested-hash discovery, and header-bound connections, incoming stock/receipt streams, anonymous reads and writes, unary updates, finite streamed reads, and both OrderLookup variants.

## Named JSON

`JSONSession` owns a normal profile 0.6 session and its naming context. Encoding a
native event or decoding a JSON document accepts that event once. Dispatch only
after success; do not submit the returned event to the native session again.
The wrapper exposes session state and identity, header binding, and finish, but
does not expose a mutable underlying session. JavaScript queues its asynchronous
operations; Go and Python calls are sequential. Failures are terminal.

Requests use named `api`, `method`, and `args` members. Their `select` dictionaries
map output names to `true` or selector objects with optional `field` and nested
`select`. A `field` member supplies an alias. Decoding sorts dictionary keys by
Unicode scalar order to establish local output slots; encoding a native request
preserves its original slot order. Remembered keys map responses correctly even
when the two peers use different local slot orders. Explicit aliases can select
a model field more than once. Repeating a native field without alias context is
ambiguous and fails.

Input DTOs and output models are ordinary dictionaries. Unions use
`{"variant":"declaredName","value":...}` and enums use member names. Exact
`i64`/`u64` values use decimal strings, decimals retain an exponent/coefficient
object, bytes use canonical padded base64, and finite f64 numbers preserve
negative zero. Other integer positions require canonical integer lexemes.
Nullable values require explicit null. Unknown or missing members, duplicate
keys, invalid types, and unselected variants fail. Stream references use named
objects only at declared stream positions; item projections are retained.

`JSONLineDecoder` consumes incremental NDJSON; Go constructs it with
`NewJSONLineDecoder`. Each record requires LF, including the last. Its finish
checks one direction's framing; finish the logical `JSONSession` after both
directions and all operations complete. Only absent or empty metadata is mapped.
The full API and strict parsing rules are in [JSON_0_6.md](../spec/JSON_0_6.md).

## Numeric query

All languages use the same numeric AST; profile 0.6 makes the selected hash optional:

```text
Query:
  1: op=1
  2: requestId
  3: seq=0
  4:
    1: format=1
    2: descriptorSHA256 (32 bytes; required in 0.5, optional in bound 0.6)
    3: [Branch, ...]

Branch:
  1: apiId
  2: methodId
  3: Map<argumentId, value>
  4: [fieldId | {1: fieldId, 2: childSelection}, ...]
```

MessagePack wire keys and native event keys are numbers. The `sessionQuery` / `SessionQuery` / `session_query` and corresponding session-update builders omit select key2. The session supplies the pinned descriptor during validation. An explicit key2 must match that descriptor and cannot change the selected version. A nested selection has its own model context. Native result data fields use output slots assigned in selection order; these numbers are separate from model fieldId values. The named JSON codec maps these structures to ordinary dictionaries.

The preserved 0.5 descriptor example is [contracts/pizza-query.json](contracts/pizza-query.json); its exact-file SHA-256 is `ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd`. The legacy operation API validates AST structure and optionally checks `expectedContract`. Profile 0.6 instead uses the numeric [session descriptor](contracts/pizza-session.json) and enforces model/argument binding and permissions in its session gate. Neither path compiles textual DSL.

## Streams and cancellation

A `StreamRef` in `result.data` or `stream_item.data` declares a separate stream. Its items then arrive independently of other roots/streams. Completing a root does not terminate its subscriptions; terminating a parent stream does not terminate descendants already declared.

Cancel is a separate command. The tracker records it but does not close the connection or create terminal events. The server application obtains `activeDescendants(streamId)` / `active_descendants`, cancels its own tasks, then sends separate `stream_end` events. Items already in flight are allowed until the terminal event. The overall `complete` is allowed only after all outcomes.

Working demonstrations:

```bash
node js/examples/pizza.mjs
.venv/bin/python python/examples/chat.py
.venv/bin/python python/examples/schema_session.py
cd go
go run -buildvcs=false ./examples/stream
```

These are local exchanges of protocol events with controlled producers. The examples do not require a real database or external service.

## Test corpus

[conformance/cases.json](conformance/cases.json) contains:

- 84 positive typed-value vectors, including native64 boundaries, float64 bits, BOM/Unicode, BigInt with up to 4096-byte magnitude, Decimal, StreamRef, and actual binary queries from the previous benchmark.
- 149 malformed wire cases: truncation, trailing bytes, duplicate keys using different integer encodings, invalid UTF-8, float32/NaN/Inf, unknown extensions, and depth/value-count/length violations.
- 203 event/framing/lifecycle commands: both profiles, invalid direction and fields, byte-by-byte fragmentation, an early second root, a live child after parent end, cancellation of a closed parent, items after cancel, credit, a cancel/complete race, summary, and incomplete EOF.

The preserved legacy launcher obtains bytes from each SDK, then each SDK reads every producer's output. Its corpus retains **756 exchange checks** (84 × 3 × 3), including self roundtrips, and **2316 total checks** with reference decoding, malformed inputs, and commands. These counts describe the legacy corpus only.

[conformance/v06_cases.json](conformance/v06_cases.json) separately covers independent current/by-hash discovery, cached-schema connection and header binding, compact requests, exact 0.6 events, signature verification, authentication policy, permission/type enforcement, duplex updates, packet settlement, expiry, and unions. It rejects application access before negotiation, stale or mismatched hashes, missing client caches, and control-ID reuse. Run `python3 conformance/run_v06.py` for all three languages or pass `--languages go js python` to select implementations. The unified launcher includes this stage automatically. Real Chromium runs the legacy smoke checks and the complete 0.6 command corpus through WebCrypto; current totals are recorded in [TEST_RESULTS.md](TEST_RESULTS.md).

[conformance/json_cases.json](conformance/json_cases.json) is the third shared
corpus. It covers named event encoding/decoding, independent local projections,
aliases, Unicode keys, exact scalars, union and stream mappings, strict parser
and type failures, and incremental NDJSON. [conformance/run_json.py](conformance/run_json.py)
checks reference commands and exchanges JSON across the selected SDKs. The
standard launcher includes it as `conformance-json`, including with
`--conformance-only`. The [json_session CLI contract](SDK_CONTRACT.md#named-json-session-command)
accepts native fixture events, JSON documents, or hexadecimal NDJSON chunks.

CLI tagged JSON is only a diagnostic representation for test inputs and outputs.
Application sessions use named JSON 0.6 or numeric MessagePack. The preserved
legacy corpus can be regenerated with `conformance/generate_cases.py`; it uses
reference `msgpack1.2.4` and verified binary fixtures from `conformance/reference`.
Committed corpora are sufficient for a normal run.

## Current release limits

Native/MessagePack payloads are limited to 1 MiB, depth to 64, and the number of values/keys to 100000; at most 4096 streams may be active per operation. JSON documents additionally have an 8 MiB byte limit, raw depth 128, and 200000 raw nodes; restored native values retain their own budgets. Sessions allow 64 active operations, 4096 lifetime operation IDs, and 100000 tracked input packets across active updates. Discovery has a separate limit of 64 invocations and one pending call per session. Previous codec-only benchmark numbers do not measure these full session paths or the named JSON 0.6 codec.

This package implements the protocol core, named JSON encoder/decoder and NDJSON
framing, and numeric MessagePack encoding/framing. The notation parser, server
adapter generator, network sockets, filter/query execution, and pizza-service
database are not yet included. Historical JSON 0.3 design examples and earlier
benchmark reports retain their original scope.

In JS, `msgpackr.addExtension` registers Lita extensions in the dependency instance; shared-registry constraints are described in the JS README. The session implementation validates discovery, schema binding, and configured access permissions. Transport authentication/confidentiality, row-level policy, business validation, transaction isolation, and durable deduplication remain application responsibilities.
