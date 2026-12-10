# Lita MessagePack for Go

SDK **0.2.0**, local module `lita.local/sdk`, package `lita`. The implementation uses `github.com/vmihailenco/msgpack/v5 v5.4.1`; WASM and hidden record dictionaries are not used. The module has not yet been published to a registry. Shared contracts: [SDK_CONTRACT.md](../SDK_CONTRACT.md) and [profile 0.6](../../spec/PROTOCOL_0_6.md).

## Installation and execution

Go 1.22 or later is required. Verified with Go 1.27.5 on Linux amd64. From this directory:

```bash
go mod download
./test.sh
go run -buildvcs=false ./examples/stream
go run -buildvcs=false ./examples/session
```

If `go` in PATH refers to a different program, set `LITA_GO=/absolute/path/to/go` for the launcher. To use the package from another local module:

```bash
go mod edit -require=lita.local/sdk@v0.0.0
go mod edit -replace=lita.local/sdk=/absolute/path/to/lita/libs/go
go mod tidy
```

## Query and encoding

```go
package main

import (
    "fmt"
    lita "lita.local/sdk"
)

func main() {
    customer, err := lita.Field(100, uint64(2))
    if err != nil { panic(err) }
    branch, err := lita.Branch(1, 1, lita.Map{1: "order-105"}, []any{uint64(1), uint64(2), customer})
    if err != nil { panic(err) }
    // Load the actual SHA-256 descriptor fingerprint in an application.
    contract := make([]byte, 32)
    query, err := lita.NewQuery("req-1", contract, []any{branch}, 0)
    if err != nil { panic(err) }
    codec := lita.DefaultCodec()
    wire, err := codec.EncodeEvent(query, lita.AST05, lita.ClientToServer)
    if err != nil { panic(err) }
    decoded, err := codec.DecodeEvent(wire, lita.AST05, lita.ClientToServer)
    if err != nil { panic(err) }
    fmt.Println(len(wire), decoded[2])
}
```

The descriptor assigns model numbers in advance; the library does not hash names or infer numbers from map order. Field IDs and output slot IDs are distinct. `Field`, `Branch`, and `NewQuery` check the supported structure but do not resolve IDs against the application model. `Query`/`SourceQuery`/`CancelStream`/`CancelRequest` are low-level envelope builders; final validation is performed by `EncodeEvent`, `DecodeEvent`, or `Operation.Apply`.

## Types

| Lita value | Go |
| --- | --- |
| Numeric map | `lita.Map`, that is, `map[uint32]any` |
| Array | `[]any` |
| Generic integer | `int*`/`uint*` on encode; negative `int64`, nonnegative `uint64` on decode |
| Float64 | `float64`, including integer-valued floats and `-0` |
| Bytes | `[]byte`; even a nil slice of this type represents empty bin |
| BigInt extension | `lita.BigInt{Value: *big.Int}` |
| Decimal | `lita.Decimal{Exponent: int32, Coefficient: *big.Int}` |
| API I64/U64 | `lita.I64` / `lita.U64`, always extensions 4/5 |
| Stream | `lita.StreamRef{ID, Mode, Order}` |

A `nil` interface represents null. `float32`, NaN/Inf, string-keyed maps, arbitrary structs, invalid UTF-8, and cycles are rejected. A cycle is detected when the bounded depth is exceeded. A generic native64 integer and an explicit BigInt extension retain distinct types. Maps are encoded in ascending key order; the decoder accepts a different order but rejects duplicates before inserting them into the map. All results are owned.

`Codec` has no shared mutable parser state: individual Encode/Decode calls create independent native MessagePack encoders/decoders. `Operation` and `FrameDecoder` require sequential use; they are not concurrent queues.

## API

- `Encode(value)` / `Decode(bytes)` and `Codec` methods: generic values without envelope semantics.
- `ValidateEvent(event, profile, direction)`, `Codec.EncodeEvent`, `Codec.DecodeEvent`: strict event schema, direction, and query profile.
- `AST05` is the numeric AST; `Source04` is explicitly selected legacy source. Go receives the profile as an argument; the CLI defaults to 0.5. `AnyDirection` is allowed only for the structural event codec.
- `DefaultCodec()` or `NewCodec(Limits{...})`: limits may be reduced below the wire ceilings of 1 MiB/64/100000. Zero-valued Limits fields mean the default.
- `Prefix(profile)`, `WebSocketProtocol(profile)`, `Frame(payload)`, `Codec.EncodeFrames`: framing for a byte channel.
- `NewFrameDecoder(profile)`, `Feed(chunk)`, `Finish()`: incremental decoding with arbitrary fragmentation and delivery of complete events. Further Feed calls are rejected after an error or Finish.
- `NewOperation(profile, expectedContract)`, `Apply(direction,event)`, `State()`, `ActiveDescendants(streamID)`, `Finish()`: query/start/results/streams/credit/cancel/complete/reject validation.

For WebSocket, send `EncodeEvent` bytes as one message. For an HTTP body/pipe, use the prefix + length-prefixed frames. Transport I/O, queue backpressure, and resolver execution remain the application's responsibility. Profile 0.6 uses the session authorization gate below; legacy operation-only APIs retain their earlier behavior.

Operation retains independent client/server seq values, root outcomes, and every declared stream ID. Ending a parent stream does not close its descendants. Cancel only records the command: `ActiveDescendants` returns the active subtree IDs so the application can cancel its tasks/contexts, including descendants of an already closed parent. The application then emits separate terminal events. Cancel allows items already in flight; complete checks the actual counters and termination of all streams. The library does not close the WebSocket.

For `AST05` queries, `expectedContract=nil` checks only the fingerprint's structure. With a 32-byte setting, an `AST05` query must contain those same bytes. `Source04` does not carry a fingerprint. These legacy operations do not bind IDs to a model. Profile 0.6 adds descriptor binding and permissions. Filters, an executor, and model code generation remain application work.

## Profile 0.6 sessions

`Session06` selects the session codec/framing profile. `NewProtocolSession` enforces schema negotiation, optional JWT authorization, model types, role grants, and duplex update lifecycles. Discovery is a required built-in method that clients may call independently; it is not a mandatory exchange on every connection. `NewOperation(Session06, ...)` rejects attempts to bypass the session gate. Existing 0.4/0.5 helpers and their wire bytes remain compatible.

Load the numeric schema using `NewDescriptor(schema)`. This checks IDs, names, referenced types, method modes, role grants, and auth metadata. `descriptor.Wire()` returns an owned copy, and `descriptor.Contract()` returns the SHA-256 of its deterministic MessagePack encoding. That content hash identifies the schema version, independently of the wire-profile version. Negotiate it once per logical connection; subsequent `SessionQuery` and `SessionUpdate` requests omit it. The exact rules are in [schema negotiation](../../spec/SCHEMA_NEGOTIATION.md).

A cached client supplies its descriptor through `ProtocolSessionOptions{Side:"client", Descriptor:descriptor}`. The server always supplies its own configured descriptor and verification keys. The local transcript for their connection exchange is:

```go
session, err := lita.NewProtocolSession(lita.ProtocolSessionOptions{
    Descriptor: descriptor,
    Keys: []lita.JWTKey{
        {Kid: "service-key", Algorithm: "Ed25519", Key: trustedPublicKey},
    },
})
if err != nil { return err }

if err := session.Accept(lita.ClientToServer, lita.Connect("control-1", descriptor.Contract())); err != nil {
    return err
}
accepted := lita.Connected("control-1", descriptor.Contract())
if err := session.Accept(lita.ServerToClient, accepted); err != nil { return err }
// Encode accepted with Session06 and send it through the chosen transport.
```

Both sides compare the requested and acknowledged hashes against their local descriptor before entering `ready` or the authentication-pending state `negotiated`. No application operation is accepted while waiting for `connected`. Unknown or different hashes fail; this SDK instance has one configured schema. A multi-version registry is future work.

A cold client can omit its descriptor initially and first exchange `Discover("schema-1")` / `Discovered("schema-1", descriptor)`. Hashless discovery retrieves the deployment's current descriptor; `DiscoverContract("schema-1", wantedHash)` requests an exact version. The client verifies the response hash, updates its unbound cache, and returns to `new`. It must then explicitly exchange `Connect` / `Connected` under a different control ID. Discovery alone does not select a schema or authorize data. A metadata-only exchange may finish after a completed discovery without connecting.

Discovery is also available after negotiation, with unique IDs, one invocation pending at a time, and at most 64 invocations per session. A pending metadata response does not block active data operations. It does block authentication, connection/header binding, and `Finish`. Discovery cannot replace an already selected descriptor, roles, or principal.

When a transport adapter already negotiated request and response `Lita-Schema` headers, it can record that completed exchange instead of sending the two protocol events:

```go
// requestedHash and acceptedHash are decoded bin32 values from verified
// transport metadata. Both must match the locally configured descriptor.
if err := session.BindContract("control-1", requestedHash, acceptedHash); err != nil {
    return err
}
```

The proposed header value is exactly 64 lowercase hexadecimal characters. Header parsing and transport provenance belong to the adapter; this method records schema agreement and does not authenticate a user. Binding is allowed only while unbound and with no discovery pending. Rebinding requires a new logical session.

The descriptor controls whether authentication is required. Optional auth makes the negotiated session ready with exactly its anonymous roles. An empty role list grants no access. Empty advertised algorithms disable authorization and reject auth messages. If algorithms are advertised, the server must configure a corresponding trusted key for each. Clients never need signing secrets. Auth events use the connection control ID and seq=1, including after header binding.

JWTs use compact JWS with protected `alg`, `kid`, and `typ:"lita+jwt"`. Supported algorithms are **Ed25519** and **HS256**, implemented with Go's standard crypto packages. Ed25519 takes a 32-byte public key; HS256 requires a secret of at least 32 bytes. `NewJWTVerifier`/`VerifyJWT` validate the signature, issuer, audience, required time claims, and known unique role names. Duplicate JSON keys, malformed Unicode, fractional/exponent NumericDates, unsigned tokens, untrusted key URLs, and algorithm/key mismatches fail. The server rechecks time validity before new operations, input packets, and application output. `Now` and `Leeway` support deterministic tests; production defaults to the wall clock and zero leeway.

After accepting `Auth`, the server can obtain `session.PendingPrincipal()` and pass that verified identity to `Authenticated`. The response must match the verified token; accepting it installs `session.Principal()`. Both accessors return copies. Authentication can occur once and only before the first data operation. Invalid authentication fails the logical session. Refresh starts a new logical session; it does not itself close a transport.

### Updates, acknowledgments, and unions

`SessionQuery(id, branches, flow)` constructs a read without a repeated hash. `UpdateBranch` allows an empty result selection. `SessionUpdate(id, branch, ackMode, input...)` constructs a write: omit the final input argument for a declared stream input; supply exactly one value for ordinary input, including explicit nil for a nullable input. Existing `Query`/`NewQuery` and `Update(id, hash, branch, ackMode, input...)` remain usable; an explicit hash must match the negotiated schema and never changes the selection. Ordinary input has packet ID 0. Stream inputs use `Input` with increasing packet IDs 1..100000 and `InputEnd` with the final packet ID. Gaps are allowed; envelope sequence numbers remain consecutive.

The server can interleave ordinary results, stream items, `Ack`, and `Nack`. `AckNone` forbids confirmations, `AckOptional` permits them, and `AckRequired` requires settlement of every packet through the declared final ID before normal completion. `MISSING` nacks identify unreceived IDs in an observed gap. Other nacks identify received packets that were not applied. The SDK never acknowledges on receipt: the application emits an ack after its documented write policy succeeds. Data output does not imply an ack.

Input and output end independently. Empty output selections require a null root result, permit no application data, and can still carry acknowledgments. `complete` waits for input closure, all root and stream outcomes, and required acknowledgments; request cancellation permits unknown remaining packet outcomes. Cancellation and terminal housekeeping may finish already-started work after token expiry.

Protocol reply variants use event opcodes as their discriminator. Application unions use `Variant(id, value)` to construct `{1:variantId,2:value}`. Union variant IDs stay fixed; fields inside a selected model variant use one-based projection slots. Unknown or unselected variants fail.

`session.Accept` must succeed **before** dispatching data to a handler. Permission checks include the method entity and every selected result model; input DTO type names do not add unrelated entity grants. Object ownership, business validation, transactions, and idempotency remain handler responsibilities. Session failures are terminal. `Finish()` requires negotiation/authentication to be complete and no unfinished operations or discovery calls; a completed metadata-only exchange may also finish in `new`. An untouched or incompletely negotiated session cannot finish. The session bounds active operations to 64, lifetime operation IDs to 4096, and retained input packet records to 100000 across active updates.

The runnable [session example](examples/session/main.go) demonstrates cached-schema negotiation with authorization disabled, a compact streamed update, a missing packet nack, explicit application acknowledgments, and independent input/output completion.

## Named JSON session codec

`NewJSONSession(JSONSessionOptions)` accepts the same descriptor/cache, side, keys,
clock, and leeway as `NewProtocolSession`; `JSONSessionOptions` is an alias of
`ProtocolSessionOptions`. The JSON codec owns its native session and the naming
context for both directions. Its public operations are:

```go
session, err := lita.NewJSONSession(lita.JSONSessionOptions{
    Side: "server", Descriptor: descriptor, Keys: trustedKeys,
})
// Handle err before using session.
event, err := session.Decode(lita.ClientToServer, incomingJSON)
// After success, dispatch event. Decode already accepted this transition.
replyJSON, err := session.Encode(lita.ServerToClient, replyEvent)
replyLine, err := session.EncodeLine(lita.ServerToClient, nextReplyEvent)
// EncodeLine accepts the next event and adds LF; do not encode one event twice.
```

Each `Encode`, `Decode`, or `EncodeLine` call performs exactly one session
transition. A successful decode returns the existing numeric `Map` for handler
dispatch; a successful encode returns UTF-8 bytes ready for the selected JSON
transport. Calls are sequential. Mapping, parsing, serialization, authorization,
and lifecycle failures permanently fail the session. `Finish()` closes it;
later events, binding, and repeated finish are rejected.

The named format uses ordinary objects throughout. A request selects API and
method names, named arguments, and a projection dictionary:

```json
{"op":1,"requestId":"order","seq":0,"select":{"format":1,"branches":[{"api":"Pizza","method":"order","args":{"id":"order-105"},"select":{"id":true,"state":{"field":"status"},"total":{"select":{"minor":true,"currency":true}}}}]}}
```

The decoder sorts projection keys by Unicode scalar order, resolves field names,
and retains each output alias with its local numeric slot. The encoder preserves
a native request's original slot order and emits schema names. Opposite endpoints
can therefore have different internal slot orders while exchanging the same
named objects. Explicit JSON aliases can select one model field twice; an
ambiguous repeated native selection is rejected. Union discriminators use
`{"variant":"declaredName","value":...}` and resolve stable schema variant IDs.
Nested model projections retain their aliases normally.

Schema types restore exact native values: `i64`/`u64` are canonical decimal
strings, decimal is an `exponent`/`coefficient` object, bytes use canonical padded
base64, enums use member names, and finite `f64` values use JSON numbers with
negative zero preserved. Other integer positions require canonical integer
number lexemes. Stream references have named `streamId`, `mode`, and `order`
members and are recognized only at declared output-stream positions; subsequent
items use the retained item projection. Unknown, missing, repeated, wrongly typed,
or unselected members fail. Only absent or empty metadata is currently mapped.

`BindContract`, `State`, `Subject`, `Roles`, `ActiveOperations`, `Descriptor`,
`Contract`, `Principal`, and `PendingPrincipal` provide the corresponding session
operations and snapshots. Cached clients can skip discovery. Cold discovery uses
predefined named descriptor records, preserves declaration-list order and the
existing hash, and still requires explicit connection/header negotiation before
application operations. The underlying mutable session is not exposed.

`NewJSONLineDecoder(session, direction)` creates one incremental NDJSON decoder
per direction. `Feed(chunk)` returns completed validated native events; chunks
may split UTF-8 or any token. Every record, including the last, requires LF.
Empty lines, CR/CRLF, malformed records, oversized records, and unterminated EOF
fail permanently. Its `Finish()` checks only that direction's framing. Finish
both line decoders before finishing the logical session. WebSocket message
payloads use `Decode` directly and do not require LF.

Documents are bounded at 8 MiB, depth 128, and 200000 raw nodes, in addition to
the existing native budgets. Parsing rejects duplicate keys after escape
decoding, invalid Unicode, BOM, trailing documents, and malformed/non-finite
numbers. The complete mapping and proposed transport identifiers are specified
in [JSON_0_6.md](../../spec/JSON_0_6.md). Historical JSON 0.3 and tagged diagnostic
values are separate formats; MessagePack profiles and captures remain unchanged.

## Tests and interop CLI

```bash
./test.sh
go build -buildvcs=false -o /tmp/lita-go-vectors ./cmd/lita-vectors
printf '%s\n' '{"op":"encode","value":["int","42"]}' | /tmp/lita-go-vectors
```

The CLI reads NDJSON from stdin and replies with one JSON line per command, without additional stdout messages. The diagnostic value format and all commands are defined in the shared SDK contract. An error in one command does not terminate the process. This JSON is not the application wire protocol.

The `protocol_session` command accepts optional `binding: {"control_id":"control-1","requested":"<hex32>","accepted":"<hex32>"}`. It calls `BindContract` before processing event steps. Both hashes must be canonical lowercase hex and match the supplied descriptor. A cold client omits the command's descriptor and obtains it through discovery instead.

The `json_session` command uses the same session configuration and binding.
Each step supplies a direction and exactly one of `event` (a tagged native
fixture to encode), `json` (document text to decode), or `json_chunks` (hex chunks
for that direction's persistent line decoder). Native encoding steps can set
`line:true`. The returned step contains `json`, `event`, or `events`, respectively.
The tags are confined to the CLI's fixture inputs/outputs; the generated JSON
records contain ordinary named objects. Run its independent shared corpus with
`python3 ../conformance/run_json.py --languages go` from this directory.

Unit tests check exact encodings and numeric/extension boundaries, truncated messages, duplicate keys using different integer encodings, invalid UTF-8/float32/extensions, limits, owned buffers, every framing split, EOF, closed decoders/trackers, credit, cancel races, and live descendants of a terminated stream. The shared cross-language launcher is in the parent directory and checks producers/consumers from all three languages.

Profile 0.6 tests additionally cover cached and cold negotiation, header binding, absent/mismatched hashes, optional independent discovery, stale-cache refresh, post-binding policy immutability, discovery IDs and budgets, compact requests, legacy hash strictness, HS256 and Ed25519, strict JWT parsing and redacted errors, nested permission checks, DTO type validation, named unions, packet gaps and acknowledgment policies, both half-close orders, expiration and clock rollback, active-operation bounds, and the shared packet budget. Run the cross-language profile 0.6 corpus with `python3 ../conformance/run_v06.py --languages go` from this directory.

Named JSON tests cover independent endpoint slot orders, explicit aliases,
ambiguous native projections, cold discovery, exact scalars and negative zero,
strict malformed-document/type rejection, every byte split through UTF-8 NDJSON,
and permanent framing/session failures.
