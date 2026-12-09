# WASM codec: direct memory access and query materialization

`codec-fast.mjs` is a JS wrapper for **the same** `dist/lita-codec.wasm` as `codec.mjs`. The MessagePack format, tape ABI, and core code are unchanged. `query-adapter-fast.mjs` adds reading of tape directly into the final named query AST. The previous wrapper and historical benchmark sources are retained for reproducible comparison.

Measurement results are in [WASM_FAST_BENCHMARKS.md](../benchmarks/reports/WASM_FAST_BENCHMARKS.md); run commands and measured-operation boundaries are in [WASM_FAST_README.md](../benchmarks/WASM_FAST_README.md). This document specifies the API contract; use the report to assess speedups for a particular operation.

## What changed

During encoding, JS traverses the source value once and writes tokens directly into WASM linear memory. Strings are encoded through [`TextEncoder.encodeInto`](https://developer.mozilla.org/en-US/docs/Web/API/TextEncoder/encodeInto) directly into the payload region. The wrapper verifies that the entire string was encoded. Byte values are copied there using `Uint8Array.set`. The future MessagePack size is calculated in the same traversal.

There are no intermediate JS token arrays, separate UTF-8 buffers for each string, chunk concatenation, or subsequent staging of these structures. After preparation, one core `encode` call runs. `encodeMap` copies the completed result into an owned buffer; `encodeMapView` returns a view without this final copy.

During decoding, **input bytes are still copied into WASM memory**, followed by one `parse` call. `decodeMap` creates an ordinary JS tree with numeric `Map` values. For a named query AST, resident tape can be passed directly to the query adapter, avoiding an intermediate `Map` tree.

JS and WASM access the same linear memory through typed-array views, using the ordinary [`WebAssembly.Memory`](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Memory) mechanism. `SharedArrayBuffer` is not used in this synchronous scenario. The wrapper changes do not eliminate UTF-8 encoding, final JS object construction, or internal transport copies.

## Primary API

```js
import { createCodecFast } from './codec-fast.mjs';
import { createQueryAdapter } from './query-adapter-fast.mjs';

// Inputs already obtained by the application:
// wasmBytes: BufferSource containing dist/lita-codec.wasm;
// descriptor: parsed query-contract.json;
// contractBytes: 32 SHA256 bytes for this contract;
// contractBase64: the same fingerprint in base64.

// Performed once, before message processing and the measured loop.
const module = await WebAssembly.compile(wasmBytes);
const codec = await createCodecFast(module);
const queryAdapter = createQueryAdapter({
  descriptor,
  contractBytes,
  contractBase64,
});

// numericQuery is a prepared numeric tree of Maps/Arrays/scalars.
const ownedWire = codec.encodeMap(numericQuery);
const numericResult = codec.decodeMap(ownedWire);
const namedResult = codec.withParsedTape(
  ownedWire,
  queryAdapter.materializeTape,
);
```

Both modules work in Node and browsers; neither imports the filesystem or npm packages. The application chooses how to obtain `wasmBytes` and the contract. `createCodecFast` accepts bytes or a prepared `WebAssembly.Module`; when given bytes, compilation occurs inside the factory. The factory always instantiates the module once.

| API | Result and lifetime |
|---|---|
| `createCodecFast(bytesOrModule, options?)` | Asynchronously creates an independent instance and its fixed memory |
| `encodeMap(value)` | Owned `Uint8Array`; survives later codec use |
| `encodeMapView(value)` | Borrowed `Uint8Array`; valid until the next operation on this codec’s arena |
| `decodeMap(wire)` | Owned JS tree; every `bin` value in the result is copied |
| `withParsedTape(wire, consume)` | Calls `consume({ tape, source, count })` synchronously; returns the callback result |
| `createQueryAdapter({ descriptor, contractBytes, contractBase64 })` | Builds ID tables once and returns `{ materializeTape }` |

The names `encodeMap`/`decodeMap` describe the main query-AST use case but also permit supported scalars and arrays. The fast wrapper does not export the old wrapper’s staging/batch API. The kernel itself retains its previous exports; its ABI is documented in [README.md](README.md).

## Owned and borrowed results

The owned API supports retaining results, queues, and asynchronous processing: a new codec call does not change previously returned bytes or decoded trees.

`encodeMapView` gives a view into reusable memory. Treat it as **read-only**, even though JavaScript technically permits writes to a typed array. The view becomes invalid at the next arena operation, including one that fails. Reading an element does not automatically check for staleness. Do not retain this result across `await` or pass it to a consumer that holds the bytes after returning without a separate copy or another agreed lifetime-management mechanism.

```js
const borrowedWire = codec.encodeMapView(numericQuery);

// Synchronous reads, before the next codec access.
const byteLength = borrowedWire.byteLength;
const firstByte = borrowedWire[0];

// If the data is needed later, make the copy now.
const retainedWire = Uint8Array.from(borrowedWire);
```

For an ordinary owned result, use `encodeMap` directly; a manual copy is needed only with the borrowed interface. Speed comparisons between borrowed and owned APIs must account for their different contracts.

`withParsedTape` passes two borrowed views: `tape` starts at token zero, and its `payloadOffset` is relative to the beginning of `source`. The callback must finish reading synchronously and must not retain the views. Returning a thenable/Promise is rejected. A nested arena-operation call on the same codec from the callback is also rejected. These checks do not turn a retained view into a safe owned object or cancel asynchronous work already started by the callback.

A previous valid `encodeMapView` result can be passed immediately to `decodeMap` or `withParsedTape`: input `Uint8Array.set` safely handles overlapping regions before tape is written. Using such a view as a `bin` leaf in a new encode is rejected because traversal could overwrite the input; obtain an owned copy first.

The WASM instance and `WebAssembly.Memory` object are hidden inside the wrapper. Application code cannot call `memory.grow(0)` on them and detach cached views. Each independent arena context used concurrently requires its own codec.

## Direct query adapter

The adapter supports the experimental **`lita/query-ast/0.5`**, format 1 profile: method calls, `string`/`u32` arguments, and nested projections. Model, field, API, method, and argument IDs come from the supplied descriptor. Tables are created during initialization; textual DSL is not parsed on the hot path.

`materializeTape` combines semantic validation and final object construction. It checks the header, fingerprint, valid record keys, methods, arguments, nested-selection types, and repeated selections. Duplicate binary map keys have the same semantics as materialization into a JS `Map`: the last value wins, and argument order follows each key’s first occurrence. Strings in overwritten values are also checked for UTF-8 validity.

The result contains only owned objects, arrays, JS strings, and scalars; source/tape views do not escape. The adapter reuses small internal index arrays and rejects reentrant calls.

`materializeTape` must receive **structurally validated kernel tape**. It is not intended for arbitrary token arrays written by caller code. `parse` performs complete structural and bounds checking, after which the adapter checks query semantics.

This is a handwritten, descriptor-driven adapter. A general server-code generator, query execution, filters, stages, an extended named AST with aliases, and streaming-response handling are not implemented here. The direct named path gains from fewer intermediate objects and repeated checks; the gain cannot be attributed entirely to fewer byte copies.

## Supported values and memory limits

The wire subset matches the original kernel:

- `u32`, including `0`; `Map` keys are integers from `1` through `4294967295`.
- UTF-8 strings and `Uint8Array` as `bin`.
- Arrays, numeric maps, `null`, `false`, `true`.

Negative and fractional numbers, `-0`, `BigInt`, int64/uint64, MessagePack extensions, and other types are rejected. The encoder rejects unpaired UTF-16 surrogates and cyclic containers. Materializers decode UTF-8 with `fatal: true, ignoreBOM: true`; U+FEFF in the data is retained. Maximum depth is 64, with root depth 0. Having `i64`, `decimal`, and streams in the service model does not mean this query codec already supports their response payloads.

Each kernel instance has a fixed **8 MiB**, without memory growth; the first 64 KiB is excluded from the arena. By default, encode reserves **65 536 tokens × 16 bytes = 1 MiB** for tape. Payload and output MessagePack follow it. The reserve avoids a separate token-counting pass and tape movement. Its size can be selected at creation:

```js
const codec = await createCodecFast(module, {
  tapeCapacityTokens: 65536,
});
```

Token count and total payload/output size are bounded by available memory. Exceeding capacity returns an error rather than resizing. A larger tape reserve leaves less room for payload and output.

Decode still reserves up to one token per input byte: approximately `N + 16N` bytes plus alignment and arena start. This upper bound avoids preliminary counting; large strings may exhaust the arena sooner than their actual token count suggests. Downloaded `.wasm` size and these working-memory requirements are different metrics.

## Checks and measurements

First follow the [build instructions](README.md#build-and-checks) to install the compiler and shared test dependencies and create the ignored `dist/lita-codec.wasm`. Then run the fast-wrapper checks from the directory containing `lita`:

```sh
node lita/wasm/codec-fast-test.mjs
node lita/wasm/query-adapter-fast-test.mjs
```

In the completed checks, the wrapper passed **19 308 assertions** and the query adapter **635 assertions**. Adapter checks cover 128 query variants, all eight contract methods, reordered keys, 40 invalid semantic variants, 52 duplicate-map-key and UTF-8 cases in overwritten values, and preservation of owned results.

Compile, instantiate, byte loading, and lookup-table construction happen before measured loops. Per-message preparation time, required copies, UTF-8, and final result construction remain inside the relevant measured operation. The CPU benchmark does not measure transport latency; the linked reports provide reproducibility details and separate owned/borrowed API comparisons.
