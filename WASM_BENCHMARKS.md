# Lita: WebAssembly codec versus msgpackr

**The implemented WASM codec works in Node and actual Chromium, but the current WASM + JavaScript combination had higher median times than msgpackr for every primary operation on both datasets.** For the complete query in the browser, encoding took **14.441288 versus 2.690972 µs** — **5.367×** the msgpackr time; decoding into a numeric Map took **4.016204 versus 1.624645 µs**, or **2.472×**.

The core is small: **2867 B**, **1452 B with gzip 6**, and **1399 B with Brotli 5**. Working with JavaScript objects requires a separate wrapper. A smaller module and faster internal operations do not remove the cost of building an intermediate tree, copying, and materializing JS objects. The measurements do not justify universally replacing msgpackr with this prototype.

Run dated **9 December 2026**, ID `16810e3a-e24b-430e-a94c-1cb6faa71db0`. These historical tables were assembled from the single saved complete run, without new timings or recompression. All raw rounds and metadata are included in [WASM_BENCHMARK_RESULTS.json](WASM_BENCHMARK_RESULTS.json).

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Implementation and compared format

The [core.ts](wasm/core.ts) core is compiled with AssemblyScript **0.28.21** into a module with no imports: `WebAssembly.Module.imports(module) = []`. It parses and builds the limited subset of **the same MessagePack format** needed by the measured Lita numeric query trees. Both implementations use one wire format. Across all **128 variants**, WASM encode bytes matched msgpackr exactly.

JS and WASM exchange a *tape*: a sequence of **16-byte** tokens (`kind`, `value`, payload offset, subtree end). The JS wrapper [codec.mjs](wasm/codec.mjs) converts Maps to tape and back. Results from the public `encodeMap`, `decodeMap`, `parseToTape`, and `encodeTape` methods own their data and survive the next call. Low-level resident handles remain valid until the next staging call on the same instance; repeated run/copy operations on a valid handle are allowed.

The previous query experiment’s fixtures were used unchanged: `small_order` and `full_screen`, each with 64 request-ID and argument variants. Both implementations have the same average wire size: **90.84375 B** and **192.6875 B**. Their internal tapes contain **34 and 129 tokens**, respectively, or **544 and 2064 B** excluding source bytes and arena reserve. This tape is not sent over the network.

## Download size and memory

| Artifact | Uncompressed, B | gzip 6, B | Brotli 5, B |
|---|---:|---:|---:|
| `lita-codec.wasm` — executable core ([build locally](wasm/README.md#build-and-checks)) | 2867 | 1452 | 1399 |
| [codec.mjs](wasm/codec.mjs) — JS wrapper, unminified source file | 12284 | 3580 | 3384 |
| [core.ts](wasm/core.ts) — compiler input, not a runtime dependency | 12409 | 3212 | 3055 |

The sum of the two runtime files, `.wasm` and `codec.mjs`, is **15151 B** uncompressed, **5032 B** as two independently gzipped files, and **4783 B** as two independently Brotli-compressed files. This is the arithmetic sum of measured sizes; combining and minifying them was not measured. The JS wrapper has no third-party runtime dependencies. The compiler is a build dependency. The benchmark UI, msgpackr, and shared browser bundle are excluded from the product WASM codec size. Sizes and compression levels come from [artifacts.json](benchmarks/wasm-query-results/artifacts.json).

**Linear memory per instance is 8 MiB: 8 388 608 B, or 128 pages of 65 536 B.** Initial and maximum are equal; capacity was unchanged after measurement. This is the module’s working memory, separate from its 2867 B file. The number does not describe JS heap, peak RSS, or actually touched pages. To isolate diagnostic handles, the harness creates three additional instances per dataset, each with the same capacity; their memory is recorded separately in the results.

## Primary comparison with identical results

For these three operations, both implementations receive and return identical representations:

| Operation | Common input → common output | Included work |
|---|---|---|
| `encodeMap` | Prepared numeric Map → owned `Uint8Array` | msgpackr pack and an output copy; WASM includes JS tape/source construction, staging, WASM build, and a wire copy |
| `decodeMap` | Wire bytes → numeric Map with owned binary leaves | WASM includes staging, parse, and JS materialization of strings, arrays, Maps, and bin; msgpackr uses `copyBuffers: true` |
| `decodeNamed` | Wire bytes → the same named AST | Both implementations call the same `namedQueryFromIR` after numeric decode |

Name-to-ID preparation occurs before measurement. Byte ownership is identical: encode returns a stable copy, and decoded bin does not reference the input wire or a reused WASM arena. This is checked by mutating the source wire and making another call with a different bin payload.

**This baseline differs from the preceding JSON/query benchmark.** That experiment changed text and binary representations; this one compares two implementations of one binary wire format with a numeric Map prepared in advance and mandatory buffer ownership. The new numbers therefore cannot be compared directly with earlier `encodeEndToEnd` or `decodeWire` results as measurements of the same operation.

Below: **median [IQR] microseconds per query**. Mean time is first measured within each batch, followed by median and IQR across seven rounds. The final column is the ratio of WASM time to msgpackr time; greater than 1 means WASM takes longer. This is not a distribution of network request latency.

### Node.js 24.22.3

| Query | Operation | msgpackr, median [IQR], µs | WASM + JS, median [IQR], µs | WASM / msgpackr time |
|---|---|---:|---:|---:|
| `small_order` | `encodeMap` | 1.862303 [0.562266] | 5.397026 [0.271773] | 2.898 |
| `small_order` | `decodeMap` | 0.540541 [0.09279] | 1.82009 [0.065195] | 3.367 |
| `small_order` | `decodeNamed` | 1.173844 [0.040812] | 2.620949 [0.373805] | 2.233 |
| `full_screen` | `encodeMap` | 2.614508 [0.735846] | 13.764703 [0.528722] | 5.265 |
| `full_screen` | `decodeMap` | 2.602147 [0.378296] | 3.771665 [0.202036] | 1.449 |
| `full_screen` | `decodeNamed` | 4.711022 [0.253177] | 6.25185 [0.789701] | 1.327 |

For the complete query, WASM encode takes **5.265×** the msgpackr time, decodeMap **1.449×**, and decodeNamed **1.327×**.

### Actual Chromium 158.0.8127.0

| Query | Operation | msgpackr, median [IQR], µs | WASM + JS, median [IQR], µs | WASM / msgpackr time |
|---|---|---:|---:|---:|
| `small_order` | `encodeMap` | 1.576945 [0.311778] | 5.687881 [0.57641] | 3.607 |
| `small_order` | `decodeMap` | 0.618115 [0.07371] | 1.5625 [0.154049] | 2.528 |
| `small_order` | `decodeNamed` | 0.967262 [0.072822] | 2.236044 [0.270024] | 2.312 |
| `full_screen` | `encodeMap` | 2.690972 [0.495515] | 14.441288 [1.266572] | 5.367 |
| `full_screen` | `decodeMap` | 1.624645 [0.098766] | 4.016204 [0.196759] | 2.472 |
| `full_screen` | `decodeNamed` | 3.423455 [0.719803] | 5.818966 [0.246947] | 1.700 |

For the complete query in the browser, the corresponding ratios are **5.367×**, **2.472×**, and **1.700×**. Here, msgpackr runs without native acceleration; in Node it is enabled. WASM did not win the primary paths in the browser configuration either.

## Intermediate-representation and copying diagnostics

Diagnostic operations expose individual boundaries of the prototype:

| Operation | Work performed |
|---|---|
| `parseToTapeOwned` | One wire → owned source bytes and tape; staging, parse, and output copies included; no JS Map is created |
| `encodeTapeOwned` | One prepared tape/source → owned wire; staging, build, and output copy included; Map traversal excluded |
| `parseResidentBatch` | One WASM call parses 64 pre-staged wire messages into resident tapes; JS Maps, staging, and output copies excluded |
| `buildResidentBatch` | One WASM call builds 64 resident wire messages from prepared resident tapes; Map preparation and copies excluded |
| `stageWireBatch` | Layout and copying of 64 wire messages plus handle bookkeeping; no parse |
| `stageTapeBatch` | Layout and copying of 64 tape/source bundles; no build |
| `copyTapeBatch` | Copying 64 resident tapes and source bytes into owned JS bundles; no parse or Map materialization |
| `copyWireBatch` | Copying 64 resident outputs into owned `Uint8Array` values; no build |

**For rows with 64 queries per call, time is divided by 64.** Only `parseResidentBatch` and `buildResidentBatch` amortize one WASM call over the entire set. The `stage*Batch` and `copy*Batch` rows perform JS-wrapper operations on linear memory without calling the core parse/build functions. These rows perform different amounts of work and return different representations; they cannot be used as speedup factors over single-message `decodeMap`/`encodeMap`. Parse/build diagnostics use separate instances, so staging for other operations does not invalidate their handles.

| Query | Operation | Queries per call | Node, median [IQR], µs/query | Chromium, median [IQR], µs/query |
|---|---|---:|---:|---:|
| `small_order` | `parseToTapeOwned` | 1 | 1.845369 [0.555554] | 1.811623 [0.34379] |
| `small_order` | `encodeTapeOwned` | 1 | 1.630205 [0.542295] | 1.123572 [0.139659] |
| `small_order` | `parseResidentBatch` | 64 | 0.211247 [0.002393] | 0.188211 [0.004285] |
| `small_order` | `buildResidentBatch` | 64 | 0.25499 [0.013181] | 0.212549 [0.005894] |
| `small_order` | `stageWireBatch` | 64 | 0.128332 [0.02801] | 0.126637 [0.044433] |
| `small_order` | `stageTapeBatch` | 64 | 0.417812 [0.312744] | 0.160322 [0.022234] |
| `small_order` | `copyTapeBatch` | 64 | 0.758667 [0.333387] | 1.378296 [0.223791] |
| `small_order` | `copyWireBatch` | 64 | 0.454592 [0.25524] | 0.638611 [0.161284] |
| `full_screen` | `parseToTapeOwned` | 1 | 1.934597 [0.069174] | 3.029514 [0.366753] |
| `full_screen` | `encodeTapeOwned` | 1 | 2.013136 [0.102041] | 1.752976 [0.107143] |
| `full_screen` | `parseResidentBatch` | 64 | 0.697666 [0.010793] | 0.690219 [0.013827] |
| `full_screen` | `buildResidentBatch` | 64 | 0.827424 [0.018013] | 0.73628 [0.01372] |
| `full_screen` | `stageWireBatch` | 64 | 0.12502 [0.016122] | 0.126098 [0.013542] |
| `full_screen` | `stageTapeBatch` | 64 | 0.456721 [0.030848] | 0.306631 [0.019317] |
| `full_screen` | `copyTapeBatch` | 64 | 2.003747 [0.216873] | 1.815878 [0.086379] |
| `full_screen` | `copyWireBatch` | 64 | 0.475516 [0.362865] | 0.682708 [0.0833] |

For the complete query, resident parse took **0.697666 µs/query in Node** and **0.690219 in Chromium**; resident build took **0.827424** and **0.73628**. This is the cost of batched work on data already located in linear memory. The primary API additionally creates/reads tape, copies bytes, and materializes JS objects; its corresponding numbers appear in the primary tables.

Individual diagnostic medians cannot be added or subtracted to produce an exact decomposition of primary latency: measurements have different boundaries, transition counts, and allocation behavior. Generating an adapter that writes tape directly or operates on resident data remains an architectural hypothesis. No such adapter was built or measured in this experiment.

## Variability and retained samples

Measurements show substantial variability in some operations. The table contains every row whose IQR is at least 30% of its median:

| Runtime | Query / codec / operation | IQR / median | Min–max of seven samples, µs/query |
|---|---|---:|---:|
| node | `small_order` / `msgpackr` / `encodeMap` | 30.19% | 1.486621–3.036753 |
| node | `small_order` / `wasm` / `parseToTapeOwned` | 30.11% | 1.080634–1.997291 |
| node | `small_order` / `wasm` / `encodeTapeOwned` | 33.27% | 1.13007–2.279166 |
| node | `small_order` / `wasm` / `stageTapeBatch` | 74.85% | 0.191763–0.77197 |
| node | `small_order` / `wasm` / `copyTapeBatch` | 43.94% | 0.472653–1.207409 |
| node | `small_order` / `wasm` / `copyWireBatch` | 56.15% | 0.193822–0.753644 |
| node | `full_screen` / `wasm` / `copyWireBatch` | 76.31% | 0.326858–1.176692 |
| browser | `small_order` / `wasm` / `stageWireBatch` | 35.09% | 0.096145–0.181028 |

In particular, Node `small_order / stageTapeBatch` has an IQR of **74.85%** of its median, and `full_screen / copyWireBatch` has **76.31%**. Even the primary Node `msgpackr / encodeMap / small_order` operation reaches **30.19%**. All seven samples of each experiment are retained, with no outlier removal; only one complete run was used. The cause of variability was not isolated. Small differences and the final digits of ratios from a single run are not treated as stable codec properties.

## Correctness checks and limitations

Each runtime passed **1536 semantic checks**, **128 exact-wire-match checks**, **8 buffer-ownership checks**, **256 retained encode-output checks**, **640 numeric-tree checks**, and **384 tape checks**. Between Node and Chromium, **16 checks** cover both implementations as producer and consumer, both fixtures, and both directions, checking numeric Map and named AST. See [cross-runtime.json](benchmarks/wasm-query-results/cross-runtime.json).

A separate saved [unit self-test](benchmarks/wasm-query-results/self-test.json) for the same module SHA256 contains **19 143 assertions**, including **18 146 truncated prefixes** across all 128 wire variants. Checks cover u32 and str/bin/array/map length boundaries, Unicode/BOM/non-BMP, numeric keys, unsupported tags, depth 64, bounds/overflow, insufficient capacity, invalid tape subtree boundaries, descriptor overlap, rejected copy after a failed batch, stale/foreign handles, and preservation of owned bytes when reusing the arena. There were no unexpected WASM traps in this check set. Test source: [test.mjs](wasm/test.mjs).

Supported values are `nil`, `bool`, `u32` integers, UTF-8 strings, bin, arrays, and maps with positive `u32` keys. Negative and fractional numbers, `-0`, 64-bit numbers/BigInt, extensions, and arbitrary JS objects are outside this codec. This is a subset for the current queries, not a complete MessagePack implementation or full coverage of Lita model types.

The validation boundaries are specific:

- The core checks lengths, memory bounds, tape/subtree structure, and valid numeric keys. It treats strings as byte spans; **UTF-8 is not checked in `parseToTape` or resident parse**.
- The JS materializer uses a fatal UTF-8 decoder and preserves BOM, while the JS encoder rejects unpaired UTF-16 surrogates. Full `decodeMap` therefore includes string validation that resident parse lacks.
- The structural parser does not reject duplicate map keys; Map materialization applies normal key-overwrite semantics. Uniqueness and query-schema validation are outside the measured core’s responsibilities.
- The low-level batch ABI requires data for different entries not to overlap. The wrapper lays them out separately; arbitrary external descriptors must meet this condition. The core checks descriptor-region overlap.
- The comparison uses a common valid corpus. The limited WASM parser and general-purpose msgpackr perform different checks; identical full validation of an untrusted query was not measured.

## Environment, methodology, and result provenance

Node was measured at **19:55:47.982–19:56:02.985 MSK**, followed by Chromium at **19:56:03.494–19:56:19.909 MSK**, on 9 December 2026 (UTC+3). Each fixture/codec/operation receives at least 80 ms of warm-up/calibration, a 60 ms target per batch, and 7 rounds; operation and implementation order rotates. Iteration count is fixed after calibration; batch rows account for 64 queries per call. The timer is `performance.now`, with quantile interpolation `(n−1)×p`; checksum calculation reads an O(1) result header/size.

Environment: Linux x64, AMD EPYC 9V74, 9 available logical CPUs; Node **24.22.3**, V8 **13.6.233.17-node.63**; headless Chromium **158.0.8127.0**. Dependencies: `msgpackr 2.1.4`, `playwright 1.65.2`, `esbuild 0.28.2`, Chromium package `158.0.1`, and compiler `assemblyscript 0.28.21`. Browser user-agent, launch arguments, and `crossOriginIsolated: false` are stored in the results.

WASM compilation/instantiation, contract loading, name-to-ID conversion, DSL parsing, model validation, resolvers/databases, networking, WebSocket framing, and compression are excluded from CPU timing. Response streams and actual subscriptions are not executed here. There are no separate measurements of startup latency, JS heap/RSS, concurrent servers, or mobile browsers.

Sources and WASM were checked by SHA256 before and after the run; all **16 values matched**. The original report build checked the files and four browser-build artifacts again. No new measurements were run. After the English-only language update, original measured sources are available in the immutable snapshot linked above. Measured module SHA256: `7041cf353fd45ce942f147bc7d01104d75b137dbf0da5d1e911e403a5b3560b4`. Full manifests: [source-sha256.json](benchmarks/wasm-query-results/source-sha256.json) and [browser-build-sha256.json](benchmarks/wasm-query-results/browser-build-sha256.json).

| Measured file | SHA256 |
|---|---|
| [query-core.mjs](benchmarks/query-core.mjs) | `050db17787ddbce2cf7080b0a516d952cefcc609234d6d9759f9b1910c8a6a7b` |
| [query-contract.json](benchmarks/query-contract.json) | `ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd` |
| [wasm-query-core.mjs](benchmarks/wasm-query-core.mjs) | `e14982de348d98482042e62d77469ea535392b5ecc7cf1a99e447915e92511d9` |
| [wasm-query-browser.mjs](benchmarks/wasm-query-browser.mjs) | `790efc27663f0b3a2aebb7d0f71ccd4bc138ae4b5d6fc0abc45a11aeb1f13948` |
| [wasm-query-browser.html](benchmarks/wasm-query-browser.html) | `1c463e2a7c8c185df4580b9d173c4d93b03f9046d567126954fef552d6e97328` |
| [wasm-query-build.mjs](benchmarks/wasm-query-build.mjs) | `72e57fccbcb650eb4c1791e9551a08a8a9190d550294dfd7c35b78f2844e9cd1` |
| [wasm-query-run.mjs](benchmarks/wasm-query-run.mjs) | `655fc8979914e511b106caa3d157a5dc8bf9756c501793ba2da3ff074f390c4d` |
| [package.json](benchmarks/package.json) | `4117c5c4753cf84d194ee702cc6914b88b4ff6ba3e2e4cb0cbbe15a90131d113` |
| [package-lock.json](benchmarks/package-lock.json) | `a14fd59ad850eabe0fc93a3bb7693f2974445870637213c7d7bb9fb8fc040c8c` |
| [../wasm/codec.mjs](benchmarks/../wasm/codec.mjs) | `637c8ba429d12eff6412578353f43d209c7fffa34a37c8746cdcd5ac20831a7f` |
| [../wasm/core.ts](benchmarks/../wasm/core.ts) | `e4077cdd83cae8616a45de3f5f02d1e6bb6f20bdedc607d746d158a7ec04efd5` |
| [../wasm/build.mjs](benchmarks/../wasm/build.mjs) | `36f7b5aa287d66ec36ad11a08c1dcf1d2e2dde9f0374cca3c8b684b3985d53f0` |
| [../wasm/package.json](benchmarks/../wasm/package.json) | `811c96ef202a536242217e9e1960914061ce40d66bc143e489b6d90137a3d9c4` |
| [../wasm/package-lock.json](benchmarks/../wasm/package-lock.json) | `cd9d32d2eedd0a1ecf473b07f59d45aa863b43f93064df1d3969fdf55bf9090d` |
| `../wasm/dist/lita-codec.wasm` ([measured snapshot](benchmarks/measured-source-snapshot.zip)) | `7041cf353fd45ce942f147bc7d01104d75b137dbf0da5d1e911e403a5b3560b4` |
| [../wasm/dist/build-info.json](benchmarks/wasm-query-results/build-info.json) | `7799af0a979aa8dd55c2d7a91b61fbbcb8e0865212c4857234e5591efaeb95d8` |

## Reproduction

Starting from the directory containing `lita`, install benchmark dependencies first, followed by compiler dependencies: the module unit tests use the shared query corpus and msgpackr from the benchmark.

```bash
cd lita/benchmarks
npm ci
cd ../wasm
npm ci
npm run build
npm test
cd ../benchmarks
node wasm-query-run.mjs --self-check
node wasm-query-run.mjs --output=wasm-query-results-repeat
```

The last command runs Node and actual Chromium sequentially. Use a new output directory for reproduction, preserving the original `wasm-query-results`. The build uses the pinned compiler and flags from the recorded [build-info.json](benchmarks/wasm-query-results/build-info.json), including runtime `stub`, optimize level 3, shrink level 2, and fixed memory of 128 pages. `wasm/dist/` and browser build directories are generated locally and ignored by Git; build the module before running the checks or benchmarks.

Standalone browser page after building the module:

```bash
node wasm-query-build.mjs
python3 -m http.server 8000 --bind 127.0.0.1 --directory wasm-query-dist
```

Open `http://127.0.0.1:8000/wasm-query-browser.html`; the page provides run and result-download controls. Instructions: [WASM_README.md](benchmarks/WASM_README.md).

To rebuild only this report and aggregate from saved data, without timing, builds, tests, or compression:

```bash
python3 wasm-query-report.py
```

This command also works in a clean checkout without `dist` directories. It reads the saved build and self-test receipts from `wasm-query-results` and verifies the original measured source and binary bytes through the historical snapshot.

Raw result files: [node.json](benchmarks/wasm-query-results/node.json), [browser.json](benchmarks/wasm-query-results/browser.json), [settings.json](benchmarks/wasm-query-results/settings.json), and [environment.json](benchmarks/wasm-query-results/environment.json). JSON text versus binary-format comparison is covered separately in [QUERY_BENCHMARKS.md](QUERY_BENCHMARKS.md).
