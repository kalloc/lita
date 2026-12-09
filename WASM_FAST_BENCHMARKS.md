# Lita: optimizing the JavaScript / WASM boundary

**Measured on 2026-12-09. WASM compilation and instantiation are excluded from every time in the tables.** Each timed loop uses codecs that have already been created, after a separate warm-up.

The direct writer accelerated construction of the large query relative to the previous WASM wrapper by **2.41 times in Chromium** and **2.41 times in the Node confirmation run**. The new bytes → final named AST path improved by **1.81** and **1.66 times**, respectively. `msgpackr` still encodes these queries faster. For the final named AST, the new version had a lower median in Node, while the Chromium result was close to `msgpackr` given the variability.

The binary core and wire format **did not change**. Average `small_order` size is 90.84375 bytes and `full_screen` is 192.6875 bytes. The optimization targets in-memory data processing, not the number of transmitted bytes.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## What was implemented

New files are separate from the sources of the first run:

- [codec-fast.mjs](wasm/codec-fast.mjs): a single traversal of the numeric tree writes tape directly into WASM memory. `TextEncoder.encodeInto` writes UTF-8 into the same arena; temporary JS tape arrays, separate UTF-8 buffers, and subsequent joining/copying of these structures are eliminated. The exact MessagePack output size is calculated during this traversal.
- [query-adapter-fast.mjs](wasm/query-adapter-fast.mjs): materializes the final named AST directly from resident tape. There is no intermediate numeric `Map`; semantic validation is combined with result construction. ID tables are built once from the descriptor.
- `encodeMap` returns an owned, stable `Uint8Array`; the final copy remains inside its timing. `encodeMapView` separately returns a temporary view without that copy.
- `withParsedTape` gives borrowed views to a synchronous consumer; the final named result does not reference them. Re-entry into the same codec is prohibited.

The old `decodeMap` already read tape directly from WASM memory; it did not copy the full tape out of WASM. Its speedup therefore comes from simpler wrapper and state management, not from eliminating such a copy. Input wire bytes are still copied into linear memory. Each primary query calls the core `encode` or `parse` function once, as before. The isolated cost of a single JS/WASM transition was not measured here.

For `decodeNamed`, the gain includes eliminating the intermediate `Map` tree, fingerprint copy, repeated traversal, and some duplicate checks. The entire gain cannot be attributed to `memcpy`. The full API contract and limitations are documented in [FAST_README.md](wasm/FAST_README.md).

## Comparison boundaries

| Operation | Identical input | Identical result | Work inside the timer |
| --- | --- | --- | --- |
| `encodeMap` | Prepared numeric `Map` | Owned, stable binary bytes | Traversal, UTF-8, memory preparation, codec, final copy |
| `decodeMap` | Binary bytes | Owned numeric `Map` | WASM input copy, parse, strings, arrays, maps, and independent bin leaves |
| `decodeNamed` | Binary bytes | The same named AST | Parse, contract checks, final JS result; older paths additionally create Maps |
| `encodeMapView` | Prepared numeric `Map` | Temporary binary bytes | Construction without guaranteed validity after the next call |

`msgpackr` uses `copyBuffers:true`; primary encode additionally calls `Uint8Array.from(packer.pack(value))` inside the timed call. Primary WASM encode also copies its output, and decode copies bin leaves. This compares APIs with identical result ownership. The borrowed variant is measured separately with an identical synchronous lifetime.

The corpus contains two query types with 64 varying variants each. `small_order`: an order, status, and buyer name; `full_screen`: an order with items, prices, a customer profile, and a chat with participants and a new-message selection. These are queries, not messages containing actual orders and chat history. All binary map keys are numeric; the complete 32-byte contract fingerprint is included.

Name → ID conversion, fixture creation, contract loading, lookup tables, WASM compilation, instantiation, warm-up, and calibration happen **before the measured rounds**. Per-message preparation, checks, UTF-8, and required copies **are included**. Times exclude DSL parsing, database queries, network transfer, WebSocket framing, compression, and stream execution.

## Results

Tables show **µs per query: median (IQR)**. “Before / after” is the ratio of old to new WASM medians within the same run; greater than 1 means a speedup. These are medians of mean per-query time within rounds, not p50 latency for an individual query.

### Chromium: primary run, 7 rounds

| Query | Operation | msgpackr | WASM before | WASM after | Before / after |
| --- | --- | ---: | ---: | ---: | ---: |
| `small_order` | `encodeMap` | 1.419 (0.146) | 6.429 (0.371) | 2.729 (0.288) | 2.36× |
| `small_order` | `decodeMap` | 0.522 (0.071) | 1.693 (0.188) | 1.043 (0.034) | 1.62× |
| `small_order` | `decodeNamed` | 0.977 (0.051) | 2.039 (0.288) | 1.015 (0.106) | 2.01× |
| `full_screen` | `encodeMap` | 2.737 (0.371) | 14.542 (1.896) | 6.046 (1.074) | 2.41× |
| `full_screen` | `decodeMap` | 1.390 (0.090) | 4.002 (0.249) | 2.635 (0.184) | 1.52× |
| `full_screen` | `decodeNamed` | 3.379 (0.350) | 5.868 (0.895) | 3.239 (0.130) | 1.81× |

For the large query, the new `decodeNamed` takes 3.239 µs versus 3.379 µs for `msgpackr`. The roughly 4% difference is small relative to the IQR; this experiment does not establish a stable browser advantage over `msgpackr`. For `encodeMap`, the new WASM version is still approximately 2.21 times slower than `msgpackr`.

### Node: confirmation run, 9 rounds

After high variability in the new writer’s first Node run, **one** confirmation run used the same sources: 500 ms warm-up instead of 80 ms, 150 ms target rounds instead of 60 ms, and 9 rounds instead of 7. All nine values are retained. This run supplies the main Node table to check stability, not to select the minimum time. Primary operations from the first run appear below, and the complete data is retained in JSON.

| Query | Operation | msgpackr | WASM before | WASM after | Before / after |
| --- | --- | ---: | ---: | ---: | ---: |
| `small_order` | `encodeMap` | 1.319 (0.123) | 5.024 (0.168) | 1.986 (0.084) | 2.53× |
| `small_order` | `decodeMap` | 0.497 (0.036) | 1.553 (0.139) | 0.909 (0.037) | 1.71× |
| `small_order` | `decodeNamed` | 1.170 (0.028) | 2.265 (0.163) | 1.005 (0.038) | 2.25× |
| `full_screen` | `encodeMap` | 2.469 (0.288) | 13.034 (0.219) | 5.409 (0.157) | 2.41× |
| `full_screen` | `decodeMap` | 1.938 (0.063) | 3.706 (0.202) | 2.535 (0.125) | 1.46× |
| `full_screen` | `decodeNamed` | 4.594 (0.138) | 6.091 (0.296) | 3.677 (0.235) | 1.66× |

For the large `decodeNamed`, the new version’s median is 20.0% lower than `msgpackr` in this run. For the large `encodeMap`, it remains 2.19 times slower than `msgpackr`. A localized speedup in the named adapter does not mean the entire WASM codec became faster than the ordinary JS codec.

### Separately: returning a view without a copy

| Environment | Query | msgpackr view | WASM view | WASM owned for comparison |
| --- | --- | ---: | ---: | ---: |
| Chromium, primary | `small_order` | 0.772 (0.025) | 2.029 (0.230) | 2.729 (0.288) |
| Chromium, primary | `full_screen` | 1.946 (0.192) | 5.396 (0.191) | 6.046 (1.074) |
| Node, confirmation | `small_order` | 0.691 (0.016) | 1.483 (0.136) | 1.986 (0.084) |
| Node, confirmation | `full_screen` | 1.824 (0.083) | 5.048 (0.908) | 5.409 (0.157) |

For Chromium `full_screen`, the observed WASM median changes from 6.046 µs for owned output to 5.396 µs for borrowed output. This difference is much smaller than the change from the old wrapper to the new one. Independent medians cannot be subtracted and the result labeled an isolated copy cost: the paths have different contracts, and the owned measurement has notable variability. In the Node confirmation run, borrowed encode of the large query has an IQR of approximately 18% of its median.

The view must be consumed synchronously before the next operation on that arena. Queuing it or using it after `await` requires a stable copy or another agreed ownership mechanism. Internal copies in WebSocket or other transports were not measured here; this API does not demonstrate end-to-end zero-copy transfer.

## First Node run and variability

The primary run with the previous settings has not been removed:

| Query | Operation | msgpackr | WASM before | WASM after | Before / after |
| --- | --- | ---: | ---: | ---: | ---: |
| `small_order` | `encodeMap` | 1.306 (0.193) | 5.014 (0.614) | 2.422 (1.263) | 2.07× |
| `small_order` | `decodeMap` | 0.494 (0.006) | 1.496 (0.304) | 0.927 (0.112) | 1.61× |
| `small_order` | `decodeNamed` | 1.169 (0.041) | 2.145 (1.152) | 1.029 (0.020) | 2.08× |
| `full_screen` | `encodeMap` | 2.464 (0.234) | 14.096 (1.016) | 5.502 (4.080) | 2.56× |
| `full_screen` | `decodeMap` | 1.942 (0.066) | 3.721 (0.153) | 2.540 (0.081) | 1.47× |
| `full_screen` | `decodeNamed` | 4.522 (0.339) | 6.368 (0.084) | 3.634 (0.073) | 1.75× |

Variability of the new writer changed as follows:

| Query / Node operation | Primary: median / IQR | Confirmation: median / IQR |
| --- | ---: | ---: |
| `small_order` / `encodeMap` | 2.422 / 52.1% | 1.986 / 4.2% |
| `small_order` / `encodeMapView` | 1.663 / 114.2% | 1.483 / 9.2% |
| `full_screen` / `encodeMap` | 5.502 / 74.1% | 5.409 / 2.9% |
| `full_screen` / `encodeMapView` | 5.206 / 164.6% | 5.048 / 18.0% |

The cause of the initial variability was not isolated. Longer warm-up and rounds produced a smaller IQR for primary encode in the confirmation run; this does not prove a specific JIT or GC cause. Module setup was already excluded from all measurements. The container does not isolate the CPU or fix its frequency; small differences and final ratio digits should not be treated as universal implementation properties. No samples were discarded.

## Environment, settings, and reproducibility

- CPU: AMD EPYC 9V74 80-Core Processor; 9 logical CPUs available, linux x64.
- Node: v24.22.3, V8 13.6.233.17-node.63.
- Chromium: 158.0.8127.0, headless, actual browser through Playwright.
- `msgpackr` 2.1.4; native acceleration enabled in Node, disabled in the browser build.
- Primary run `93406264-28e5-4f24-a135-cac52c934db1`: Node 20:44:24–20:44:35, Chromium 20:44:36–20:44:49 MSK. Node and Chromium ran sequentially.
- Node confirmation `09b36fc5-6e8e-4140-89cc-1e4f0a7c7610`: 20:46:24–20:47:06 MSK.
- Primary: 7 rounds, 60 ms target, 80 ms warm-up per operation. Node confirmation: 9 rounds, 150 ms target, 500 ms warm-up.
- Operation order changes between rounds; `performance.now`, a checksum, and a retained result prevent elimination of all work. Round iterations are calibrated in advance. Actual duration may differ from the target.

`startedAt`/`finishedAt` cover the entire run including preparation and serve to identify it. **Tables contain only elapsed time inside `sample()`.** That function contains no compile, instantiate, or adapter construction. The [sampler source](benchmarks/wasm-fast-browser.mjs) and [suite factory](benchmarks/wasm-fast-core.mjs) expose this boundary for inspection.

## Correctness

Each primary runtime and the Node confirmation retain post-measurement results: 3072 semantic checks, 1280 numeric-tree checks, 384 retained encode outputs, 24 ownership checks, 256 exact-wire checks, and 256 borrowed checks. All three producers/consumers are checked against the common corpus. Another 36 cross-runtime combinations check IR and named AST in both Node/Chromium directions.

Separate wrapper checks: **19308 assertions**, 128 query fixtures, and 18146 rejected truncated prefixes. Checks cover Unicode/BOM, invalid surrogates, every supported length header, memory and depth bounds, cycles, recovery after errors, aliases, and buffer lifetimes. Direct query adapter: **635 assertions**, all eight methods, 40 invalid semantic variants, and 52 duplicate/UTF-8 cases in overwritten values. [Wrapper result](benchmarks/wasm-fast-results/unit-codec.json), [adapter result](benchmarks/wasm-fast-results/unit-adapter.json).

A separate correctness-only Node/Chromium preflight ran before timing. Its [historical records](https://github.com/kalloc/lita/tree/bd2c5565b03dc8a869d92ed0778db9892e8cc4c1/benchmarks/wasm-fast-checks-final) remain available in the initial project revision; temporary preflight directories are now excluded from Git. They are not published timing runs or manifests for current translated sources. SHA-256 hashes of all 18 measured files matched before/after both timing runs. All 16 sources of the earlier WASM benchmark retained their original hashes at that time. The browser bundle contains the same WASM module; the runner checked its hash. Original measured sources remain available in the immutable snapshot linked above.

## Size and memory

| Component | Raw, bytes | gzip-6 | Brotli-5 |
| --- | ---: | ---: | ---: |
| `lita-codec.wasm` | 2867 | 1452 | 1399 |
| `codec.mjs` | 12284 | 3580 | 3384 |
| `codec-fast.mjs` | 10522 | 3533 | 3349 |
| `query-adapter-fast.mjs` | 9942 | 3206 | 3055 |

These are unminified JS sources and the built `.wasm`; gzip/Brotli are applied independently to each file. Both new JS components are self-contained without npm dependencies; the new runtime does not import the previous wrapper. The complete named path needs the core, fast wrapper, direct adapter, and descriptor. Core + fast wrapper is 13389 raw bytes; with the direct adapter, 23331 bytes, excluding the descriptor and application loader. Browser benchmark bundle size, which includes `msgpackr`, is not product size.

Each core instance has **8 MiB of fixed linear memory**; the first 64 KiB is excluded from the arena. Fast encode reserves **1 MiB for 65 536 tokens** inside it; this reserve is configured when creating the instance. It trades a preselected additional address-space region for one pass without tape counting/moving. Decode retains a conservative reserve of up to 16 tape bytes per input byte. Memory did not grow during measurement. JS heap, peak RSS, allocation count, and GC were not measured separately.

Unchanged module hash: `7041cf353fd45ce942f147bc7d01104d75b137dbf0da5d1e911e403a5b3560b4`.

## Implementation boundaries

This is a bounded query prototype: u32, strings, bin, nil, bool, arrays, and maps with positive u32 keys. i64/u64, decimal, extensions, and actual streaming-response payloads are not covered. Maximum depth is 64. The low-level MessagePack parser validates wire structure; strict UTF-8 is checked during materialization. The direct named adapter remains handwritten and descriptor-driven; there is no general code generator here yet.

The contract and semantic checks of the named path agree within the supported profile, including entry order and last-write-wins behavior for duplicate map keys. `msgpackr` is a more general codec, so behavior across all implementations is not identical for arbitrary malformed input. Tests do not turn the experiment into a complete Lita protocol executor.

## Reproduction and files

Dependency installation and details: [WASM_FAST_README.md](benchmarks/WASM_FAST_README.md). After installation, from `lita/benchmarks`:

```bash
node wasm-fast-run.mjs --self-check --output=wasm-fast-checks-local
node wasm-fast-run.mjs --output=wasm-fast-results-local
node wasm-fast-run.mjs --node-only --output=wasm-fast-node-confirmation-local --rounds=9 --target-ms=150 --warmup-ms=500
```

This report is assembled from previously saved historical results, without new measurements:

```bash
python3 wasm-fast-report.py
```

Complete aggregate: [WASM_FAST_BENCHMARK_RESULTS.json](WASM_FAST_BENCHMARK_RESULTS.json). Raw rounds: [primary Node](benchmarks/wasm-fast-results/node.json), [primary Chromium](benchmarks/wasm-fast-results/browser.json), and [Node confirmation](benchmarks/wasm-fast-node-confirmation/node.json). The earlier [JSON text versus binary comparison](QUERY_BENCHMARKS.md) uses a different API boundary and is retained separately.

Primary references: [TextEncoder.encodeInto](https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder/encodeInto), [JavaScript access to WebAssembly memory](https://webassembly.org/getting-started/js-api/#memory). The numbers in this report come from local measurements, not from these references.
