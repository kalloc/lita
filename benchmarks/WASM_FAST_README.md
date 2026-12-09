# Lita: JS ↔ WASM adapter comparison

This suite measures the previous WASM adapter, a new adapter that writes directly into module memory, and `msgpackr` on identical numeric query trees. The binary format and `lita-codec.wasm` module are retained. JavaScript data preparation and named-AST materialization are changed.

The measured versions of `wasm-query-*`, `query-core.mjs`, the contract, and the previous `wasm/codec.mjs` adapter are retained. The new comparison is in `wasm-fast-*`; earlier results are not overwritten.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Reproduction

From the project root, install dependencies in the two isolated directories. AssemblyScript dependencies are needed only to rebuild the module; the JavaScript wrappers require no npm packages at runtime.

```bash
cd lita/benchmarks
npm ci
cd ../wasm
npm ci
npm run build
npm test
cd ../benchmarks
node wasm-fast-run.mjs --self-check --output=wasm-fast-checks-local
node wasm-fast-run.mjs --output=wasm-fast-results-local
```

`--self-check` checks correctness in Node and actual Chromium without performance measurements. A normal run measures Node and then Chromium sequentially. The browser comes from the installed `@sparticuz/chromium`; `LITA_CHROMIUM_EXECUTABLE` selects another executable. Its version and launch settings are retained in the results.

For an individual environment:

```bash
node wasm-fast-run.mjs --node-only --output=wasm-fast-node-local
node wasm-fast-run.mjs --browser-only --output=wasm-fast-browser-local
```

The published Node confirmation run used a longer warm-up and nine rounds; the first run is retained separately:

```bash
node wasm-fast-run.mjs --node-only --output=wasm-fast-node-confirmation-local --rounds=9 --target-ms=150 --warmup-ms=500
```

Final tables and the reason for the confirmation run: [WASM_FAST_BENCHMARKS.md](reports/WASM_FAST_BENCHMARKS.md). `python3 wasm-fast-report.py` assembles that report and the aggregate JSON from saved `wasm-fast-results` and `wasm-fast-node-confirmation`, without new measurements.

Choose a new output directory for each run. If it already contains a result, the program stops; explicit `--overwrite` permits replacement. To view the page separately, build with `node wasm-fast-build.mjs` and serve `wasm-fast-dist` over HTTP. The primary runner starts its own local HTTP server and closes it after Chromium.

## What is measured

One call processes one query. The corpus contains 64 variants of the small `small_order` query and 64 variants of the nested `full_screen` query. Field names are converted in advance to numeric identifiers from the same contract, so `encodeMap` does not measure DSL parsing or query compilation.

| Category | Operation | Input | Result |
| --- | --- | --- | --- |
| primary | `encodeMap` | Prepared numeric `Map` | Owned, stable `Uint8Array` |
| primary | `decodeMap` | MessagePack bytes | Numeric `Map` with owned binary fields |
| primary | `decodeNamed` | MessagePack bytes | The same named AST with contract validation |
| borrowed | `encodeMapView` | Prepared numeric `Map` | Short-lived buffer view, consumed before the next call |

The three primary operations compare `msgpackr`, `wasm-old`, and `wasm-fast`. Earlier implementations of `decodeNamed` first construct a numeric `Map`, then a named AST. The new adapter constructs the final AST from tape in WASM memory, without an intermediate `Map`. The result and checked contract conditions remain identical on the common corpus.

Every primary encode includes the copy needed for stable result ownership inside the timed call. This includes wrapping `msgpackr.pack()` in `Uint8Array.from()`. Decode copies binary fields and returns no references to reused WASM memory.

Short-lived `encodeMapView` is measured separately for `msgpackr` and `wasm-fast` only. Its result immediately contributes to the checksum and is not read after the next call. Its speed must not be presented as the speed of an API that returns an owned buffer. `--no-borrowed` disables these rows.

## Initialization is fully excluded

Before warm-up:

1. Compile one `WebAssembly.Module`.
2. Create two instances: one for the previous adapter and one for the new adapter.
3. Create the `msgpackr` encoder/decoder and named-adapter tables.
4. Prepare the corpus, numeric IR, and input binary messages.
5. Check compatibility and result ownership.

`sample()` contains only repeated calls to already created, warmed codecs and a small observable checksum. Compilation, instantiation, contract loading, and table construction are not called from the timed loop. Preparation of **each message** is included: `Map` traversal, UTF-8, necessary copying, WASM calls, checks, and JavaScript result construction.

Defaults: seven rounds, a 60 ms target round, and 80 ms warm-up per operation. Operation order changes between rounds. `--rounds=7`, `--target-ms=60`, and `--warmup-ms=80` explicitly fix settings. Median, IQR, minimum, maximum, and all seven raw values are retained for each row. These are mean per-query times within rounds, not a distribution of individual-request latency.

## Checks and output files

All 128 variants are checked: matching binary messages, numeric IR, and named AST across all three implementations; returned-buffer preservation after later calls; and independence of decoded data from input mutation and arena reuse. Messages from each implementation are also transferred between Node and Chromium in both directions.

The output directory contains:

- `node.json`, `browser.json`: separate environment results with every raw round.
- `environment.json`, `settings.json`: environment, versions, settings, and run ID.
- `artifacts.json`: size and SHA-256 of the module, both wrappers, and direct adapter. Code size is reported separately from WASM memory.
- `source-sha256.json`: source SHA-256 before and after the run; changing files during measurement is an error.
- `browser-build-sha256.json`: hashes of the browser build actually loaded.
- `cross-runtime.json`: cross-runtime transfer results.
- `node-self-check.json`, `browser-self-check.json`, `self-check.json`: output from checking mode without benchmarking.

The module uses fixed linear memory of 8 MiB per instance. The new writer reserves 65 536 tokens of 16 bytes: 1 MiB within that memory. This reserve permits one traversal and direct payload writes to the intended region. These figures are not measurements of JS heap or process peak RSS.

## Comparison limitations

The benchmark measures the limited MessagePack subset used by numeric query ASTs: `nil`, `bool`, `u32`, strings, `bin`, arrays, and maps with positive numeric keys. It is not a complete codec for every Lita response type. The common corpus is valid; different low-level parsers may reject malicious input differently. Network transport, WebSocket framing, compression, DSL parsing, and server query execution are excluded from measurements.

The runner does not pin the CPU or control its frequency. Compare medians together with IQRs and raw rounds. Do not add or subtract independent operation medians to claim a measured cost for a single copy or JS/WASM transition.
