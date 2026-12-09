# Small WASM codec: prototype

This experimental module parses and builds the limited MessagePack subset used by the numeric query AST from `../benchmarks/query-core.mjs`. The query format and historical measured sources are unchanged. The compiler is AssemblyScript 0.28.21; the core uses only integer operations, `load/store`, memory copying, and depth-bounded recursion. The module has no runtime imports, WASI, GC, or allocator.

The [local build](#build-and-checks) produces `dist/lita-codec.wasm` and records its size, SHA256, settings, and exports in `dist/build-info.json`. These generated files are ignored by Git. Small downloadable bytecode size must be distinguished from working memory: the prototype reserves **128 pages, 8 MiB**, without `memory.grow`; the first 64 KiB is excluded from the user arena. This fixed arena supports comparable measurements and batch processing; it is not a claim about the minimum memory an application needs.

## Implemented profile

Supported:

- Unsigned `u32` integers: positive fixint, uint8, uint16, uint32.
- Strings: fixstr, str8, str16, str32.
- Byte data: bin8, bin16, bin32.
- Arrays and maps: fixarray/fixmap, array16/map16, array32/map32.
- `nil`, `false`, `true`.

Map keys must be integers in **1…4294967295**. Ordinary values may be `0`. Negative and fractional numbers, int64/uint64, MessagePack extensions, dates, and other types are rejected. There is no separate stream extension in this prototype: selecting a stream field in the query AST uses numeric identifiers; this module does not implement streaming response messages.

The core checks bounds, lengths, structure, depth, buffer capacity, and numeric key types. It **does not check UTF-8, application schema, permissions, contract fingerprint, key uniqueness, or query semantics**. A string payload remains a byte span. The JS materializer decodes UTF-8 with `fatal: true, ignoreBOM: true`, retaining U+FEFF within the string. The JS encoder rejects unpaired UTF-16 surrogates and `-0` to avoid losing data during conversion to supported types.

Duplicate numeric keys are retained in the tape. Materialization into a JS `Map` uses normal `Map.set` behavior: the last value replaces the preceding one. The tested query fixtures contain no duplicate keys.

## Tape representation

One token occupies **16 bytes**, comprising four little-endian `u32` words:

| Word | Purpose |
|---|---|
| `kind` | `0=nil`, `1=u32`, `2=string`, `3=bin`, `4=bool`, `5=array`, `6=map` |
| `value` | `u32`/`bool` value, payload length, or element/pair count |
| `payloadOffset` | String/bin offset relative to the beginning of the supplied source buffer |
| `subtreeEnd` | Index of the first token after the current subtree |

Tokens are in preorder. A scalar has `subtreeEnd=index+1`. An array is followed by its elements; a map is followed by alternating keys and values. The core parser creates no separate JS `Map`, string, or array objects. Together, the tape and byte source retain the data needed for re-encoding.

Maximum depth is 64; the root has depth 0. The encoder chooses the shortest unsigned-integer/length representation. It therefore reproduces every measured fixture byte for byte, but may normalize a valid noncanonical input representation.

## JS API and lifetime

`codec.mjs` imports neither the filesystem nor npm packages and runs in Node and browsers. The caller supplies bytes or a previously compiled `WebAssembly.Module`:

```js
import { createCodec } from './codec.mjs';

const wasmBytes = await fetch('./dist/lita-codec.wasm').then(r => r.arrayBuffer());
const codec = await createCodec(wasmBytes);

const query = new Map([[1, 1], [2, 'req-1'], [3, 0]]);
const bytes = codec.encodeMap(query);
const value = codec.decodeMap(bytes);

const bundle = codec.parseToTape(bytes);
const rebuilt = codec.encodeTape(bundle);
```

`encodeMap`, `encodeTape`, and `copyWire*` return **owned** `Uint8Array` values. `parseToTape` and `copyTape*` return `{source: Uint8Array, tape: Uint32Array, count}` with independent copies of both buffers. Byte values inside the `decodeMap` result are copied too. Results survive subsequent arena use. The names `encodeMap`/`decodeMap` describe the main query-AST use case; they also accept/return scalars and arrays in the supported profile.

Staging APIs are available to measure copying and the core separately:

| Stage | Input work | Result |
|---|---|---|
| `stageWire(bytes)` | Copy wire into the arena and reserve tape | Opaque handle |
| `runParse(handle)` | One JS→WASM transition; bytes already in memory | Token count |
| `copyTape(handle)` | Copy tape/source out | Owned bundle |
| `stageTape(bundle)` | Copy tape/source into the arena and reserve output | Opaque handle |
| `runBuild(handle)` | One JS→WASM transition; tape already in memory | Output byte count |
| `copyWire(handle)` | Copy prepared output out | Owned bytes |

`prepareMap(value)` separately builds owned tape from a JS value. Complete `encodeMap` includes this JS mapping, staging, WASM work, and output copying. Complete `decodeMap` includes staging, WASM work, and JS object creation. A future generated adapter could write or read tape directly; it is not implemented here.

Any subsequent `stage*`, `encode*`, `decodeMap`, or `parseToTape` operation on the same instance **invalidates previous handles**. Repeated `run*` operations on a valid handle are allowed. Copying before a successful `run*`, after an error, or through a stale/foreign handle is rejected. Independent staged operations require separate codec instances.

The wrapper reserves at most one token per input byte. This avoids a preliminary token-counting pass but can consume substantial arena space for large strings. Exhausting the fixed arena returns an error rather than growing memory.

## Batch API

```js
const handle = codec.stageWireBatch(listOfWireBytes);
const totalTokens = codec.runParseBatch(handle); // One WASM call for the entire batch.
const bundles = codec.copyTapeBatch(handle);

const build = codec.stageTapeBatch(bundles);
const totalBytes = codec.runBuildBatch(build);   // One WASM call for the entire batch.
const outputs = codec.copyWireBatch(build);
```

`handle.count` is the message count. `run*Batch` return values are total token/byte counts, not message counts. Batching does not change the transport format or combine queries semantically. The wrapper places descriptors, sources, tapes, and outputs for all entries in nonoverlapping arena regions.

## Raw WASM ABI

Public functions return a positive size or a negative error code. `parse_batch`/`encode_batch` return `0` for an empty batch. Partially written data must not be used after an error. `last_error_offset()` returns an input-wire offset for parse or the number of output bytes written for encode; errors in preliminary bounds/overlap checks return offset 0.

```text
parse(source, sourceLength, tape, tapeCapacityTokens) -> tokenCount | negativeError
encode(tape, tokenCount, source, sourceLength, output, outputCapacityBytes) -> byteCount | negativeError
parse_batch(descriptors, count) -> totalTokenCount | negativeError
encode_batch(descriptors, count) -> totalByteCount | negativeError
```

All arguments are `u32`. Pointers are bounded by linear memory and must be at least `ARENA_BASE`; tapes and descriptors are four-byte aligned. A parse descriptor contains six `u32` words: `source, length, tape, capacityTokens, result, errorOffset`. An encode descriptor contains eight: `tape, tokenCount, source, length, output, capacityBytes, result, errorOffset`. The `result` field is read as **signed i32**. A batch stops on the first error; subsequent entries are not processed.

**Raw ABI caller requirement:** the memory layout must be checked in advance; regions belonging to different batch entries must not overlap. In particular, one entry’s output/tape must not overlap another entry’s source, tape, or output. The core checks each call’s bounds, overlap within an entry, and overlap with the entire descriptor block. The hot path does not check every pair of regions across different entries. The JS wrapper constructs a nonoverlapping layout. The raw ABI supports trusted buffer placement; it is not a general validator for arbitrary aliased memory layouts.

| Code | Error |
|---|---|
| `-1` | Invalid bounds/size/alignment |
| `-2` | Truncated input |
| `-3` | Unsupported MessagePack type |
| `-4` | Depth exceeded |
| `-5` | Insufficient tape capacity |
| `-6` | Insufficient output capacity |
| `-7` | Map key is not a positive u32 |
| `-8` | Invalid tape structure |
| `-9` | Bytes after the completed root value |
| `-10` | Prohibited region overlap |

## Build and checks

```sh
cd lita/benchmarks
npm ci
cd ../wasm
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

AssemblyScript and its dependencies are needed only at build time. Execution uses `codec.mjs` and the built `.wasm`. The neighboring benchmark dependencies are needed for compatibility checks. In a clean checkout, run the commands in order: `npm test` requires the preceding build. The build verifies the absence of imports and records source/module SHA256 hashes in `dist/build-info.json`.

`test.mjs` uses the existing query fixtures and neighboring msgpackr installation as a reference for checks, not to execute the codec. Checks cover all 128 queries, all their truncated prefixes, lengths and u32 values at encoding boundaries, str32/bin32/array32/map32, Unicode, depth, bounds/overflow, invalid tapes, descriptor overlaps, failed batches, stale handles, and owned-buffer lifetime. Each run writes an ignored `dist/self-test.json`. The historical [build receipt](../benchmarks/wasm-query-results/build-info.json) and [self-test receipt](../benchmarks/wasm-query-results/self-test.json) used by the published benchmark are retained separately. These checks establish coverage of the tested cases; they do not replace an audit or fuzzing of a production codec.

Performance is measured by the separate `../benchmarks/wasm-query-run.mjs` runner. The complete JS-facing path must be compared separately from the resident batch kernel: the latter excludes staging, JS mapping, object creation, and output copying. Speedups are not assumed before measurement.
