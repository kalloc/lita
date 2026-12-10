# Lita SDK: verification results

## Schema selection and independent discovery

Verified on **2026-12-10 at 03:59 (Europe/Moscow)**. The complete standard launcher
passed all **11 stages** after revising draft profile 0.6 to separate schema
discovery from connection selection.

| Scope | Result |
| --- | --- |
| Legacy profiles 0.4/0.5 | 2316 shared checks, zero failures |
| Session profile 0.6 | 1731 shared checks, zero failures; 346 commands |
| Binary event compatibility | 56 exact events across every Go/JS/Python producer-consumer pair |
| Real Chromium 158.0.8127.0 | 419 assertions: 73 legacy and 346 session assertions |
| Language units and types | Go suite passed; 25 Node tests; 61 Python tests; TypeScript passed |
| JSON examples | 10 exchanges, 89 timeline events, 654 SDK checks, zero failures |
| Readable JSON renderer | 8 tests passed |
| Fixture integrity | 8 tests passed |
| Generated artifacts | All 85 JSON/binary/manifest/dump files reproduced exactly |

The new cases cover current-schema and exact-hash discovery, metadata-only
completion, cached clients that skip discovery, cold clients that explicitly
connect after discovery, and header binding. They verify that discovery alone
does not permit data, a cached descriptor is actually required, unknown or
mismatched hashes fail, authentication requirements survive header binding,
and compact requests cannot switch schemas. Post-connection discovery preserves
the selected descriptor, permissions, principal, and active operations. Unit
tests also cover input ownership, JavaScript queue ordering, unique discovery
IDs, and the separate discovery budget. Additional regression tests reject reuse
after finish, preserve JavaScript EOF ordering, and reject authentication
acknowledgments received at token expiration on both session sides.

The ten [session examples](../examples/session/README.md) include all prior
authorization, anonymous read/write, input-stream, unary update, read-stream,
and union cases, plus current-schema discovery, discovery by hash, and a
header-bound read. Their JSON checker performs 218 checks per SDK: 178 event
encode/decode checks, 20 complete channel encodes, and 20 client/server replays.
Readable names, exact values, projections, and fixture-only schema context are
checked separately. These counts overlap and are not an additive count of
independent tests.

Receipts: [summary.json](verification/schema-negotiation/summary.json),
[test-output.txt](verification/schema-negotiation/test-output.txt), and
[source-sha256.json](verification/schema-negotiation/source-sha256.json).
The source manifest identifies the exact implementation and fixture bytes used
by this run. Historical receipts below retain their original semantics. Current
0.6 captures were intentionally regenerated for explicit connection selection
and compact ASTs; the legacy 0.4/0.5 corpus and example artifacts are unchanged.

Reproduce from the repository root:

```bash
python3 libs/run_tests.py
```

Set `LITA_GO` when the Go compiler is outside `PATH`. These checks exercise the
protocol core and deterministic fixtures. A production HTTP/WebSocket adapter,
multi-schema registry, and application database execution remain outside their
scope. The header example records completed transport negotiation through the
SDK API; it does not start an HTTP server.

## Historical JSON examples and expanded session coverage

Verified on **2026-12-10 at 03:18 (Europe/Moscow)**. The complete standard launcher
passed all **11 stages**, including the three language SDKs, TypeScript,
real Chromium, both conformance corpora, and the new JSON example checks.

| Scope | Result |
| --- | --- |
| Legacy profiles 0.4/0.5 | 2316 shared checks, zero failures |
| Session profile 0.6 | 1392 shared checks, zero failures |
| Binary event compatibility | 52 exact events across every Go/JS/Python producer-consumer pair |
| Real Chromium 158.0.8127.0 | 322 assertions: 73 legacy and 249 session assertions |
| JSON examples | 7 exchanges, 69 timeline events, 498 SDK checks, zero failures |
| Readable JSON renderer | 7 tests passed |
| Fixture integrity | 6 tests passed, including damaged, truncated, removed, reordered records and missing final LF |
| Generated artifacts | All 61 JSON/binary/manifest/dump files reproduced exactly |

The seven examples cover anonymous menu reads, optional JWT authorization,
incoming stock and receipt streams, unary writes, silent anonymous writes,
finite read streams, and both OrderLookup variants. The new read-stream cases
also reject premature operation completion and an item after stream termination
on both the client and server. Existing authorization tests cover optional,
required, and disabled authentication; HS256 and Ed25519; denied roles; invalid
tokens without anonymous fallback; and token expiration.

The JSON checker reads the committed directional NDJSON files, verifies their
event order against the shared corpus and manifests, checks exact binary
payloads and complete framed captures, and executes each exchange as both a
client and a server through all three SDKs. Its 498 checks are 166 per SDK:
138 event encode/decode checks, 14 full-channel encodes, and 14 session replays.
Readable names, exact scalar values, enum members, projection slots, union IDs,
and JWT views are checked separately by the renderer tests and generator.
These counts describe different scopes and include overlap; they are not a
single additive count of independent tests.

Receipts: [summary.json](verification/json-examples/summary.json),
[test-output.txt](verification/json-examples/test-output.txt), and
[source-sha256.json](verification/json-examples/source-sha256.json).
The source manifest identifies the implementation, scripts, and exact fixture
bytes exercised by this run. At that snapshot, the original five session
examples' binary captures, manifests, and annotated dumps were byte-for-byte
unchanged. The later schema-selection revision above intentionally replaces
their initial handshake and removes repeated hashes from application ASTs.

Reproduce from the repository root:

```bash
python3 libs/run_tests.py
```

For the example checks alone:

```bash
node --test examples/session/json.test.mjs
python3 examples/session/test_json.py
node examples/session/generate.mjs --check
python3 examples/session/check_json.py
```

The ordinary full launcher runs all four automatically. Language-specific runs
check exact JSON fixtures through the selected SDK; readable generation checks
run when JavaScript is selected. These are local protocol-core checks using
fixture data; database execution and a production network transport are outside
their scope. The JSON files are diagnostics for MessagePack profile 0.6.

## Initial SDK 0.2.0 and session profile 0.6 snapshot

Verified on **2026-12-10 (Europe/Moscow)**. All seven stages passed: Go unit tests,
Node unit tests, TypeScript declarations, real Chromium, Python unit tests, the
legacy cross-language corpus, and the new session-profile corpus.

| Scope | Result |
| --- | --- |
| Legacy profiles 0.4/0.5 | 2316 shared checks, zero failures |
| Discovery/auth/updates/unions profile 0.6 | 1170 shared checks, zero failures |
| Real Chromium 158.0.8127.0 | 292 assertions: 73 legacy and 219 new profile assertions |
| Binary event compatibility | 41 new events across every Go/JS/Python producer-consumer pair |
| New reference exchanges | Five complete exchanges validated by both server and client sessions |

The 0.6 corpus covers mandatory discovery, optional/required/disabled JWT auth,
anonymous roles, HS256 and Ed25519 signatures, malformed tokens, algorithm/key
binding, time checks including clock rollback, nested access permissions, typed
arguments and DTOs, unary/duplex updates, every ack policy, missing packets,
independent half-close, cancellation with unsettled input, and named unions.
Language tests additionally check input ownership, asynchronous JS sequencing,
and the active-operation, operation-ID, and global input-record limits.

Receipts: [summary.json](verification/v06/summary.json),
[browser.json](verification/v06/browser.json), and
[source-sha256.json](verification/v06/source-sha256.json).
The source manifest records the implementation and fixtures used for this run.
The current [shared generator](conformance/generate_v06.py) reproduces the
[descriptor](contracts/pizza-session.json) and [corpus](conformance/v06_cases.json).

The five [session examples](../examples/session/README.md) include committed
binary captures and annotated hex. Their generator checks every byte span and
both session perspectives. The original profile 0.5 example captures and their
manifests remain byte-for-byte unchanged. No database or production network
transport is exercised by these protocol-core tests.

## Historical SDK 0.1.0 snapshot

**English-only update verified on 2026-12-09T19:39:44.841353+00:00. All six stages of the shared launcher completed successfully.** Documentation, examples and package metadata are in English. Unicode fixture values and protocol behavior are unchanged.

Full machine-readable result: [summary.json](verification/final/summary.json). Environment, package, and additional verification details: [verification.json](verification/final/verification.json).

These records describe the [initial published SDK snapshot](https://github.com/kalloc/lita/tree/bd2c5565b03dc8a869d92ed0778db9892e8cc4c1/libs). The [source manifest](verification/final/source-sha256.json) records that revision, including its documentation. Subsequent documentation cleanup does not change those historical hashes.

## Completed stages

| Stage | Result |
| --- | --- |
| Go unit tests | 12 groups with internal checks, all passed |
| JavaScript unit tests | 7 tests, all passed; the shared smoke test also runs in Node |
| TypeScript API | `.d.ts` and example validation with `tsc --noEmit`, no errors |
| Real browser | Chromium 158.0.8127.0, 73 assertions, all passed |
| Python unittest | 32 test methods, all passed |
| Shared cross-language corpus | 2316 checks, 0 failures |

The launcher writes per-stage logs locally under `test-results/`; generated logs are excluded from Git. The compact recorded results are retained in [verification/final](verification/final). Groups, methods, and assertions have different levels of granularity; they should not be added together as a single number of “tests.”

## Encoding compatibility

Each cell shows the number of typed-value vectors transferred successfully. Rows identify the encoder language; columns identify the decoder language. The launcher obtains bytes from real SDK processes and passes them to all consumers.

| Encode → Decode | Go | JavaScript | Python |
| --- | ---: | ---: | ---: |
| Go | 84 / 84 | 84 / 84 | 84 / 84 |
| JavaScript | 84 / 84 | 84 / 84 | 84 / 84 |
| Python | 84 / 84 | 84 / 84 | 84 / 84 |

These are 756 exchange checks, including three self-roundtrip pairs. They are included in the total of 2316, not added to it.

| Part of the shared corpus | Checks across all languages |
| --- | ---: |
| Encode 84 reference values × 3 | 252 |
| Decode 84 reference values × 3 | 252 |
| All 9 producer/consumer pairs × 84 | 756 |
| Reject 149 malformed wire cases × 3 | 447 |
| 203 event/framing/lifecycle commands × 3 | 609 |
| **Total** | **2316** |

Checks cover exact integer boundaries, I64/U64/BigInt/Decimal/StreamRef wrappers, float64 bits and `-0`, Unicode and BOM, numeric map keys, duplicates using different integer encodings, invalid extensions, lengths, and budgets. Lifecycle coverage includes an early second branch, a live child after parent end, cancellation of an already closed parent with active descendants, items in flight after cancel, credit, a cancel/complete race, and incomplete EOF.

CLI JSON tags are used to compare types in tests. Application events use standard MessagePack with numeric keys.

## Installation and launcher

The unchanged `bootstrap.py` path was verified before this language-only update: Go dependencies, `npm ci`, creation of a Python `.venv`, and editable installation. Explicit `LITA_PYTHON` was verified separately: installation and tests use the selected environment.

The corpus generator was run from an unrelated working directory. It used only `conformance/reference`, regenerated identical `cases.json` bytes, and did not require the original benchmark directory. Corpus SHA-256:

```text
d8f66ff32b7d88a24e392cc1a0906ad742637f37136a3f1b2f5465dd29b9e6db
```

Launcher failure was also checked: when a child interpreter was missing, the process exited with code 1, the previous successful conformance report was removed, and the old log was replaced with a description of the current error. The previous success did not appear in the new summary.

Repeat the full run from the SDK directory:

```bash
python3 bootstrap.py
./run-tests
```

Without a shell, including on Windows:

```bash
python3 run_tests.py
```

Individual runs:

```bash
python3 run_tests.py --language go
python3 run_tests.py --language js
python3 run_tests.py --language python
python3 run_tests.py --conformance-only
```

Go compiler, Node.js/npm, and Python are required. The `LITA_GO` variable selects a compiler outside PATH. The browser stage runs by default; only explicit `--skip-browser` skips it and records the omission in the summary. New results are written to the ignored `test-results/` directory by default. The recorded run is retained separately in `verification/final/`.

## Verified packages

- JS tarball `lita-protocol-0.1.0.tgz` ([installation receipt](verification/packages/javascript.json)): 17309 bytes, installed in a separate temporary project. Public import, default finite and explicit open StreamRef, exact native64 values, special types, and binary roundtrip were checked. It contains 10 runtime/API/docs files; npm installs the dependencies.
- Python wheel `lita_protocol-0.1.0-py3-none-any.whl` ([installation receipt](verification/packages/python.json)): 18590 bytes, installed in a separate environment and checked with an example. Every `src/lita` file matches the corresponding file inside the wheel.
- Go is provided as the source module `lita.local/sdk`; `go test` and CLI compilation used the same compiler. Local `replace` instructions are in [go/README.md](go/README.md).

The packages were not published to external registries. Package installation checks and the shared corpus results apply to this local release.

| Package | SHA-256 |
| --- | --- |
| JS `.tgz` | `3d375ab038134b3e9e8cda9f009ab350849ee0d78827693aa80552bd033a6750` |
| Python `.whl` | `fcc149331fd70af600d66e9a3676d1ddbdd32c5278c9f40b4b81e8a23cf1a413` |

Package archives are generated locally and excluded from Git. To build current packages from the repository root:

```bash
mkdir -p libs/js/dist
npm pack ./libs/js --pack-destination libs/js/dist
python3 -m pip wheel --no-deps ./libs/python --wheel-dir libs/python/dist
```

The hashes above identify the historical packages that were tested; rebuilding a package after documentation or packaging changes can produce a different hash.

## Environment and scope of the result

Linux x86_64; Go 1.27.5, Node 24.22.3, npm 11.21.3, Python 3.12.16, TypeScript 5.7.3. Codec dependencies: Go `vmihailenco/msgpack/v5 5.4.1`, JS `msgpackr 2.1.4`, Python `msgpack 1.2.4`. The browser is Chromium from the pinned dev dependency.

No macOS or Windows run was performed here. The launcher accounts for their paths and the Playwright Chromium installation method; that is not equivalent to a completed run on those operating systems. Declared minimum runtime versions are listed in each package manifest; the full run used the versions listed above.

The codec, AST builders, validation, framing, and a single-operation tracker are implemented. The SDK does not execute DSL, filters, or resolver code, and does not manage network connections. The listed lifecycle tests check events and states, not server performance or delivery over an actual WebSocket.

This is a correctness and compatibility check, not a benchmark. Original measured benchmark source bytes are preserved in [measured-source-snapshot.zip](../benchmarks/measured-source-snapshot.zip); no performance measurements were rerun for the English-only update. Earlier codec timings do not describe the performance of the new SDK with its additional checks.
