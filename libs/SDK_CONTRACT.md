# Lita JSON and MessagePack SDK 0.2: shared Go / JavaScript / Python contract

This document defines the scope implemented by the libraries. All three implementations provide named JSON 0.6 and standard numeric MessagePack without WASM, records, or hidden name dictionaries. SDK 0.2 adds independent built-in discovery, connection-scoped schema selection by content hash, optional JWT authorization, role enforcement, duplex updates, and unions to the codec, framing, and lifecycle core. The session contract is [PROTOCOL_0_6.md](../spec/PROTOCOL_0_6.md), with selection rules in [SCHEMA_NEGOTIATION.md](../spec/SCHEMA_NEGOTIATION.md) and the named representation in [JSON_0_6.md](../spec/JSON_0_6.md). Network I/O, database execution, textual DSL parsing, generated handlers, row ownership, and transaction policy remain application/binding responsibilities.

## Profiles

- New session APIs use profile `0.6`: built-in discovery with optional invocation, explicit schema binding, optional JWT authorization, roles, duplex updates, and unions. The MessagePack prefix is `4c49544100060100`, subprotocol `lita.v0.6.msgpack`, and media type `application/vnd.lita.stream;version=0.6;codec=msgpack`.
- Named JSON 0.6 is implemented through `JSONSession` and incremental `JSONLineDecoder` helpers. Its proposed bindings are `application/x-ndjson;profile=lita-0.6` and `lita.v0.6.json`. JSON has no binary prefix or length frame. Historical JSON 0.3 is a separate design, not an alias for this codec.
- Legacy standalone codecs and operation trackers retain profile `0.5` by default for source compatibility: the numeric AST from `BINARY_QUERY.md`, format=1. Its existing wire bytes and fixtures are preserved. Legacy operation-only trackers reject profile 0.6; use the session gate.
- Profile `0.4` is available only through explicit configuration: `select={1:"lita/0.4",2:source}`. Select structures are not inferred.
- Profile 0.5 introduces transport negotiation for the AST experiment: prefix hex `4c49544100050100`, WebSocket subprotocol `lita.v0.5.msgpack`, HTTP media type `application/vnd.lita.stream;version=0.5;codec=msgpack`.
- For 0.4: prefix `4c49544100040100`, subprotocol `lita.v0.4.msgpack`, media type with `version=0.4`.
- Other versions, MessagePack codec IDs, and flags are rejected. A regular WebSocket payload is exactly one encoded event, without a LITA prefix or length. Representation/version selection is explicit; JSON and MessagePack do not automatically fall back to each other.

## Profile 0.6 session gate

The exported numeric descriptor includes models, fields, methods, arguments, enums, unions, role grants, and authentication policy. Its SHA-256 hash over deterministic SDK MessagePack encoding identifies that schema version; it is separate from the wire-profile version and implies neither version ordering nor compatibility. The readable tagged export is [contracts/pizza-session.json](contracts/pizza-session.json); its JSON file bytes are not the hashed payload.

Before application operations, a cached client selects a schema through client connect5 and server connected28. Both messages carry only the schema hash at key24, plus op/requestId/seq, with seq0. Both peers require an owned local descriptor whose fingerprint matches the requested and accepted hashes. The server always uses its configured descriptor. No data operation is accepted before the acknowledgment. A mismatched or unknown hash fails closed. Selection stays fixed for that logical session; a registry of several selectable descriptors is future work.

Discover2 is a mandatory predefined protocol method that clients may invoke independently. It has optional key24: absence requests the current schema, presence requests that exact version. Discovered23 returns the numeric descriptor at key19 and its hash at key24; both directions use seq0 and a dedicated request ID. The client verifies the returned fingerprint and any requested hash. An unbound client can populate or replace its local cache from the response, but still must connect before application access. Discovery after binding leaves the selected schema, roles, principal, and active operations unchanged. The current server instance only serves its configured descriptor.

A transport adapter may instead negotiate `Lita-Schema` request/response headers containing exactly 64 lowercase hex characters, then call `bindContract(controlId, requestedHash, acceptedHash)` with decoded bytes (Go `BindContract`, Python `bind_contract`). Both hashes must match the peer's own descriptor. This API records completed negotiation, is allowed only before binding with no pending discovery, and leaves JWT requirements intact. Header parsing, the actual exchange, and transport/session association belong to the adapter. Independent HTTP requests each require their own logical binding unless the adapter defines an explicit authenticated session association.

After binding, query/update select maps require keys1:format and3:branches; key2:contract is optional. Compact session builders omit key2. If present, its bin32 value must equal the pinned hash. Omitting it does not skip model, argument, input, projection, or permission validation. Legacy profiles 0.4/0.5 retain their existing formats.

Authorization can be optional, required, or disabled. Optional authorization starts with exactly the configured anonymous roles after connection selection. Required authorization permits no anonymous roles and waits in `negotiated` for auth3/authenticated24. These events, and auth_error25, use the connection control ID and seq1, including after header binding. An empty algorithm list disables auth messages. A supplied invalid token makes the session fail; there is no anonymous fallback. An authentication upgrade is allowed only once, before the first data operation, and with no pending discovery.

Compact JWS JWTs use `typ:"lita+jwt"`, configured `kid`, and the fully specified `Ed25519` or `HS256` algorithm. Keys are pinned to one algorithm: 32-byte Ed25519 public keys or HS256 secrets of at least 32 bytes. Verification checks the original signed input, canonical unpadded base64url, strict UTF-8/Unicode JSON without duplicate keys, required issuer/audience/subject/timestamps/roles, and known role names. NumericDates are nonnegative safe integers encoded with integer JSON lexemes; fractional/exponent forms are rejected. Token size is at most 16384 ASCII bytes, JSON depth at most 16, and clock leeway at most 60 seconds. No key is fetched from token-supplied URLs.

Verified role names select server-configured grants. Entity 0 means any entity; modes `[0]` mean any supported mode, otherwise modes are read1 and/or update2. Reads require read permission on the method entity and every selected result model. Updates require update permission on the method entity and read permission on selected application results. Input DTO model names do not add unrelated entity grants. All declared arguments and input object fields are required; nullable types require explicit null. Unknown IDs, invalid field values, missing projection slots, and unknown/unselected union variants fail before dispatch.

Both sides check principal validity at the authentication acknowledgment before entering ready. The server also checks authenticated validity before new operations, input packets, and application output. Cancellation, input/output termination, acknowledgments, complete/reject, and a suppressed null root can finish already-started work after expiration. Application callbacks run only after successful acceptance. Protocol/security violations poison the logical session. Refresh requires a new logical session, not necessarily a new transport.

Session states are new, discovering, connecting, negotiated (waiting for required auth), authenticating, ready, and failed. Pre-connection discovery temporarily enters discovering and returns to new. Operations are tracked independently by requestId; the connection control ID and all discovery IDs are reserved. At most 64 operations may be active and 4096 operation IDs may be used over a session's lifetime. Discovery has separate limits of 64 invocations and one pending call. Its IDs cannot collide with past/active data IDs, the connection control ID, or prior discovery IDs. Discovery can begin in new, negotiated, or ready; application operations can continue while post-connection discovery is pending. Finish succeeds in ready with no active operations or pending discovery, or in new after completed metadata-only discovery. An untouched session or an incomplete connection/discovery cannot finish successfully.

A successful finish permanently closes the session. Further events, header
binding, and repeated finish calls are rejected. JavaScript queues finish in
invocation order with acceptance and header binding, so later submissions cannot
overtake closure.

## Profile 0.6 updates and unions

Update4 has one numeric AST branch, ackMode at key22, and optional initial input at key9. An ordinary input value has packet ID0 and an already-closed input side. A direct `stream<T,finite|open>` input instead uses input34 (`packetId` key23, data key9) and input_end35 (`lastPacketId` key23). Input packet IDs strictly increase, may have gaps, and are separate from consecutive envelope sequence numbers. Nested streams in input DTOs or arguments are rejected. Input and output close independently.

The update reply union is `Data<T> | Ack | Nack`, discriminated by opcode. Result17/stream_item19 carry application data, ack26 carries a packet ID, and nack27 carries a packet ID plus error. Mode0 forbids acknowledgments; mode1 permits a subset; mode2 requires every ID through the declared final range, or unary packet0, to settle before normal completion. Code MISSING applies only to unreceived IDs within observed gaps or the final range; other nack codes refer to received packets. Duplicate/conflicting settlement fails. Data does not imply ack, and the SDK never acknowledges receipt automatically. Ack/nack consume no output credit.

An empty update selection suppresses application data and requires a null root result. A void result requires this selection. Mode0 plus suppressed data returns only lifecycle controls. Complete waits for root/output outcomes, input closure, and required acknowledgments unless request cancellation permits unknown pending outcomes. Ack means the handler successfully applied a packet under its documented durability policy; durable deduplication and exactly-once effects are not supplied by the protocol.

Application unions use `{1:variantId,2:value}` with stable positive variant IDs from the selected descriptor. The variant helper creates this numeric map without a new MessagePack extension. Union selections use variant IDs; projected fields inside a selected model variant use one-based output slots. Input packet IDs and final ranges are bounded by 100000; at most 100000 tracked input records are retained across active updates.

## Named JSON 0.6 codec

`JSONSession` owns a profile 0.6 session and the naming context for both directions
of one logical connection. Construction uses the native session's side,
descriptor/cache, trusted keys, clock, and leeway options. Read-only state,
identity, roles, active-operation count, descriptor, contract, and
verified/pending principal are available; the wrapper does not expose a mutable
underlying session.

| Action | JavaScript | Go | Python |
| --- | --- | --- | --- |
| Native event to UTF-8 JSON | `encodeEvent(direction,event)` | `Encode(direction,event)` | `encode(direction,event)` |
| JSON document to native event | `decodeEvent(direction,data)` | `Decode(direction,data)` | `decode(direction,data)` |
| Native event to JSON plus LF | `encodeLine(direction,event)` | `EncodeLine(direction,event)` | `encode_line(direction,event)` |
| Incremental NDJSON | `JSONLineDecoder(session,direction)` | `NewJSONLineDecoder(session,direction)` | `JSONLineDecoder(session,direction)` |

Each encode/decode call performs exactly one session transition. Successful
decode returns a validated native event for application dispatch; it must not be
accepted a second time. Header binding and finish use the existing session
semantics. Parsing, mapping, serialization, or session-validation failures are
terminal, and successful finish closes the wrapper permanently. JavaScript
queues encoding, decoding, binding, and finish in invocation order and owns
inputs before asynchronous work; Go and Python calls are sequential.

Envelope keys, fixed control records, input DTOs, projected model results, and
request selectors are named dictionaries. The integer `op` is retained. API,
method, argument, field, enum, and union variant names resolve against the
selected descriptor. Selection dictionaries use output keys with `true` or
objects containing optional `field` and nested `select`; `field` provides an
alias. Input DTOs have schema names without aliases.

Decoding a new selection sorts its output keys by Unicode scalar order, assigning
native slots independently of JSON object-member order. Encoding a native
request retains its original slot order and uses schema names. Response mapping
uses the local remembered keys, so endpoints can have different native slots
without changing the named values. Distinct JSON aliases may select one model
field repeatedly. An ambiguous repeated native field fails. Union selection
keys are declared variant names and cannot alias the discriminator; nested model
selections may use aliases.

The representation preserves exact declared types: `i64`/`u64` use canonical
decimal strings, decimal uses an exact exponent/coefficient object, bytes use
canonical padded base64, enum values use member names, and unions use
`{"variant":"declaredName","value":...}`. Finite f64 values are JSON numbers,
including preserved negative zero. Other integer positions require canonical
integer number lexemes, with no fractional/exponent spelling or negative zero.
The parser retains number lexemes until the declared context determines the
native type. Missing/unknown members, duplicate keys, invalid types, and
unselected union variants fail. Nullable values require explicit null.

Stream reference objects contain `streamId`, `mode`, and `order` and are
recognized only at declared output-stream positions. Request and stream
projections are retained for subsequent result/item mapping. Discovery uses
predefined named descriptor records; declaration lists keep their order and the
existing deterministic MessagePack fingerprint. Only absent or empty metadata
is mapped because arbitrary numeric extensions have no agreed named schema.

A document is strict UTF-8 JSON, at most 8 MiB, depth 128, and 200000 raw nodes;
restored native values retain their own codec budgets. Duplicate keys are
rejected after escape decoding, with no Unicode normalization. Invalid UTF-8,
unpaired surrogates, BOM, trailing documents, and malformed/non-finite numbers
fail. Names such as `__proto__` remain ordinary data keys.

NDJSON records require LF, including the last. Incremental feed accepts arbitrary
byte/UTF-8 splits and yields completed validated native events. Empty lines,
raw CR/CRLF, oversized records, invalid records, and EOF with a nonempty buffer
fail permanently. Line-decoder finish checks only that direction's framing;
the caller finishes the logical JSON session after both directions and all
operations complete. A WebSocket document needs no LF. Full mappings and limits
are normative in [JSON_0_6.md](../spec/JSON_0_6.md).

## Native values and MessagePack codec

Generic-value `encode/decode` are separate from `encode_event/decode_event`: a generic map may have any positive u32 key, while an event also validates the operation contract.

- Numeric map: integer keys `1..4294967295`, including nested maps. Bool/float/string/zero keys are invalid. Duplicate keys are detected before an entry is lost, including different integer encodings of the same key.
- Generic integer: exact range `[-9223372036854775808,18446744073709551615]`. JS decodes safe integers to Number and the rest to bigint. An unsafe Number cannot be treated as an integer. For an explicit float, including a mathematically integral one, JS provides `Float64`.
- Float: finite float64 only. Float32/NaN/infinities are forbidden; the sign of -0 and float64 semantics are preserved. Python native float and Go float64 are suitable; JS uses an explicit float64 wrapper on encode/decode to preserve integer-valued floats.
- String: strict UTF-8; unpaired surrogates are forbidden on encode. BOM is preserved; there is no normalization.
- Null, bool, bytes, and finite arrays. Unsupported objects, cycles, and undefined are forbidden.
- Encoding sorts maps by numeric key and selects the shortest integer representation. This provides reproducible SDK vectors, not a new canonicalization/signature standard. The decoder accepts any order and valid non-shortest integer encodings.
- Results are owned: encoded output and decoded bin leaves do not change after input mutation or another call. SDK 0.2 has no borrowed API.

Extensions defined in [NUMERIC_WIRE.md](../spec/NUMERIC_WIRE.md), with unchanged bodies:

| Type | Ext | Body |
| --- | ---: | --- |
| StreamRef | 1 | streamId:u32be, mode:u8, order:u8; exactly 6 bytes |
| BigInt | 2 | sign 0/1 + minimal unsigned big-endian magnitude |
| Decimal | 3 | exponent:i32be + BigInt body |
| I64 | 4 | 8 bytes signed two's-complement big-endian |
| U64 | 5 | 8 bytes unsigned big-endian |

StreamRef ID >0, mode/order only 0/1; if the constructor permits omission, defaults are mode=0 (finite), order=0. For an open chat, mode=1 is set explicitly. BigInt zero = sign 0 without magnitude; leading zero, negative zero, and sign >1 are forbidden; magnitude <=4096 bytes. Decimal exponent is signed i32, its coefficient uses the same BigInt representation, and scale is preserved. BigInt/I64/U64 types retain their wrappers even for small values. A generic native64 bigint and an explicit BigInt extension are different API values. Unknown extensions, including timestamp/records, are forbidden.

By default, one payload is <=1048576 bytes; depth <=64 (root depth0, each value/key inside a child container at depth+1); <=100000 nodes, including containers, scalars, and map keys. Headers/lengths/budgets are checked before allocation based on declared sizes. Exactly one value; trailing bytes are forbidden. Errors must be ordinary exceptions/errors, without panic/trap or an unhandled process crash.

## Shared event baseline and legacy profiles

Profiles 0.4/0.5 use envelope keys and allowed fields from `NUMERIC_WIRE.md` §§4–6. Profile 0.6 adds discovery/connect/auth/update events and compact session ASTs under [PROTOCOL_0_6.md](../spec/PROTOCOL_0_6.md) and [SCHEMA_NEGOTIATION.md](../spec/SCHEMA_NEGOTIATION.md). Native and MessagePack envelopes are numeric maps; named JSON maps them through the session codec above. Required native fields are 1:op, 2:requestId, 3:seq. Validation rejects unknown keys except allowed 255:meta. Native meta is itself a numeric map. Nested control maps also have exact key sets.

`requestId`: regex `^[A-Za-z0-9._:-]{1,64}$`. Seq/itemSeq/position/summary counts are generic nonnegative safe integers, not tagged/float, maximum 9007199254740991. Branch/stream IDs are positive u32. Query/start/reject have seq0. Other events may structurally have seq>=0; Operation checks the exact sequence.

Baseline 0.4/0.5 directions: client = query1,credit32,cancel33; server = start16,result17,error18,stream_item19,stream_end20,complete21,reject22. The codec may optionally check direction; Operation always checks it.

- query0.5 select exact keys1,2,3: format1; fingerprint bin32; nonempty array branches. Branch exact keys1,2,3,4: positive apiId/methodId, numeric args map, nonempty ordered selection. A selection item is a positive fieldId or map exact{1:fieldId,2:nonempty child selection}. Argument values may be generic Value without StreamRef. The legacy API leaves model checks to the application; the 0.6 session performs descriptor binding. Repeated model field IDs in an ordered selection are allowed: output slots differ. Union variant selections must be unique.
- query0.6 select required keys1,3 and optional key2: format1; optional matching fingerprint bin32; the same branch/selection shape. Updates also allow an empty result selection. The session supplies its pinned hash to internal validation when key2 is absent.
- query0.4 select exact keys1,2: notation `lita/0.4`, source nonempty string. Options absent/empty/{1:flow}; flow0 transport(default),1 credit.
- start branches exactly [1,2,...,N], N>0; flow0/1.
- error map exact mandatory1:nonempty string code,2:string message; optional3:bool retryable.
- stream_end status0 success forbids error; status1 error requires error.code !=CANCELLED; status2 cancelled requires error.code=CANCELLED.
- complete status0..3,reason0..2; summary exact{1:roots,2:streams}, each exactkeys1..4. Each total equals succeeded+failed+cancelled. reason2 requires status2; status2 requires reason2. Otherwise derive status: if F+C=0 ->0; else if S>0 ->3; else ->1, where S/F/C sum root+stream outcomes.
- credit items1..65535. cancel target0 request forbids streamId; target1 stream requires streamId.
- StreamRef is permitted only under data of result/stream_item, recursively. Other event fields, including meta and query arguments, cannot declare references.

The generic codec validates structure, not authorization. Legacy Operation may receive `expectedContract` (32bytes), which it checks on query0.5. The 0.6 session requires completed connection negotiation and validates operations against the selected descriptor. It verifies a discovery response when discovery is used, and checks an operation hash when explicitly supplied.

## MessagePack framing

Byte stream: prefix8, followed by repeated u32be payloadLength + encoded event. Length1..1048576. Incremental FrameDecoder.feed(chunk) returns all complete events immediately; it accepts arbitrary fragmentation, including one byte at a time and multiple frames per call. The incomplete-frame buffer is bounded by the maximum length. Payload memory is not allocated before the length is checked.

FrameDecoder.finish() requires a complete prefix and no partial header/body. A prefix without events is valid at the framing level. Operation/session EOF semantics are checked separately. After finish or an error, the decoder is closed and further feed calls are rejected. Legacy applications route events to individual trackers; the 0.6 session routes operation IDs internally.

## Legacy Operation: lifecycle without networking

One Operation/OperationTracker object tracks one operation and receives accept/apply(direction,event). It stores separate expected seq values for client/server, both starting at0. States are `new`, `pending` (query received), `active` (start), `complete`, `rejected`. An error makes the tracker unusable; subsequent accept/finish calls return an error. The caller invokes the tracker sequentially; concurrent access is not guaranteed.

1. The first event is client query seq0. It records requestId, flow, the number of AST branches for profile0.5, and optional expectedContract.
2. The first server event is start or reject seq0. Start matches the requested flow; branches match the number of AST branches (0.4: a syntactic list1..N, with no DSL parsing). Reject is terminal; start/complete after it are forbidden.
3. Each root receives exactly one result/error; order between roots is unrestricted. Outcomes follow the common lifecycle rules in [NUMERIC_WIRE.md](../spec/NUMERIC_WIRE.md): result is success, error CANCELLED is cancelled, all others are failed.
4. StreamRef values are registered only in result/stream_item data. An ID is unique for the entire operation and belongs to a root or parent stream. At most 4096 streams may be active simultaneously. The SDK additionally limits the retained history to 100000 unique streams per operation.
5. stream_item requires a known active stream and the exact itemSeq starting at0; each accepted event increments it by1. In credit flow, it consumes one permit; a new stream has credit0. Credit requires an active known stream, outstanding+items<=65535. Transport flow forbids credit.
6. stream_end terminates only that stream. Descendants already declared remain active. Complete requires outcomes for all roots and termination of all streams; summary must exactly match the observed outcomes.
7. Cancel REQUEST is allowed after query, including before start. Cancel STREAM requires a known ID, including an already closed parent. The command does not close streams or forbid items already in flight. Another cancel with a new client seq is allowed. The application receives the command and cancels computation/active descendants; the library does not close the connection or invent terminal events.
8. For server-side cancellation handling, the library provides activeDescendants(streamId), returning the active IDs in the subtree (including the ID itself if active). The list is sorted by ID. Interrupting tasks/contexts remains the application's responsibility. Cancel request likewise requires application abort.
9. Complete reason2 (cancelled) requires a previously observed request cancel; sending cancel does not require that particular outcome: complete success/finished is allowed in a race. reason1 deadline is allowed without a separate command because the server sets the deadline. The executor is responsible for checking full enforcement of deadline policy.
10. After complete/reject, events for that operation are forbidden. finish() succeeds only after complete/reject; otherwise it is incomplete. No terminal operation event closes the WebSocket by itself.

## Helper API

Each language documents idiomatic names. Minimum set: generic encode/decode; validate/encode/decode event; FrameEncoder/FrameDecoder or encodeFrames+incremental decoder; OperationTracker; extension types; helpers field(id,children?), branch(api,method,args,selection), query(requestId,contractHash,branches,flow?). Helpers construct numeric maps and apply the same validation.

SDK 0.2 adds descriptor construction/validation/fingerprinting, JWT verification, a profile 0.6 session, tagged variants, and discover/discovered/connect/connected/auth/authenticated/update/input/input_end/ack/nack helpers. Discover accepts an optional requested hash. Compact `sessionQuery` / `sessionUpdate` helpers omit repeated hashes (Go `SessionQuery` / `SessionUpdate`; Python `session_query` / `session_update`). The session's `bindContract` method records completed header negotiation. The JavaScript session and JWT APIs are asynchronous because they use WebCrypto; callers await acceptance before application dispatch.

All three SDKs also export the named `JSONSession` codec and incremental
`JSONLineDecoder` described above. These APIs perform mapping and session
validation together; generic JSON parsing is not an equivalent substitute.

## Shared test format (JSON, tests only)

Each value is a tagged array:

```text
["null"]
["bool",true]
["int","18446744073709551615"]
["float64","8000000000000000"]     // exactly 8 big-endian bytes, hex
["str","\u041f\u0440\u0438\u0432\u0435\u0442"]
["bin","00ff"]
["array",[Value,...]]
["map",[[1,Value],[100,Value],...]]  // order is normalized for comparison
["stream",1,1,0]
["bigint","1208925819614629174706176"]
["decimal",-2,"12345"]
["i64","-9223372036854775808"]
["u64","18446744073709551615"]
```

Decimal integer strings are canonical (`0` or `-?[1-9][0-9]*`); hex has no prefix and uses lowercase. Tagged JSON is never used as the application protocol. Diagnostic decode normalizes maps by key; all other tags/types/float bits are preserved.

## Interop CLI — shared launcher contract

Each implementation provides a CLI that reads NDJSON from stdin and writes exactly one JSON line to stdout per command. Logs go only to stderr. An error in one command does not stop subsequent commands from being processed. On success: `ok:true`; on error: `ok:false,error:"nonempty string"`. Error text need not match across languages.

```json
{"op":"encode","value":["int","42"]}
{"op":"decode","hex":"2a"}
{"op":"encode_event","profile":"0.5","direction":"client","value":["map",[]]}
{"op":"decode_event","profile":"0.5","direction":"server","hex":"..."}
{"op":"frame_encode","profile":"0.5","events":[["map",[]]]}
{"op":"frames","profile":"0.5","chunks":["4c49","..."],"finish":true}
{"op":"session","profile":"0.5","steps":[{"direction":"client","event":["map",[]]}],"finish":false}
```

The empty maps above illustrate only the command structure, not a valid event. Encode/encode_event/frame_encode return `{ok:true,hex}`. Decode/decode_event return `{ok:true,value}`. Frames returns `{ok:true,events:[Value,...]}`. Session returns `{ok:true,state}`. Session optionally accepts `expected_contract` (hex32bytes) and `descendants_of` (streamId): the response additionally includes `active_descendants:[id,...]`. An absent profile means0.5; an absent finish meanstrue. Direction is optional in the event codec and required in session steps. Generic encode/decode do not depend on profile.

The shared launcher checks all producer/consumer pairs, exact test bytes and typed-value semantics, malformed messages, fragmentation, lifecycle, and cancellation. Each language also has its own test launcher; the unified run must not silently skip an unavailable language.

### Profile 0.6 diagnostic commands

The new commands are additional NDJSON operations. Keys below are diagnostic JSON, not MessagePack wire keys:

```text
descriptor:
  value: TaggedMap
  -> {ok:true, contract:hex32}

jwt_verify:
  token, issuer, audience, roles:[knownRoleNames], now:integerSeconds
  keys:[{kid, alg:"HS256"|"Ed25519", key:lowercaseHex}]
  leeway?:0..60
  -> {ok:true, subject, roles, expires_at}

protocol_session:
  profile:"0.6", side?:"server"|"client" (default server)
  descriptor:TaggedMap (required for server; required client cache for connect/header binding)
  keys:[{kid,alg,key:lowercaseHex}], now:integerSeconds, leeway?:0..60
  binding?:{control_id:string,requested:hex32,accepted:hex32}
  steps:[{direction,event:TaggedValue,now?:integerSeconds}], finish?:boolean
  -> {ok:true,state,active_operations,subject:null|string,roles:[strings]}
```

When binding is supplied, the CLI calls the binding API before processing steps. A cold client omits descriptor and must receive valid discovery before connecting; the CLI never invents a cache from the server configuration. The session clock changes when a step supplies now; production APIs default to wall-clock time. Client tracking accepts the server principal assertion without signing secrets. Finish defaults to true. Errors return the usual nonempty error string without exposing JWTs or keys. [conformance/run_v06.py](conformance/run_v06.py) exercises these commands and all producer/consumer event pairs; the unified launcher includes it alongside the preserved legacy corpus.

### Named JSON session command

`json_session` takes the same side, descriptor/cache, keys, clock, leeway, and
optional binding configuration as `protocol_session`. Each ordered step contains
`direction`, optional `now`, and exactly one of:

- `event: TaggedValue`: encode a native event; optional `line:true` appends LF.
  The result step is `{json:string}`.
- `json: string`: decode one document. The result step is `{event:TaggedValue}`.
- `json_chunks: [lowercaseHexBytes,...]`: feed that direction's persistent line
  decoder. The result step is `{events:[TaggedValue,...]}`.

With `finish:true` (the default), the CLI finishes instantiated line decoders and
then the logical session. Success returns `ok`, `steps`, `state`,
`active_operations`, `subject`, and `roles`. Errors use the usual `ok:false` and
nonempty error string. Native tags are fixture inputs/outputs only; actual JSON
documents contain named dictionaries. Full details are in
[JSON_0_6.md](../spec/JSON_0_6.md#conformance-cli).

[conformance/json_cases.json](conformance/json_cases.json) and
[conformance/run_json.py](conformance/run_json.py) form the third shared corpus
and runner, alongside the preserved legacy and numeric session corpora. The
independent JSON reference checks typed values and projections, exact f64
semantics, aliases, malformed inputs, NDJSON boundaries, and producer/consumer
sessions. Named JSON key order does not establish canonical MessagePack bytes.
The standard launcher includes this stage as `conformance-json` and writes
`conformance-json.json`.

The [ten session examples](../examples/session/README.md) contain actual named
`client.ndjson` and `server.ndjson` streams plus annotated exchanges. Retained
MessagePack captures and their manifests keep the original numeric events.
Manifests explicitly declare `clientCached` and optional binding metadata so
replayers preserve cached, cold-discovery, and header-bound behavior on both
sides. These fields configure fixture replay and are not extra wire fields.
