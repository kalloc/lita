# Schema selection by content hash

This document revises the **draft session profile 0.6**. A schema version is the
SHA-256 fingerprint of the deterministic numeric descriptor encoding. It is
independent of the wire-profile version. Different hashes identify different
contracts; they do not imply an ordering or automatic compatibility.
The [named JSON representation](JSON_0_6.md) uses the same descriptor fingerprint
and selection rules. JSON descriptor records are converted back to the numeric
descriptor before hashing; JSON member order does not create a new schema version.

## Built-in discovery and connection selection

`discover` is a mandatory, predefined protocol method. It does not belong to an
application API and does not require the client to know that API's schema.
Implementations support the method, but clients do not have to call it in every
logical session. Discovery retrieves metadata; **only connection negotiation
selects the schema for subsequent application operations**.

| Opcode | Direction | Method/event | Required extra fields | Optional extra fields |
| --- | --- | --- | --- | --- |
| 2 | Client | discover | None | 24: requested schema hash |
| 23 | Server | discovered | 19: descriptor, 24: descriptor hash | None |
| 5 | Client | connect | 24: requested schema hash | None |
| 28 | Server | connected | 24: accepted schema hash | None |

All four events contain keys 1:op, 2:requestId, 3:seq. Their seq is zero.
Optional metadata remains at key 255. Hash values are exactly 32 bytes.

A client with a cached descriptor sends `connect` and its hash. The server
accepts that exact hash with `connected`; neither message carries a descriptor.
Both validators compute the fingerprint of their own descriptor and compare it
with the requested and accepted hashes before allowing application operations.
A client without a matching local descriptor cannot complete this path.

A cold client can first invoke `discover` without a hash to retrieve the
deployment's **current** descriptor and its hash, or supply a specific hash to
retrieve that version. It verifies the returned descriptor's fingerprint and,
when present, the requested hash. It then explicitly selects the schema through
`connect` / `connected`. A discovery response alone does not grant data access.

Unknown or mismatched hashes fail closed. There is no automatic substitution of
the current schema for a requested version. The current SDK instance
has one configured server descriptor; selection of a registry of multiple
descriptors is future work. The messages already identify a particular schema
by hash, so that registry can be added without changing their shape.

## Session state and control IDs

Before negotiation the session is `new`. A pre-connection discovery request
temporarily enters `discovering`, and its response returns to `new` with a
verified client descriptor. `connect` enters `connecting`; `connected` enters
`ready` for optional/disabled authentication, or `negotiated` when authentication
is required. The existing JWT exchange then enters `authenticating` and `ready`.
Invalid messages or failed checks enter `failed`.

The connection control ID is the `connect` / `connected` request ID. JWT
`auth` / `authenticated` / `auth_error` use that ID and seq=1. It is exclusive
and cannot be used for discovery or an application operation.

Each discovery invocation has its own unique request ID and seq=0 in each
direction. IDs cannot collide with the connection control ID, past or active
data-operation IDs, or earlier discovery IDs. At most one discovery invocation
may be pending, and at most 64 may be started in one logical session.
Discovery is allowed in `new`, `negotiated`, or `ready`; it is not allowed while
connecting or authenticating. Post-connection discovery leaves the current
state, pinned descriptor, roles, principal, and active operations unchanged.
Existing data operations may continue while such a discovery response is
pending. Authentication and connection/header binding cannot start while a
discovery invocation is pending. Session finish also waits for its response.
An exchange used only to retrieve metadata may finish successfully in `new`
after at least one completed discovery call. This does not select a schema or
permit data operations; an untouched session or an incomplete connection still
fails finish. This permits the built-in method to be used independently.
Successful finish permanently closes the session. Further events, header
binding, and repeated finish calls fail; a new exchange needs a new session.

The server always validates discovery output against its configured descriptor.
An unbound client may replace its local cached descriptor with the verified
discovery response. A bound client validates the response without replacing the
selected descriptor. Discovery never changes permissions or the bound schema.

## Binding in transport headers

An adapter may negotiate the schema in transport metadata instead of sending
`connect` and `connected` events. For HTTP, the proposed request and response
field is `Lita-Schema`, containing exactly 64 lowercase hexadecimal characters.
The response echoes the accepted requested hash. No full schema is carried in
these headers. A persistent connection performs this exchange once; independent
HTTP requests each establish their own logical binding unless the adapter
defines an explicit authenticated session association.

The SDK offers `bindContract(controlId, requestedHash, acceptedHash)` (Go:
`BindContract`; Python: `bind_contract`) to record that completed negotiation.
It accepts decoded byte arrays, requires an owned local descriptor on both
sides, and validates both hashes exactly as the in-band exchange does. It is
allowed only before negotiation and with no pending discovery. Header parsing,
actual request/response transport, and proving which peer sent the headers are
the adapter's responsibility. The API does not authenticate a user or accept
role definitions from transport metadata. JWT requirements remain in force.

Once selected, the descriptor and its hash remain fixed for that logical
connection. Changing the version requires a new logical session. A later
multi-schema server will select its configured descriptor, handlers, and policy
by the requested hash before starting the corresponding SDK session.
Updating the server's current-schema pointer affects hashless discovery by new
callers, not schemas already selected by existing connections.

## Compact application requests

After negotiation, profile 0.6 query/update AST maps require keys
`1:format` and `3:branches`. Key `2:contract` may be omitted because the session
already pins the hash. If it is supplied by an existing builder, it must match
the selected hash. A different hash never switches the session's schema.
The selected descriptor still validates every method, argument, input value,
selection, permission, and output value.

New SDK builders are `sessionQuery` / `sessionUpdate`, `SessionQuery` /
`SessionUpdate`, and `session_query` / `session_update`; they omit the repeated
hash. Existing builders with an explicit hash remain available. Standalone
profile 0.5 AST requests still require their own hash, and profiles 0.4/0.5 keep
their existing encoding and lifecycle.

## Draft migration

Earlier draft 0.6 examples used discovery itself to bind a session. They now
need an explicit `connect` exchange after discovery, or the header-binding API.
Cached clients can omit discovery entirely. Historical verification receipts
identify their original source snapshots; current fixtures cover this revised
contract.

## Conformance CLI binding input

For `protocol_session` fixture commands, optional `binding` is an object with
`control_id`, `requested`, and `accepted`. The two hashes are lowercase hex
strings. The CLI calls the binding API before processing `steps`. Both sides
must be supplied with their own `descriptor` for this path. This object is
fixture configuration, not an additional on-wire event.
