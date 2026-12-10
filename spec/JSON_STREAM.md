# Lita: JSON Event Stream

> This is the historical **0.3 design**. The implemented session representation
> is [JSON_0_6.md](JSON_0_6.md): ordinary named dictionaries, schema-aware
> encoding/decoding, selection aliases, and incremental NDJSON. Its values and
> session events do not use the tuple tags defined in this historical document.

**Date:** 2026-12-09. **Specification version:** json-stream-draft-0.3. **Encoding profile identifier:** `lita-0.3`. **Logical event and lifecycle contract:** the common rules in NUMERIC_WIRE.md, with the named envelope defined here. **Status:** design; this profile's encoder and decoder are not yet implemented.

This document defines a transport-independent named JSON representation. It shares value semantics and lifecycle with [NUMERIC_WIRE.md](NUMERIC_WIRE.md), while defining its own named envelope, branch aliases, and value tags. Binary source profile 0.4 and AST profile 0.5 use numeric keys, branch numbers, and result slots. The JSON profile remains `lita-0.3`; the new binary format neither renames its fields nor changes its tags. The HTTP binding selects a representation through Accept according to [TRANSPORTS.md](TRANSPORTS.md); for pipes and other channels, the profile is set by configuration or channel negotiation. JSON does not require HTTP.

The JSON profile has no binary `LITA` magic, eight-byte prefix, or uint32 length prefix. One unidirectional sequence of records belongs to one operation. No separate profile record is inserted before the first event: version and encoding are known from the channel binding. The first server event remains start or reject.

Below, LF delimits records in a byte stream. In the [WebSocket binding](TRANSPORTS.md), one complete message contains one JSON event object; LF is not required, and formatting newlines inside the object are allowed. Value, tag, and lifecycle rules are unchanged. When WebSocket operations interleave, state is maintained separately by requestId. The EOF rules below apply to the byte-stream binding; a WebSocket operation ends through its complete/reject, not at the end of an individual message.

## 1. Record Boundaries

Each record contains exactly one JSON event object in strict UTF-8 and ends with one LF byte (`0a`). LF is required after the last event as well. This is a sequence of delimited JSON documents, not one JSON array containing all results.

- The maximum encoded JSON event size is **8 388 608 bytes (8 MiB)**, excluding the terminating LF.
- Empty lines and whitespace-only lines are invalid. A BOM before the first or any subsequent record is rejected.
- Unescaped CR is not allowed; this profile does not use CRLF termination. CR and LF within strings are represented by JSON escapes.
- The generator writes compact JSON without formatting line breaks. Valid JSON spaces and tabs within a single line do not change its meaning.
- One channel read may contain part of a record, several records, or a combination. A read boundary, HTTP chunk, TCP packet, or pipe write boundary is not an event boundary.
- The size limit is checked while accumulating the line, before unbounded memory allocation and JSON parsing.

The syntax of an individual JSON document follows [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259). The stricter requirements for numbers, Unicode, keys, tags, and record termination below are rules of this Lita profile.

## 2. Event Envelope

The named envelope uses the following fields and numeric operation codes. These logical events share the lifecycle defined in [NUMERIC_WIRE.md](NUMERIC_WIRE.md), with this profile retaining named branches and string status values:

Every event requires op, requestId, and seq. The following table specifies its additional fields; meta is an optional string-key map on every event.

| op | Event | Direction | Additional fields |
|---:|---|---|---|
| 1 | query | Client → server | select; optional options with flow |
| 16 | start | Server → client | branches, flow |
| 17 | result | Server → client | branchId, data |
| 18 | error | Server → client | branchId, error |
| 19 | stream_item | Server → client | streamId, itemSeq, data; optional position |
| 20 | stream_end | Server → client | streamId, status; error required for error/cancelled, forbidden for success |
| 21 | complete | Server → client | status, reason, summary |
| 22 | reject | Server → client | error |
| 32 | credit | Client → server, only with credit flow | streamId, items |
| 33 | cancel | Client → server, with a control channel | target; streamId required for stream, forbidden for request |

requestId matches `^[A-Za-z0-9._:-]{1,64}$`. Seq, itemSeq, position, and summary counts are ordinary nonnegative safe integers; streamId is in `1..2^32-1`. Seq starts at zero in each direction of an operation; query/start/reject have seq zero. ItemSeq has a separate consecutive counter for each stream. Branch IDs are unique root aliases rather than binary branch numbers. Extra fields outside meta, an unknown op, and an incorrect direction are protocol errors.

| Field | Allowed string values |
|---|---|
| flow | transport, credit |
| cancel.target | request, stream |
| stream_end.status | success, error, cancelled |
| complete.status | success, failed, cancelled, partial |
| complete.reason | finished, deadline, cancelled |

An error map has required code (a nonempty string) and message (a string), and optional retryable (bool), with no other fields. Cancelled stream outcomes require code CANCELLED; error stream outcomes require another code. Summary has exactly roots and streams maps: roots contains total, succeeded, failed, cancelled; streams contains opened, succeeded, failed, cancelled. Counters and completion follow section 5. StreamRef is allowed only recursively under data in result or stream_item, never in meta or query arguments. After value decoding, every record must satisfy this event schema and the shared lifecycle.

The JSON profile neither defines a new syntax for query.select contents nor changes command or transport rules. The binding determines the availability of a return channel, credit, and cancellation. The older [response.ndjson](../examples/response.ndjson) examples belong to draft-0.1: type, protocol, path, and the previous summary are not the current envelope shape.

### Correspondence to Binary 0.4

Binary 0.4 and this JSON profile describe the same operations and outcomes, but differ in key forms and some value representations. Known protocol fields and enums are converted according to the tables in NUMERIC_WIRE.md. For example, JSON `target: "stream"` corresponds to binary key `17` with value `1`; the string requestId is preserved as the value under key `2`.

In JSON, start.branches and branchId use root aliases, while data contains selected field names and their aliases. Binary 0.4 transmits root numbers and numeric slots for each selection block. Restoring named JSON from binary requires query context/a plan that maps those numbers to names, as described in [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md). A generic MessagePack/CBOR decoder can parse a numeric tree without an API model, but cannot recover absent names.

Conversion between representations takes place at the level of known events and projections. Arbitrary maps, including those in meta, require a separate known key mapping. The profile does not promise universal conversion of any named map into a numeric map or vice versa; without a mapping, conversion is undefined. Names are not appended to the binary response as a dictionary, and numbers are not silently converted into string JSON key names.

A JSON object with key `"1"` still contains an ordinary string key: it is not a new form of numeric record. This document introduces no additional tag for generic numeric maps. Retaining named JSON 0.3 does not permit string keys inside binary 0.4; they are distinct negotiated representations.

## 3. Recursive Value Representation

Ordinary null, bool, string, arrays, maps, and safe generic integers use natural JSON. Special values use an object whose only key is `$lita`. Its value is an array whose first item is a string tag.

| Lita value | JSON representation |
|---|---|
| Null, bool, string | Ordinary JSON value |
| Generic integer within `[-(2^53-1), 2^53-1]` | A JSON number written as an integer |
| Generic integer outside the JS safe range | `{"$lita":["integer","9007199254740993"]}` |
| I64, including small values | `{"$lita":["i64","1"]}` |
| U64, including small values | `{"$lita":["u64","18446744073709551615"]}` |
| BigInt, including small values | `{"$lita":["bigint","1"]}` |
| Decimal | `{"$lita":["decimal",-2,"12345"]}` — exponent, coefficient |
| Float64 | `{"$lita":["f64","3ff0000000000000"]}` — the exact 64 bits |
| Bytes | `{"$lita":["bytes","AQID"]}` — base64 |
| StreamRef | `{"$lita":["stream",10,1,0]}` — streamId, mode, order |
| Array | An ordinary JSON array of recursively encoded values |
| Map without a `$lita` key | An ordinary JSON object; its values are encoded recursively |
| Map with a `$lita` key | `{"$lita":["map",{...}]}`; raw map rules are below |

These rules apply recursively to every event field's values, including data, meta, and allowed query.select values. Decoding a tag restores a value of the corresponding type, after which envelope and API schema validation take place.

### Numbers and Binary Values

An unwrapped JSON number is allowed only as an integer in the safe range. Its lexical form contains no fractional part, exponent, plus sign, leading zeros, or negative zero. For example, `1` is valid, whereas `1.0`, `1e0`, and `-0` are invalid in this form. Restricting the safe range avoids dependence on rounding by ordinary JSON decoders; RFC 8259 specifically notes interoperability of exact integers in this range.

Decimal strings for integer, i64, u64, bigint, and the decimal coefficient use canonical form: `0` or a nonzero decimal representation without leading zeros, with an optional minus sign for signed values. A plus sign and `-0` are forbidden. The value is checked before conversion to an inexact host type.

- The integer tag is used only outside the JS safe range and preserves the common integer range `[-2^63, 2^64-1]`.
- i64 and u64 preserve their API types at any magnitude, including zero, and enforce their respective 64-bit ranges.
- bigint preserves a distinct type. Its absolute value must be less than `2^(8×4096)`, as in the binary profile.
- decimal preserves the pair without rounding or scale normalization. exponent is an ordinary JSON integer in signed i32; coefficient is an exact BigInt decimal string within the same budget. The value equals `coefficient × 10^exponent`.
- f64 contains exactly 16 lowercase hexadecimal digits of IEEE 754 binary64, starting with the most significant byte. All Float64 values use the tag, including mathematically integral values. NaN and infinity bit patterns are rejected. Negative zero is preserved as `{"$lita":["f64","8000000000000000"]}`.
- bytes contains standard base64 with alphabet `A–Z a–z 0–9 + /`, canonical `=` padding when required, and zero unused bits in the last group. Whitespace, line breaks, the URL-safe alphabet, and excess padding are forbidden. An empty string represents an empty byte sequence.

The f64 form deliberately preserves exact bits and the distinction between float and integer. It is not an ordinary numeric string for user display. A generic SDK must restore the corresponding type; JSON.parse alone without tag handling is insufficient.

### StreamRef

In the stream tag, streamId is in `1..2^32-1`, mode is 0 for finite or 1 for open, and order is 0 for source order or 1 for readiness order. All three arguments are ordinary JSON integers. Other values are rejected. The tag does not repeat the projection or item type description.

StreamRef has the same stream-declaration role as the binary extension. An ordinary user map resembling a reference must not turn into a StreamRef.

## 4. Map Escaping and Collision Avoidance

Any user map containing a `$lita` key is encoded through the map tag, regardless of that key's value. The map tag's second item is a **raw JSON object** whose member values alone are decoded recursively. This container itself is not checked again for tagged-object shape.

For example, ordinary user data:

```json
{"$lita":["stream",10,1,0],"description":"ordinary data"}
```

is transmitted as:

```json
{"$lita":["map",{"$lita":["stream",10,1,0],"description":"ordinary data"}]}
```

The restored value contains the string key `$lita` and an ordinary array. No stream is declared. An ordinary array `["i64","1"]` likewise always remains an array: only the wrapper object denotes a special value.

A tagged object contains exactly one key, `$lita`; additional keys are forbidden. The tag set is closed, and the table fixes argument counts and types. The map tag requires a raw object containing a `$lita` key; maps without that key use the ordinary form. An unknown tag, incorrect arity, or invalid body is a profile error, with no attempt to reinterpret the value as user data.

All JSON objects must have unique keys after escape decoding. For example, `a` and `\u0061` are the same key. A duplicate must be detected before an entry is lost while constructing the map; “last value wins” is forbidden. Keys are compared without Unicode normalization. `__proto__` is preserved as ordinary data in a safe map model.

UTF-8 is validated strictly; unpaired surrogates in decoded strings and keys are rejected, including when written as Unicode escapes. Value-shape rules prescribe neither a single object-member order nor a single choice of string escapes. This document does not define byte canonicalization for signatures.

## 5. Lifecycle and Errors

The first response is start or reject. start contains a nonempty array of branchId values; every root receives exactly one result or error. A StreamRef in result or stream_item declares a stream before its first event. A declaration has one owner; IDs are not reused.

Within a stream, itemSeq reflects the sequence of emitted items. Filtered-out candidates do not consume itemSeq values. The ordering mode is preserved; JSON encoding does not permit messages to be reordered by readiness. Independent streams may still interleave freely.

stream_end is a stream's only terminal outcome. Completion of a parent producer does not close already declared child streams. complete is sent after all root outcomes and all declared streams have ended; no operation events follow it. The outcome calculations and cancellation-race rules are defined in [NUMERIC_WIRE.md, section 11](NUMERIC_WIRE.md#11-completion-and-summaries); this profile represents their status and reason values as the strings listed above.

Null in place of a nullable stream, a stream containing a null item, and an empty stream closed successfully are three distinct states. Waiting for an item is not encoded as null.

EOF after start without a fully received complete event means incomplete. EOF after a fully received reject event does not require complete. An unfinished record, including a complete JSON value without its terminating LF, is not considered delivered. Additional records after an accepted complete event are an error, even if they are syntactically valid.

Invalid JSON, an unknown op or tag, a duplicate key, an invalid string, a budget violation, or an incorrect event sequence stops decoding of that operation. Skipping a corrupted line and scanning for the next LF to continue is not allowed: a newline boundary does not restore trust in seq, stream declarations, or outcomes. Corruption must not be followed by a false complete(success).

## 6. Budgets

The 8 MiB encoded-record limit applies specifically to the JSON representation and is checked without the terminating LF. It differs from the binary 1 MiB frame limit: base64, escapes, and tags have their own sizes. Tags must not be removed, values rounded, or encoding silently changed to fit the limit.

The wire contract's logical limits remain in effect for restored values: ordinary container depth at most 64, at most 100 000 logical values/keys per event, map keys at most 1024 UTF-8 bytes, and the budgets for special types and active StreamRef values. The implementation objects and arrays used for JSON wrappers do not become additional user containers.

The parser separately limits raw JSON nesting depth, raw node count, and work spent processing a line. These limits must be finite and applied before dangerous recursion or unbounded object construction. The implementation chooses them with tag-wrapper overhead in mind; raw nesting depth cannot simply be set equal to the logical limit of 64. Stricter operational limits on accepted values must be explicit.

Queues, operation memory, parallel loads, and the reserve for terminal events are limited separately. A single JSON record's size limit does not authorize unlimited record accumulation or emission without backpressure.

## 7. Complete Example

The complete file is [current-json-stream.ndjson](../examples/current-json-stream.ndjson). It is one response that completes successfully after the first matching new message, for example with take 1. The source retains its declared mode=open. The sent_at_ms number is an arbitrary demonstration value transmitted as U64.

```json
{"op":16,"requestId":"req-chat-1","seq":0,"branches":["chat"],"flow":"transport"}
{"op":17,"requestId":"req-chat-1","seq":1,"branchId":"chat","data":{"id":"chat-42","new_messages":{"$lita":["stream",1,1,0]}}}
{"op":19,"requestId":"req-chat-1","seq":2,"streamId":1,"itemSeq":0,"data":{"id":"msg-1","text":"Hello","sent_at_ms":{"$lita":["u64","1796788800000"]},"sender":{"name":"Nikita","profile":{"avatar_url":null}}}}
{"op":20,"requestId":"req-chat-1","seq":3,"streamId":1,"status":"success"}
{"op":21,"requestId":"req-chat-1","seq":4,"status":"success","reason":"finished","summary":{"roots":{"total":1,"succeeded":1,"failed":0,"cancelled":0},"streams":{"opened":1,"succeeded":1,"failed":0,"cancelled":0}}}
```

These five records declare one branch and one stream. result completes the root computation; one item is then transmitted, the stream closes, and complete is sent. The summary counts the successful root and successful stream separately. Every line in the file, including the last, ends with LF.

The tags, map escaping, record boundaries, and lifecycle binding described here are a Lita proposal. Implementation and cross-language verification of this JSON profile remain future work.
