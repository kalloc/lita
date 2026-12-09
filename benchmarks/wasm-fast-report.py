#!/usr/bin/env python3
"""Render the saved WASM boundary experiment. Does not rerun benchmarks."""
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from measured_sources import read_measured_bytes

HERE = Path(__file__).resolve().parent
REPORTS = HERE / 'reports'
PRIMARY = HERE / 'wasm-fast-results'
CONFIRMATION = HERE / 'wasm-fast-node-confirmation'


def load(directory, name):
    return json.loads((directory / name).read_text())


node = load(PRIMARY, 'node.json')
browser = load(PRIMARY, 'browser.json')
confirmation = load(CONFIRMATION, 'node.json')
environment = load(PRIMARY, 'environment.json')
artifacts = load(PRIMARY, 'artifacts.json')
cross = load(PRIMARY, 'cross-runtime.json')
unit_codec = load(PRIMARY, 'unit-codec.json')
unit_adapter = load(PRIMARY, 'unit-adapter.json')
manifests = [load(directory, 'source-sha256.json') for directory in [PRIMARY, CONFIRMATION]]
assert node['runId'] == browser['runId'] == artifacts['runId']
assert confirmation['runId'] != node['runId']
assert all(run['initialization']['excludedFromAllSamples'] for run in [node, browser, confirmation])
assert all(run['initialization']['reusedInstances'] for run in [node, browser, confirmation])
assert all(manifest['unchanged'] for manifest in manifests)
assert manifests[0]['sha256'] == manifests[1]['sha256']
for manifest in manifests:
    for name, digest in manifest['sha256'].items():
        read_measured_bytes(HERE / name, digest)
old_manifest = load(HERE / 'wasm-query-results', 'source-sha256.json')
for name, digest in old_manifest['sha256'].items():
    read_measured_bytes(HERE / name, digest)


def row(run, fixture, operation, codec):
    return next(value for value in run['results'] if (value['fixture'], value['operation'], value['codec']) == (fixture, operation, codec))


def num(value, places=3):
    return f'{value:.{places}f}'


def clock(run, key):
    value = datetime.fromisoformat(run[key].replace('Z', '+00:00'))
    return value.astimezone(timezone(timedelta(hours=3))).strftime('%H:%M:%S')


def ratio(run, fixture, operation, earlier='wasm-old', newer='wasm-fast'):
    return row(run, fixture, operation, earlier)['medianUs'] / row(run, fixture, operation, newer)['medianUs']


def table(run):
    lines = [
        '| Query | Operation | msgpackr | WASM before | WASM after | Before / after |',
        '| --- | --- | ---: | ---: | ---: | ---: |',
    ]
    for fixture in ['small_order', 'full_screen']:
        for operation in ['encodeMap', 'decodeMap', 'decodeNamed']:
            values = [row(run, fixture, operation, codec) for codec in ['msgpackr', 'wasm-old', 'wasm-fast']]
            cells = [f'{num(value["medianUs"])} ({num(value["iqrUs"])})' for value in values]
            lines.append(f'| `{fixture}` | `{operation}` | ' + ' | '.join(cells) + f' | {num(ratio(run, fixture, operation), 2)}× |')
    return '\n'.join(lines)


borrowed_lines = [
    '| Environment | Query | msgpackr view | WASM view | WASM owned for comparison |',
    '| --- | --- | ---: | ---: | ---: |',
]
for name, run in [('Chromium, primary', browser), ('Node, confirmation', confirmation)]:
    for fixture in ['small_order', 'full_screen']:
        values = [row(run, fixture, 'encodeMapView', 'msgpackr'), row(run, fixture, 'encodeMapView', 'wasm-fast'), row(run, fixture, 'encodeMap', 'wasm-fast')]
        borrowed_lines.append(f'| {name} | `{fixture}` | ' + ' | '.join(f'{num(value["medianUs"])} ({num(value["iqrUs"])})' for value in values) + ' |')

noisy_lines = ['| Query / Node operation | Primary: median / IQR | Confirmation: median / IQR |', '| --- | ---: | ---: |']
for fixture in ['small_order', 'full_screen']:
    for operation in ['encodeMap', 'encodeMapView']:
        first = row(node, fixture, operation, 'wasm-fast')
        second = row(confirmation, fixture, operation, 'wasm-fast')
        noisy_lines.append(f'| `{fixture}` / `{operation}` | {num(first["medianUs"])} / {num(first["iqrUs"] / first["medianUs"] * 100, 1)}% | {num(second["medianUs"])} / {num(second["iqrUs"] / second["medianUs"] * 100, 1)}% |')

sizes = {item['kind']: item for item in artifacts['artifacts']}
size_lines = ['| Component | Raw, bytes | gzip-6 | Brotli-5 |', '| --- | ---: | ---: | ---: |']
for kind in ['wasm-module', 'old-js-wrapper-source', 'fast-js-wrapper-source', 'direct-named-adapter-source']:
    value = sizes[kind]
    size_lines.append(f'| `{Path(value["file"]).name}` | {value["rawBytes"]} | {value["gzipBytes"]} | {value["brotliBytes"]} |')

aggregate = {
    'profile': 'lita/wasm-boundary-experiment/1',
    'primaryRunId': node['runId'],
    'confirmationRunId': confirmation['runId'],
    'reportingPolicy': 'Chromium primary and Node confirmation highlighted; full primary Node data retained. No samples discarded or timings merged.',
    'primary': {'node': node, 'browser': browser, 'crossRuntime': cross},
    'nodeConfirmation': confirmation,
    'artifacts': artifacts,
    'correctnessOnly': {'codec': unit_codec, 'adapter': unit_adapter},
    'sourceManifests': manifests,
    'frozenBaselineSourcesVerified': len(old_manifest['sha256']),
}
REPORTS.mkdir(parents=True, exist_ok=True)
(REPORTS / 'WASM_FAST_BENCHMARK_RESULTS.json').write_text(json.dumps(aggregate, ensure_ascii=False, indent=2) + '\n')

report = f'''# Lita: optimizing the JavaScript / WASM boundary

**Measured on 2026-12-09. WASM compilation and instantiation are excluded from every time in the tables.** Each timed loop uses codecs that have already been created, after a separate warm-up.

The direct writer accelerated construction of the large query relative to the previous WASM wrapper by **{num(ratio(browser, 'full_screen', 'encodeMap'), 2)} times in Chromium** and **{num(ratio(confirmation, 'full_screen', 'encodeMap'), 2)} times in the Node confirmation run**. The new bytes → final named AST path improved by **{num(ratio(browser, 'full_screen', 'decodeNamed'), 2)}** and **{num(ratio(confirmation, 'full_screen', 'decodeNamed'), 2)} times**, respectively. `msgpackr` still encodes these queries faster. For the final named AST, the new version had a lower median in Node, while the Chromium result was close to `msgpackr` given the variability.

The binary core and wire format **did not change**. Average `small_order` size is 90.84375 bytes and `full_screen` is 192.6875 bytes. The optimization targets in-memory data processing, not the number of transmitted bytes.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](../measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## What was implemented

New files are separate from the sources of the first run:

- [codec-fast.mjs](../../wasm/codec-fast.mjs): a single traversal of the numeric tree writes tape directly into WASM memory. `TextEncoder.encodeInto` writes UTF-8 into the same arena; temporary JS tape arrays, separate UTF-8 buffers, and subsequent joining/copying of these structures are eliminated. The exact MessagePack output size is calculated during this traversal.
- [query-adapter-fast.mjs](../../wasm/query-adapter-fast.mjs): materializes the final named AST directly from resident tape. There is no intermediate numeric `Map`; semantic validation is combined with result construction. ID tables are built once from the descriptor.
- `encodeMap` returns an owned, stable `Uint8Array`; the final copy remains inside its timing. `encodeMapView` separately returns a temporary view without that copy.
- `withParsedTape` gives borrowed views to a synchronous consumer; the final named result does not reference them. Re-entry into the same codec is prohibited.

The old `decodeMap` already read tape directly from WASM memory; it did not copy the full tape out of WASM. Its speedup therefore comes from simpler wrapper and state management, not from eliminating such a copy. Input wire bytes are still copied into linear memory. Each primary query calls the core `encode` or `parse` function once, as before. The isolated cost of a single JS/WASM transition was not measured here.

For `decodeNamed`, the gain includes eliminating the intermediate `Map` tree, fingerprint copy, repeated traversal, and some duplicate checks. The entire gain cannot be attributed to `memcpy`. The full API contract and limitations are documented in [FAST_README.md](../../wasm/FAST_README.md).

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

{table(browser)}

For the large query, the new `decodeNamed` takes {num(row(browser, 'full_screen', 'decodeNamed', 'wasm-fast')['medianUs'])} µs versus {num(row(browser, 'full_screen', 'decodeNamed', 'msgpackr')['medianUs'])} µs for `msgpackr`. The roughly 4% difference is small relative to the IQR; this experiment does not establish a stable browser advantage over `msgpackr`. For `encodeMap`, the new WASM version is still approximately {num(ratio(browser, 'full_screen', 'encodeMap', 'wasm-fast', 'msgpackr'), 2)} times slower than `msgpackr`.

### Node: confirmation run, 9 rounds

After high variability in the new writer’s first Node run, **one** confirmation run used the same sources: 500 ms warm-up instead of 80 ms, 150 ms target rounds instead of 60 ms, and 9 rounds instead of 7. All nine values are retained. This run supplies the main Node table to check stability, not to select the minimum time. Primary operations from the first run appear below, and the complete data is retained in JSON.

{table(confirmation)}

For the large `decodeNamed`, the new version’s median is {num((1 - row(confirmation, 'full_screen', 'decodeNamed', 'wasm-fast')['medianUs'] / row(confirmation, 'full_screen', 'decodeNamed', 'msgpackr')['medianUs']) * 100, 1)}% lower than `msgpackr` in this run. For the large `encodeMap`, it remains {num(ratio(confirmation, 'full_screen', 'encodeMap', 'wasm-fast', 'msgpackr'), 2)} times slower than `msgpackr`. A localized speedup in the named adapter does not mean the entire WASM codec became faster than the ordinary JS codec.

### Separately: returning a view without a copy

{chr(10).join(borrowed_lines)}

For Chromium `full_screen`, the observed WASM median changes from {num(row(browser, 'full_screen', 'encodeMap', 'wasm-fast')['medianUs'])} µs for owned output to {num(row(browser, 'full_screen', 'encodeMapView', 'wasm-fast')['medianUs'])} µs for borrowed output. This difference is much smaller than the change from the old wrapper to the new one. Independent medians cannot be subtracted and the result labeled an isolated copy cost: the paths have different contracts, and the owned measurement has notable variability. In the Node confirmation run, borrowed encode of the large query has an IQR of approximately 18% of its median.

The view must be consumed synchronously before the next operation on that arena. Queuing it or using it after `await` requires a stable copy or another agreed ownership mechanism. Internal copies in WebSocket or other transports were not measured here; this API does not demonstrate end-to-end zero-copy transfer.

## First Node run and variability

The primary run with the previous settings has not been removed:

{table(node)}

Variability of the new writer changed as follows:

{chr(10).join(noisy_lines)}

The cause of the initial variability was not isolated. Longer warm-up and rounds produced a smaller IQR for primary encode in the confirmation run; this does not prove a specific JIT or GC cause. Module setup was already excluded from all measurements. The container does not isolate the CPU or fix its frequency; small differences and final ratio digits should not be treated as universal implementation properties. No samples were discarded.

## Environment, settings, and reproducibility

- CPU: {environment['cpu']}; {environment['availableParallelism']} logical CPUs available, {environment['platform']} {environment['arch']}.
- Node: {environment['node']}, V8 {environment['v8']}.
- Chromium: {browser['environment']['browserVersion']}, headless, actual browser through Playwright.
- `msgpackr` {environment['packages']['msgpackr']}; native acceleration enabled in Node, disabled in the browser build.
- Primary run `{node['runId']}`: Node {clock(node, 'startedAt')}–{clock(node, 'finishedAt')}, Chromium {clock(browser, 'startedAt')}–{clock(browser, 'finishedAt')} MSK. Node and Chromium ran sequentially.
- Node confirmation `{confirmation['runId']}`: {clock(confirmation, 'startedAt')}–{clock(confirmation, 'finishedAt')} MSK.
- Primary: 7 rounds, 60 ms target, 80 ms warm-up per operation. Node confirmation: 9 rounds, 150 ms target, 500 ms warm-up.
- Operation order changes between rounds; `performance.now`, a checksum, and a retained result prevent elimination of all work. Round iterations are calibrated in advance. Actual duration may differ from the target.

`startedAt`/`finishedAt` cover the entire run including preparation and serve to identify it. **Tables contain only elapsed time inside `sample()`.** That function contains no compile, instantiate, or adapter construction. The [sampler source](../wasm-fast-browser.mjs) and [suite factory](../wasm-fast-core.mjs) expose this boundary for inspection.

## Correctness

Each primary runtime and the Node confirmation retain post-measurement results: {node['correctness']['semanticChecks']} semantic checks, {node['correctness']['numericTrees']} numeric-tree checks, {node['correctness']['retainedOutputs']} retained encode outputs, {node['correctness']['ownershipChecks']} ownership checks, {node['correctness']['identicalWires']} exact-wire checks, and {node['correctness']['borrowedChecks']} borrowed checks. All three producers/consumers are checked against the common corpus. Another 36 cross-runtime combinations check IR and named AST in both Node/Chromium directions.

Separate wrapper checks: **{unit_codec['assertions']} assertions**, {unit_codec['fixturesChecked']} query fixtures, and {unit_codec['truncatedPrefixes']} rejected truncated prefixes. Checks cover Unicode/BOM, invalid surrogates, every supported length header, memory and depth bounds, cycles, recovery after errors, aliases, and buffer lifetimes. Direct query adapter: **{unit_adapter['assertions']} assertions**, all eight methods, {unit_adapter['mutationCases']} invalid semantic variants, and {unit_adapter['duplicateCases']} duplicate/UTF-8 cases in overwritten values. [Wrapper result](../wasm-fast-results/unit-codec.json), [adapter result](../wasm-fast-results/unit-adapter.json).

A separate correctness-only Node/Chromium preflight ran before timing. Its [historical records](https://github.com/kalloc/lita/tree/bd2c5565b03dc8a869d92ed0778db9892e8cc4c1/benchmarks/wasm-fast-checks-final) remain available in the initial project revision; temporary preflight directories are now excluded from Git. They are not published timing runs or manifests for current translated sources. SHA-256 hashes of all 18 measured files matched before/after both timing runs. All 16 sources of the earlier WASM benchmark retained their original hashes at that time. The browser bundle contains the same WASM module; the runner checked its hash. Original measured sources remain available in the immutable snapshot linked above.

## Size and memory

{chr(10).join(size_lines)}

These are unminified JS sources and the built `.wasm`; gzip/Brotli are applied independently to each file. Both new JS components are self-contained without npm dependencies; the new runtime does not import the previous wrapper. The complete named path needs the core, fast wrapper, direct adapter, and descriptor. Core + fast wrapper is {sizes['wasm-module']['rawBytes'] + sizes['fast-js-wrapper-source']['rawBytes']} raw bytes; with the direct adapter, {sizes['wasm-module']['rawBytes'] + sizes['fast-js-wrapper-source']['rawBytes'] + sizes['direct-named-adapter-source']['rawBytes']} bytes, excluding the descriptor and application loader. Browser benchmark bundle size, which includes `msgpackr`, is not product size.

Each core instance has **8 MiB of fixed linear memory**; the first 64 KiB is excluded from the arena. Fast encode reserves **1 MiB for 65 536 tokens** inside it; this reserve is configured when creating the instance. It trades a preselected additional address-space region for one pass without tape counting/moving. Decode retains a conservative reserve of up to 16 tape bytes per input byte. Memory did not grow during measurement. JS heap, peak RSS, allocation count, and GC were not measured separately.

Unchanged module hash: `{sizes['wasm-module']['sha256']}`.

## Implementation boundaries

This is a bounded query prototype: u32, strings, bin, nil, bool, arrays, and maps with positive u32 keys. i64/u64, decimal, extensions, and actual streaming-response payloads are not covered. Maximum depth is 64. The low-level MessagePack parser validates wire structure; strict UTF-8 is checked during materialization. The direct named adapter remains handwritten and descriptor-driven; there is no general code generator here yet.

The contract and semantic checks of the named path agree within the supported profile, including entry order and last-write-wins behavior for duplicate map keys. `msgpackr` is a more general codec, so behavior across all implementations is not identical for arbitrary malformed input. Tests do not turn the experiment into a complete Lita protocol executor.

## Reproduction and files

Dependency installation and details: [WASM_FAST_README.md](../WASM_FAST_README.md). After installation, from `lita/benchmarks`:

```bash
node wasm-fast-run.mjs --self-check --output=wasm-fast-checks-local
node wasm-fast-run.mjs --output=wasm-fast-results-local
node wasm-fast-run.mjs --node-only --output=wasm-fast-node-confirmation-local --rounds=9 --target-ms=150 --warmup-ms=500
```

This report is assembled from previously saved historical results, without new measurements:

```bash
python3 wasm-fast-report.py
```

Complete aggregate: [WASM_FAST_BENCHMARK_RESULTS.json](WASM_FAST_BENCHMARK_RESULTS.json). Raw rounds: [primary Node](../wasm-fast-results/node.json), [primary Chromium](../wasm-fast-results/browser.json), and [Node confirmation](../wasm-fast-node-confirmation/node.json). The earlier [JSON text versus binary comparison](QUERY_BENCHMARKS.md) uses a different API boundary and is retained separately.

Primary references: [TextEncoder.encodeInto](https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder/encodeInto), [JavaScript access to WebAssembly memory](https://webassembly.org/getting-started/js-api/#memory). The numbers in this report come from local measurements, not from these references.
'''
(REPORTS / 'WASM_FAST_BENCHMARKS.md').write_text(report)
print(json.dumps({'report': str(REPORTS / 'WASM_FAST_BENCHMARKS.md'), 'results': str(REPORTS / 'WASM_FAST_BENCHMARK_RESULTS.json'), 'primaryRunId': node['runId'], 'confirmationRunId': confirmation['runId']}, ensure_ascii=False))
