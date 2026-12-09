# Lita codecs: server and browser measurements

**Report date:** 2026-12-08. **Status:** completed historical experiment for draft-0.3.

> Provenance: after the English-only language update, original measured-source hashes refer to [measured-source-snapshot.zip](benchmarks/measured-source-snapshot.zip). Timing values and raw measurement records are unchanged; no new timings were collected. Preflight `*-checks` manifests are historical checks, not published timing runs.

## 1. Conclusion for the prototype

The recommendation for the first binary prototype remains **MessagePack with `msgpackr`**, using ordinary maps with records/shared structures disabled. This selects an initial implementation for this dataset; it does not claim that MessagePack is universally faster than JSON or CBOR.

On five of the six corpora, `msgpackr` encoded faster than `cbor-x` in both Node.js and Chromium. Decoding performance was usually close between the two implementations. However, JSON UTF-8 decoded faster in the browser than all three binary implementations on five of the six corpora; multilingual text produced a different result. The word “binary” alone does not promise lower CPU cost.

**CBOR is the preferred alternative when a standard representation of arbitrary BigInt and decimal values matters more than encoding gains on ordinary objects.** In this experiment, `cbor-x` transferred every tested large integer exactly between Node.js and the browser. MessagePack requires an agreed extension for values outside int64/uint64. CBOR bignum/decimal are specified in RFC 8949 [1]; decimal was not measured here.

Without compression, msgpackr reduced the average size of the five structured corpora by approximately 16–19% relative to JSON; the gain for long text was around 2%. After gzip/Brotli, size advantages often disappear: for example, the gzipped JSON batch of 100 objects was smaller than both main binary candidates.

Delivery of ready parts depends on framing and the execution scheduler. All four codecs passed a separate check that delivered nine frames before permission to send the tenth. This validates the common delivery approach; a complete Lita executor and `Stream<T>` had not yet been implemented at the time of this experiment.

The source values are available in [node.json](benchmarks/results/node.json), [browser.json](benchmarks/results/browser.json), and [sizes.json](benchmarks/results/sizes.json). Every number below is calculated from these files; the tables contain no estimates of future Lita performance.

## 2. Environment and reproducibility

| Parameter | Value |
|---|---|
| OS / architecture | Linux x64 |
| CPU | AMD EPYC 9V74 80-Core Processor; 9 logical CPUs available to the environment |
| Server | Node.js 24.22.3, V8 13.6.233.17-node.63 |
| Browser | Actual headless Chromium 158.0.8127.0 on the same host |
| Chromium distribution | npm `@sparticuz/chromium` 158.0.1 |
| Automation / build | Playwright 1.65.2 / esbuild 0.28.2 |
| MessagePack A | `@msgpack/msgpack` 3.1.3, ID in the data: `msgpack` |
| MessagePack B | `msgpackr` 2.1.4 |
| CBOR | `cbor-x` 1.6.9 |
| Native accelerators | Available for msgpackr/cbor-x in Node.js; absent in the browser |

The exact codec options, browser launch arguments, host information, and UTC timestamps are stored in the results. Cgroup limits could not be obtained (`null`), so full CPU availability or isolation is not assumed. This was one run in a shared computing environment, without a fixed CPU frequency or an isolated core. For JSON, `nativeAcceleration:false` means there is no separate addon: JSON stringify/parse still use the built-in V8 implementation.

The server results apply to Node.js, not to Rust/Go or to the format in general. Browser results apply to the specified Chromium version; Safari, Firefox, and mobile devices were not tested. See the [reproduction instructions](benchmarks/README.md), [lockfile](benchmarks/package-lock.json), and [SHA-256 hashes of the measured sources](benchmarks/results/source-sha256.json).

## 3. What was measured

The common CPU profile consists of plain objects with string keys, arrays, null, bool, strings, safe JS integers, and finite Numbers. BigInt, Bytes, and special types are covered by separate fidelity checks. Codecs need not produce identical bytes, but must return identical types and values within this common profile.

| Corpus | Contents | Variants |
|---|---|---:|
| query | Query with a projection, arguments, and a parameterized filter | 64 |
| entity | One object with scalars and small nested objects | 64 |
| projections | Varying selected field sets and values | 64 |
| nested10 | 10 entities, sellers, profiles, and nested trades | 8 |
| batch100 | One complete result containing 100 entities | 8 |
| unicode | Long repetitive multilingual UTF-8 text, emoji, and JSON escapes | 8 |

The data is synthetic and deterministic. No real user payloads were provided. Repetition in strings/keys affects compression; sizes are not extrapolated to arbitrary traffic.

JSON measurements include `JSON.stringify + TextEncoder` and `TextDecoder + JSON.parse`; encoder/decoder instances are reused in both environments. Binary codec instances are also reused. Node-specific JSON optimization using Buffer was not investigated separately.

For msgpackr/cbor-x, records, shared state between messages, structural clone, string bundling, and float32 are disabled; CBOR also has packing and additional map/typed-array tags disabled. `variableMapSize:false` retains the libraries’ selected fast mode, so MessagePack sizes may differ between the two implementations: these are specific configurations, not the format’s theoretical minimum representation. No payload-specific schema generation is required.

Each “corpus × codec × operation” combination receives an 80 ms warm-up, calibration, and 7 measured rounds targeting 60 ms each. Codec order rotates between rounds. The iteration count is a multiple of the corpus size and remains fixed across all seven rounds. Each iteration retains a lightweight checksum to make the result observable.

Tables show **median / IQR, microseconds per message**; lower is better. IQR is the difference between the 75th and 25th percentiles of the seven per-round mean times. This is not the p95 latency of an individual request. Decode uses owned buffer copies prepared in advance; full equality checks run outside the timer. No forced GC was performed. Compression, networking, filters, resolvers, SDK wrapper allocations, and strict wire-profile validation are excluded from CPU measurements.

Some rounds show substantial variability: for example, Chromium/CBOR/unicode encode has an IQR of approximately 62% of its median. Close results should not be treated as a stable ranking without repeated runs on the target device.

## 4. Node.js

### Encoding

Median / IQR, microseconds per message.

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 2.12 / 0.19 | 2.89 / 0.07 | 2.49 / 0.40 | 2.61 / 0.13 |
| One object | 2.46 / 0.15 | 3.53 / 0.23 | 2.27 / 0.09 | 2.64 / 0.21 |
| Varying projections | 1.65 / 0.07 | 2.19 / 0.15 | 1.25 / 0.04 | 1.41 / 0.05 |
| 10 nested objects | 28.87 / 3.62 | 45.11 / 3.16 | 34.65 / 2.55 | 43.88 / 3.60 |
| 100 objects | 167.14 / 9.59 | 273.21 / 7.76 | 205.62 / 6.55 | 261.37 / 11.45 |
| Multilingual text | 88.90 / 3.00 | 174.74 / 18.98 | 29.92 / 7.76 | 28.05 / 1.89 |

### Decoding

Median / IQR, microseconds per message.

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 3.42 / 0.36 | 3.71 / 0.27 | 2.52 / 0.19 | 2.61 / 0.22 |
| One object | 2.60 / 0.11 | 3.84 / 0.11 | 2.28 / 0.07 | 2.54 / 0.08 |
| Varying projections | 1.64 / 0.25 | 2.34 / 0.13 | 1.45 / 0.06 | 1.55 / 0.48 |
| 10 nested objects | 48.90 / 4.87 | 60.67 / 0.63 | 40.67 / 1.39 | 43.59 / 1.65 |
| 100 objects | 227.61 / 7.03 | 385.20 / 32.59 | 231.16 / 5.54 | 244.91 / 11.84 |
| Multilingual text | 28.63 / 0.74 | 15.57 / 1.53 | 70.16 / 3.84 | 70.60 / 2.76 |

## 5. Chromium

### Encoding

Median / IQR, microseconds per message.

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 2.34 / 0.25 | 2.91 / 0.11 | 2.15 / 0.25 | 3.50 / 0.36 |
| One object | 4.45 / 1.55 | 3.28 / 0.76 | 2.22 / 0.38 | 2.67 / 0.23 |
| Varying projections | 2.66 / 0.36 | 2.06 / 0.81 | 1.27 / 0.03 | 1.87 / 0.21 |
| 10 nested objects | 35.55 / 5.25 | 53.92 / 5.78 | 39.73 / 6.07 | 66.57 / 11.06 |
| 100 objects | 173.21 / 18.60 | 277.08 / 10.00 | 217.86 / 20.71 | 327.78 / 56.94 |
| Multilingual text | 90.28 / 4.40 | 227.03 / 26.69 | 65.22 / 4.18 | 61.22 / 37.82 |

### Decoding

Median / IQR, microseconds per message.

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 2.05 / 0.08 | 3.04 / 0.10 | 2.56 / 0.07 | 2.62 / 0.07 |
| One object | 1.60 / 0.19 | 3.19 / 0.16 | 2.80 / 0.82 | 2.76 / 0.06 |
| Varying projections | 0.99 / 0.06 | 1.86 / 0.09 | 1.45 / 0.02 | 1.53 / 0.07 |
| 10 nested objects | 25.71 / 3.51 | 53.42 / 2.78 | 46.97 / 6.58 | 48.65 / 6.85 |
| 100 objects | 134.91 / 5.28 | 291.00 / 7.50 | 263.75 / 7.71 | 269.91 / 15.97 |
| Multilingual text | 67.12 / 3.99 | 50.59 / 0.88 | 50.08 / 2.74 | 50.81 / 0.32 |

## 6. Message sizes

Average bytes per corpus message, rounded to one decimal place. The 8-byte Lita prefix, 4-byte frame length, and HTTP/TLS overhead are excluded. For a streaming response, the length is added to each frame and the prefix appears once per directional body.

### Without compression

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 546.9 | 427.7 | 445.7 | 447.7 |
| One object | 580.5 | 475.7 | 481.7 | 483.1 |
| Varying projections | 310.3 | 254.1 | 259.1 | 259.5 |
| 10 nested objects | 9 207.8 | 7 402.6 | 7 626.6 | 7 641.9 |
| 100 objects | 58 853.8 | 48 344.0 | 48 948.0 | 48 987.2 |
| Multilingual text | 31 221.0 | 30 533.0 | 30 537.0 | 30 537.0 |

### After compression

Each cell shows **gzip level 6 / Brotli quality 5**, in bytes. Every complete message was compressed independently. CPU cost, flush delays, and a shared compression context across a sequence of frames were not measured.

| Corpus | JSON UTF-8 | @msgpack/msgpack | msgpackr | cbor-x |
|---|---:|---:|---:|---:|
| Query | 333.0 / 296.3 | 321.2 / 274.5 | 337.0 / 290.0 | 317.0 / 276.6 |
| One object | 396.1 / 351.9 | 407.5 / 356.3 | 411.8 / 361.2 | 394.1 / 349.8 |
| Varying projections | 236.8 / 207.2 | 238.9 / 206.2 | 244.0 / 211.4 | 233.1 / 204.8 |
| 10 nested objects | 1 524.4 / 1 289.1 | 1 649.5 / 1 324.2 | 1 673.6 / 1 337.5 | 1 661.6 / 1 327.4 |
| 100 objects | 6 932.0 / 5 345.9 | 7 143.8 / 5 447.9 | 7 154.0 / 5 410.0 | 7 144.4 / 5 383.1 |
| Multilingual text | 1 552.2 / 1 015.6 | 1 528.6 / 1 013.9 | 1 537.6 / 1 020.9 | 1 534.9 / 1 017.8 |

For batch100, raw msgpackr is 16.83% smaller than JSON: 48 948 versus 58 853.75 bytes. After gzip, JSON occupies 6 932 bytes, msgpackr 7 154, and CBOR 7 144.375. Enabling compression therefore requires a separate decision based on measured traffic. Compression is not included in wire draft-0.3.

## 7. Correctness and type portability

The common CPU-profile checks passed: **2 592 full roundtrip checks in Node.js and 2 592 in Chromium**. These are comparisons before/after timing loops, not counts of unique fixtures.

Separately, 110 diagnostic value transfers were performed: Node→browser and browser→Node for four variants, plus Node→browser transfers between the two MessagePack libraries in both combinations. Of these, 80 were exact, 18 failed to encode, and 12 mismatched. The failures below reflect unsupported types/ranges in the selected generic configurations, not successful Lita validation. [All records](benchmarks/results/cross-runtime-fidelity.json).

| Value | JSON without an adapter | @msgpack/msgpack with useBigInt64 | msgpackr with int64AsType=bigint | cbor-x with int64AsNumber=false |
|---|---|---|---|---|
| Number.MAX_SAFE_INTEGER | Exact | Exact | Exact | Exact |
| 0n, −2^63, 2^63−1, 2^64−1 | Encoding rejected | Exact | Exact | Exact |
| 2^64 | Encoding rejected | Mismatch: 0n | Encoding rejected | Exact |
| 2^128−1 | Encoding rejected | Mismatch: 2^64−1 | Encoding rejected | Exact |
| null | Exact | Exact | Exact | Exact |
| Uint8Array: 0, 32, 65 536 bytes | Bytes type lost | Exact | Exact | Exact |

These results are identical in both directions for each library. Supported values also transfer exactly between the MessagePack libraries. A BigInt outside int64/uint64 is beyond the documented range of `@msgpack/msgpack`; its authors do not promise specific behavior for such input [2]. Lita must check the range before calling the codec and apply its own BigInt extension. Silent precision loss must not pass through.

No replacer/reviver, base64, or tagged objects were added for JSON; the table does not claim that exact transfer through JSON is impossible. The proprietary large-BigInt extension in msgpackr was not enabled: the experiment tests a common portable profile. For cbor-x, the standard CBOR representation of large integers was used.

These tests do not check preservation of the API distinction between I64/U64 for the same small value. They also do not implement Lita StreamRef, Decimal, the BigInt extension, or CBOR tags 63000–63002. Malformed UTF-8, duplicate keys, depth, the sign of −0, all numeric boundaries, and untrusted input were not tested. Consequently, even successful rows do not establish compliance with the complete [current numeric wire contract](spec/NUMERIC_WIRE.md).

## 8. Early delivery: a controlled barrier

The server opened a loopback HTTP response and sent nine events. The browser read `fetch().body`, parsed `u32be length + encoded event`, and sent a separate release POST only after decoding nine results. Until then, the server could not send the tenth result or complete.

| Codec | Received before release | Total events | Check |
|---|---:|---:|---|
| JSON UTF-8 | 9 | 11 | Passed |
| @msgpack/msgpack | 9 | 11 | Passed |
| msgpackr | 9 | 11 | Passed |
| cbor-x | 9 | 11 | Passed |

The [raw result](benchmarks/results/http-gates.json) also contains loopback delivery times. They are not used to rank codecs: this checks causal ordering, not network throughput or an SLA.

Scope of the evidence: this is a framed-delivery harness without the complete Lita prefix, normative op/seq fields, typed references, or ten actual independent resolvers. The server split one frame across two writes, but TCP/HTTP may coalesce writes; this does not demonstrate coverage of every fragmentation pattern. Nested-stream lifecycle, scheduler fairness, and freedom from blocking by a large frame require separate tests of the future executor.

## 9. Decision and remaining work

| Area | Proposal after measurement |
|---|---|
| Initial binary codec | MessagePack; first JS implementation using msgpackr in ordinary map mode |
| CBOR | Retain a codec ID and separate profile; consider it the primary option when standard BigInt/decimal is required |
| Schemaless | Self-contained frames without a shared payload-shape dictionary; the API schema remains |
| JSON | Retain as a control baseline; universal acceleration from a binary codec has not been demonstrated |
| Stream<T> | Typed StreamRef and separate item/end events; lifecycle is independent of the codec |
| Precision | The SDK checks ranges; numeric extensions are explicit, without an intermediate Number |
| Next implementation | Strict framing/codec adapter + StreamRef + minimal executor with controlled resolvers |

At this stage, releasing a library still required conformance vectors for both profiles, exact special-type roundtrips, dynamic completion of nested streams, bounded queues, cancellation, and malformed-input tests. These JS measurements are insufficient to select the server-core language. Memory, throughput under concurrent load, bundle size/startup, and interaction with compression had not been measured.

## 10. Sources and artifacts

The numbers in this report were obtained by running the [harness](benchmarks/README.md) locally, rather than taken from library marketing benchmarks.

1. [RFC 8949 — CBOR](https://www.rfc-editor.org/rfc/rfc8949.html), bignum and decimal fraction.
2. [MessagePack for JavaScript](https://github.com/msgpack/msgpack-javascript), useBigInt64, extensions, and the BigInt range.
3. [msgpackr](https://github.com/kriszyp/msgpackr), records settings and native/browser implementations.
4. [cbor-x](https://github.com/kriszyp/cbor-x), standard-profile settings and native/browser implementations.
5. [MessagePack specification](https://github.com/msgpack/msgpack/blob/master/spec.md), integer, map, bin, extensions.

Installed package versions are pinned in the lockfile and result JSON files. The linked documentation was checked on 2026-12-08; its current text may change independently of the measured versions.
