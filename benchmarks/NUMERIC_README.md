# Numeric MessagePack and named JSON: reproduction

The harness compares the [Lita binary profile 0.4](../spec/NUMERIC_WIRE.md) and [named JSON lita-0.3](../spec/JSON_STREAM.md). Results of the completed historical run are published in [NUMERIC_BENCHMARKS.md](reports/NUMERIC_BENCHMARKS.md). The earlier harness and its results are not replaced.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## Run

```bash
cd lita/benchmarks
npm ci --ignore-scripts --no-audit --no-fund
node numeric-run.mjs
```

Node.js is measured first, followed by actual Chromium on the same host. CPU measurements do not run in parallel. Chromium comes from the pinned `@sparticuz/chromium` dependency; set `LITA_CHROMIUM_EXECUTABLE` to use your own binary. Dependencies and versions are pinned in `package-lock.json`; npm commands for the earlier harness do not apply to this run.

```bash
node numeric-run.mjs --node-only --output=numeric-results-server
node numeric-run.mjs --browser-only --output=numeric-results-browser
node numeric-run.mjs --rounds=7 --target-ms=60 --warmup-ms=80 --output=numeric-results-next
```

Existing node/browser results are not overwritten by default. Pass `--overwrite` for an intentional replacement; use separate directories when comparing runs. A browser-only run does not create a server CPU table. A complete run creates a consistent runId for both environments.

## What is compared

Both sides receive one named event object and return equal values and types. Every binary map key is an integer; named fields are restored through a plan prepared in advance. I64/U64 and StreamRef have actual binary extensions and corresponding JSON tags. The corpora are deterministic and contain only synthetic pizza-service data.

| Metric | Included work |
|---|---|
| encodeWire | Prepared representation: numeric Map or named tree with JSON tags → bytes |
| decodeWire | Bytes → numeric Map or named tree with JSON tags |
| encodeEndToEnd | Named typed event → representation conversion → bytes |
| decodeEndToEnd | Bytes → typed event with the same names/aliases |
| jsonTextEncodeWire / jsonTextDecodeWire | JSON.stringify / JSON.parse without explicit application-level UTF-8 conversion |
| jsonTextEncodeEndToEnd / jsonTextDecodeEndToEnd | The same, including special-type conversion |

Here, `EndToEnd` refers to the **representation adapter** boundaries, not networking or a complete server request. Plan construction, DSL parsing, API validation, resolvers, WebSocket, compression, and strict validation of untrusted messages are excluded.

JSON text helps evaluate JavaScript work through the WebSocket text API. This CPU measurement does not measure browser-engine work converting text to network bytes. Sizes of all variants are measured in UTF-8/MessagePack bytes, not JS string character counts.

## Methodology

Defaults: 80 ms warm-up per task, calibration, and 7 rounds targeting 60 ms each. Iteration count is a multiple of corpus size and stays fixed across the seven rounds. Codec and metric order rotates between rounds. Decode buffers are copied before measurement so encoder-buffer reuse cannot change the input.

Median and IQR are computed from per-round mean times in microseconds per **complete message**. This is not a distribution of individual-request latency. Complete raw times and iteration counts are retained. Full value checking occurs outside the timer; inside it there is only an O(1) result read and retention of the last output.

Compression measures size only: gzip level 6 and Brotli quality 5, each message independently. No dictionary is shared between messages; this is not a WebSocket permessage-deflate benchmark. Compression is excluded from CPU tables.

## Files

- numeric-core.mjs — data, plans, types, and two adapters.
- numeric-browser.mjs — shared Node/browser timing harness and browser UI.
- numeric-run.mjs — sequential execution, sizes, cross-runtime checks, and source hashes.
- numeric-build.mjs and numeric-browser.html — standalone browser build.
- numeric-results/node.json and browser.json — raw rounds, medians, IQRs, and checks.
- numeric-results/sizes.json — mean, minimum, and maximum sizes.
- numeric-results/cross-runtime.json — the first variant of each corpus in both Node↔browser directions.
- numeric-results/environment.json, settings.json, source-sha256.json — environment, settings, and result provenance.

To run in a target browser, first run `node numeric-build.mjs`, then open `numeric-dist/numeric-browser.html` alongside `numeric-browser.bundle.js`. These build outputs are generated locally and excluded from Git. The build has no network dependencies. Keep the tab active, run the measurement, and download JSON. The CLI runner, not this page, performs cross-runtime checks and server CPU measurements.

The current adapters are implementations for measuring representations. A future generated encoder could write fields directly without an intermediate Map; no such encoder is included in this comparison. Conclusions apply to the specific code, environment, and corpora.
