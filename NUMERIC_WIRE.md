# Lita: Binary Profile Without Key Names

**Date:** 2026-12-09. **Version:** binary wire draft-0.4, source profile. **Status:** the MessagePack codec, strict event validation, byte framing, and lifecycle validation are implemented in SDK 0.1; the query executor is not yet implemented.

The user's requirement is that the binary representation must not transmit key names. In this profile, **all maps have integer keys**, including event envelopes, nested values, errors, and summaries. Names are not transmitted through a separate dictionary or mapping table.

This document replaces the string-key binary representation of draft-0.3 in [WIRE_FORMAT.md](WIRE_FORMAT.md). That document's numeric types, special values, op codes, limits, and lifecycle remain in effect except for the changes explicitly listed here. The [named JSON profile](JSON_STREAM.md) remains `lita-0.3` and has its own representation. The [query notation](NOTATION.md) remains 0.4; sharing a number with binary wire does not make them a single version.

[SDK 0.1 for Go, JavaScript, and Python](libs/README.md) defaults to the **AST profile 0.5** from [BINARY_QUERY.md](BINARY_QUERY.md). It inherits this document's numeric envelopes and responses, but replaces source in `query.select` with a numeric query tree. The source profile 0.4 described here is available through a separate explicit setting. [SDK_CONTRACT.md](libs/SDK_CONTRACT.md) defines the implemented SDK's exact rules, including limits and version bindings. CBOR remains a design profile and is not implemented in SDK 0.1.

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

## 3. Values and Keys

- Every binary map key is an integer in `1..2^32-1`. Bool, float, the string `"1"`, zero, and negative numbers are invalid keys.
- This requirement applies recursively, including inside `meta` and user values. An array of named pairs is not used as a hidden replacement for a named map.
- Duplicate keys are forbidden by mathematical value, even when the integer uses different valid codec encodings. Validation occurs before a map is collapsed into a host-language object.
- Pair order does not change the meaning. A dump may use ascending keys, but canonicalization for signatures is not defined here.
- The generic SDK preserves numeric keys; in JavaScript this is `Map<number, Value>`, rather than an object that implicitly converts numbers into string property names.
- A generic decoder can represent an unknown numeric key. The event validator separately checks which keys are allowed for the corresponding op. Being able to parse bytes does not authorize execution of an unknown command.
- A dynamic map with string keys from another representation is not automatically converted to binary. An explicit numeric binding is required, or the incompatible value must be rejected before emission. A completely arbitrary string-key dictionary is outside this profile.

Scalar types, I64/U64, BigInt, Decimal, bytes, finite float64, and the distinction between null and absence are retained from wire-0.3. StreamRef remains MessagePack extension 1 with the six-byte body `streamId:u32be, mode:u8, order:u8`; CBOR uses the existing tag 63000. There is no new record-shape dictionary and no decoder state dependent on previously transmitted names.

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

Key 255 is permitted on every event. Other keys, an incorrect direction, an unknown op, and an unknown required extension are rejected. `requestId`, `seq`, `streamId`, and `itemSeq` retain their scopes and ranges from wire-0.3. Both sides count seq independently, starting at zero.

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

Other keys in these protocol containers are forbidden. options may be absent or an empty map. An error code remains a string **value** for compatibility with application error codes, such as `CANCELLED`. Summaries retain exact nonnegative safe integers and satisfy the existing sum rules.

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

The comparison preserves requestId, counters, error text, and every outcome; in addition to keys, protocol enums are encoded numerically here. These are payload sizes without transport headers, not performance measurements. The earlier [benchmark](BENCHMARKS.md) did not measure the new profile.

## 9. Compatibility and Limits

The binary event limit remains 1 MiB, depth remains 64, and the total value/key count remains 100 000. UTF-8 validation applies to string values; the former string map-key length limit is replaced by the numeric key range. Other budgets and checks are unchanged. Container headers are checked before memory allocation.

Converting named JSON into this binary profile requires a projection plan and registered mappings of protocol fields. No such conversion is defined for arbitrary string-key meta without a mapping. The server adapter emits both representations from one validated plan; it does not promise a universal `JSON.parse → MessagePack.encode` transformation.

The [shared conformance cases](libs/conformance/cases.json) and [cross-language launchers](libs/README.md) check the Go, JavaScript, and Python implementations: integer keys throughout the tree, duplicates encoded at different integer widths, invalid keys/enums, nested streams, unknown fields, limits, fragmentation, and operation completion. The generic JavaScript codec keeps keys in `Map<number, Value>`. Checking data against the application model and projection plan, restoring aliases, and executing selections remain responsibilities of the application or a future server adapter.

## Sources

1. [MessagePack specification: type system and map format](https://github.com/msgpack/msgpack/blob/master/spec.md).
2. [RFC 8949: CBOR](https://www.rfc-editor.org/rfc/rfc8949.html).

The numeric assignments, projection slots, and negotiation rules here are Lita design decisions.
