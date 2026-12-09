#!/usr/bin/env python3
"""Build the WASM report from existing measurements; no benchmark or compression."""

import hashlib
import json
from datetime import datetime
from pathlib import Path
from measured_sources import read_measured_bytes
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
PROJECT = ROOT.parent
RESULTS = ROOT / "wasm-query-results"
NAMES = ["node.json", "browser.json", "artifacts.json", "cross-runtime.json", "environment.json", "settings.json", "source-sha256.json", "browser-build-sha256.json"]
raw_bytes = {name: (RESULTS / name).read_bytes() for name in NAMES}
raw = {name: json.loads(value) for name, value in raw_bytes.items()}
run_id = raw["node.json"]["runId"]
for name, value in raw.items():
    if value.get("runId") != run_id:
        raise ValueError(f"Mixed measurement run: {name}")
manifest = raw["source-sha256.json"]
if not manifest["unchanged"] or manifest["sha256"] != manifest["sha256After"]:
    raise ValueError("Measured source files changed during the run")
current = {name: hashlib.sha256(read_measured_bytes(ROOT / name, digest)).hexdigest() for name, digest in manifest["sha256"].items()}
if current != manifest["sha256"]:
    raise ValueError("Measured source files no longer match their manifest")
browser_hashes = {name: hashlib.sha256(read_measured_bytes(ROOT / "wasm-query-dist" / name, digest)).hexdigest() for name, digest in raw["browser-build-sha256.json"]["sha256"].items()}
if browser_hashes != raw["browser-build-sha256.json"]["sha256"]:
    raise ValueError("Browser build no longer matches its measurement manifest")
# Keep the recorded source-path keys in the aggregate, but read immutable
# measurement receipts instead of requiring a local build or test run.
supplementary_paths = {
    "wasm/dist/build-info.json": RESULTS / "build-info.json",
    "wasm/dist/self-test.json": RESULTS / "self-test.json",
}
supplementary_bytes = {name: path.read_bytes() for name, path in supplementary_paths.items()}
supplementary = {name: json.loads(value) for name, value in supplementary_bytes.items()}
module_hash = raw["node.json"]["module"]["sha256"]
if raw["browser.json"]["module"]["sha256"] != module_hash:
    raise ValueError("Different modules were used in Node and Chromium")
for name, value in supplementary.items():
    if value["moduleSha256"] != module_hash:
        raise ValueError(f"Supplementary evidence belongs to another module: {name}")

fixtures = ["small_order", "full_screen"]
primary = ["encodeMap", "decodeMap", "decodeNamed"]
diagnostic = ["parseToTapeOwned", "encodeTapeOwned", "parseResidentBatch", "buildResidentBatch", "stageWireBatch", "stageTapeBatch", "copyTapeBatch", "copyWireBatch"]
rows = {
    runtime: {(row["fixture"], row["codec"], row["operation"]): row for row in raw[runtime + ".json"]["results"]}
    for runtime in ["node", "browser"]
}
artifacts = {value["kind"]: value for value in raw["artifacts.json"]["artifacts"]}

def number(value, places=6):
    return f"{value:.{places}f}".rstrip("0").rstrip(".")

def fixed(value, places=3):
    return f"{value:.{places}f}"

def metric(row):
    return f"{number(row['medianUs'])} [{number(row['iqrUs'])}]"

def ratio(runtime, fixture, operation):
    return rows[runtime][fixture, "wasm", operation]["medianUs"] / rows[runtime][fixture, "msgpackr", operation]["medianUs"]

def primary_table(runtime):
    lines = [
        "| Query | Operation | msgpackr, median [IQR], µs | WASM + JS, median [IQR], µs | WASM / msgpackr time |",
        "|---|---|---:|---:|---:|",
    ]
    for fixture in fixtures:
        for operation in primary:
            lines.append(f"| `{fixture}` | `{operation}` | {metric(rows[runtime][fixture, 'msgpackr', operation])} | {metric(rows[runtime][fixture, 'wasm', operation])} | {fixed(ratio(runtime, fixture, operation))} |")
    return "\n".join(lines)

def diagnostic_table():
    lines = [
        "| Query | Operation | Queries per call | Node, median [IQR], µs/query | Chromium, median [IQR], µs/query |",
        "|---|---|---:|---:|---:|",
    ]
    for fixture in fixtures:
        for operation in diagnostic:
            left = rows["node"][fixture, "wasm", operation]
            right = rows["browser"][fixture, "wasm", operation]
            lines.append(f"| `{fixture}` | `{operation}` | {left['queriesPerCall']} | {metric(left)} | {metric(right)} |")
    return "\n".join(lines)

noise = []
for runtime in rows:
    for row in raw[runtime + ".json"]["results"]:
        relative = row["iqrUs"] / row["medianUs"]
        if relative >= 0.3:
            noise.append({"runtime": runtime, "fixture": row["fixture"], "codec": row["codec"], "operation": row["operation"],
                "medianUs": row["medianUs"], "iqrUs": row["iqrUs"], "iqrPercentOfMedian": relative * 100,
                "minSampleUs": min(row["samplesUs"]), "maxSampleUs": max(row["samplesUs"])})
noise_lines = ["| Runtime | Query / codec / operation | IQR / median | Min–max of seven samples, µs/query |", "|---|---|---:|---:|"]
for row in noise:
    noise_lines.append(f"| {row['runtime']} | `{row['fixture']}` / `{row['codec']}` / `{row['operation']}` | {fixed(row['iqrPercentOfMedian'], 2)}% | {number(row['minSampleUs'])}–{number(row['maxSampleUs'])} |")
noise_table = "\n".join(noise_lines)

primary_comparisons = [{"runtime": runtime, "fixture": fixture, "operation": operation,
    "msgpackrMedianUs": rows[runtime][fixture, "msgpackr", operation]["medianUs"],
    "wasmMedianUs": rows[runtime][fixture, "wasm", operation]["medianUs"],
    "wasmTimeOverMsgpackrTime": ratio(runtime, fixture, operation)}
    for runtime in rows for fixture in fixtures for operation in primary]
download_sum = {key: sum(artifacts[kind][key] for kind in ["wasm-module", "js-wrapper-source"]) for key in ["rawBytes", "gzipBytes", "brotliBytes"]}
aggregate = {
    "title": "Lita: owned MessagePack paths in msgpackr and WebAssembly",
    "runId": run_id,
    "assembledFromExistingMeasurements": True,
    "measuredSourcesVerifiedAtAssembly": current,
    "browserBuildVerifiedAtAssembly": browser_hashes,
    "rawResultFileSHA256": {name: hashlib.sha256(value).hexdigest() for name, value in raw_bytes.items()},
    "rawResults": raw,
    "supplementaryResultFileSHA256": {name: hashlib.sha256(value).hexdigest() for name, value in supplementary_bytes.items()},
    "supplementaryResults": supplementary,
    # This digest identifies the test source used by the recorded experiment.
    "unitTestSourceSHA256": hashlib.sha256(read_measured_bytes(PROJECT / "wasm/test.mjs", "87d267b6fae626621641939a13477fa717bb4c10e69fdec4da02aaef1c83c0a7")).hexdigest(),
    "derived": {
        "primaryComparisons": primary_comparisons,
        "rowsWithIQRAtLeastThirtyPercentOfMedian": noise,
        "moduleAndWrapperSeparateFilesSum": download_sum,
        "downloadSumScope": "Sum of the two independently compressed runtime files; no new compression or timing",
    },
}
(PROJECT / "WASM_BENCHMARK_RESULTS.json").write_text(json.dumps(aggregate, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def moscow(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(ZoneInfo("Europe/Moscow")).strftime("%H:%M:%S.%f")[:-3]

artifact_lines = []
for kind, label in [("wasm-module", "`lita-codec.wasm` — executable core ([build locally](wasm/README.md#build-and-checks))"), ("js-wrapper-source", "[codec.mjs](wasm/codec.mjs) — JS wrapper, unminified source file"), ("wasm-core-source", "[core.ts](wasm/core.ts) — compiler input, not a runtime dependency")]:
    value = artifacts[kind]
    artifact_lines.append(f"| {label} | {value['rawBytes']} | {value['gzipBytes']} | {value['brotliBytes']} |")
artifact_table = "\n".join(artifact_lines)
def measured_file_link(name):
    if name == "../wasm/dist/build-info.json":
        return f"[{name}](benchmarks/wasm-query-results/build-info.json)"
    if "/dist/" in name:
        return f"`{name}` ([measured snapshot](benchmarks/measured-source-snapshot.zip))"
    return f"[{name}](benchmarks/{name})"


hash_table = "\n".join(f"| {measured_file_link(name)} | `{digest}` |" for name, digest in manifest["sha256"].items())
report = f"""# Lita: WebAssembly codec versus msgpackr

**The implemented WASM codec works in Node and actual Chromium, but the current WASM + JavaScript combination had higher median times than msgpackr for every primary operation on both datasets.** For the complete query in the browser, encoding took **14.441288 versus 2.690972 µs** — **{fixed(ratio('browser', 'full_screen', 'encodeMap'))}×** the msgpackr time; decoding into a numeric Map took **4.016204 versus 1.624645 µs**, or **{fixed(ratio('browser', 'full_screen', 'decodeMap'))}×**.

The core is small: **2867 B**, **1452 B with gzip 6**, and **1399 B with Brotli 5**. Working with JavaScript objects requires a separate wrapper. A smaller module and faster internal operations do not remove the cost of building an intermediate tree, copying, and materializing JS objects. The measurements do not justify universally replacing msgpackr with this prototype.

Run dated **9 December 2026**, ID `{run_id}`. These historical tables were assembled from the single saved complete run, without new timings or recompression. All raw rounds and metadata are included in [WASM_BENCHMARK_RESULTS.json](WASM_BENCHMARK_RESULTS.json).

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Implementation and compared format

The [core.ts](wasm/core.ts) core is compiled with AssemblyScript **0.28.21** into a module with no imports: `WebAssembly.Module.imports(module) = []`. It parses and builds the limited subset of **the same MessagePack format** needed by the measured Lita numeric query trees. Both implementations use one wire format. Across all **128 variants**, WASM encode bytes matched msgpackr exactly.

JS and WASM exchange a *tape*: a sequence of **16-byte** tokens (`kind`, `value`, payload offset, subtree end). The JS wrapper [codec.mjs](wasm/codec.mjs) converts Maps to tape and back. Results from the public `encodeMap`, `decodeMap`, `parseToTape`, and `encodeTape` methods own their data and survive the next call. Low-level resident handles remain valid until the next staging call on the same instance; repeated run/copy operations on a valid handle are allowed.

The previous query experiment’s fixtures were used unchanged: `small_order` and `full_screen`, each with 64 request-ID and argument variants. Both implementations have the same average wire size: **90.84375 B** and **192.6875 B**. Their internal tapes contain **34 and 129 tokens**, respectively, or **544 and 2064 B** excluding source bytes and arena reserve. This tape is not sent over the network.

## Download size and memory

| Artifact | Uncompressed, B | gzip 6, B | Brotli 5, B |
|---|---:|---:|---:|
{artifact_table}

The sum of the two runtime files, `.wasm` and `codec.mjs`, is **{download_sum['rawBytes']} B** uncompressed, **{download_sum['gzipBytes']} B** as two independently gzipped files, and **{download_sum['brotliBytes']} B** as two independently Brotli-compressed files. This is the arithmetic sum of measured sizes; combining and minifying them was not measured. The JS wrapper has no third-party runtime dependencies. The compiler is a build dependency. The benchmark UI, msgpackr, and shared browser bundle are excluded from the product WASM codec size. Sizes and compression levels come from [artifacts.json](benchmarks/wasm-query-results/artifacts.json).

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

{primary_table('node')}

For the complete query, WASM encode takes **{fixed(ratio('node', 'full_screen', 'encodeMap'))}×** the msgpackr time, decodeMap **{fixed(ratio('node', 'full_screen', 'decodeMap'))}×**, and decodeNamed **{fixed(ratio('node', 'full_screen', 'decodeNamed'))}×**.

### Actual Chromium 158.0.8127.0

{primary_table('browser')}

For the complete query in the browser, the corresponding ratios are **{fixed(ratio('browser', 'full_screen', 'encodeMap'))}×**, **{fixed(ratio('browser', 'full_screen', 'decodeMap'))}×**, and **{fixed(ratio('browser', 'full_screen', 'decodeNamed'))}×**. Here, msgpackr runs without native acceleration; in Node it is enabled. WASM did not win the primary paths in the browser configuration either.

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

{diagnostic_table()}

For the complete query, resident parse took **0.697666 µs/query in Node** and **0.690219 in Chromium**; resident build took **0.827424** and **0.73628**. This is the cost of batched work on data already located in linear memory. The primary API additionally creates/reads tape, copies bytes, and materializes JS objects; its corresponding numbers appear in the primary tables.

Individual diagnostic medians cannot be added or subtracted to produce an exact decomposition of primary latency: measurements have different boundaries, transition counts, and allocation behavior. Generating an adapter that writes tape directly or operates on resident data remains an architectural hypothesis. No such adapter was built or measured in this experiment.

## Variability and retained samples

Measurements show substantial variability in some operations. The table contains every row whose IQR is at least 30% of its median:

{noise_table}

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

Node was measured at **{moscow(raw['node.json']['startedAt'])}–{moscow(raw['node.json']['finishedAt'])} MSK**, followed by Chromium at **{moscow(raw['browser.json']['startedAt'])}–{moscow(raw['browser.json']['finishedAt'])} MSK**, on 9 December 2026 (UTC+3). Each fixture/codec/operation receives at least 80 ms of warm-up/calibration, a 60 ms target per batch, and 7 rounds; operation and implementation order rotates. Iteration count is fixed after calibration; batch rows account for 64 queries per call. The timer is `performance.now`, with quantile interpolation `(n−1)×p`; checksum calculation reads an O(1) result header/size.

Environment: Linux x64, AMD EPYC 9V74, 9 available logical CPUs; Node **24.22.3**, V8 **13.6.233.17-node.63**; headless Chromium **158.0.8127.0**. Dependencies: `msgpackr 2.1.4`, `playwright 1.65.2`, `esbuild 0.28.2`, Chromium package `158.0.1`, and compiler `assemblyscript 0.28.21`. Browser user-agent, launch arguments, and `crossOriginIsolated: false` are stored in the results.

WASM compilation/instantiation, contract loading, name-to-ID conversion, DSL parsing, model validation, resolvers/databases, networking, WebSocket framing, and compression are excluded from CPU timing. Response streams and actual subscriptions are not executed here. There are no separate measurements of startup latency, JS heap/RSS, concurrent servers, or mobile browsers.

Sources and WASM were checked by SHA256 before and after the run; all **16 values matched**. The original report build checked the files and four browser-build artifacts again. No new measurements were run. After the English-only language update, original measured sources are available in the immutable snapshot linked above. Measured module SHA256: `{module_hash}`. Full manifests: [source-sha256.json](benchmarks/wasm-query-results/source-sha256.json) and [browser-build-sha256.json](benchmarks/wasm-query-results/browser-build-sha256.json).

| Measured file | SHA256 |
|---|---|
{hash_table}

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
"""
(PROJECT / "WASM_BENCHMARKS.md").write_text(report, encoding="utf-8")
print(json.dumps({"runId": run_id, "measuredSourcesVerified": len(current), "browserBuildFilesVerified": len(browser_hashes),
    "benchmarkExecuted": False, "rawResultFiles": len(raw), "supplementaryResults": len(supplementary),
    "outputs": [str(PROJECT / "WASM_BENCHMARKS.md"), str(PROJECT / "WASM_BENCHMARK_RESULTS.json")]}, ensure_ascii=False, indent=2))
