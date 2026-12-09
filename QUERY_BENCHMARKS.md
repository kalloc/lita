# Lita: JSON text and a fully binary query

**Source provenance after the English-only update:** published hashes identify the original files preserved in [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Current presentation text may differ. The report builder verifies the original bytes against the recorded hashes. Raw measurements and timing values are unchanged; no performance measurements were rerun for this translation.

The measured complete `full_screen` query shrank from **567.6875 to 192.6875 bytes on average: −66.05747%** compared with the previous JSON containing DSL text. For the first variant, this is **566 → 191 B**. Methods, arguments, and recursive field selection are now encoded in binary: there is no DSL string inside MessagePack.

When comparing two representations of **the same named AST**, the result is **850.6875 → 192.6875 B: −77.34920%**. CPU measurements refer to this pair. A smaller size does not necessarily mean less time: in Chromium, full binary AST encoding took 4.671796 µs versus 1.252083 µs for JSON text; full decoding to a named AST took 3.376832 versus 2.840909 µs.

Run date: **December 9, 2026**, identifier `dfb8ecfd-e3af-4252-a54b-f1cbfebebf56`. The report was assembled from saved results; no additional measurements were performed while preparing it. All raw samples, parameters, checks, hashes, and exact examples are combined in [QUERY_BENCHMARK_RESULTS.json](QUERY_BENCHMARK_RESULTS.json).

## What is compared

| Representation | Contents | Role in this experiment |
|---|---|---|
| Historical JSON + DSL | Previous `op/requestId/seq/select` envelope, `notation: lita/0.4`, and `source` string | Size comparison with the previous example only; the DSL parser is not implemented or measured |
| JSON text / named AST | Compact JSON without indentation: named APIs, methods, arguments, and a `selection` tree | Primary text codec; the CPU loop uses native `JSON.stringify` / `JSON.parse` and JavaScript string |
| MessagePack / numeric AST | Numeric Map keys, API/method/argument/field IDs, nested selections; strings remain only as request ID and argument values | Primary binary codec; the CPU loop uses `Uint8Array` |

This is experimental profile **`lita/query-ast/0.5`, AST format 1**. It does not change the interpretation of the previous `lita/0.4` wire format. Both AST payloads carry the same contract SHA256: 32 bytes in binary and 44 base64 characters in JSON. The historical source-JSON has no such digest. Comparing against it therefore shows the change in the whole query representation, including compilation from DSL to AST, while the paired AST table compares identical contract context.

The [query-contract.json](benchmarks/query-contract.json) contract occupies **4213 B** and is loaded in advance; its full transfer is not added to every query. IDs have meaning within this contract. Numeric Maps can be unpacked without a model, but relating an ID to a method or field requires the contract.

Two sets of 64 variants differ in request IDs and argument values:

- `small_order`: `order` with `id`, `status`, and `customer.name`.
- `full_screen`: `order` and `conversation`, nested user profiles, order items, participants, and a `new_messages` selection. No actual subscription or event delivery is started in this experiment.

## Sizes

Each cell shows **the first variant / the mean across 64 variants**, in bytes. JSON is counted as UTF-8 outside CPU measurements. Compression is applied independently to each complete message: gzip level 6 and Brotli quality 5, with no shared history between messages. Transport framing is excluded, and compression CPU was not measured. All min/max values are also saved in [sizes.json](benchmarks/query-results/sizes.json).

### Historical JSON with DSL → numeric binary AST

| Query | Representation | Uncompressed, B | gzip 6, B | Brotli 5, B |
|---|---|---:|---:|---:|
| `small_order` | Historical JSON + DSL | 186 / 186.84375 | 160 / 163.578125 | 141 / 144.046875 |
| `small_order` | Numeric binary AST | 90 / 90.84375 | 109 / 113.359375 | 94 / 94.84375 |
| `full_screen` | Historical JSON + DSL | 566 / 567.6875 | 295 / 299.109375 | 271 / 273.3125 |
| `full_screen` | Numeric binary AST | 191 / 192.6875 | 164 / 168.359375 | 151 / 155.375 |

For the complete query, average savings after compression are **43.71% for gzip** and **43.15% for Brotli**. This compares the sizes of the previous textual input and the new compiled representation; it excludes the cost of DSL conversion.

### Named JSON AST → numeric binary AST

| Query | Representation | Uncompressed, B | gzip 6, B | Brotli 5, B |
|---|---|---:|---:|---:|
| `small_order` | Named JSON AST | 260 / 260.84375 | 214 / 215.75 | 184 / 186.671875 |
| `small_order` | Numeric binary AST | 90 / 90.84375 | 109 / 113.359375 | 94 / 94.84375 |
| `full_screen` | Named JSON AST | 849 / 850.6875 | 353 / 356.46875 | 325 / 327.671875 |
| `full_screen` | Numeric binary AST | 191 / 192.6875 | 164 / 168.359375 | 151 / 155.375 |

Average binary savings relative to the corresponding text baseline:

| Query | Baseline | Uncompressed | gzip 6 | Brotli 5 |
|---|---|---:|---:|---:|
| `small_order` | Historical JSON + DSL | 51.38% | 30.70% | 34.16% |
| `small_order` | Named JSON AST | 65.17% | 47.46% | 49.19% |
| `full_screen` | Historical JSON + DSL | 66.06% | 43.71% | 43.15% |
| `full_screen` | Named JSON AST | 77.35% | 52.77% | 52.58% |

For the short binary query, separate compression increased the mean size: **90.84375 B** uncompressed, **113.359375 B** with gzip, and **94.84375 B** with Brotli. At these small message sizes, header and compressed-block representation costs are already noticeable; results using shared WebSocket compression history were not measured here.

## CPU: what each operation means

| Operation | Measured work |
|---|---|
| `encodeWire` | Codec only: prepared named object → JSON string, or prepared numeric Map → MessagePack bytes. Representation preparation is performed in advance |
| `encodeEndToEnd` | The same named AST → wire. Binary includes tree traversal, resolving names to IDs, and creating the numeric AST; JSON serializes the named AST with a header check |
| `decodeWire` | Wire parsing only. Results have different shapes: named object for JSON and numeric Map for binary |
| `decodeEndToEnd` | Wire → the same named AST. Binary includes resolving IDs back to names and materializing objects |
| `decodeExecutionIR` † | Additional operation: wire → the same numeric Map. JSON also resolves names; binary already carries the numeric representation |

**† Validation when obtaining IR differs.** During name resolution, the JSON path recursively checks fields, arguments, and selection structure. The binary path checks the header, contract, and top-level branch structure while retaining the unpacked tree. This measures the current adapters; it does not compare two implementations of identical full server-side validation. Full validation of untrusted input is implemented neither as a separate identical stage nor as the subject of this benchmark.

Tables show **median [IQR] microseconds per complete query**. First, the mean per query is measured within a batch; then median and IQR are calculated over seven batch rounds. These are not p50/p95 latencies of individual queries. In the last column, a value above 1 means binary takes more time; below 1 means less time. No raw samples were discarded.

### Node.js 24.22.3

| Query | Operation | JSON text, median [IQR], µs | Binary AST, median [IQR], µs | Binary / JSON time |
|---|---|---:|---:|---:|
| `small_order` | `encodeWire` | 0.649467 [0.01465] | 0.711252 [0.009759] | 1.095 |
| `small_order` | `encodeEndToEnd` | 0.816117 [0.011895] | 1.704637 [0.018041] | 2.089 |
| `small_order` | `decodeWire` | 1.332124 [0.036011] | 0.478669 [0.011098] | 0.359 |
| `small_order` | `decodeEndToEnd` | 1.512047 [0.056245] | 1.133515 [0.026327] | 0.750 |
| `small_order` | `decodeExecutionIR` † | 2.30196 [0.065186] | 0.6844 [0.018186] | 0.297 |
| `full_screen` | `encodeWire` | 1.981418 [0.061296] | 1.846356 [0.060382] | 0.932 |
| `full_screen` | `encodeEndToEnd` | 2.232898 [0.040709] | 5.332231 [0.134959] | 2.388 |
| `full_screen` | `decodeWire` | 4.619783 [0.290316] | 1.921986 [0.069721] | 0.416 |
| `full_screen` | `decodeEndToEnd` | 4.888871 [0.154785] | 4.537338 [0.146017] | 0.928 |
| `full_screen` | `decodeExecutionIR` † | 8.449565 [0.2259] | 2.267317 [0.040904] | 0.268 |

For `full_screen`, full binary encode took **2.388×** the JSON time, and full decode to a named AST took **0.928×** (7.19% less time). The additional decode to numeric IR took **0.268×** the JSON time; the validation caveat above also applies to Node.

### Real Chromium 158.0.8127.0

| Query | Operation | JSON text, median [IQR], µs | Binary AST, median [IQR], µs | Binary / JSON time |
|---|---|---:|---:|---:|
| `small_order` | `encodeWire` | 0.382629 [0.019546] | 0.816327 [0.055804] | 2.133 |
| `small_order` | `encodeEndToEnd` | 0.55095 [0.018158] | 1.507381 [0.056317] | 2.736 |
| `small_order` | `decodeWire` | 0.779289 [0.031381] | 0.469505 [0.024909] | 0.602 |
| `small_order` | `decodeEndToEnd` | 0.95267 [0.021996] | 0.997818 [0.047324] | 1.047 |
| `small_order` | `decodeExecutionIR` † | 1.623775 [0.049786] | 0.628836 [0.02372] | 0.387 |
| `full_screen` | `encodeWire` | 1.031807 [0.03132] | 2.07063 [0.17467] | 2.007 |
| `full_screen` | `encodeEndToEnd` | 1.252083 [0.033333] | 4.671796 [0.255182] | 3.731 |
| `full_screen` | `decodeWire` | 2.563477 [0.187174] | 1.311757 [0.049916] | 0.512 |
| `full_screen` | `decodeEndToEnd` | 2.840909 [0.130208] | 3.376832 [0.137363] | 1.189 |
| `full_screen` | `decodeExecutionIR` † | 5.505515 [0.454963] | 1.527104 [0.037925] | 0.277 |

For the complete query in the browser:

- Encoding the same named AST: **1.252083 → 4.671796 µs**. Binary requires **3.731×** the JSON time in this handwritten adapter.
- Decoding to the same named AST: **2.840909 → 3.376832 µs**. Binary takes **18.86%** more time.
- Decoding to numeric IR: **5.505515 → 1.527104 µs**, a **3.605×** ratio of JSON time to binary time. Validation and name-resolution work also differ here; this factor cannot be applied to a fully validating server.

The numeric representation consistently saves bytes in both sets. The current handwritten adapter pays for conversion between the named AST and the numeric tree, especially during encoding. An adapter generator and a precompiled client plan are not yet implemented; their performance cannot be inferred from these numbers.

## Methodology and limits

One sequential run: Node **19:41:19.888–19:41:30.260 MSK**, then Chromium **19:41:31.718–19:41:42.282 MSK** (UTC+3). For every fixture/codec/operation combination: at least 80 ms of warmup and calibration, a 60 ms target batch, and 7 measured rounds; the iteration count is a multiple of 64 and stays fixed between rounds. Codec/operation order rotates. The timer is `performance.now`; IQR uses linear interpolation `(n−1)×p`. The result is read through an O(1) size/header access and retained, without recursive traversal inside raw decode.

Environment: Linux x64, AMD EPYC 9V74, 9 logical CPUs available to the environment; Node V8 `13.6.233.17-node.63`. `msgpackr 2.1.4`, `playwright 1.65.2`, `esbuild 0.28.2`, Chromium package `158.0.1`. Native `msgpackr` acceleration is enabled in Node and absent from the browser bundle. Chromium ran headless; its version, user-agent, launch arguments, and `crossOriginIsolated: false` are recorded in [browser.json](benchmarks/query-results/browser.json). These are separate runtimes; their difference cannot be attributed solely to the data format.

Material limitations:

- **JSON text:** explicit `TextEncoder`/`TextDecoder` are outside the CPU loop. String-to-UTF-8 conversion inside the browser transport and byte delivery were not measured.
- **Aliases and layout:** the previous `order`/`chat` aliases and `Screen` query name remain local metadata; both new ASTs omit those aliases on the wire. Branch and selection order define output slots. Source-JSON and AST therefore need not be character-for-character interchangeable. Repeated selections that the named-object adapter would lose through collapsing are rejected.
- **Contract preparation:** descriptor loading, SHA256 computation, name/ID table construction, and fixture creation are excluded. The 32-byte digest itself is transmitted in every measured AST query and checked by the corresponding full adapters.
- **Language subset:** only method calls with supported arguments and nested projection. Filters, stages, DSL parsing, execution planning, and the generated server adapter are not implemented in this experiment.
- **Measurement boundary:** no resolver/database, network, WebSocket framing, subscription processing, partial-response latency, or compression CPU. `EndToEnd` here means the complete codec-adapter path with one AST as input/output.
- **Corpus:** two trees with 64 variants each, one run in each runtime; conclusions apply to this corpus and these versions. There are no separate measurements of memory, concurrent-server performance, or mobile browsers.

MessagePack uses `useRecords: false`, `mapsAsObjects: false`, `sequential: false`, and `variableMapSize: true`; records and hidden shared dictionaries are not used. All other parameters are saved in `codecProfiles` in the raw results.

## Correctness checks and exact examples

In each runtime, **1024 semantic checks**, **512 execution IR checks**, and **256 numeric-tree checks** passed, plus a self-test on 128 queries. Checks cover identical values and ordering, numeric-only keys, the absence of DSL/names in binary, rejection of an invalid contract, and unsupported stages. Retained binary buffers are copied before the next encode; roundtrip is repeated after measurements. Between Node and Chromium, **8 checks** passed: the first variant of each of the two codecs and two fixtures in both directions, checking named AST and IR. Details: [cross-runtime.json](benchmarks/query-results/cross-runtime.json).

| First variant | Original JSON + DSL | Named JSON AST | Binary | Hex dump |
|---|---|---|---|---|
| `small_order` | [small_order-source.json](benchmarks/query-results/examples/small_order-source.json), 186 B | [small_order-named.json](benchmarks/query-results/examples/small_order-named.json), 260 B | [small_order.bin](benchmarks/query-results/examples/small_order.bin), 90 B | [small_order.xxd.txt](benchmarks/query-results/examples/small_order.xxd.txt) |
| `full_screen` | [full_screen-source.json](benchmarks/query-results/examples/full_screen-source.json), 566 B | [full_screen-named.json](benchmarks/query-results/examples/full_screen-named.json), 849 B | [full_screen.bin](benchmarks/query-results/examples/full_screen.bin), 191 B | [full_screen.xxd.txt](benchmarks/query-results/examples/full_screen.xxd.txt) |

The example JSON files contain the exact wire text, without an added newline. Each hex dump matches the specified binary file. The aggregate contains the same examples with their lengths and SHA256 values; binary is stored as base64.

## Measured sources and reproduction

SHA256 values were checked before and after the run and matched. During report assembly, the files were checked against the manifest again, without changing source files or repeating timing. Original manifest: [source-sha256.json](benchmarks/query-results/source-sha256.json).

| File | SHA256 of the measured version |
|---|---|
| [query-core.mjs](benchmarks/query-core.mjs) | `050db17787ddbce2cf7080b0a516d952cefcc609234d6d9759f9b1910c8a6a7b` |
| [query-contract.json](benchmarks/query-contract.json) | `ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd` |
| [query-browser.mjs](benchmarks/query-browser.mjs) | `56ebf328dd2762fd8abbf59b8d5a123246b6ae3bb7527c641b1e13cef8aa1345` |
| [query-browser.html](benchmarks/query-browser.html) | `ba04839ef48951be4168e40dc5794d0b3924ae13775bad6c875001c7ee2bd8f3` |
| [query-build.mjs](benchmarks/query-build.mjs) | `160da6e7f5959c17b267e0264fe0e3832531f5ec66e56d43a2152e7ec6f8f1bd` |
| [query-run.mjs](benchmarks/query-run.mjs) | `229d628d4838ef44f87e1135de19e86fb18b8e93de12dfa69adaeb1a9bbfe17c` |
| [package.json](benchmarks/package.json) | `4117c5c4753cf84d194ee702cc6914b88b4ff6ba3e2e4cb0cbbe15a90131d113` |
| [package-lock.json](benchmarks/package-lock.json) | `a14fd59ad850eabe0fc93a3bb7693f2974445870637213c7d7bb9fb8fc040c8c` |

Installation and a new full run from the directory containing `lita`:

```bash
cd lita/benchmarks
npm ci
node query-run.mjs --self-check
node query-run.mjs --output=query-results-repeat
```

`--self-check` checks the contract and roundtrip and builds the browser bundle without timing. The last command runs Node, then real Chromium, and saves results in a new directory. Existing measurements are not overwritten without explicit `--overwrite`.

For a standalone browser run:

```bash
node query-build.mjs
python3 -m http.server 8000 --bind 127.0.0.1 --directory query-dist
```

Open `http://127.0.0.1:8000/query-browser.html`, click “Run comparison,” then “Download JSON results.” The bundle works with actual JSON strings and binary buffers in the browser.

To rebuild this report and aggregate from the already saved `query-results`:

```bash
python3 query-report.py
```

Instructions and file inventory: [QUERY_README.md](benchmarks/QUERY_README.md). Raw measurements: [node.json](benchmarks/query-results/node.json), [browser.json](benchmarks/query-results/browser.json), [settings.json](benchmarks/query-results/settings.json), [environment.json](benchmarks/query-results/environment.json).
