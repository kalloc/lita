# Lita: completed numeric MessagePack and JSON benchmark

**Date:** 2026-12-09. **Status:** completed experiment for binary wire 0.4 and named JSON lita-0.3. Values are calculated from saved results; hypothetical optimizations are not included in the tables.

**Source provenance after the English-only update:** published source hashes identify the original files preserved in [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Current presentation text and Unicode-literal spelling may differ. The report builder verifies the original bytes against the recorded hashes. Raw measurements and timing values are unchanged; no performance measurements were rerun for this translation.

## 1. Results

Numeric MessagePack reduced the size of structured order/chat messages by **50–61.5%** without compression, and cancellation messages by **68.6%**. The reduction is **10.0%** for a query containing DSL source and **4.8%** for long Unicode text. Removing field names does not shorten the text payload itself.

There is no universal CPU winner. In Node.js, full MessagePack decoding has a lower median than JSON UTF-8 in seven of the eight datasets; long Unicode text is the exception. Full MessagePack encoding wins in four datasets, while nested orders and initial chat data take longer to encode than JSON.

For an order with 100 line items in Node.js: **JSON encode 53.483 µs, MessagePack 92.404 µs**; decode is **103.101 versus 54.871 µs**. In the browser's JSON text API, full decode is **58.914 versus 49.758 µs**. Both paths produce the same named, typed result, including restoration of binary output slots.

The measurement boundary matters in the browser: numeric decode has a lower median than JSON UTF-8 in all eight datasets, but a WebSocket application receives a JSON text string. Against JSON text, JSON is faster for the long message: **11.747 versus 17.907 µs**, about **1.52 times** faster. For a short chat message, **1.509 versus 1.463 µs** is a small difference with overlapping IQRs; this does not establish a stable winner.

![Size and decoding](numeric-benchmark.png)

The practical decision is to keep numeric binary as a compact representation, while optimizing and measuring server-side encoding separately. Reduced traffic is demonstrated; this experiment does not establish an overall speedup for Lita.

## 2. What was compared

The same named event object is passed to two adapters. [Binary 0.4](spec/NUMERIC_WIRE.md) converts envelope fields and [projections](spec/NUMERIC_PROJECTIONS.md) to numeric Maps and uses msgpackr without records/shared structures. [JSON lita-0.3](spec/JSON_STREAM.md) keeps names and uses native JSON.stringify/JSON.parse. I64/U64 use exact extensions / JSON tags; StreamRef is also preserved as a distinct type. JSON encoding avoids an extra deep copy of ordinary branches: special wrappers implement toJSON. JSON decoding restores tags in place.

The comparison includes a representation change: numeric keys, numeric protocol enums, and different representations of typed values. The entire size reduction cannot be attributed solely to removing key names. The name requestId is a key only in JSON, while the identifier's string value is preserved in both representations. The DSL source is identical.

Small datasets contain 64 variants and large datasets contain 8. `order_items10` and `order_items100` mean **one Order with 10/100 line items**, not 10/100 separate orders or events. Chat includes participant profiles, nullable fields, I64/U64, and a stream reference. The long message includes Russian, English and Chinese test text, emoji, quotes, backslashes and newlines. All data is synthetic.

## 3. Environment and methodology

| Parameter | Value |
|---|---|
| OS / CPU | linux x64 / AMD EPYC 9V74 80-Core Processor |
| Available parallelism | 9 |
| Node.js / V8 | v24.22.3 / 13.6.233.17-node.63 |
| Browser | Headless Chromium 158.0.8127.0 |
| msgpackr | 2.1.4 |
| Playwright / esbuild | 1.65.2 / 0.28.2 |
| Settings | 7 batches; 60 ms target batch; 80 ms warmup per task |
| Datasets | 8 datasets, 344 variants: 64 for small messages, 8 for large messages |
| Run ID | 0fedb5be-bd23-41df-8226-1ae791c66a76 |

Node.js and Chromium ran sequentially on the same host. Node UTC interval: 2026-12-09T16:08:00.968Z — 2026-12-09T16:08:49.284Z; browser interval: 2026-12-09T16:08:49.921Z — 2026-12-09T16:09:38.556Z. This is one run in a shared environment, without a fixed CPU frequency or a dedicated physical core. Cgroup CPU/memory limits could not be obtained. Browser crossOriginIsolated: false; the timer is performance.now, measuring long batches rather than individual calls.

Each task performs warmup, calibration, and seven batches with a fixed iteration count that is a multiple of the dataset size. The order of metrics/codecs rotates between batches. Encoder/decoder instances are reused; retained buffers are copied before timing. Full equality checks are outside the timer; the timed loop only observes results in O(1). Source SHA-256 hashes were identical before and after the original run.

CPU tables show **median / IQR, microseconds per complete message**; lower is better. The median is taken over seven mean batch times; IQR is the difference between the 75th and 25th percentiles of those means. These are not p50/p95 network-request latencies. Garbage collection was not forced.

`EndToEnd` means the complete representation-adapter path: named typed object → bytes, or bytes → the same kind of object. The selection plan is prepared in advance. DSL parsing, plan construction, API validation, strict validation of untrusted wire data, resolvers, transport, networking and compression are outside the CPU timer.

## 4. Message sizes

Mean size across all dataset variants, in **bytes**. gzip level 6 and Brotli quality 5 compress each message independently, with no shared dictionary between messages. This is not a configuration or benchmark of WebSocket permessage-deflate. Compression CPU cost is not measured.

| Dataset | JSON raw | MP raw | Raw reduction | JSON gzip | MP gzip | JSON Brotli | MP Brotli |
|---|---|---|---|---|---|---|---|
| Query with DSL source | 567.69 | 510.69 | 10.0% | 299.11 | 279.83 | 273.31 | 251.44 |
| Cancel subscription | 75.84 | 23.84 | 68.6% | 85.84 | 43.84 | 64.63 | 27.84 |
| Order: 3 line items | 693.63 | 273.41 | 60.6% | 320.53 | 212.31 | 290.14 | 193.39 |
| Chat: stream opened | 680.41 | 281.56 | 58.6% | 318.95 | 218.56 | 285.23 | 196.11 |
| Chat message | 327.98 | 163.73 | 50.1% | 268.89 | 182.34 | 233.48 | 160.25 |
| Order: 10 line items | 1 527.63 | 587.88 | 61.5% | 407.25 | 303.75 | 366.25 | 268.38 |
| Order: 100 line items | 12 359.00 | 4 761.00 | 61.5% | 986.75 | 879.00 | 746.63 | 665.38 |
| Long Unicode text | 14 558.25 | 13 858.25 | 4.8% | 1 145.25 | 1 054.50 | 796.13 | 717.25 |

For 100 line items, raw size falls from **12,359 to 4,761 bytes**; after gzip, from **986.75 to 879**; after Brotli, from **746.63 to 665.38**. The compressed reduction is about **11%**, because JSON's repeated structure compresses well. A small cancellation message becomes larger than its raw payload after independent gzip compression in both representations; transport and compression headers matter for small messages.

## 5. Server: Node.js, complete adapter path

JSON includes UTF-8 bytes; both decoders return the same named, typed object.

| Dataset | JSON encode | MP encode | JSON decode | MP decode |
|---|---|---|---|---|
| Query with DSL source | 1.580 / 0.150 | 0.512 / 0.016 | 1.203 / 0.034 | 0.744 / 0.064 |
| Cancel subscription | 0.645 / 0.044 | 0.439 / 0.014 | 0.694 / 0.030 | 0.301 / 0.015 |
| Order: 3 line items | 4.350 / 0.365 | 5.466 / 0.282 | 6.411 / 0.240 | 3.585 / 0.097 |
| Chat: stream opened | 4.054 / 0.321 | 5.162 / 0.688 | 5.956 / 0.365 | 3.253 / 0.384 |
| Chat message | 3.261 / 0.138 | 2.081 / 0.024 | 2.548 / 0.047 | 1.667 / 0.028 |
| Order: 10 line items | 7.723 / 0.616 | 12.322 / 0.825 | 13.985 / 0.929 | 7.495 / 0.565 |
| Order: 100 line items | 53.483 / 5.798 | 92.404 / 7.682 | 103.101 / 2.184 | 54.871 / 3.264 |
| Long Unicode text | 56.738 / 1.203 | 12.791 / 1.308 | 19.011 / 0.408 | 23.346 / 0.560 |

Binary encoding of large structured messages is currently more expensive: about **1.60 times** as long for an order with 10 line items and **1.73 times** for 100. Intermediate Map construction alone does not explain this: the prepared-representation table below also shows higher encoding cost for large binary objects in the selected implementation with extensions. Profiling is needed to identify the costs; a directly generated writer without intermediate Maps was not measured here.

## 6. Browser: complete path for the WebSocket API

JSON text encode/decode works with a JS string, while binary works with bytes. Both return the same semantic values. Explicit UTF-8 conversion in JavaScript is excluded for JSON here. Browser-engine work to process a text network message is also outside the timer, so this table does not give total network-delivery time.

| Dataset | JSON encode | MP encode | JSON decode | MP decode |
|---|---|---|---|---|
| Query with DSL source | 0.301 / 0.028 | 1.330 / 0.301 | 0.663 / 0.015 | 0.583 / 0.041 |
| Cancel subscription | 0.230 / 0.032 | 0.365 / 0.013 | 0.364 / 0.015 | 0.246 / 0.007 |
| Order: 3 line items | 3.125 / 0.209 | 5.349 / 0.268 | 3.670 / 0.254 | 3.071 / 0.046 |
| Chat: stream opened | 2.548 / 0.032 | 5.513 / 0.517 | 3.167 / 0.085 | 2.938 / 0.115 |
| Chat message | 1.853 / 0.092 | 2.130 / 0.233 | 1.509 / 0.090 | 1.463 / 0.013 |
| Order: 10 line items | 4.993 / 0.066 | 12.440 / 0.442 | 7.655 / 0.184 | 6.584 / 0.400 |
| Order: 100 line items | 34.461 / 1.089 | 119.485 / 19.853 | 58.914 / 1.537 | 49.758 / 0.968 |
| Long Unicode text | 32.900 / 1.380 | 29.279 / 1.295 | 11.747 / 0.184 | 17.907 / 0.254 |

Binary decoding of structured data is often faster, but not universally or always by a large margin. JSON text encoding has a lower median in seven of the eight datasets; long Unicode text is the exception. The previous table is relevant to a Node.js server; browser encoding cost applies to client-side JavaScript.

### Browser: when both inputs and outputs are bytes

This additional view includes TextEncoder/TextDecoder for JSON and helps evaluate byte transports. It should not replace the WebSocket text API table.

| Dataset | JSON encode | MP encode | JSON decode | MP decode |
|---|---|---|---|---|
| Query with DSL source | 1.934 / 0.213 | 1.330 / 0.301 | 1.033 / 0.039 | 0.583 / 0.041 |
| Cancel subscription | 1.187 / 0.321 | 0.365 / 0.013 | 0.822 / 0.277 | 0.246 / 0.007 |
| Order: 3 line items | 4.949 / 0.230 | 5.349 / 0.268 | 4.416 / 0.321 | 3.071 / 0.046 |
| Chat: stream opened | 4.612 / 0.227 | 5.513 / 0.517 | 3.841 / 0.278 | 2.938 / 0.115 |
| Chat message | 3.422 / 0.309 | 2.130 / 0.233 | 2.176 / 0.213 | 1.463 / 0.013 |
| Order: 10 line items | 8.125 / 0.542 | 12.440 / 0.442 | 8.342 / 0.230 | 6.584 / 0.400 |
| Order: 100 line items | 50.119 / 8.214 | 119.485 / 19.853 | 59.836 / 1.383 | 49.758 / 0.968 |
| Long Unicode text | 62.847 / 2.083 | 29.279 / 1.295 | 28.685 / 0.523 | 17.907 / 0.254 |

## 7. Prepared trees: separate codec diagnostics

For encodeWire, numeric Maps and JSON tags are already prepared. DecodeWire returns the codec tree: MP already materializes the registered I64/U64/StreamRef extensions, whereas JSON still contains tag objects. These rows therefore do not replace the semantic EndToEnd comparison above. There are no separate schemas/records shared between messages.

### Node.js: UTF-8 JSON and MessagePack

| Dataset | JSON encode | MP encode | JSON decode | MP decode |
|---|---|---|---|---|
| Query with DSL source | 1.643 / 0.431 | 0.416 / 0.040 | 1.002 / 0.036 | 0.678 / 0.020 |
| Cancel subscription | 0.616 / 0.018 | 0.243 / 0.007 | 0.531 / 0.018 | 0.272 / 0.014 |
| Order: 3 line items | 2.690 / 0.125 | 3.655 / 0.218 | 4.661 / 0.131 | 2.079 / 0.040 |
| Chat: stream opened | 2.860 / 0.304 | 3.451 / 0.216 | 4.274 / 0.161 | 1.924 / 0.083 |
| Chat message | 2.076 / 0.246 | 1.324 / 0.041 | 1.838 / 0.041 | 1.152 / 0.032 |
| Order: 10 line items | 5.609 / 0.490 | 8.481 / 1.141 | 9.673 / 0.877 | 4.427 / 0.242 |
| Order: 100 line items | 37.061 / 0.995 | 65.120 / 3.527 | 77.058 / 2.172 | 33.623 / 4.139 |
| Long Unicode text | 42.054 / 0.852 | 12.351 / 0.961 | 18.427 / 0.898 | 22.609 / 0.876 |

### Chromium: JSON text and MessagePack

| Dataset | JSON encode | MP encode | JSON decode | MP decode |
|---|---|---|---|---|
| Query with DSL source | 0.296 / 0.017 | 1.080 / 0.294 | 0.532 / 0.023 | 0.560 / 0.034 |
| Cancel subscription | 0.299 / 0.056 | 0.239 / 0.019 | 0.246 / 0.014 | 0.240 / 0.004 |
| Order: 3 line items | 1.765 / 0.090 | 3.799 / 0.376 | 2.306 / 0.072 | 1.850 / 0.050 |
| Chat: stream opened | 1.633 / 0.044 | 3.633 / 0.173 | 1.995 / 0.012 | 1.887 / 0.107 |
| Chat message | 0.926 / 0.156 | 1.478 / 0.123 | 0.997 / 0.223 | 1.023 / 0.037 |
| Order: 10 line items | 3.331 / 0.086 | 8.936 / 0.481 | 4.654 / 0.024 | 3.944 / 0.070 |
| Order: 100 line items | 25.417 / 0.771 | 79.635 / 11.657 | 35.930 / 0.440 | 30.900 / 1.200 |
| Long Unicode text | 16.338 / 0.324 | 30.945 / 3.023 | 11.246 / 0.178 | 17.415 / 0.114 |

For 100 line items, browser MP decodeWire takes **30.900 µs**, compared with **49.758 µs** when restoring named objects. This confirms that converting the response to the application's ordinary object model cannot be omitted from the main comparison. If a future SDK can operate directly on slots or lazy views, that separate mode will need its own measurements.

## 8. Variation and limits

The following tasks have an IQR above 20% of their median:

| Runtime | Dataset | Codec | Metric | IQR / median |
|---|---|---|---|---|
| Node.js | query | json | encodeWire | 26.2% |
| Chromium | query | msgpack | encodeWire | 27.2% |
| Chromium | query | msgpack | encodeEndToEnd | 22.6% |
| Chromium | cancel | json | encodeWire | 35.5% |
| Chromium | cancel | json | encodeEndToEnd | 27.0% |
| Chromium | cancel | json | decodeEndToEnd | 33.7% |
| Chromium | chat_item | json | jsonTextDecodeWire | 22.3% |

Close values are not treated as a stable ranking; in particular, browser decodeEndToEnd for the short chat message is similar in both representations. Large size differences do not depend on CPU variation. Rerunning on the target device is preferable when decisions depend on small timing differences.

The measured datasets cover safe generic integers, I64, U64, StreamRef, strings, arrays, models and null. Float64, Decimal, bytes and arbitrary BigInt are not covered by the CPU dataset; dynamic meta, malformed input and a complete executor lifecycle were not measured either. Objects and tags in this test are valid. The harness is not a complete safe decoder for external input.

Results apply to Node.js and the specified Chromium on Linux x64. They do not predict Rust/Go, Safari, Firefox, mobile CPUs or the user's Mac. msgpackr uses the available Node acceleration; native JSON is also built into V8 even though it has no separate addon.

## 9. Checks and reproduction

In **each** runtime: 3440 semantic checks before/after timing, 688 numeric-key tree checks, and a selfTest with 1391 checks, including I64/U64 boundaries, a duplicate alias, and a golden 19-byte cancellation message. Between Node and the browser, **32/32** directed checks passed for the first variant of each dataset and codec. All results share the same runId.

[Instructions and commands](benchmarks/NUMERIC_README.md). Sources: [adapters and datasets](benchmarks/numeric-core.mjs), [shared timing harness](benchmarks/numeric-browser.mjs), [runner](benchmarks/numeric-run.mjs), [build](benchmarks/numeric-build.mjs), [report generator](benchmarks/numeric-report.py).

Complete data: [Node](benchmarks/numeric-results/node.json), [Chromium](benchmarks/numeric-results/browser.json), [sizes](benchmarks/numeric-results/sizes.json), [cross-runtime](benchmarks/numeric-results/cross-runtime.json), [environment](benchmarks/numeric-results/environment.json), [settings](benchmarks/numeric-results/settings.json), [SHA-256](benchmarks/numeric-results/source-sha256.json), [CSV of all timings](benchmarks/numeric-results/timings.csv), [summary](benchmarks/numeric-results/summary.json). The chart is also available as [SVG](numeric-benchmark.svg).

Statistics and conclusions in this report come from the linked local measurement results. Earlier draft-0.3 results are not mixed into them.
