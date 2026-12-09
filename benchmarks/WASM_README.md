# Lita: WASM codec and msgpackr

A separate experiment using the earlier small_order and full_screen fixtures: two query trees, each with 64 request-ID and argument variants. Earlier query-* and numeric-* results are not overwritten.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Run

Starting from the directory containing lita:

    cd lita/benchmarks
    npm ci
    cd ../wasm
    npm ci
    npm run build
    npm test
    cd ../benchmarks
    node wasm-query-run.mjs --self-check --output=wasm-query-checks-repeat
    node wasm-query-run.mjs --output=wasm-query-results-repeat

--self-check performs checks in Node and actual Chromium, including cross-runtime checks, without CPU measurements. A complete run measures Node first, then Chromium. Do not run multiple benchmark processes simultaneously. The output directory must be new; --overwrite permits an explicit replacement of results.

Benchmark dependencies are installed first: `wasm/test.mjs` uses their `msgpackr` as a reference. `wasm/dist/` and `wasm-query-dist/` are generated locally and ignored by Git, so a clean checkout requires the build step before tests or measurements. Running the built codec independently of the checks requires no npm dependencies; `wasm/codec.mjs` and the generated `wasm/dist/lita-codec.wasm` are sufficient.

Defaults: seven rounds, a 60 ms target batch, and at least 80 ms warm-up. --node-only, --browser-only, --no-diagnostics, --rounds=7, --target-ms=60, and --warmup-ms=80 change run scope. LITA_CHROMIUM_EXECUTABLE selects a custom browser; otherwise the installed @sparticuz/chromium package is used.

## What is compared

| Primary operation | Common input and result |
|---|---|
| encodeMap | Prepared numeric Map → owned, stable Uint8Array |
| decodeMap | MessagePack bytes → numeric Map with independent binary leaves |
| decodeNamed | MessagePack bytes → the same named AST through one shared adapter |

WASM encode includes JS Map traversal, tape and source construction, copying into linear memory, a WASM builder call, and output copying. WASM decode includes input copying, parsing, and JS Map/array/string/bin materialization. msgpackr encode output copying is also inside the timer; decode uses copyBuffers: true.

This boundary differs from the earlier query-run.mjs: the named AST is converted to numeric structure in advance, and byte ownership is explicit. CPU values from the two experiments cannot be compared as identical operations.

## Diagnostics

parseToTapeOwned and encodeTapeOwned measure public paths through an owned tape bundle. They include the corresponding copying but do not materialize a JS Map or start from a JS Map.

parseResidentBatch and buildResidentBatch process 64 queries already placed in WASM memory with one call. Input and output copying are excluded; time is divided by 64. The result is a counter and data in WASM memory. These rows cannot be compared with complete decodeMap/encodeMap operations.

stageWireBatch/stageTapeBatch show input copying and wrapper bookkeeping; copyTapeBatch/copyWireBatch show output copying. These diagnostic values come from separate calls and need not sum to the complete path: batch size, transitions, and JS object work differ.

## Checks and artifacts

All 128 queries are checked: both encoders are compatible with both decoders, Maps and named ASTs match, and exact MessagePack bytes also match for this corpus. Retained encode results survive later calls. Binary leaves remain unchanged after the input buffer is corrupted or the WASM arena is reused with another bin value. Tape and batch APIs are checked separately.

Cross-runtime checks include the first variant of each tree, both encoders and both decoders, in both Node/Chromium directions. Source SHA256 hashes are checked before and after the run; module SHA256 is additionally checked between runtimes. The runner checks that build metadata corresponds to the current module and core.ts.

| Result | Contents |
|---|---|
| node.json, browser.json | All rounds, median/IQR, settings, value checks, and environment metadata |
| cross-runtime.json | Producer/consumer directions and cross-runtime compatibility |
| artifacts.json | Separate sizes of WASM, wrapper source, and core source: raw/gzip/Brotli; build metadata and dependencies |
| source-sha256.json | Measured-source, wrapper, WASM, and descriptor hashes before/after the run |
| browser-build-sha256.json | Hashes of the exact browser bundle and loaded WASM |
| self-check.json | Result of a separate --self-check run; contains no timing measurements |

The published run also retains [build-info.json](wasm-query-results/build-info.json) and [self-test.json](wasm-query-results/self-test.json) as historical receipts. Report-only regeneration with `python3 wasm-query-report.py` uses those records and the measured-source snapshot, and does not require local `dist` outputs.

Module metadata includes imports, exports, and linear-memory pages. This is linear-memory capacity; it does not describe JS heap, peak RSS, or total process memory use. The compiler dependency is used at build time, separately from the browser runtime.

## Limitations

WASM implements a limited MessagePack subset: nil, bool, u32, UTF-8 string, bin, array, and Map with positive numeric keys. It covers the current numeric AST. This is a binary-representation parser/builder; it does not parse Lita DSL text.

The comparison uses a valid common corpus. The limited parser and general-purpose msgpackr do not perform identical validation of arbitrary untrusted input. Full query-contract validation, resolvers, databases, networking, and subscriptions are outside the timed path. WASM compilation and instantiation are also excluded.

To run independently in the browser after the module build above, from `lita/benchmarks`:

    node wasm-query-build.mjs
    python3 -m http.server 8000 --bind 127.0.0.1 --directory wasm-query-dist

Open http://127.0.0.1:8000/wasm-query-browser.html. The browser bundle contains the harness and msgpackr; its size is not the product WASM codec size.
