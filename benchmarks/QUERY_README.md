# Lita: binary query tree benchmark

**Historical source verification:** the published run uses the original source bytes in [measured-source-snapshot.zip](measured-source-snapshot.zip). English-only presentation edits do not change its recorded timings. Report regeneration verifies the snapshot when current source hashes differ; a new benchmark run records the current source hashes.

This compares native JSON text and MessagePack with numeric IDs throughout the query. There is no DSL string inside the new binary AST. Four primary CPU operations show the codec and the complete adapter path using the same named AST; the additional `decodeExecutionIR` returns the same numeric tree but performs different checks on the JSON and binary paths.

Saved run result: [QUERY_BENCHMARKS.md](reports/QUERY_BENCHMARKS.md). All raw samples, settings, hashes, and exact examples: [QUERY_BENCHMARK_RESULTS.json](reports/QUERY_BENCHMARK_RESULTS.json).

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

The script reads only saved `query-results`, checks that the run ID is consistent and measured-file SHA256 values match, then writes `reports/QUERY_BENCHMARKS.md`, `reports/QUERY_BENCHMARK_RESULTS.json`, and this README. Raw results and measured source files are not changed.
