# JSON examples: schema selection, authorization, reads, and writes

These ten executable examples use **wire profile 0.6** and the implemented SDK
0.2 session API. A connection selects its schema once by content hash, through
`connect`/`connected` or transport headers. Discovery is a predefined method
supported by every server; clients invoke it when they need schema metadata.
Authorization is optional in the published pizza descriptor: after connection
selection, an unauthenticated client has the `guest` role, which permits menu
reads. Signed JWTs select server-defined roles; successful authentication
replaces the anonymous role set with the token's verified roles.

Start with `exchange.json` for a readable conversation or `exchange.ndjson` for
the same timeline with one event per line. These JSON files are **diagnostic
representations of actual profile 0.6 MessagePack messages**. Names are restored
from the descriptor and the request's projection. The separate
[named JSON 0.3 design](../../spec/JSON_STREAM.md) has its own envelope and is a
different profile.

| Example | Behavior |
| --- | --- |
| [anonymous-read](anonymous-read/exchange.json) | Cached schema, hash-only connection selection, no JWT, and a menu query authorized by the guest role |
| [discovery-read](discovery-read/exchange.json) | Cold client retrieves the current schema without supplying a hash, then explicitly connects and reads |
| [discovery-by-hash](discovery-by-hash/exchange.json) | Cold client retrieves an exact schema version by hash, then connects and reads |
| [header-read](header-read/exchange.json) | Cached schema selected through transport metadata; the message stream begins with a compact query |
| [duplex-update](duplex-update/exchange.json) | Optional JWT authentication, stock input stream, interleaved data/ack/nack, a missing packet, and output after input half-close |
| [unary-update](unary-update/exchange.json) | One order status change; implicit packet 0 receives an ack and a typed result |
| [silent-update](silent-update/exchange.json) | Authorization disabled, an explicit anonymous write grant, streamed receipt input, no application data or acknowledgments |
| [stream-read](stream-read/exchange.json) | Authenticated reader receives a finite order-history stream with two events |
| [union-read](union-read/exchange.json) | `OrderLookup` returns variant 1, `order`, with selected Order fields |
| [union-payment-read](union-payment-read/exchange.json) | The same union returns variant 2, `payment`, with selected Payment fields |

Each directory contains `client.bin`, `server.bin`, `manifest.json`, and an
annotated `wire.txt`. Framed captures use the 0.6 prefix and four-byte big-endian
lengths. The manifest includes exact raw MessagePack payload hex for WebSocket
messages, the descriptor, whether the client has a cached schema (`clientCached`),
optional header-binding metadata, event order, offsets, hashes, and the fixture
clock. Names in dump comments are diagnostic text; wire maps use numeric keys.

## JSON files and directions

| File in each scenario directory | Meaning |
| --- | --- |
| `exchange.json` | Pretty-printed readable conversation, schema context, profile, scenario, and fixed fixture clock |
| `exchange.ndjson` | Readable timeline alone: one object per LF-terminated line |
| `client.ndjson` | Exact tagged JSON sent by the client: the **server's incoming data** |
| `server.ndjson` | Exact tagged JSON sent by the server: the **client's incoming data** |
| `auth.json` | Authenticated scenarios only: fixture JWT, decoded protected header and claims, and authentication policy |

The combined timeline preserves interleaving. Replaying all client messages
before all server messages would lose the connection, optional discovery,
authentication, and start responses. The checker reads the two exact NDJSON files and uses
`manifest.timeline` to reconstruct the conversation in its original order.

Exact NDJSON lines use the SDK's existing `fromTagged` representation, including
numeric map keys and typed scalars. The readable view uses display annotations:
`$type: decimal` keeps exponent/coefficient, `$type: u64` keeps its exact decimal
string, and enum annotations show codes and member names. These are not new
keys transmitted inside binary records.

The readable document's top-level `schema` contains its hash, source
(`client-cache` or `discovery`), selection mechanism (`connect` or
`transport-headers`), and a named descriptor. This is **fixture context**, so
the examples can be understood without separately opening a cached schema.
Only timeline rows represent messages. Cached connect messages contain the
hash alone; the full descriptor appears in a message only when a client invokes
discovery. `exchange.ndjson` contains only those timeline rows.

## Schema selection and the built-in discovery method

The SHA-256 hash of the descriptor's deterministic numeric encoding identifies
its schema version. It is separate from wire profile `0.6`. A different hash
identifies different schema content; it does not imply a newer or compatible
version. The current SDK instance has one configured server schema. Serving a
registry of multiple schemas and their handlers is future work.

| Client situation | Exchange |
| --- | --- |
| Cached descriptor | `connect(hash)` followed by `connected(hash)` selects it without transmitting the descriptor |
| Needs the current schema | `discover()` followed by `discovered(descriptor, hash)` retrieves the current deployment schema; a separate connect exchange selects it |
| Needs an exact version | `discover(hash)` retrieves that exact descriptor; the returned hash must match, and a separate connect exchange selects it |
| Binding negotiates in headers | Request and response carry the same `Lita-Schema` hash; the SDK records both values before processing application events |

The cached [anonymous-read](anonymous-read/exchange.ndjson) starts with these
readable diagnostic rows:

```json
{"direction":"client","op":5,"event":"connect","requestId":"control","seq":0,"contractHex":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}
{"direction":"server","op":28,"event":"connected","requestId":"control","seq":0,"contractHex":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}
```

Each side verifies the negotiated hash against its own descriptor. The following
query's `select` contains its format and branches, with no repeated hash. This
compact AST is used by all ten examples. Existing profile 0.6 requests that
include a hash remain valid only when it matches the connection's selected
schema. Profile 0.5 still requires a hash in each request.

In [discovery-read](discovery-read/exchange.ndjson), the first request is:

```json
{"direction":"client","op":2,"event":"discover","requestId":"schema","seq":0}
```

Its response supplies the **current** schema and its hash. The
[discovery-by-hash](discovery-by-hash/exchange.ndjson) request instead includes
the exact desired version:

```json
{"direction":"client","op":2,"event":"discover","requestId":"schema","seq":0,"contractHex":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}
```

Both cold clients verify the response and then connect using a separate control
ID, `control`. Discovery alone does not select a schema, authorize requests, or
grant anonymous roles. A metadata-only client may finish after receiving the
descriptor. Unknown or mismatched hashes fail; discovery and connection
selection never silently substitute the default schema for a requested version.

In [header-read](header-read/exchange.json), the fixture's `binding` records
the requested and accepted hash. The replay calls
`bindContract(controlId, requestedHash, acceptedHash)` on both validators before
reading the first `query`. No `connect` events are present in that capture.
An HTTP adapter can carry the hash as exactly 64 lowercase hex characters in
`Lita-Schema` request and response headers; the fixture does not start an HTTP
server. A persistent connection selects once, while independent HTTP requests
need their own logical binding unless the adapter defines session association.

Discovery can also retrieve metadata after connection selection without changing
the pinned descriptor, roles, principal, or active operations. Its IDs remain
separate from the connection control ID and application IDs. See the complete
[schema negotiation contract](../../spec/SCHEMA_NEGOTIATION.md) for states,
limits, and header-binding rules.

## JWT and anonymous access

The [operator token](duplex-update/auth.json) has this decoded header and claim set:

```json
{
  "header": {"alg": "HS256", "kid": "hmac-fixture", "typ": "lita+jwt"},
  "claims": {
    "aud": "lita:pizza",
    "exp": 2000003600,
    "iat": 1999999940,
    "iss": "https://pizza.example",
    "nbf": 1999999970,
    "roles": ["operator"],
    "sub": "user-42"
  }
}
```

The actual `auth` event contains the compact signed token string. Decoding the
header and claims only makes it readable; the SDK verifies the signature,
trusted key/algorithm, issuer, audience, timestamps, and role names before
accepting authenticated access. All examples use clock `2000000000` and public
fixture keys. These files are test data, not production credentials.

Permissions come from the selected server descriptor. The readable document's
`schema.descriptor.roles` shows every role's entity IDs, names, and modes:

| Role | Grants |
| --- | --- |
| `guest` | Read `PizzaVariant` |
| `reader` | Read any entity: entity ID `0`, modes `[1]` |
| `operator` | Read any entity; update `Order` and `StockBalance` |
| `ingest` | Update `Order` |
| `admin` | Any entity and any supported mode: entity ID `0`, modes `[0]` |

The anonymous menu exchange sends no `auth` event. Successful connection
selection installs the configured `guest` role, which does not permit writes
or reading orders.
The silent-write example uses a separate descriptor with authentication disabled
and anonymous role `ingest`: its write access is an explicit grant. Empty roles
permit no operations, and a supplied invalid JWT fails the session instead of
falling back to anonymous access. Required authentication and these denial cases
are exercised by the shared conformance tests.

## Run

From the repository root, after `python3 libs/bootstrap.py`:

```bash
# Replay actual framed bytes, validating both the client and the server.
node examples/session/replay.mjs examples/session/duplex-update/manifest.json

# Regenerate captures and every JSON view from the shared reference scenarios.
node examples/session/generate.mjs
node examples/session/generate.mjs --check

# Check exact NDJSON, binary identity, and replay with all three SDKs.
python3 examples/session/check_json.py

# Verify the new profile with the real Go, JS, and Python SDK processes.
python3 libs/conformance/run_v06.py

# Run unit tests, real Chromium, both conformance corpora, and example checks.
python3 libs/run_tests.py
```

The examples use a fixed clock and publicly known fixture keys/tokens. They
exercise encoding, authentication, permission checks, type binding, and session
lifecycle locally. Application updates in these reference transcripts are
fictional; the scripts do not start a database or network listener. A service
must run its handler after successful session validation and produce ack only
after applying the packet under its own transaction/durability policy.

## Duplex exchange

The `operator` role can read results and update stock. The input and output
channels finish independently:

| Event | Meaning |
| --- | --- |
| connect / connected | Select the cached schema by hash without transmitting its descriptor |
| auth / authenticated | Verify the JWT and establish role `operator` |
| update / start | Begin `Pizza.adjust_stock` with required acknowledgments |
| result | Declare output stream 7 |
| credit | Permit two application items on output stream 7 |
| input packet 1 | Submit a positive stock adjustment |
| ack packet 1 | Confirm that the handler applied packet 1 |
| stream_item | Return the resulting stock balance |
| input packet 3 | Submit another adjustment; packet 2 is absent |
| nack packet 2, MISSING | Report the missing input packet |
| nack packet 3, REJECTED | Report that packet 3 was not applied |
| input_end, lastPacketId=3 | Close input without closing output |
| stream_item | Deliver another result after input has ended |
| stream_end / complete | Close output and finish the operation |

This fragment of [exchange.ndjson](duplex-update/exchange.ndjson) shows an incoming
packet, its application acknowledgment, and the resulting output:

```json
{"direction":"client","op":34,"event":"input","requestId":"stock","seq":2,"data":{"ingredient_id":"cheese","delta":{"$type":"decimal","exponent":-3,"coefficient":"250"}},"packetId":1}
{"direction":"server","op":26,"event":"ack","requestId":"stock","seq":2,"packetId":1}
{"direction":"server","op":19,"event":"stream_item","requestId":"stock","seq":3,"data":{"warehouse_id":"kitchen-1","ingredient_id":"cheese","available":{"$type":"decimal","exponent":-3,"coefficient":"10250"}},"streamId":7,"itemSeq":0}
```

The input delta is `250 × 10^-3 = 0.250`; the returned available balance is
`10.250`. The result selects descriptor field IDs `1, 2, 6`, which occupy output
slots `1, 2, 3`. The readable renderer uses that projection to restore
`available` correctly.

Envelope seq is consecutive separately in each direction; packetId identifies
application input and may have gaps. Acks/nacks consume no output credit. The
reply type is `Data<T> | Ack | Nack`, discriminated by protocol opcodes. An
application union such as `OrderLookup` instead uses `{1:variantId,2:value}`
inside data. Both forms are described in [PROTOCOL_0_6.md](../../spec/PROTOCOL_0_6.md).

The three ack policies are none (no confirmations), optional (unconfirmed
outcomes stay unknown), and required (all packets must be settled before normal
completion). The silent example uses none and an empty output selection: only
lifecycle control events are returned. The descriptor grants its anonymous
`ingest` role write access explicitly; disabling authentication does not disable
permission checks.

## Streaming read and both union variants

[stream-read](stream-read/exchange.json) calls `Pizza.order_history` after
cached-schema connection selection and reader authentication. The root result declares finite stream 9;
two `OrderEvent` items follow with item sequence numbers 0 and 1. `stream_end`
closes the stream before `complete` closes the operation. Timestamps remain
typed `u64` decimal strings, and order-status annotations show both enum codes
and member names.

The update reply `Data<T> | Ack | Nack` is distinguished by its event opcode.
An application union has a stable variant ID inside data.
`OrderLookup = order:Order | payment:Payment` uses ID 1 for Order and ID 2 for
Payment. Both examples select both variants and return one concrete variant.
The readable [Payment payload](union-payment-read/exchange.json) is:

```json
{
  "$type": "union",
  "name": "OrderLookup",
  "variantId": 2,
  "variant": "payment",
  "value": {
    "id": "payment-105",
    "status": {"$type": "enum", "name": "PaymentStatus", "code": 2, "member": "paid"}
  }
}
```

The exact wire value remains `{1: variantId, 2: selectedPayload}` with numeric
keys. Variant IDs are stable; selected fields within a model variant use
projection slots. Unknown or unselected variants fail validation.

## Test coverage

The standard launcher checks the example files as well as protocol behavior:
JSON/event order and truncation checks, exact typed values and numeric keys,
binary re-encoding, both session perspectives, and the permissions/lifecycle
rules exercised by each scenario. The shared corpus also checks current-schema
and exact-hash discovery, cached and header negotiation, compact requests,
metadata-only completion, and discovery after binding. It rejects application
requests without schema selection, missing client caches, mismatched hashes,
discovery used as authorization, invalid tokens, denied operations, wrong input
types, premature completion, late stream items, and invalid union variants. See
[verification results](../../libs/TEST_RESULTS.md) for the recorded run.

The new exported descriptor is [pizza-session.json](../../libs/contracts/pizza-session.json).
The older [binary examples](../binary/README.md) remain reproducible profile 0.5
fixtures. Their payloads are unchanged.
