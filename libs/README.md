# Lita MessagePack: Go, JavaScript/TypeScript, and Python libraries

Three compatible protocol-core libraries, version **0.1.0**, are implemented. They use standard MessagePack for encoding. WASM, record dictionaries, and string keys on the wire are not used.

| Library | Package / module | Codec | Environment |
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

The full launcher runs Go unit tests, Node unit tests, TypeScript declaration checks, real browser tests, Python unit tests, and the shared cross-language corpus in sequence. A missing runtime or a failed step produces a nonzero exit code. Languages are not skipped automatically. The output is `test-results/summary.json`, with the shared corpus report in `test-results/conformance.json` and a log for each step alongside them. Running again with the same output directory updates these files; use `--output` for a separate run.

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
- Owned results: subsequent calls or changes to the input buffer do not corrupt previously returned bytes/values.

Detailed rules: [SDK_CONTRACT.md](SDK_CONTRACT.md). The default is explicitly selected **wire0.5** with a numeric query AST; the older **wire0.4** with DSL text is available through a separate setting. This release defines the prefix/subprotocol/media type for AST0.5 for the first time. Versions are not inferred from message contents.

For WebSocket, one event is sent per binary message without an additional prefix/length. HTTP bodies and pipes use byte framing. Network I/O, routing multiple requestId values, authentication, queue backpressure, and starting computations remain the application's responsibility.

## Numeric query

All languages use the same structure:

```text
Query:
  1: op=1
  2: requestId
  3: seq=0
  4:
    1: format=1
    2: descriptorSHA256 (32 bytes)
    3: [Branch, ...]

Branch:
  1: apiId
  2: methodId
  3: Map<argumentId, value>
  4: [fieldId | {1: fieldId, 2: childSelection}, ...]
```

Wire keys are numbers. A nested selection has its own model context. Result data fields use output slots assigned in selection order; these numbers are separate from model fieldId values.

The pizza-service descriptor example is stored in [contracts/pizza-query.json](contracts/pizza-query.json). The SHA-256 of its exact bytes is `ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd`. The SDK checks the AST structure; the application checks that each ID matches the model/argument. With `expectedContract`, the fingerprint is also checked for equality. These libraries do not compile the textual DSL.

## Streams and cancellation

A `StreamRef` in `result.data` or `stream_item.data` declares a separate stream. Its items then arrive independently of other roots/streams. Completing a root does not terminate its subscriptions; terminating a parent stream does not terminate descendants already declared.

Cancel is a separate command. The tracker records it but does not close the connection or create terminal events. The server application obtains `activeDescendants(streamId)` / `active_descendants`, cancels its own tasks, then sends separate `stream_end` events. Items already in flight are allowed until the terminal event. The overall `complete` is allowed only after all outcomes.

Working demonstrations:

```bash
node js/examples/pizza.mjs
.venv/bin/python python/examples/chat.py
cd go
go run -buildvcs=false ./examples/stream
```

These are local exchanges of protocol events with controlled producers. The examples do not require a real database or external service.

## Test corpus

[conformance/cases.json](conformance/cases.json) contains:

- 84 positive typed-value vectors, including native64 boundaries, float64 bits, BOM/Unicode, BigInt with up to 4096-byte magnitude, Decimal, StreamRef, and actual binary queries from the previous benchmark.
- 149 malformed wire cases: truncation, trailing bytes, duplicate keys using different integer encodings, invalid UTF-8, float32/NaN/Inf, unknown extensions, and depth/value-count/length violations.
- 203 event/framing/lifecycle commands: both profiles, invalid direction and fields, byte-by-byte fragmentation, an early second root, a live child after parent end, cancellation of a closed parent, items after cancel, credit, a cancel/complete race, summary, and incomplete EOF.

The shared launcher first obtains bytes from each of the three SDKs, then each SDK reads every producer's output. This provides **756 exchange checks** (84 × 3 × 3), including self roundtrips. Together with reference decode, encode, negative cases, and commands, a full run of the current corpus performs **2316 checks**. Language unit tests and 73 browser assertions also run.

CLI tagged JSON is only a diagnostic representation for tests. The application wire format remains MessagePack. The corpus can be regenerated with `conformance/generate_cases.py`; it uses reference `msgpack1.2.4` and verified binary fixtures from `conformance/reference`. All original test cases are stored in the archive; the generator is not needed for a normal run.

## Current release limits

Payloads are limited to 1 MiB, depth to 64, and the number of values/keys to 100000; at most 4096 streams may be active. Additional checks and limits are in place, so previous codec-only benchmark numbers cannot be applied to this SDK. Full SDK performance has not yet been measured.

This package implements the protocol core. The notation parser, server adapter generator, filter/query execution, and pizza-service database are not yet included. A complete named-JSON transport profile requires separate bindings; the current libraries provide the MessagePack option selected by the user.

In JS, `msgpackr.addExtension` registers Lita extensions in the dependency instance; shared-registry constraints are described in the JS README. Every implementation fully validates the shared wire rules; negotiating the application schema and access permissions belongs to the application.
