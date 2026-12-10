# Named JSON for session profile 0.6

JSON records are ordinary dictionaries with named keys. Application objects do
not use field IDs, positional arrays, entry-pair lists, or diagnostic type tags.
The encoder and decoder map these keys using the selected descriptor and the
request projection, and validate the resulting values before application
dispatch. MessagePack remains the numeric representation of the same session
contract. Historical JSON profile 0.3 and tagged conformance values are separate
formats; neither is this representation.

## Session codec

The SDK provides `JSONSession`, owning a normal `ProtocolSession` and its naming
context. Construction takes the same side, descriptor/cache, trusted keys,
clock, and leeway options. Its APIs are:

| Purpose | JavaScript | Go | Python |
| --- | --- | --- | --- |
| Encode native numeric event | `encodeEvent(direction, event)` | `Encode(direction, event)` | `encode(direction, event)` |
| Decode JSON event | `decodeEvent(direction, bytesOrText)` | `Decode(direction, bytes)` | `decode(direction, bytesOrText)` |
| Encode event plus LF | `encodeLine(direction, event)` | `EncodeLine(direction, event)` | `encode_line(direction, event)` |
| Record header negotiation | `bindContract(...)` | `BindContract(...)` | `bind_contract(...)` |
| Close logical session | `finish()` | `Finish()` | `finish()` |

Encode returns UTF-8 bytes; decode returns the native numeric event used by the
existing SDK. **Each call accepts exactly one session transition.** Do not call
`ProtocolSession.accept` again for that event. A codec tracks both directions of
one logical session, including request projections and declared stream types.
Read-only state, subject, roles, active-operation count, selected descriptor,
contract, and verified/pending principal are available as on the native session.
The public wrapper does not expose a mutable underlying session.

Mapping, parsing, serialization, or session-validation failures are terminal.
No later event or successful finish may repair a failed session. Successful
finish closes the wrapper permanently. JavaScript queues encode, decode,
binding, and finish in invocation order and owns supplied buffers/events before
asynchronous work. Header binding does not authenticate a user.

## Named envelope

`op` retains the integer opcode from profile 0.6. `requestId` and `seq` are
required. Numeric envelope keys map as follows; allowed/required fields and
directions remain those in [PROTOCOL_0_6.md](PROTOCOL_0_6.md).

| Native key | JSON member |
| --- | --- |
| 1, 2, 3 | op, requestId, seq |
| 4, 5, 6, 7, 8, 9 | select, options, branches, flow, branchId, data |
| 10, 11, 12, 13, 14, 15, 16 | error, streamId, itemSeq, position, status, reason, summary |
| 17, 18, 19, 20, 21, 22 | target, items, descriptor, token, principal, ackMode |
| 23 | lastPacketId for input_end; packetId otherwise |
| 24, 255 | contract, meta |

`contract` is exactly 64 lowercase hexadecimal characters representing bin32.
`flow` is `transport` or `credit`; `target` is `request` or `stream`;
`ackMode` is `none`, `optional`, or `required`. Stream status is `success`,
`error`, or `cancelled`; complete status is `success`, `failed`, `cancelled`, or
`partial`; complete reason is `finished`, `deadline`, or `cancelled`.
`options` is an object containing optional `flow`.

Error records contain `code`, `message`, and optional `retryable`. Principal
records contain `subject`, `roles` (a list), and `expiresAt`. Summary records
contain `roots` and `streams`; their members are respectively
`total/succeeded/failed/cancelled` and `opened/succeeded/failed/cancelled`.
Start `branches` remains an ordered list of integer branch IDs. These IDs
identify operations' roots and are not application-object field names.

Unknown members are errors. Numeric spellings are not coerced into field IDs;
application keys must be declared names or selected aliases.
The initial named profile accepts only an absent or empty `meta` object:
arbitrary numeric extensions have no agreed name/type mapping. It rejects
nonempty metadata instead of inventing names or falling back to entry lists.

## Requests and projection dictionaries

The request's `select` object contains `format: 1`, optional `contract`, and
`branches`, an ordered list of branch declarations. A branch has exactly
`api`, `method`, `args`, and `select`. API/method names resolve against the
selected descriptor. Arguments are a dictionary keyed by declared argument
names. A branch's `select` is a dictionary of output names/aliases:

```json
{
  "op": 1,
  "requestId": "order",
  "seq": 0,
  "select": {
    "format": 1,
    "branches": [{
      "api": "Pizza",
      "method": "order",
      "args": {"id": "order-105"},
      "select": {
        "id": true,
        "state": {"field": "status"},
        "total": {"select": {"minor": true, "currency": true}}
      }
    }]
  }
}
```

A selector is `true` for a leaf, or an object with optional `field` and
`select`. Absent `field` means the output key is also the schema field name.
`field` enables aliases; nested model/union projections require `select`.
An empty selector object is valid for an unaliased leaf. Keys must be nonempty
well-formed Unicode strings. Input objects do not have projection aliases.

When decoding a new request, the codec orders projection keys lexicographically
by Unicode scalar values (equivalently UTF-8 bytes). This determines native
output-slot order independently of JSON object-member order or host hash-map
iteration. Branch list order is retained. The codec remembers each native
slot's output key; output objects can arrive in any member order.

When encoding a native request, the codec retains its original native slot order
and emits schema field names as output keys. Repeating a native model field
without an explicit JSON alias context is ambiguous and fails. JSON-originated
requests can select the same field under distinct aliases; their remembered
keys are used for response encoding and decoding. Union selection keys are
declared variant names and cannot alias the discriminator; model fields inside
a union variant may be aliased normally.

JSON decoders on opposite endpoints may therefore use different internal slot
orders for equivalent requests. Named values retain their meaning through
those local plans. Exact MessagePack bytes are not a canonical representation
of a named JSON request; tests compare the mapped typed values and projections.
The MessagePack protocol and its existing captures remain unchanged.

## Application values

Input DTOs are dictionaries keyed by schema field names. Projected results are
dictionaries keyed by the selection's output names or aliases. Lists remain
JSON arrays. Missing required members, unknown members, repeated keys, wrong
types, and unselected union variants fail. Nullable values require explicit
`null`; nullable does not mean an omitted member.

| Declared type | JSON value |
| --- | --- |
| bool, string | Ordinary bool or string |
| i32, u32 | JSON integer in the declared range |
| i64, u64 | Canonical decimal string, including small values |
| f64 | Finite JSON number; encoding preserves negative zero |
| decimal | `{"exponent":-3,"coefficient":"250"}`; exact pair, no scale normalization |
| bytes | Canonical padded standard-base64 string |
| enum | Declared member name as a string |
| model | Ordinary named dictionary |
| list | Ordinary array of values of its element type |
| union | `{"variant":"declaredName","value":...}` |
| stream reference | `{"streamId":7,"mode":"open","order":"source"}` |

Canonical integer strings are `0` or an optional minus followed by a nonzero
digit and decimal digits. A plus sign, leading zeros, and negative zero are
invalid. i64/u64 use their signed/unsigned 64-bit ranges. A decimal's exponent
is signed i32 and its coefficient retains the existing BigInteger budget.
Base64 must round-trip exactly, including padding and unused bits.

Stream `mode` is `finite` or `open`; `order` is `source` or `readiness`. The
object is a reference only at a declared output-stream position. Its item
projection is retained by request ID and stream ID for subsequent stream_item
messages. Similar-looking ordinary model fields do not declare a stream.
Inputs and query arguments cannot introduce stream references.

Only f64 positions accept fractional/exponent JSON number lexemes. All protocol
integers, descriptor IDs, i32/u32 values, and decimal exponents require canonical
integer lexemes within the relevant safe/range limits. Parsers retain number
lexemes until context determines the type; they do not round an integer through
a floating-point host value. Non-finite f64 results are rejected.

## Discovery descriptors

Discovery needs no application schema. Its predefined descriptor mapping uses
ordinary records with these keys. Declaration collections remain ordered lists;
their order is part of the existing schema fingerprint.

| Record | JSON members |
| --- | --- |
| Descriptor | format, models, apis, roles, auth; optional unions, enums |
| Model | id, name, fields |
| Field / argument / variant | id, name, type |
| API | id, name, methods |
| Method | id, name, mode, entity, arguments, result; optional input |
| Role | name, grants |
| Grant | entity, modes |
| Auth | required, issuer, audience, algorithms, anonymousRoles, tokenType |
| Union | id, name, variants |
| Enum | id, name, members |
| Enum member | code, name |

Method modes are `read`/`update`; grant modes are `read`/`update` or exactly
`["*"]`. Entity IDs, including wildcard zero, remain explicit schema metadata.
The decoder reconstructs the numeric descriptor and verifies the unchanged
SHA-256 of its deterministic MessagePack encoding. JSON key order and string
escaping do not change that hash.

Hashless discovery still returns the current schema; discovery with a hash
requests that version. Cached clients can skip discovery. Connection or header
negotiation pins the schema, and later metadata cannot replace that binding or
its permissions. See [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md).

## Parsing and NDJSON

A document is one strict UTF-8 JSON object, at most 8 MiB. Duplicate keys are
rejected after escape decoding, before overwriting an earlier member. Unpaired
surrogates, invalid UTF-8, BOM, trailing documents, and malformed/non-finite
numbers fail. `__proto__` and similar names are ordinary data keys, never host
object mutation instructions. Raw parsing is limited to depth 128 and 200000
nodes; restored native values also pass the existing codec/schema budgets.

`JSONLineDecoder(session, direction)` consumes an incremental byte stream.
`feed` returns completed validated native events; JavaScript callers await it.
Each compact record ends in LF, including the last. Empty/whitespace-only lines,
raw CR/CRLF, oversized records, invalid records, and EOF with a nonempty buffer
fail permanently. Chunk boundaries may split UTF-8 or any other token; they do
not define records. Decoder finish checks only that direction's framing. The
caller finishes the logical JSONSession after both directions and operations
are complete. A single WebSocket JSON message uses the document codec without
requiring LF. No binary prefix or length frame is added.

The proposed bindings are `application/x-ndjson;profile=lita-0.6` and WebSocket
subprotocol `lita.v0.6.json`. Encoding is selected before messages; there is no
automatic fallback between JSON and MessagePack or between protocol versions.
HTTP/WebSocket sockets and application handlers remain adapter responsibilities.

## Conformance CLI

`json_session` takes the same descriptor/cache, side, keys, clock, and optional
binding configuration as `protocol_session`. Each ordered step contains a
direction and exactly one of:

- `event: TaggedValue`: encode one native event; optional `line: true` appends LF.
  The result step is `{"json":"encoded UTF-8 text"}`.
- `json: string`: decode one document. The result is `{"event":TaggedValue}`.
- `json_chunks: [lowercaseHexBytes,...]`: feed that direction's persistent line
  decoder. The result is `{"events":[TaggedValue,...]}`.

A step may change `now`. With `finish` true (default), finish instantiated line
decoders and then the logical session. Success returns `ok`, `steps`, `state`,
`active_operations`, `subject`, and `roles`. Errors return `ok:false` with a
nonempty error string. These tagged native values are test inputs/outputs only;
they do not appear in the JSON representation.
