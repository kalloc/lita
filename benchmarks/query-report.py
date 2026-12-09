#!/usr/bin/env python3
"""Assemble the query report from saved results; never execute benchmarks."""

import base64
import hashlib
import json
from pathlib import Path
from measured_sources import read_measured_bytes

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / "query-results"
PROJECT = ROOT.parent
NAMES = ["node.json", "browser.json", "sizes.json", "cross-runtime.json", "environment.json", "settings.json", "source-sha256.json"]
raw_bytes = {name: (RESULTS / name).read_bytes() for name in NAMES}
data = {name: json.loads(value) for name, value in raw_bytes.items()}
run_id = data["node.json"]["runId"]
for name, value in data.items():
    if "runId" in value and value["runId"] != run_id:
        raise ValueError(f"Mixed measurement runs: {name}")
manifest = data["source-sha256.json"]
if not manifest["unchanged"] or manifest["sha256"] != manifest["sha256After"]:
    raise ValueError("Measured source files changed during the run")
current_hashes = {name: hashlib.sha256(read_measured_bytes(ROOT / name, digest)).hexdigest() for name, digest in manifest["sha256"].items()}
if current_hashes != manifest["sha256"]:
    raise ValueError("Current measured sources differ from the measurement manifest")

sizes = {(row["fixture"], row["codec"]): row for row in data["sizes.json"]["results"]}
cpu = {
    runtime: {(row["fixture"], row["codec"], row["operation"]): row for row in data[runtime + ".json"]["results"]}
    for runtime in ["node", "browser"]
}
fixtures = ["small_order", "full_screen"]
operations = ["encodeWire", "encodeEndToEnd", "decodeWire", "decodeEndToEnd", "decodeExecutionIR"]

def number(value, places=6):
    return f"{value:.{places}f}".rstrip("0").rstrip(".")

def fixed(value, places=3):
    return f"{value:.{places}f}"

def saving(fixture, baseline, field="rawBytes"):
    left = sizes[(fixture, baseline)][field]["mean"]
    right = sizes[(fixture, "msgpack")][field]["mean"]
    return (1 - right / left) * 100

def size_table(baseline, label):
    lines = [
        "| Query | Representation | Uncompressed, B | gzip 6, B | Brotli 5, B |",
        "|---|---|---:|---:|---:|",
    ]
    for fixture in fixtures:
        for codec, title in [(baseline, label), ("msgpack", "Numeric binary AST")]:
            row = sizes[(fixture, codec)]
            cells = [f"{number(row[key]['first'])} / {number(row[key]['mean'])}" for key in ["rawBytes", "gzipBytes", "brotliBytes"]]
            lines.append(f"| `{fixture}` | {title} | " + " | ".join(cells) + " |")
    return "\n".join(lines)

def cpu_table(runtime):
    lines = [
        "| Query | Operation | JSON text, median [IQR], µs | Binary AST, median [IQR], µs | Binary / JSON time |",
        "|---|---|---:|---:|---:|",
    ]
    for fixture in fixtures:
        for operation in operations:
            left = cpu[runtime][fixture, "json", operation]
            right = cpu[runtime][fixture, "msgpack", operation]
            auxiliary = " †" if operation == "decodeExecutionIR" else ""
            lines.append(f"| `{fixture}` | `{operation}`{auxiliary} | {number(left['medianUs'])} [{number(left['iqrUs'])}] | {number(right['medianUs'])} [{number(right['iqrUs'])}] | {fixed(right['medianUs'] / left['medianUs'])} |")
    return "\n".join(lines)

size_comparisons = []
for fixture in fixtures:
    for baseline in ["json-source-reference", "json"]:
        size_comparisons.append({"fixture": fixture, "baseline": baseline,
            "binaryReductionPercentFromMeanBytes": {key: saving(fixture, baseline, key) for key in ["rawBytes", "gzipBytes", "brotliBytes"]}})
cpu_comparisons = []
for runtime in cpu:
    for fixture in fixtures:
        for operation in operations:
            left = cpu[runtime][fixture, "json", operation]["medianUs"]
            right = cpu[runtime][fixture, "msgpack", operation]["medianUs"]
            cpu_comparisons.append({"runtime": runtime, "fixture": fixture, "operation": operation,
                "jsonMedianUs": left, "binaryMedianUs": right, "binaryTimeOverJSONTime": right / left})

examples = {}
for example in data["sizes.json"]["examples"]:
    for name in example["files"].values():
        content = (RESULTS / name).read_bytes()
        binary = name.endswith(".bin")
        examples[name] = {
            "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest(),
            "contentEncoding": "base64" if binary else "utf8",
            "content": base64.b64encode(content).decode("ascii") if binary else content.decode("utf8"),
        }

aggregate = {
    "title": "Lita: JSON text versus numeric binary query AST",
    "runId": run_id,
    "assembledFromExistingMeasurements": True,
    "measuredSourcesVerifiedAtAssembly": current_hashes,
    "rawResultFileSHA256": {name: hashlib.sha256(value).hexdigest() for name, value in raw_bytes.items()},
    "rawResults": data,
    "derived": {"sizeComparisons": size_comparisons, "cpuComparisons": cpu_comparisons},
    "exampleArtifacts": examples,
}
(PROJECT / "QUERY_BENCHMARK_RESULTS.json").write_text(json.dumps(aggregate, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

hash_rows = "\n".join(f"| [{name}](benchmarks/{name}) | `{digest}` |" for name, digest in manifest["sha256"].items())
gain_rows = "\n".join(
    f"| `{fixture}` | {'Historical JSON + DSL' if baseline == 'json-source-reference' else 'Named JSON AST'} | " +
    " | ".join(f"{fixed(saving(fixture, baseline, key), 2)}%" for key in ["rawBytes", "gzipBytes", "brotliBytes"]) + " |"
    for fixture in fixtures for baseline in ["json-source-reference", "json"]
)
report = f"""# Lita: JSON text and a fully binary query

**Source provenance after the English-only update:** published hashes identify the original files preserved in [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Current presentation text may differ. The report builder verifies the original bytes against the recorded hashes. Raw measurements and timing values are unchanged; no performance measurements were rerun for this translation.

The measured complete `full_screen` query shrank from **567.6875 to 192.6875 bytes on average: −{fixed(saving('full_screen', 'json-source-reference'), 5)}%** compared with the previous JSON containing DSL text. For the first variant, this is **566 → 191 B**. Methods, arguments, and recursive field selection are now encoded in binary: there is no DSL string inside MessagePack.

When comparing two representations of **the same named AST**, the result is **850.6875 → 192.6875 B: −{fixed(saving('full_screen', 'json'), 5)}%**. CPU measurements refer to this pair. A smaller size does not necessarily mean less time: in Chromium, full binary AST encoding took 4.671796 µs versus 1.252083 µs for JSON text; full decoding to a named AST took 3.376832 versus 2.840909 µs.

Run date: **December 9, 2026**, identifier `{run_id}`. The report was assembled from saved results; no additional measurements were performed while preparing it. All raw samples, parameters, checks, hashes, and exact examples are combined in [QUERY_BENCHMARK_RESULTS.json](QUERY_BENCHMARK_RESULTS.json).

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

{size_table('json-source-reference', 'Historical JSON + DSL')}

For the complete query, average savings after compression are **43.71% for gzip** and **43.15% for Brotli**. This compares the sizes of the previous textual input and the new compiled representation; it excludes the cost of DSL conversion.

### Named JSON AST → numeric binary AST

{size_table('json', 'Named JSON AST')}

Average binary savings relative to the corresponding text baseline:

| Query | Baseline | Uncompressed | gzip 6 | Brotli 5 |
|---|---|---:|---:|---:|
{gain_rows}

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

{cpu_table('node')}

For `full_screen`, full binary encode took **2.388×** the JSON time, and full decode to a named AST took **0.928×** (7.19% less time). The additional decode to numeric IR took **0.268×** the JSON time; the validation caveat above also applies to Node.

### Real Chromium 158.0.8127.0

{cpu_table('browser')}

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
{hash_rows}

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
"""
(PROJECT / "QUERY_BENCHMARKS.md").write_text(report, encoding="utf-8")

readme = """# Lita: binary query tree benchmark

**Historical source verification:** the published run uses the original source bytes in [measured-source-snapshot.zip](measured-source-snapshot.zip). English-only presentation edits do not change its recorded timings. Report regeneration verifies the snapshot when current source hashes differ; a new benchmark run records the current source hashes.

This compares native JSON text and MessagePack with numeric IDs throughout the query. There is no DSL string inside the new binary AST. Four primary CPU operations show the codec and the complete adapter path using the same named AST; the additional `decodeExecutionIR` returns the same numeric tree but performs different checks on the JSON and binary paths.

Saved run result: [QUERY_BENCHMARKS.md](../QUERY_BENCHMARKS.md). All raw samples, settings, hashes, and exact examples: [QUERY_BENCHMARK_RESULTS.json](../QUERY_BENCHMARK_RESULTS.json).

## Installation and full run

From the directory containing `lita`:

```bash
cd lita/benchmarks
npm ci
node query-run.mjs --self-check
node query-run.mjs --output=query-results-repeat
```

The saved experiment used Node 24.22.3, msgpackr 2.1.4, and Chromium 158.0.8127.0. Dependencies are pinned in `package-lock.json`. `--self-check` verifies the actual descriptor's SHA256, roundtrip, and browser bundle build without CPU measurements. By default, the full run uses 7 rounds, a 60 ms target, 80 ms warmup, and two sets of 64 variants; Node and Chromium are measured sequentially.

The `--output` directory must be new. `query-results` contains the original measured run; preserve it to verify the published numbers. Do not run multiple benchmark processes simultaneously.

Options:

```bash
node query-run.mjs --node-only --output=query-node-repeat
node query-run.mjs --browser-only --output=query-browser-repeat
node query-run.mjs --rounds=7 --target-ms=60 --warmup-ms=80 --output=query-custom-repeat
```

`--no-ir` excludes the additional `decodeExecutionIR` CPU metric. If `LITA_CHROMIUM_EXECUTABLE` is set, the runner uses that browser; otherwise it starts Chromium from the installed `@sparticuz/chromium` package. Browser version, binary source, and arguments are saved in the results.

## Standalone browser bundle

```bash
node query-build.mjs
python3 -m http.server 8000 --bind 127.0.0.1 --directory query-dist
```

Open `http://127.0.0.1:8000/query-browser.html`. The run button executes the same JavaScript harness in the browser; the download button saves browser JSON. Cross-runtime checks and Node measurements are performed by the full-run CLI command.

## Files

| File / directory | Contents |
|---|---|
| `query-core.mjs` | Two AST adapters, fixtures, value comparisons, and self-test |
| `query-contract.json` | Exact descriptor; SHA256 of its actual bytes is included in both AST representations |
| `query-browser.mjs` | Shared Node/browser timing harness, checks, and browser UI |
| `query-run.mjs` | CLI, hash preflight, Node→Chromium, sizes, cross-runtime checks, and result saving |
| `query-build.mjs`, `query-browser.html` | Build and page for a standalone browser run |
| `query-dist` | Built browser page, bundle, and dependency license |
| `query-results/node.json`, `browser.json` | All batch samples, median/IQR, parameters, correctness, and runtime metadata |
| `query-results/sizes.json` | First/mean/min/max uncompressed, gzip 6, and Brotli 5 sizes for three representations |
| `query-results/cross-runtime.json` | Node→Chromium and Chromium→Node checks |
| `query-results/environment.json`, `settings.json`, `source-sha256.json` | Environment, settings, and measured-source SHA256 before/after the run |
| `query-results/examples` | Exact JSON wire, binary `.bin`, and `.xxd.txt` for the first variants |
| `query-report.py` | Assembles the report and combined JSON from existing results; does not run benchmarks |

## Comparison limits

JSON CPU operates on strings without an explicit UTF-8 encoder/decoder; sizes are counted in UTF-8 outside the timer. Historical JSON+DSL is a size reference only: the DSL parser is not measured. Raw decode returns different structures; full decode restores the same named AST. The IR metric does not equalize full validation: JSON resolves and validates nested names/arguments, while binary checks the header and retains the numeric structure. Aliases and output layout are local data; selection order is preserved on the wire. The contract SHA256 is included in every AST payload, but the descriptor loaded in advance is not.

The adapter is handwritten. There is no API execution, resolver/database, filters/stages, network transport, actual subscriptions, or compression CPU. The measurement covers experimental query AST profile 0.5; earlier `numeric-*` results are not redefined.

## Rebuilding the report without new measurements

```bash
python3 query-report.py
```

The script reads only saved `query-results`, checks that the run ID is consistent and measured-file SHA256 values match, then writes `../QUERY_BENCHMARKS.md`, `../QUERY_BENCHMARK_RESULTS.json`, and this README. Raw results and measured source files are not changed.
"""
(ROOT / "QUERY_README.md").write_text(readme, encoding="utf-8")
print(json.dumps({"runId": run_id, "measuredSourcesVerified": True, "benchmarkExecuted": False,
    "outputs": [str(PROJECT / "QUERY_BENCHMARKS.md"), str(PROJECT / "QUERY_BENCHMARK_RESULTS.json"), str(ROOT / "QUERY_README.md")],
    "rawResultFiles": len(data), "exampleArtifacts": len(examples)}, ensure_ascii=False, indent=2))
