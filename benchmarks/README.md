# Codec comparison harness

Compares JSON UTF-8, `@msgpack/msgpack`, `msgpackr`, and `cbor-x` using identical deterministic data in Node.js and actual Chromium. Results of the completed historical run: [BENCHMARKS.md](../BENCHMARKS.md).

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Run

The tested environment is Linux x64, Node.js 24.22.3. All dependencies are pinned in `package-lock.json`.

```bash
cd lita/benchmarks
npm ci --ignore-scripts --no-audit --no-fund
npm run bench
```

The Node portion runs first, followed by the browser portion. Results are written to `results/`. Repeating a run replaces the corresponding JSON files, so retain a copy of the results directory before comparing runs.

Chromium is supplied by the `@sparticuz/chromium` dependency; no separate Playwright download is needed in the tested Linux environment. The actual browser, launch arguments, native accelerators, and codec versions are recorded in the results. Native-addon availability may differ on another host.

To use an installed Chromium, specify its path explicitly:

```bash
LITA_CHROMIUM_EXECUTABLE=/absolute/path/to/chromium npm run bench
```

Individual stages:

```bash
npm run bench:node
npm run bench -- --browser-only
npm run build
```

`--browser-only` also runs Node↔browser fidelity checks and the HTTP gate, but does not repeat server CPU measurements or the compression table. When comparing runs, inspect metadata within each JSON file: one directory can contain results from different executions.

## Run in your own browser

After building, open `dist/browser.html` alongside `browser.bundle.js`, click the run button, and download the result JSON. The built page is included in the project archive and has no network dependencies.

This measures CPU encoding and decoding directly on the target device. The page itself does not run the HTTP gate or cross-runtime checks; `run.mjs` controls those. Browser version, isolation status, and user agent are included in the page’s JSON; only the runner adds the Playwright browser-binary version.

## Directory contents

| File | Purpose |
|---|---|
| [core.mjs](core.mjs) | Corpora, identical codec settings, equality, warm-up, calibration, and timing |
| [fidelity.mjs](fidelity.mjs) | Large-integer and Bytes fidelity, transfer of test buffers between environments |
| [run.mjs](run.mjs) | Node measurements, sizes/compression, Chromium launch, cross-runtime checks, and HTTP gate |
| [browser-entry.mjs](browser-entry.mjs) | Browser run, results table, and gate frame reader |
| [browser.html](browser.html) | Page shell; the working built copy is in dist |
| [build.mjs](build.mjs) | Browser bundle build and copying of dependency licenses |
| [dist/browser.html](dist/browser.html) | Built page for browser CPU measurements |
| [results/node.json](results/node.json) | Node medians, seven raw rounds, options, and correctness |
| [results/browser.json](results/browser.json) | The same for actual Chromium, plus launch information |
| [results/sizes.json](results/sizes.json) | Sizes for every codec: uncompressed, gzip 6, Brotli 5 |
| [results/node-fidelity.json](results/node-fidelity.json) | Type diagnostics within Node.js |
| [results/cross-runtime-fidelity.json](results/cross-runtime-fidelity.json) | 110 directional value checks across environments/libraries |
| [results/http-gates.json](results/http-gates.json) | Check that nine frames arrive before release of the tenth |
| [results/environment.json](results/environment.json) | Host and installed-version metadata |
| [results/source-sha256.json](results/source-sha256.json) | Hashes of the sources used for the run |

## Reading results

`medianUs` is the median of seven per-round mean times, in microseconds per message. `iqrUs` is the interquartile range of those seven values. These are not individual-request latency percentiles. Complete raw times are in `samplesUs`.

CPU comparison uses a common set of ordinary JSON-compatible values. Encoder/decoder instances are reused; JSON↔UTF-8 conversion cost is included. Records, shared structures, and third-party object-shape extensions are disabled. Full equality checks run outside the timing loop.

`fidelity` checks intentionally include unsupported values. An `encode-error` or `mismatch` is retained as a diagnostic result and does not by itself cause a nonzero exit code for the entire harness. For example, JSON without an adapter does not preserve BigInt, while MessagePack without a custom extension is limited to int64/uint64. A final Lita adapter must either encode such values exactly or explicitly reject them before data is lost.

For JSON, `nativeAcceleration:false` means no separate addon, not the absence of a built-in V8 implementation. The Node comparison uses whichever native msgpackr/cbor-x accelerators are actually available; the browser bundle does not use them.

Only test buffers transferred through Playwright evaluate are converted to base64. This happens outside CPU timing; the HTTP gate sends binary bytes directly.

## Scope of this harness

This harness has no Lita query executor, server filters, typed StreamRef, complete preface/op/seq, nested streams, cancel/credit, or strict decoder for an untrusted wire profile. The HTTP gate checks early delivery of individual frames, not every AC/BS criterion from the project requirements.

A future wire-contract implementation needs separate conformance tests. This harness evaluates particular libraries, settings, and data; it does not replace protocol testing.
