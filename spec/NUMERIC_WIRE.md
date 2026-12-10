# Lita: Binary Profile Without Key Names

> This document retains binary source profile 0.4. Current [0.6 sessions](PROTOCOL_0_6.md)
> also support [named JSON dictionaries](JSON_0_6.md), with schema-aware mapping
> and validation in the encoder/decoder. The no-key-names rule below applies to
> numeric binary representations; it does not apply to JSON.

**Date:** 2026-12-09. **Version:** binary wire draft-0.4, source profile. **Status:** the MessagePack codec, strict event validation, byte framing, and lifecycle validation are implemented in SDK 0.1; the query executor is not yet implemented.

The user's requirement is that the binary representation must not transmit key names. In this profile, **all maps have integer keys**, including event envelopes, nested values, errors, and summaries. Names are not transmitted through a separate dictionary or mapping table.

This document defines the numeric binary representation, common value types, event codes, limits, and operation lifecycle. It consolidates the still-applicable rules from the superseded string-key binary draft; no separate older wire document is required. The [named JSON profile](JSON_STREAM.md) remains `lita-0.3` and has its own representation. The [query notation](NOTATION.md) remains 0.4; sharing a number with binary wire does not make them a single version.

[SDK 0.1 for Go, JavaScript, and Python](../libs/README.md) defaults to the **AST profile 0.5** from [BINARY_QUERY.md](BINARY_QUERY.md). It inherits this document's numeric envelopes and responses, but replaces source in `query.select` with a numeric query tree. The source profile 0.4 described here is available through a separate explicit setting. [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md) defines the implemented SDK's exact rules, including limits and version bindings. CBOR remains a design profile and is not implemented in SDK 0.1.

SDK 0.2 additionally provides [session profile 0.6](PROTOCOL_0_6.md), which extends
these common types and lifecycle with schema selection, built-in discovery,
authorization, and updates. [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) defines
connection/header binding by hash and compact application requests. Those session
rules do not change the standalone 0.4/0.5 encodings described here.

## 1. What Can Be Read Without a Schema

A generic MessagePack/CBOR decoder reads a tree of `Map<integer, Value>`, arrays, strings, numbers, bool, null, and extensions. A model description is not required to determine value types and boundaries. MessagePack permits objects as map keys; Lita itself imposes the restriction to positive integers [1].

Understanding the purpose of a protocol field requires the protocol contract. Restoring selected data's names requires the original query plan. A number alone cannot reveal a field name, domain model type, or access rules. A separate binary codec need not be generated for each model.

Strings remain valid **values**: message text, a request identifier, an error code, or filter source. In the source query form, field names still occur inside the DSL string. This profile removes string container keys; it is not a fully numeric query-language AST. It does not assign numeric IDs to methods or arguments.

## 2. Negotiation and Boundaries

A binary byte stream in source profile 0.4 retains the eight-byte prefix, followed by frames of `u32be length + encoded event`:

```text
4c 49 54 41 00 04 01 00   # LITA, major=0, minor=4, MessagePack, flags=0
4c 49 54 41 00 04 02 00   # LITA, major=0, minor=4, CBOR, flags=0
```

WebSocket selects `lita.v0.4.msgpack` or `lita.v0.4.cbor`. One binary message contains exactly one encoded event, without a LITA prefix or additional length. This is the message payload, not a complete network WebSocket frame.

The proposed HTTP types are `application/vnd.lita.stream;version=0.4;codec=msgpack` and the variant with `codec=cbor`. These assignments are experimental. Version 0.3 does not designate the new format, even if a receiver can read both. Implicit guessing based on the first keys is forbidden. Negotiation details are in [TRANSPORTS.md](TRANSPORTS.md).

The **AST profile 0.5**, selected by default in the SDK, uses prefix `4c 49 54 41 00 05 01 00`, WebSocket subprotocol `lita.v0.5.msgpack`, and media type `application/vnd.lita.stream;version=0.5;codec=msgpack`. The selected profile determines the shape of `select`; the SDK neither converts DSL text into an AST nor guesses the version from the contents. The CBOR identifiers above are retained as design assignments: SDK 0.1 rejects codec ID `2`.

The SDK creates byte frames and parses them incrementally with arbitrary input fragmentation. For WebSocket, the codec emits or accepts one event without outer framing. Opening HTTP/WebSocket/pipe channels, negotiating headers, delivering commands, and starting or cancelling computations are application responsibilities; lifecycle validation does not itself execute a query or close a connection.

### Byte-Stream Framing

Each unidirectional operation body starts with its own eight-byte prefix: ASCII `LITA`, major version, minor version, codec ID, and flags. The four fields after the four-byte magic are one byte each. The flags byte must be zero. The selected profile fixes every byte; unsupported versions, codecs, or flags are rejected before event decoding. An HTTP request and response each begin a separate body; a later request does not continue an earlier body's frames. The transport binding selects input and output representations independently.

Each frame contains a `uint32` big-endian byte length followed by exactly one encoded event. Length is in `1..1048576`; the length prefix is not part of MessagePack. Trailing bytes or a second encoded value are invalid. The receiver checks the length before allocating a payload buffer. Frames are self-contained and cannot depend on dictionaries or record structures from earlier frames.

A read may contain part of the prefix or frame, several frames, or both. The incremental decoder emits each complete event immediately and bounds its incomplete-frame buffer. `finish()` rejects a partial prefix, header, or payload; a complete prefix with no events is valid only at the framing level. Operation completion is checked separately. After a decoder error or `finish()`, further input is rejected.

An unfinished `Stream<T>` is represented by successive events, not by a native array with a declared element count. A large value remains subject to the frame limit; explicitly declared `Stream<Bytes>` values can carry bounded chunks.

## 3. Values and Keys

- Every binary map key is an integer in `1..2^32-1`. Bool, float, the string `"1"`, zero, and negative numbers are invalid keys.
- This requirement applies recursively, including inside `meta` and user values. An array of named pairs is not used as a hidden replacement for a named map.
- Duplicate keys are forbidden by mathematical value, even when the integer uses different valid codec encodings. Validation occurs before a map is collapsed into a host-language object.
- Pair order does not change the meaning. A dump may use ascending keys, but canonicalization for signatures is not defined here.
- The generic SDK preserves numeric keys; in JavaScript this is `Map<number, Value>`, rather than an object that implicitly converts numbers into string property names.
- A generic decoder can represent an unknown numeric key. The event validator separately checks which keys are allowed for the corresponding op. Being able to parse bytes does not authorize execution of an unknown command.
- A dynamic map with string keys from another representation is not automatically converted to binary. An explicit numeric binding is required, or the incompatible value must be rejected before emission. A completely arbitrary string-key dictionary is outside this profile.

Scalar values and explicit special types follow the rules below. There is no record-shape dictionary and no decoder state dependent on previously transmitted names. MessagePack is implemented; the CBOR rules are a separate design profile, not an SDK capability.

### Scalar Values

| Value | Common profile rule |
|---|---|
| Map | Unique positive u32 keys under the rules above; pair order does not change the meaning. |
| String | Strict UTF-8; invalid sequences and unpaired surrogates during encoding are rejected. |
| Array | A finite sequence of values; its size is declared in the codec. |
| Null / bool | Distinct values; `null` differs from an absent key. |
| Integer | An exact mathematical value in the common range `[-2^63, 2^64-1]`. |
| Float | Finite IEEE 754 float64 only; `NaN`, infinities, and float16/32 are outside the profile. |
| Bytes | MessagePack bin / CBOR byte string; `Uint8Array` in JavaScript. |
| Special | Only the explicitly listed BigInt, Decimal, I64, U64, and StreamRef types below. |

Unicode normalization is not performed on string values.
Duplicate keys must be detected before an entry is lost while constructing a map; “last wins” is not allowed [2].
`undefined`, functions, cyclic references, and arbitrary host-language objects are outside the profile; conversion requires an explicit API rule.
The sign of float64 `-0` is preserved; a finite floating-point value is not rounded to float32.
CBOR uses definite-length containers; indefinite lengths and unspecified tags are rejected.
MessagePack extensions outside the table below, including third-party records, are not part of this profile.

### Numeric Value and API Type

The generic codec preserves an integer's value but does not recover the original host type `int8/int64/u64` from a compact number.
For example, the ordinary MessagePack number `1` does not by itself establish that the original field had type `i64` [1].
The JS representation of a generic integer is `Number` within `±(2^53-1)`, and `BigInt` outside that range; the value is always exact.
Decoding a large integer through `Number` first and converting it to `BigInt` afterward is forbidden.
A value declared to be an integer cannot be passed as an unsafe JS `Number`; an exact type is required.
An explicitly declared Float64 accepts any finite float64 value, including a mathematically integral value; this is a different numeric semantic.
Explicit extensions preserve the API identity of `I64/U64`, regardless of the value's magnitude.
The generic SDK preserves the tagged wrapper and `BigInt` value; an API SDK may expose `bigint` while retaining the type in its schema binding.
Native integer width alone is insufficient to preserve an explicit API type across codecs.
JavaScript uses an explicit `Float64` wrapper to retain float semantics, including mathematically integral floats; Python native float and Go float64 carry the same distinction. Encoded output and decoded bytes are owned by the caller and do not change after input mutation or another codec call. The SDK has no borrowed-buffer API.
Preserving a value, preserving its API type, and producing identical encoded bytes are three separate checks.

### Special Types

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
The SDK preserves explicit BigInt/I64/U64 wrappers even for small values; I64/U64 values are checked against their respective ranges. In JavaScript their integer payload is `bigint`. A generic native64 integer and an explicit BigInt extension remain distinct API values.
Decimal equals `coefficient × 10^exponent`; exponent is signed i32, and coefficient is an exact BigInt within the stated budget.
In CBOR, the coefficient is encoded as an ordinary integer if it fits the common range, and as a bignum otherwise.
The SDK preserves the pair without rounding or scale normalization; the coefficient always becomes BigInt on decoding.

## 4. Numeric Envelope Keys

The names on the right are documentation; only the numbers on the left are transmitted in binary. The table is shared by all ops, but each op permits only its own fields.

| Key | Logical field | Value |
|---:|---|---|
| 1 | op | The existing numeric event code |
| 2 | requestId | The existing ASCII string of 1–64 bytes |
| 3 | seq | The counter for this direction of the operation |
| 4 | select | Numeric map for a source query, section 6 |
| 5 | options | Numeric options map, section 6 |
| 6 | branches | An array of numeric branchId values |
| 7 | flow | Numeric mode |
| 8 | branchId | The query root branch number, starting at 1 |
| 9 | data | A recursive value; projections use slotId |
| 10 | error | Numeric error map |
| 11 | streamId | The existing stream ID within the operation |
| 12 | itemSeq | This stream's item counter |
| 13 | position | Optional item position |
| 14 | status | Numeric status of the corresponding event |
| 15 | reason | Numeric reason for overall completion |
| 16 | summary | Numeric summary map |
| 17 | target | Cancellation target |
| 18 | items | Number of credit permits |
| 255 | meta | Optional numeric map with no effect on semantics |

All events require keys 1, 2, and 3. Additional fields:

| op | Event | Required keys beyond 1, 2, 3 | Optional / conditional |
|---:|---|---|---|
| 1 | query | 4 | 5 |
| 16 | start | 6, 7 | — |
| 17 | result | 8, 9 | — |
| 18 | error | 8, 10 | — |
| 19 | stream_item | 11, 12, 9 | 13 |
| 20 | stream_end | 11, 14 | 10 is required for error/cancelled and forbidden for success |
| 21 | complete | 14, 15, 16 | — |
| 22 | reject | 10 | — |
| 32 | credit | 11, 18 | — |
| 33 | cancel | 17 | 11 is required for target=stream and forbidden for target=request |

Key 255 is permitted on every event. Other keys, an incorrect direction, an unknown op, and an unknown required extension are rejected. Meta is a numeric map whose entries may be ignored only after value and budget validation.

`requestId` is an ASCII string matching `^[A-Za-z0-9._:-]{1,64}$`; each repeated execution receives a new ID. IDs grant no access rights: operations and commands are bound to an authenticated context. Branch and stream IDs are positive u32 values. Stream IDs are assigned by the server, unique throughout the operation, and never reused.

`seq`, `itemSeq`, `position`, and summary counters are untagged nonnegative safe integers in `0..9007199254740991`, never floats. Client and server each maintain their own consecutive `seq`, starting at zero. `query`, `start`, and `reject` have `seq=0`. Each stream has a separate consecutive `itemSeq`, starting at zero. Counters must not wrap; execution must terminate before overflow.

Client events are query, credit, and cancel; server events are start, result, error, stream_item, stream_end, complete, and reject. The first event is the client query; the first server event is start or reject. The codec can validate direction, and the operation tracker always does so. No request is executed merely because an event can be decoded.

## 5. Numeric Enums

| Context | Values |
|---|---|
| flow | 0 = transport; 1 = credit |
| cancel.target | 0 = request; 1 = stream |
| stream_end.status | 0 = success; 1 = error; 2 = cancelled |
| complete.status | 0 = success; 1 = failed; 2 = cancelled; 3 = partial |
| complete.reason | 0 = finished; 1 = deadline; 2 = cancelled |

A value is interpreted according to its field and op; other codes are invalid in this draft. An application model enum is transmitted as its declared numeric value, not the variant's string name.

Under the existing rules, cancelling one stream after three successful roots produces `complete.status=3` (partial), `reason=0` (finished). Accepted cancellation of the entire operation produces status=2 and reason=2. Changing the encoding does not change these rules.

## 6. Nested Protocol Maps

Numbering is local to the container; for example, key 1 in error is not op.

| Container | Keys |
|---|---|
| select | 1 = notation, the required string `lita/0.4`; 2 = source, the required query string |
| options | 1 = flow, an optional enum from section 5 |
| error | 1 = code, required string; 2 = message, required string; 3 = retryable, optional bool |
| summary | 1 = roots; 2 = streams; both required |
| summary.roots | 1 = total; 2 = succeeded; 3 = failed; 4 = cancelled; all required |
| summary.streams | 1 = opened; 2 = succeeded; 3 = failed; 4 = cancelled; all required |

Other keys in these protocol containers are forbidden. options may be absent or an empty map. An error code is a nonempty string **value** for compatibility with application error codes, such as `CANCELLED`; message is a string and retryable is an optional bool. Internal stack traces are not transmitted. Cancellation uses `CANCELLED` and a deadline uses `DEADLINE_EXCEEDED`. Summaries contain exact nonnegative safe integers and satisfy the sum rules in section 11.

meta keys are positive numeric extension IDs. Each participant explicitly defines the values it needs; unknown entries may be ignored after type/budget validation. Converting an arbitrary meta name into a number through a hidden dictionary, an unagreed hash, or iteration order is forbidden.

An example source query in diagnostic notation with **numeric** keys (this is not JSON):

```text
{
  1: 1,
  2: "req-1",
  3: 0,
  4: {
    1: "lita/0.4",
    2: "request One { result = Pizza.order(id: \"order-105\") { id }; }"
  }
}
```

The keys `op`, `select`, `notation`, and `source` are not on the wire. The names `Pizza.order` and `id` within the source value remain part of the query text. This change introduces neither a separate numeric AST nor versioning of its API IDs.

## 7. Roots, Data, and Nesting

Roots receive branchId values `1..N` in query declaration order. `start.branches` contains `[1, 2, ..., N]`. Results retain independent readiness order. In JSON, the same branches use their original aliases; this mapping is known from the plan.

Within a selected object, a key is the **output slot number** `1..N` in the normalized selection block. This identity is separate from the model's fieldId: one source field may be selected twice with different aliases or processing. A stable fieldId participates in model resolution and dispatch; slotId identifies the position of a particular result. Normalization, nesting, and name-restoration rules are defined in [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md).

For example, for `{ id, name, profile { city } }`:

```text
{ 1: "user-7", 2: "Anna", 3: { 1: "Moscow" } }
```

Each nested object has its own numbering. A list contains ordinary values of the corresponding projection; a stream carries a StreamRef, with items arriving separately under the existing rules. The client associates an item projection with streamId at the reference's declaration site. Names or model IDs need not be added to every item.

The plan is required to convert numeric data into an object with the original names/aliases. Without it, a generic numeric map can be obtained, but names cannot be recovered. An unknown or missing expected slot in a validated projection is an error; an absent field does not mean waiting for the next patch.

## 8. Exact MessagePack Cancellation Examples

Preconditions: the query has requestId `req-ws-1` and client seq=0; the server has already emitted seq=0..5, consisting of three successful roots and two items from the only open stream, 1. There is no `take 2` limit. The client cancels the subscription; no new items arrive before cancellation is processed.

The following are payloads of individual WebSocket messages. Key order was chosen for this example; other valid orders may produce different bytes for the same event. The dumps were generated by encoding and verified by decoding them back.

### Cancel: 19 bytes

```text
{ 1: 33, 2: "req-ws-1", 3: 1, 11: 1, 17: 1 }

00000000: 85 01 21 02 a8 72 65 71 2d 77 73 2d 31 03 01 0b  ..!..req-ws-1...
00000010: 01 11 01                                         ...
```

### Stream end: 56 bytes

```text
{
  1: 20, 2: "req-ws-1", 3: 6,
  10: { 1: "CANCELLED", 2: "Subscription cancelled" },
  11: 1, 14: 2
}

00000000: 86 01 14 02 a8 72 65 71 2d 77 73 2d 31 03 06 0a  .....req-ws-1...
00000010: 82 01 a9 43 41 4e 43 45 4c 4c 45 44 02 b6 53 75  ...CANCELLED..Su
00000020: 62 73 63 72 69 70 74 69 6f 6e 20 63 61 6e 63 65  bscription cance
00000030: 6c 6c 65 64 0b 01 0e 02                          lled....
```

### Complete: 41 bytes

```text
{
  1: 21, 2: "req-ws-1", 3: 7, 14: 3, 15: 0,
  16: {
    1: { 1: 3, 2: 3, 3: 0, 4: 0 },
    2: { 1: 1, 2: 0, 3: 0, 4: 1 }
  }
}

00000000: 86 01 15 02 a8 72 65 71 2d 77 73 2d 31 03 07 0e  .....req-ws-1...
00000010: 03 0f 00 10 82 01 84 01 03 02 03 03 00 04 00 02  ................
00000020: 84 01 01 02 00 03 00 04 01                       .........
```

| Event | Previous string-key example | This numeric example |
|---|---:|---:|
| cancel | 53 bytes | 19 bytes |
| stream_end | 109 bytes | 56 bytes |
| complete | 160 bytes | 41 bytes |

The comparison preserves requestId, counters, error text, and every outcome; in addition to keys, protocol enums are encoded numerically here. These are payload sizes without transport headers, not performance measurements. The earlier [benchmark](../benchmarks/reports/BENCHMARKS.md) did not measure the new profile.

## 9. Compatibility and Limits

The binary event limit is 1 MiB, maximum container depth is 64, and the total node count is at most 100 000 per payload. Root depth is zero; child values and keys are at parent depth plus one. Nodes include containers, scalars, and map keys. Declared sizes are checked before allocation; extension bodies and terminal events also count against the budgets. UTF-8 validation applies to string values; map keys use the positive u32 range.

The operation tracker permits at most 4096 active streams and retains at most 100 000 unique stream IDs per operation. The application must additionally bound computation, total duration, source reads, and operation memory. The proposed outgoing encoded-frame queue ceiling is 8 MiB, with a bounded reserve for terminal events; the SDK itself does not own network queues. Stricter operational limits are allowed.

Invalid UTF-8, duplicate keys, invalid extensions or operations, exceeded budgets, and trailing bytes are errors. A known profile may be rejected before start; after start, protocol corruption aborts processing without inventing `complete(success)`. A failed operation tracker cannot be reused. Compression, shared dictionaries, and resumption are outside this profile; multiplexing separate operations is a transport responsibility.

Converting named JSON into this binary profile requires a projection plan and registered mappings of protocol fields. No such conversion is defined for arbitrary string-key meta without a mapping. The server adapter emits both representations from one validated plan; it does not promise a universal `JSON.parse → MessagePack.encode` transformation.

The [shared conformance cases](../libs/conformance/cases.json) and [cross-language launchers](../libs/README.md) check the Go, JavaScript, and Python implementations: integer keys throughout the tree, duplicates encoded at different integer widths, invalid keys/enums, nested streams, unknown fields, limits, fragmentation, and operation completion. The generic JavaScript codec keeps keys in `Map<number, Value>`. Checking data against the application model and projection plan, restoring aliases, and executing selections remain responsibilities of the application or a future server adapter.

## 10. Stream Ownership and Ordering

Status, flow, and ordering names in the prose below are logical labels; binary event fields use the numeric codes from section 5.

`start.branches` is exactly `[1, 2, ..., N]` with `N > 0`; each root receives exactly one `result` or `error`. For AST 0.5, N matches the submitted branch count. Source 0.4 validates the list structurally; the SDK does not parse DSL text.
`result` completes resolution of the root value; streams inside it continue running.
A StreamRef in `result` or `stream_item` implicitly opens a new stream; its declaration always precedes its events.
Each reference is declared exactly once and has one owner: a root or a particular item of a parent stream.
StreamRef values are permitted only recursively under data in result or stream_item. Client arguments, meta, and other event fields cannot declare streams. Repeated ID declarations are invalid; an ordinary map is not interpreted as a reference.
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
| 0 | start, branches=[1] | One root selection is declared. |
| 1 | result branch 1: StreamRef(10, finite, ready) | The root is resolved; stream 10 is open. |
| 2 | stream_item 10, itemSeq=0: {1: 42, 2: StreamRef(11, finite, ready)} | The item declares a separate comments stream, 11. |
| 3 | stream_end 10, success | The parent has finished emitting; stream 11 continues running. |
| 4 | stream_item 11, itemSeq=0: {1: "hello"} | The descendant emits data after the parent has finished. |
| 5 | stream_end 11, success | All declared streams have ended. |
| 6 | complete, success, finished | roots={total:1,succeeded:1,failed:0,cancelled:0}; streams={opened:2,succeeded:2,failed:0,cancelled:0}. |

For reference 10, the MessagePack extension 1 body is `00 00 00 0a 00 01`; these are six payload bytes without the extension header. With the mode/order values specified here, the generic MessagePack extension header is `c7 06 01`. A `complete` event between seq 3 and seq 5 would be premature.

## 11. Completion and Summaries

`summary.roots = {total, succeeded, failed, cancelled}`; `summary.streams = {opened, succeeded, failed, cancelled}`.
These names describe the numeric maps from section 6. Counters are nonnegative safe integers; root outcomes sum to total, stream outcomes sum to opened, and every counter must match the events actually observed.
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
A stream ending as cancelled prevents overall success; results that already ended successfully remain successful. Sending a cancel command alone does not determine the final outcome: `success/finished` remains valid when completion wins the race. A `cancelled/cancelled` completion requires an earlier request-cancel command, and status cancelled and reason cancelled must occur together.
After `complete`, cancellation does not change the outcome; the server must linearize the completion/cancellation race.
EOF after `start` without `complete` means `incomplete`, even if all known results have been received.
`reject` is a separate terminal refusal before acceptance; EOF after a complete reject event is not incomplete.

## 12. Credit and Cancellation

The default `flow=transport` uses channel backpressure. `flow=credit` additionally requires an agreed reverse control channel; requesting an unsupported flow is rejected. Start must match the requested flow. HTTP, WebSocket, and pipe control bindings are specified in [TRANSPORTS.md](TRANSPORTS.md), rather than inferred from the codec. The binding delivers commands in the operation's client-to-server sequence.

In credit mode, a newly declared stream has zero credit. A credit event adds 1–65535 item permits to a known active stream; outstanding credit must not exceed 65535. Each stream_item consumes one permit. Credit is forbidden in transport flow. Frame limits and bounded queues constrain bytes separately. Result, error, stream_end, and complete do not consume stream credit, although general channel backpressure still applies.

Request cancellation is valid after query, including before start. Stream cancellation requires a known stream ID, including an already ended parent whose descendants remain active. The application cancels that stream and its active descendants and emits each required terminal outcome. Repeating cancellation with a new client seq is idempotent; an unknown ID or old seq is a protocol error. Items already in flight may arrive after cancel is sent, but no items may arrive after the corresponding stream_end.

The tracker records cancellation intent and can enumerate active descendants; it does not interrupt sources, close a connection, or fabricate terminal events. If a source cannot be interrupted, the application stops consuming it and releases its own resources. Physical interruption depends on the source adapter. Connection loss triggers best-effort cancellation; acknowledgments and terminal events are not promised on an unavailable channel.

No event is accepted after complete or reject for that operation. Tracker finish succeeds only in a terminal state; a connection loss earlier remains incomplete. Ending one operation does not itself close a shared WebSocket.

## Sources

1. [MessagePack specification: type system and map format](https://github.com/msgpack/msgpack/blob/master/spec.md).
2. [RFC 8949: CBOR](https://www.rfc-editor.org/rfc/rfc8949.html).
3. [IANA CBOR Tags](https://www.iana.org/assignments/cbor-tags/cbor-tags.xhtml). The experimental Lita tags are not registered.

The numeric assignments, projection slots, and negotiation rules here are Lita design decisions.
