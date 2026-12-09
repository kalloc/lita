# Lita Wire Contract

> **Update 2026-12-09:** the new binary representation without key names is defined in [NUMERIC_WIRE.md](NUMERIC_WIRE.md), draft-0.4. It replaces the string map keys, protocol enum encoding, and root names described below. The type and lifecycle rules below remain the foundation unless the new document explicitly refines them. Transport bindings are defined in [TRANSPORTS.md](TRANSPORTS.md). The named [JSON profile](JSON_STREAM.md) retains representation 0.3.

**Version:** draft-0.3. **Date:** 2026-12-08. **Status:** a concrete proposal; no implementation.
The user's direction: a binary schemaless codec for servers and browsers, with a distinct `Stream<T>` type.
All numeric assignments and limits below apply only within this draft; public compatibility is not yet promised.
This document refines [BINARY_STREAMS.md](BINARY_STREAMS.md); the older NDJSON examples describe draft-0.1.

## 1. Scope and Codec Selection

One unidirectional logical body contains messages for one operation and has its own prefix.
It is an HTTP request/response body or a logical channel of a future transport, rather than a physical TCP connection.
An HTTP request and response each begin their own body independently; a subsequent request does not continue an earlier body.
Proposed codec IDs: `1 = MessagePack`, `2 = CBOR`; all other values are rejected.
Following the [benchmark](BENCHMARKS.md), MessagePack with msgpackr is proposed for the first binary prototype; CBOR remains an alternative when standard BigInt/decimal representations take priority. Measurements do not replace the verification of the full wire profile, which has not yet been performed. An implementation may support one of the specified codec IDs and explicitly reject the other.
The profile requires neither `.proto` files nor a codec generated for each payload; the API schema retains its own responsibilities.

## 2. Prefix and Frames

The prefix is exactly eight bytes and is parsed without invoking the MessagePack/CBOR decoder.

| Offset | Size | Contents |
|---|---|---|
| 0 | 4 | ASCII `LITA`: `4c 49 54 41` |
| 4 | 1 | Major version: `0` |
| 5 | 1 | Minor version: `3` |
| 6 | 1 | Codec ID: `1` or `2` |
| 7 | 1 | Flags: `0`; any other value is invalid in this draft |

This is followed by repeated frames: `uint32 big-endian byte_length` and exactly `byte_length` bytes of one event.
The length prefix is not part of the encoded event; `1 ≤ byte_length ≤ 1 048 576` (1 MiB).
A frame must contain exactly one event object, with no trailing bytes or second value.
Frames are self-contained: decoding does not depend on dictionaries or record structures from previous frames.
Reads may be fragmented arbitrarily: a prefix or frame may arrive in parts, and one read may contain several frames.
A stream of items is carried by events; a native array with a declared size does not represent an entire unfinished `Stream<T>` [1].

The receiver first checks the magic, exact version, codec ID, and flags, then reads the frames.
The HTTP client selects the codec through the request prefix; a successful binary response uses the same codec and version.
An unsupported prefix is rejected before decoding; codec guessing and automatic fallback are forbidden.
`Content-Type: application/octet-stream` is proposed for HTTP; the specific media type remains open.
An unsupported version/codec yields HTTP `415`; a syntactically recognized profile allows the `reject` event described below.

## 3. Common Value Model

| Value | Common profile rule |
|---|---|
| Map | String keys only; unique within the map; key order does not change the meaning. |
| String | Strict UTF-8; invalid sequences and unpaired surrogates during encoding are rejected. |
| Array | A finite sequence of values; its size is declared in the codec. |
| Null / bool | Distinct values; `null` differs from an absent key. |
| Integer | An exact mathematical value in the common range `[-2^63, 2^64-1]`. |
| Float | Finite IEEE 754 float64 only; `NaN`, infinities, and float16/32 are outside the profile. |
| Bytes | MessagePack bin / CBOR byte string; `Uint8Array` in JavaScript. |
| Special | Only the explicitly listed BigInt, Decimal, I64, U64, and StreamRef types below. |

Unicode normalization is not performed; keys are compared by their exact character sequence.
Duplicate keys must be detected before an entry is lost while constructing a map; “last wins” is not allowed [2].
The SDK uses a safe map model: a key such as `__proto__` remains an ordinary data key.
`undefined`, functions, cyclic references, and arbitrary host-language objects are outside the profile; conversion requires an explicit API rule.
The sign of float64 `-0` is preserved; a finite floating-point value is not rounded to float32.
CBOR uses definite-length containers; indefinite lengths and unspecified tags are rejected.
MessagePack extensions outside the table below, including third-party records, are not part of this profile.

## 4. Numeric Value and API Type

The generic codec preserves an integer's value but does not recover the original host type `int8/int64/u64` from a compact number.
For example, the ordinary MessagePack number `1` does not by itself establish that the original field had type `i64` [1].
The JS representation of a generic integer is `Number` within `±(2^53-1)`, and `BigInt` outside that range; the value is always exact.
Decoding a large integer through `Number` first and converting it to `BigInt` afterward is forbidden.
A value declared to be an integer cannot be passed as an unsafe JS `Number`; an exact type is required.
An explicitly declared Float64 accepts any finite float64 value, including a mathematically integral value; this is a different numeric semantic.
Explicit extensions preserve the API identity of `I64/U64`, regardless of the value's magnitude.
The generic SDK preserves the tagged wrapper and `BigInt` value; an API SDK may expose `bigint` while retaining the type in its schema binding.
This refines the draft-0.2 proposal: native integer width alone is insufficient to provide identical type semantics across both codecs.
The main comparative benchmark uses safe integers and finite floats; precision and special types are checked separately.
Preserving a value, preserving its API type, and producing identical encoded bytes are three separate checks.

## 5. Special Types

The MessagePack extension codes below are assigned locally by Lita; the application extension mechanism is described in the specification [1].
CBOR tags `63000–63002` are experimental assignments in this draft; no IANA registration is claimed [3].
An unknown extension/tag in a required value is a profile error, not an ordinary object or `null`.

| Type | MessagePack ext | CBOR | Value/body |
|---|---|---|---|
| StreamRef | `1` | tag `63000` + bytes | Exactly 6 bytes: `streamId:u32be`, `mode:u8`, `order:u8`. |
| BigInt | `2` | tags `2/3` + bytes | MessagePack: a sign byte and minimal unsigned magnitude in big-endian order; CBOR uses standard bignum semantics [2]. |
| Decimal | `3` | tag `4` + array | MessagePack: `exponent:i32be` followed by a BigInt body; CBOR: `[exponent, coefficient]` under RFC 8949 [2]. |
| I64 | `4` | tag `63001` + bytes | Exactly 8 bytes of signed two's-complement big-endian data. |
| U64 | `5` | tag `63002` + bytes | Exactly 8 bytes of unsigned big-endian data. |

For StreamRef, `streamId` is in the range `1..2^32-1`; `mode=0` means finite, and `mode=1` means open.
`order=0` means the logical source order or requested sort order; `order=1` means readiness order.
Other mode/order values are invalid; the query selection and description of `T` are not repeated in the reference body.
Items are self-describing at the codec level; the API layer additionally checks conformance to schema `T`.

MessagePack BigInt uses sign `0` for nonnegative values and `1` for negative values; a leading zero is forbidden.
Zero has sign `0` and an empty magnitude; negative zero is forbidden; the magnitude is at most 4096 bytes.
Both profiles share the limit `abs(value) < 2^(8×4096)`; for CBOR tag 3, the resulting negative value is checked.
CBOR BigInt retains its semantic tag even for small values; negative tag `3` represents `-1-n`, not `-n` [2].
SDK BigInt always produces `bigint`; I64/U64 values are additionally checked against their respective ranges.
Decimal equals `coefficient × 10^exponent`; exponent is signed i32, and coefficient is an exact BigInt within the stated budget.
In CBOR, the coefficient is encoded as an ordinary integer if it fits the common range, and as a bignum otherwise.
The SDK preserves the pair without rounding or scale normalization; the coefficient always becomes BigInt on decoding.

## 6. Event Envelope and Identifiers

An event is a map containing required `op`, `requestId`, and `seq` fields, plus the fields from its row in the table.
`requestId` is an ASCII string of 1–64 bytes, using characters `[A-Za-z0-9._:-]`; a repeated execution receives a new ID.
An ID grants no access rights: operations and commands are bound to an authenticated context.
`seq` is an integer in `0..2^53-1`, increasing consecutively in each direction of this operation, starting at zero.
The first client→server frame is `query`; the first server→client frame is `start` or `reject`.
`branchId` is a unique root response name; `streamId` is assigned by the server and is not reused within an operation.
Each stream has its own `itemSeq`: it starts at zero, has no gaps, and increases by one for each emitted item.
All counters must remain exact; wrapping is forbidden, and budget/range exhaustion requires termination before overflow.

| Op | Name | Additional fields |
|---|---|---|
| `1` | `query` | `select`; optional `options` requesting a flow mode. |
| `16` | `start` | `branches`: an array of branchId values; `flow`: `transport` or `credit`. |
| `17` | `result` | `branchId`, `data`; data may declare StreamRef values. |
| `18` | `error` | `branchId`, `error`; a terminal root computation outcome. |
| `19` | `stream_item` | `streamId`, `itemSeq`, `data`; optional `position` for the original index. |
| `20` | `stream_end` | `streamId`, `status`; also `error` for error/cancelled. |
| `21` | `complete` | `status`, `reason`, `summary` as specified in section 8. |
| `22` | `reject` | `error`; the request is not accepted, and neither `start` nor `complete` follows. |
| `32` | `credit` | `streamId`, `items`; client→server only, when credit mode has been agreed. |
| `33` | `cancel` | `target`: `request` or `stream`; stream targets require `streamId`. |

The optional `meta` field is a map with no effect on semantics; the receiver may ignore it after validating its values.
An unknown op, unknown required extension, incorrect direction, or extra field outside `meta` is a protocol error.
`error` contains string fields `code` and `message`, plus an optional bool `retryable`; internal stack traces are not transmitted.
Cancellation uses code `CANCELLED`, and a deadline uses `DEADLINE_EXCEEDED`; the full query grammar is outside the wire contract.

## 7. Roots, Streams, and Ordering

`start.branches` is nonempty and contains all expected roots; each receives exactly one `result` or `error`.
`result` completes resolution of the root value; streams inside it continue running.
A StreamRef in `result` or `stream_item` implicitly opens a new stream; its declaration always precedes its events.
Each reference is declared exactly once and has one owner: a root or a particular item of a parent stream.
StreamRef values in client arguments and repeated ID declarations are invalid; an ordinary map is not interpreted as a reference.
The server registers every descendant in a frame before publishing it; the client does so before processing the next frame.

`stream_end.status` is `success`, `error`, or `cancelled`; this is the stream's only terminal outcome.
For success, the error field is absent; cancelled requires code CANCELLED; error uses a different code.
No further items are allowed for that stream afterward; successfully or partially received values are not withdrawn.
Completion or failure of a parent producer does not close descendants that have already been declared.
Only explicit subtree cancellation propagates to them, with a separate outcome for each stream that is still active.
`complete` is allowed after every root outcome and every dynamically declared `stream_end`; no operation messages follow it.

Different streams may interleave freely; within a stream, `itemSeq` always reflects the actual emission order.
For `order=0`, that order must preserve the declared sort order; waiting for an earlier item is allowed.
For `order=1`, ready items are emitted independently; `position`, when present, carries the original index and does not replace `itemSeq`.
The filter runs on the server before emission; rejected candidates do not consume an `itemSeq`.
`open` does not promise finiteness; sorting such a stream requires a window or boundary, rather than waiting for an entire infinite source.
A nullable stream with value `null`, a `null` item, and an empty stream closed successfully are distinct states.

### Nested Stream Example

The following is a diagnostic representation of events in one response. `StreamRef(...)` denotes a special codec type, not a user map.

| seq | Event | Meaning |
|---:|---|---|
| 0 | start, branches=[posts] | One root selection is declared. |
| 1 | result posts: StreamRef(10, finite, ready) | The root is resolved; stream 10 is open. |
| 2 | stream_item 10, itemSeq=0: {id: 42, comments: StreamRef(11, finite, ready)} | The item declares a separate comments stream, 11. |
| 3 | stream_end 10, success | The parent has finished emitting; stream 11 continues running. |
| 4 | stream_item 11, itemSeq=0: {text: hello} | The descendant emits data after the parent has finished. |
| 5 | stream_end 11, success | All declared streams have ended. |
| 6 | complete, success, finished | roots={total:1,succeeded:1,failed:0,cancelled:0}; streams={opened:2,succeeded:2,failed:0,cancelled:0}. |

For reference 10, the MessagePack extension 1 body is `00 00 00 0a 00 01`; these are six payload bytes without the extension header. With the mode/order values specified here, the generic MessagePack extension header is `c7 06 01`. A `complete` event between seq 3 and seq 5 would be premature.

## 8. Exact Completion and Summaries

`summary.roots = {total, succeeded, failed, cancelled}`; `summary.streams = {opened, succeeded, failed, cancelled}`.
Counters are nonnegative safe integers; root outcomes sum to total, and stream outcomes sum to opened.
A root `result` increments roots.succeeded, `error(CANCELLED)` increments cancelled, and other errors increment failed.
Stream outcomes are counted from `stream_end.status`; an error with DEADLINE_EXCEEDED counts as failed.
A late stream error does not rewrite roots.succeeded: it is reflected in streams.failed and the overall status.

Let `S = roots.succeeded + streams.succeeded`, `F = roots.failed + streams.failed`, and `C = roots.cancelled + streams.cancelled`.
The rules for `complete.status` apply from top to bottom:

1. Cancellation of the entire operation was accepted before completion → `cancelled`.
2. `F + C = 0` → `success`.
3. `F + C > 0` and `S > 0` → `partial`.
4. Otherwise → `failed`.

`partial` means a combination of successful and unsuccessful protocol outcomes, not a guarantee of a useful number of items.
`reason` is `cancelled` for accepted cancellation of the entire operation, `deadline` when the overall deadline was reached, and `finished` otherwise.
At the deadline, unfinished roots receive error and streams receive stream_end(error), with code DEADLINE_EXCEEDED.
Cancelling one stream prevents overall success; results that have already closed successfully remain successful.
After `complete`, cancellation does not change the outcome; the server must linearize the completion/cancellation race.
EOF after `start` without `complete` means `incomplete`, even if all known results have been received.
`reject` is a separate terminal refusal before acceptance; EOF after a complete reject event is not incomplete.

## 9. Control Flow and HTTP

The base HTTP profile has one query frame in the request body and a response containing start/result/stream events/complete.
The default is `flow=transport`: response-body backpressure and an overall abort through fetch; per-stream control is absent.
`flow=credit` is available only with an agreed return channel; requesting this mode without support is rejected.
Binary WebSocket or a separate control API are options; their body, authentication, and command-ordering bindings have not yet been specified.
Commands preserve the operation's client→server seq; the transport binding must deliver them in that order.

In credit mode, a new stream starts with zero credit; `items` adds 1–65535 permits, and outstanding credit must not exceed 65535.
Each `stream_item` consumes one; frame limits and the overall buffer budget additionally limit the number of bytes.
`result`, `error`, `stream_end`, and `complete` do not require stream credit; general transport backpressure still applies.
Cancelling a stream cancels its active descendants even if the parent itself has already ended; repeating the command with a new seq is idempotent.
An unknown streamId or repeated old seq is a protocol error that terminates the operation, not a redelivery.
Items already in flight may arrive after cancel is sent; no items may arrive after the corresponding terminal event.
A broken connection triggers best-effort cancellation; acknowledgment over an unavailable channel is not promised.

## 10. Budgets and Invalid Input

The draft's base ceilings are a 1 MiB frame, container depth 64, and a total of 100 000 values/keys per frame.
Map keys are at most 1024 UTF-8 bytes; there may be at most 4096 active StreamRef values; the outgoing encoded-frame queue is at most 8 MiB.
The decoder checks declared sizes before allocating arrays/buffers; the budget also applies to extensions and terminal messages.
The server sets operational limits on computation, total duration, and operation memory, and may impose stricter limits.
A bounded reserve is required for terminal events; exhausting the data queue must not itself block completion.
Invalid UTF-8, duplicate keys, invalid tags/ops, size/depth overflow, or trailing frame bytes stop decoding.
Before start, reject is possible for a known profile; after start, protocol corruption aborts the operation without a false complete(success).
Compression, shared dictionaries, resumption, and multiple operations within one body are outside this profile.

## 11. Contract Verification

Separate vectors are needed for frame fragmentation, unknown codes, duplicate keys/UTF-8, size boundaries, and exact extensions.
The generic benchmark and API-type identity tests run separately, on the server and in a real browser.
The key lifecycle test has a completed parent and a still-active nested stream; complete is forbidden until the descendant's terminal event.
A late stream error/cancellation must rule out overall success; EOF without complete must preserve incomplete.
Benchmark results do not automatically establish correctness of the wire contract; the protocol itself has not yet been implemented.

## Sources

1. [MessagePack specification](https://github.com/msgpack/msgpack/blob/master/spec.md).
2. [RFC 8949: CBOR](https://www.rfc-editor.org/rfc/rfc8949.html).
3. [IANA CBOR Tags](https://www.iana.org/assignments/cbor-tags/cbor-tags.xhtml). The Lita assignments here have not been registered.
