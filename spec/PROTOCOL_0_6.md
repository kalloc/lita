# Lita 0.6: schema negotiation, discovery, authorization, and updates

This document defines the shared implementation contract for the Go, JavaScript,
and Python SDKs. Its numeric assignments extend the MessagePack protocol;
[JSON_0_6.md](JSON_0_6.md) defines the implemented named JSON representation of
the same events. A logical session
is independent of a socket: a transport binding associates its ordered messages
with one session. WebSocket, paired pipes, and HTTP adapters use the same events.
The SDK validates messages and permissions; application handlers perform reads
and writes after successful validation.

## Version and compatibility

MessagePack profile `0.6` uses prefix `4c49544100060100`, subprotocol
`lita.v0.6.msgpack`, and media type
`application/vnd.lita.stream;version=0.6;codec=msgpack`.
Named JSON uses subprotocol `lita.v0.6.json` or
`application/x-ndjson;profile=lita-0.6`, with no binary prefix. Its encoder and
decoder map dictionaries by schema names and request aliases, validate types,
and apply this same negotiation/authorization/lifecycle gate once per event.
Profiles 0.4 and 0.5 retain their existing wire behavior and fixtures. New session
APIs use 0.6. Legacy operation-only APIs and the old conformance CLI keep their
0.5 default for source compatibility; using the new profile requires the session
gate described here. Generic MessagePack decoding is still schema-independent.

## Built-in discovery and schema negotiation

Every implementation provides the predefined `discover` protocol method. It is
independent of application methods and requires no knowledge of their schema.
Calling it in each session is optional: a client that already has the descriptor
can select it directly by hash. [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md)
defines the complete selection, caching, header-binding, and migration rules.

| Opcode | Direction | Name | Additional required keys | Additional optional keys |
| --- | --- | --- | --- | --- |
| 2 | Client | discover | None | 24: requested contract hash |
| 23 | Server | discovered | 19: descriptor, 24: contract hash | None |
| 5 | Client | connect | 24: requested contract hash | None |
| 28 | Server | connected | 24: accepted contract hash | None |
| 3 | Client | auth | 20: token | None |
| 24 | Server | authenticated | 21: principal | None |
| 25 | Server | auth_error | 10: error | None |

All events contain keys 1:op, 2:requestId, 3:seq and optionally 255:meta.
Discovery and connection events have seq=0. Authentication uses seq=1 and the
connection control ID. Each discovery call has its own ID, distinct from the
connection control ID and all operation IDs. IDs cannot be reused.

`contract` is SHA-256 of the descriptor's deterministic SDK MessagePack encoding,
as a 32-byte bin. It identifies a schema version independently of the wire
profile. `discover` without a hash returns the server's **current** descriptor
and hash; a supplied hash requests that exact version. Clients verify the
returned descriptor and any requested hash. Discovery can populate an unbound
client's cache, but does not bind a connection, assign roles, or permit data.
The server validates its response against its authoritative descriptor.

`connect` / `connected` select one exact hash. Each side must have its own
matching descriptor and validate both hashes. These events carry no descriptor.
Alternatively, an adapter can complete the equivalent exchange in transport
headers and call the SDK's `bindContract` / `BindContract` / `bind_contract`
method. No data operation is accepted before binding and any required auth.
Unknown or mismatched hashes fail; selecting the current schema silently is
not allowed. A selected schema remains fixed for the logical connection.

Profile 0.6 query/update AST maps require keys 1:format and 3:branches. Key
2:contract may be omitted after binding; when supplied, it must equal the
selected hash. SDK `sessionQuery` / `sessionUpdate` helpers (and language
equivalents) create compact requests. Standalone profile 0.5 still requires a
hash in every AST. The current SDK instance has one configured descriptor;
a registry serving multiple schema versions is future work.

### Numeric descriptor

All maps below have exact numeric keys; names and type expressions are values.
Arrays preserve declaration order. IDs are positive u32 and unique in their
scope; names are nonempty and unique in their scope. No hidden name dictionary
is sent with application data.

| Record | Keys |
| --- | --- |
| Descriptor | 1: format (=1), 2: models[], 3: APIs[], 4: roles[], 5: auth, optional 6: unions[], optional 7: enums[] |
| Model | 1: ID, 2: name, 3: fields[] |
| Field / argument | 1: ID, 2: name, 3: type expression |
| API | 1: ID, 2: name, 3: methods[] |
| Method | 1: ID, 2: name, 3: mode, 4: entity ID, 5: arguments[], 6: result type; update also requires 7: input type |
| Role | 1: name, 2: grants[] |
| Grant | 1: entity ID (0 means any entity), 2: modes[] |
| Auth | 1: required (bool), 2: issuer, 3: audience, 4: algorithms[], 5: anonymous roles[], 6: token type ("lita+jwt") |
| Union | 1: ID, 2: name, 3: variants[] |
| Union variant | 1: ID, 2: name, 3: type expression |
| Enum | 1: ID, 2: name, 3: members[] |
| Enum member | 1: numeric code, 2: name |

Method modes are 1=`read` and 2=`update`. A grant's modes may contain 1 and/or 2,
or exactly `[0]` for any supported mode. Wildcards are explicit; no role or grant
means no access. Grants from the authenticated roles are combined by union.

Type expressions support the current scalars, named models/enums, nullable `T?`,
`list<T>`, `stream<T,finite>`, `stream<T,open>`, named unions, and `void` for a
method with no application result. Enum values must be one of their declared
numeric codes. Model, enum, and union names cannot collide. All type references are resolved and
validated when the descriptor is loaded. Field IDs must increase within each
model, matching the source notation.

A read operation requires `read` on its method's entity and every selected model
in its result, including nested relationships. An update requires `update` on
its method's entity and `read` on selected application result models. Input DTOs
are checked against their declared types; their names do not add unrelated
entity permissions. Arguments and input objects use model field IDs. Selected
output objects use one-based projection slots. Unknown methods/fields/arguments,
missing required arguments, invalid types, and ungranted operations fail before
the application receives the data. Object-level ownership, business constraints,
and transaction isolation remain the handler's responsibility.

All declared arguments and input object fields are required; nullable means an
explicit null value, not omission. Selected output slots are also required.
Read methods return model/union projections (possibly within list/stream
containers); void is allowed only as the root result of an update. A streamed
input must be a top-level `stream<T,mode>`; outer-nullable and nested input
streams are not supported. Input elements cannot contain StreamRef values.

## Authorization is optional

If auth.required=false, schema negotiation makes the session ready with exactly the
configured anonymous roles. Empty anonymous roles permit no data access. If
auth.required=true, anonymous roles must be empty and the session waits for auth.
An optional auth exchange can upgrade an anonymous session only before its first
data operation. Authentication is attempted at most once per logical session.
There is no silent fallback to anonymous access after a supplied token fails.

If algorithms is empty, authorization is disabled: required must be false,
issuer/audience are empty, and auth messages are rejected. Otherwise issuer and
audience are nonempty. The server must have a matching configured verifier.
Discovery never carries secret keys. The server does not trust role definitions
inside an unverified token or from a peer's descriptor.

### JWT profile

The token is a compact JWS containing a JWT, passed as an opaque string. The
protected header has exactly `alg`, `kid`, and `typ`; typ is `lita+jwt`.
Supported algorithms are `Ed25519` (RFC 9864) and `HS256`. Each trusted key is
configured with exactly one algorithm and kid. Ed25519 public keys are 32 bytes;
HS256 secrets are at least 32 bytes. No `none`, polymorphic algorithm fallback,
token-supplied key URL, `crit`, detached payload, or unencoded payload is accepted.

Required claims: `iss`, `aud`, `sub`, `iat`, `exp`, `roles`; optional `nbf`.
Issuer must equal the configured issuer; audience is a matching string or a
nonempty array of strings containing the configured audience. Subject is a
nonempty string. Roles is a unique array of known role names (possibly empty).
Only verified role names select the server's role definitions. Unknown claims
are ignored after parsing. Times are nonnegative safe integer seconds encoded
as integer JSON lexemes (no fractional/exponent form or negative zero); exp>iat,
iat<=now+leeway, now<exp+leeway, and nbf<=now+leeway if supplied; nbf<exp.
Leeway defaults to zero and is restricted to 0..60 seconds.

Compact tokens are at most 16384 ASCII bytes. Base64url is canonical and unpadded;
decoded JSON is strict UTF-8 with well-formed Unicode strings, has no duplicate object keys, and has bounded depth
(16). Signature verification covers the original encoded header and payload.
Keys are selected only from the configured trusted set, never fetched using
untrusted input. Errors must not include tokens or keys.

`principal={1:subject,2:roleNames[],3:expiresAt}` in authenticated must match the
verified token on the server. Client-side session tracking accepts this server
assertion without needing a signing secret. Transport authentication and
confidentiality are responsibilities of the binding (for example TLS).
Both sides check that the principal is still valid when accepting the
authentication acknowledgment, before entering `ready`.

The server checks token validity before every subsequent data operation, input
packet, or application output. Expiration never permits further data delivery.
Cancellation and terminal housekeeping may still end already-started work.
Invalid authentication or a protocol/security violation makes the session fail;
the caller must stop dispatching and end that logical session. Refresh requires
a new logical session; it does not inherently require closing the transport.

## Updates and independent input/output streams

Opcode 4 (`update`, client, seq=0) contains the same key 4 numeric AST as query,
but exactly one branch targeting an update method, plus required key 22:ackMode.
Options key 5 still controls output flow (0 transport, 1 credit).
For a non-stream input type, key 9 carries the single input value, whose packet
ID is implicitly 0 and whose input side is already closed. For a stream input
type, key 9 is absent; the following events supply input packets:

| Opcode | Direction | Name | Required additional keys |
| --- | --- | --- | --- |
| 34 | Client | input | 23: packetId, 9: data |
| 35 | Client | input_end | 23: lastPacketId |
| 26 | Server | ack | 23: packetId |
| 27 | Server | nack | 23: packetId, 10: error |

Input packets are accepted only after server start. Their positive packet IDs
strictly increase, but may have gaps. These are application packet IDs, separate
from consecutive envelope seq values. The lastPacketId in input_end is >= the
largest observed packet ID, or zero for an empty stream. No input follows
input_end. Input completion does not close output; output completion does not
close input. A complete event waits for input_end (or request cancellation), all
root results, all output streams, and any required acknowledgments.

Input flow uses transport backpressure in this implementation. Existing credit
messages control server output streams only. Ack/nack are control replies and
consume no output stream credit. The descriptor/input type fixes finite/open
source semantics; finite does not imply a known item count or deadline.

### Reply union and acknowledgment policy

The update reply is a discriminated union:

```text
UpdateReply<T> = Data<T> | Ack | Nack
```

The wire discriminator is already the event opcode: result/stream_item carry
application data, 26 carries Ack, and 27 carries Nack. No type-name keys or extra
union wrapper are needed for these protocol replies. These replies may be
interleaved, and response streams may contain zero application items.

| ackMode | Meaning |
| --- | --- |
| 0 (`none`) | Neither ack nor nack is permitted; no application delivery confirmation |
| 1 (`optional`) | Zero or more ack/nack replies; remaining packets have unknown outcomes |
| 2 (`required`) | Every packet through lastPacketId (or packet 0 for unary input) must receive exactly one ack or nack before normal completion |

Ack means the handler successfully applied that packet under its documented
durability/transaction policy. It is not emitted automatically on receipt.
Nack means the packet was not applied. Code `MISSING` refers to an unreceived ID
within an observed gap or the final lastPacketId range. Other nack codes refer
to a received packet rejected/skipped by the handler. A packet cannot receive
both replies or duplicate replies. A response data item does not implicitly ack.
Retry uses a new packet ID; applications needing deduplication carry an explicit
idempotency key and enforce it in their handler. Exactly-once effects are not
promised. Strict envelope sequencing still requires an ordered reliable logical
channel; a datagram binding must provide that property itself.

An update may request an empty result selection: its root resolves to null and
only ack/nack control replies are permitted. With ackMode=0 this permits a fully
silent application response. start/result-null/complete remain lifecycle control
messages. A method returning void requires the empty selection.

Nacks do not turn an otherwise valid protocol exchange into a transport error.
Complete summaries count root/stream outcomes as before; individual packet
outcomes are established by ack/nack. Request cancellation permits completion
with unacknowledged packets; those outcomes remain unknown.

Session states are `new`, `discovering`, `connecting`, `negotiated`
(authentication required), `authenticating`, `ready`, and `failed`.
Pre-connection discovery returns to `new` after verifying its response.
Post-connection discovery preserves the selected descriptor, roles, principal,
state, and active operations. Discovery is permitted in `new`, `negotiated`,
and `ready`; a pending discovery blocks connection negotiation, authentication,
and session finish, but not already-authorized data operations.

Finish succeeds in `ready` with no active operations or pending discovery.
A metadata-only exchange may also finish in `new` after a completed discovery
call; this grants no application access. Untouched sessions and incomplete
discovery or connection exchanges cannot finish successfully.
Successful finish closes the session permanently; later events, header binding,
and repeated finish calls are rejected.
After expiry, cancel, input_end, stream_end, ack, nack,
reject, complete, and a suppressed update's null root may perform housekeeping;
they do not authorize any additional input or application output.

### Application unions

Named unions in the descriptor use stable positive variant IDs. A union value
is the numeric record `{1:variantId,2:value}`. The helper `variant(id,value)`
constructs it; it needs no new MessagePack extension. Union selections use
variant IDs, with a nested selection for a model variant; variant IDs are not
renumbered into output slots. Fields inside the selected model variant still
use ordinary projection slots. Unselected or unknown variants are rejected.
Source notation uses a named `union` with increasing variant IDs; `A | B` is the
readable notation for a union, with IDs fixed by the exported descriptor.

## Resource bounds and failure behavior

The existing byte/depth/value limits still apply. A session permits at most 64
simultaneous operations and 4096 operation IDs during its lifetime; IDs cannot
be reused. Discovery has a separate limit of 64 invocations per session and at
most one pending response; its IDs cannot collide with operation/control IDs.
Input packet IDs and lastPacketId are limited to 0..100000 per update,
and at most 100000 tracked input packets are retained across active updates in a
session. Applications split larger uploads into subsequent operations. Completed
operation state is discarded except for bounded ID tombstones. Limits are checked
before growing state. Application callbacks must run only after accept succeeds.

## Primary standards

- [RFC 7515: JSON Web Signature](https://www.rfc-editor.org/rfc/rfc7515.html)
- [RFC 7519: JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519.html)
- [RFC 8725: JWT Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725.html)
- [RFC 9864: Fully-Specified Algorithms for JOSE and COSE](https://www.rfc-editor.org/rfc/rfc9864.html)
