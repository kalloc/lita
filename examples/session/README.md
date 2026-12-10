# Named JSON: schema selection, authorization, reads, and writes

These ten executable conversations contain **actual profile 0.6 JSON messages**.
Envelopes, arguments, input DTOs, selections, and result objects use ordinary
named dictionaries. The SDK's `JSONSession` encodes and decodes them using the
selected descriptor, validates types and permissions, and tracks both directions
of the session. See the [named JSON contract](../../spec/JSON_0_6.md).

Start with `client.ndjson` for the **server's incoming data**, or `server.ndjson`
for the **client's incoming data**. Each line is one complete JSON object followed
by LF. `exchange.json` and `exchange.ndjson` show the same messages in chronological
order, inside `{ "direction": "client" | "server", "message": ... }` review rows.
The direction wrapper is file metadata; the contained `message` is the wire document.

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
| [union-read](union-read/exchange.json) | `OrderLookup` returns `order` with selected Order fields |
| [union-payment-read](union-payment-read/exchange.json) | The same union returns `payment` with selected Payment fields |

## Files and the two representations

| File | Meaning |
| --- | --- |
| `client.ndjson` | Client-to-server named JSON messages, one per LF-terminated line |
| `server.ndjson` | Server-to-client named JSON messages, one per LF-terminated line |
| `exchange.json` | Pretty conversation plus schema context, scenario, and fixed fixture clock |
| `exchange.ndjson` | Chronological `{direction,message}` rows, one per LF-terminated line |
| `auth.json` | Authenticated scenarios only: fixture JWT, decoded protected header and claims, and authentication policy |
| `client.bin`, `server.bin` | The equivalent numeric MessagePack conversations with their original projection slots |
| `manifest.json`, `wire.txt` | Binary capture offsets, hashes, typed native reference values, and byte annotations |

The named JSON streams contain no tagged value arrays, field-position arrays,
or entry-pair maps. The binary captures and their manifest retain their original
numeric representation. A JSON decoder orders projection aliases by Unicode
scalar value, so its native output slots may differ from a MessagePack fixture's
slots. The checker compares mapped meaning and exact scalar values; it does not
require identical MessagePack bytes after decoding a named query.

The top-level `schema` in `exchange.json` gives the hash, source (`client-cache`
or `discovery`), selection mechanism (`connect` or `transport-headers`), and a
named descriptor. It is **fixture context**. A connect message carries only the
hash; a full descriptor appears in a message only when discovery is invoked.
Ordered descriptor declaration lists and explicit IDs are schema metadata, not
application object keys. Historical [JSON profile 0.3](../../spec/JSON_STREAM.md)
is a separate design with a different envelope.

## Anonymous read as ordinary JSON

After selecting the cached schema, the anonymous menu request is:

```json
{
  "op": 1,
  "requestId": "menu",
  "seq": 0,
  "options": {"flow": "transport"},
  "select": {
    "format": 1,
    "branches": [{
      "api": "Pizza",
      "method": "menu",
      "args": {"kitchen_id": "kitchen-1", "size_cm": 30},
      "select": {"id": true, "name": true, "price_minor": true}
    }]
  }
}
```

The root result uses those output names:

```json
{"op":17,"requestId":"menu","seq":1,"branchId":1,"data":[{"id":"margherita","name":"Margherita","price_minor":"99000"}]}
```

`price_minor` is declared `i64`, so its JSON value is always an exact decimal
string, even when small. `op`, `seq`, branch IDs, and protocol counters remain
integers. A projection alias is another dictionary key: `"price": {"field":
"price_minor"}` makes the response contain `"price"`. Nested projections use
`{"select": {...}}`. The codec retains aliases per operation and stream;
unknown fields, missing selected fields, wrong types, and duplicate JSON keys fail.

| Declared application type | JSON representation |
| --- | --- |
| `bool`, `string`, `i32`, `u32` | Ordinary boolean, string, or in-range JSON integer |
| `i64`, `u64` | Canonical decimal string, including small values |
| `f64` | Finite JSON number; negative zero is preserved |
| `decimal` | `{"exponent":-3,"coefficient":"250"}`; scale is retained |
| `bytes` | Canonical padded standard-base64 string |
| enum | Declared member name, such as `"ready"` |
| model / projected object | Dictionary of schema names / selected names or aliases |
| union | `{"variant":"payment","value":{...}}` |
| stream | `{"streamId":7,"mode":"open","order":"source"}` at a declared output-stream position |

Nullable members require explicit `null`; they cannot be omitted. Only `f64`
positions accept fractional or exponent number lexemes. The parser retains
number lexemes until the declared type is known and rejects unsafe protocol
integers instead of rounding them.

## Schema selection and built-in discovery

The SHA-256 hash of a descriptor's deterministic numeric encoding identifies
its schema version. JSON key order and string escaping do not change that hash.
It is separate from wire profile `0.6`; hashes do not imply chronology or
compatibility. The current server session has one configured schema. A registry
of multiple schemas and their handlers is future work.

| Client situation | Exchange |
| --- | --- |
| Cached descriptor | `connect(hash)` and `connected(hash)` select it without transmitting the descriptor |
| Needs the current schema | `discover()` retrieves the current deployment schema; a separate connect exchange selects it |
| Needs an exact version | `discover(hash)` retrieves that exact descriptor; the returned hash must match, then the client connects |
| Binding negotiates in headers | Request and response carry the same `Lita-Schema` hash; the SDK records both values before application events |

The cached [anonymous-read](anonymous-read/exchange.ndjson) starts with:

```json
{"direction":"client","message":{"op":5,"requestId":"control","seq":0,"contract":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}}
{"direction":"server","message":{"op":28,"requestId":"control","seq":0,"contract":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}}
```

The following requests omit the hash. Both endpoints still validate every event
against the pinned descriptor. An explicitly supplied per-request hash must
match; profile 0.5 retains its older required per-request hash.

[Current-schema discovery](discovery-read/client.ndjson) sends:

```json
{"op":2,"requestId":"schema","seq":0}
```

[Exact-version discovery](discovery-by-hash/client.ndjson) instead sends:

```json
{"op":2,"requestId":"schema","seq":0,"contract":"986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0"}
```

Both responses use `op:23`, `descriptor`, and `contract`. Descriptor records have
named keys and ordered declaration lists. Discovery is a predefined method
supported by every server, so a client needs no application schema to call it.
It provides metadata without binding the session or granting permissions. A
metadata-only client may finish after the response. A client making data requests
then connects with a separate control ID. A cached client can omit discovery.

In [header-read](header-read/exchange.json), fixture `binding` records the
requested and accepted hash. Replay calls `bindContract(controlId, requested,
accepted)` on both endpoints before the first query. Each endpoint must already
have the descriptor. There are no in-band connect events in this scenario.
Header parsing and actual HTTP/WebSocket adapters remain application concerns.

Discovery also works after binding without replacing the selected descriptor,
roles, principal, or active operations. Its IDs remain separate from control and
application IDs. See [schema negotiation](../../spec/SCHEMA_NEGOTIATION.md) for
the states, lifetime budgets, and header rules.

## JWT, anonymous access, and write permissions

The selected pizza descriptor allows optional authentication. Successful schema
selection gives an anonymous client the `guest` role, which permits menu reads.
The [operator fixture token](duplex-update/auth.json) has:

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

The actual auth document is `{"op":3,"requestId":"control","seq":1,
"token":"<compact signed JWT>"}`. The SDK verifies its signature, trusted key
and algorithm, issuer, audience, timestamps, and role names. The authenticated
response supplies a principal with `subject`, `roles`, and `expiresAt`; its
roles replace the anonymous set. Decoding the token's claims alone does not
verify authorization. These examples use clock `2000000000` and public fixture
keys and tokens.

| Role | Grants in named descriptor metadata |
| --- | --- |
| `guest` | Read `PizzaVariant` |
| `reader` | Any entity, `entity:0`, `modes:["read"]` |
| `operator` | Read any entity; update `Order` and `StockBalance` |
| `ingest` | Update `Order` |
| `admin` | Any entity and supported mode, `entity:0`, `modes:["*"]` |

The silent-write example uses a separate descriptor with authentication disabled
and anonymous role `ingest`. Its write access is an explicit grant. Empty roles
permit no operations. An invalid supplied JWT fails the session without anonymous
fallback. Required authentication and denied accesses are covered by the shared tests.

## Incoming update stream and interleaved replies

The duplex scenario selects `Pizza.adjust_stock` with required acknowledgments.
The server declares output stream 7, and client credit permits two output items.
These chronological rows show an input packet, its acknowledgment, and output:

```json
{"direction":"client","message":{"op":34,"requestId":"stock","seq":2,"packetId":1,"data":{"ingredient_id":"cheese","delta":{"exponent":-3,"coefficient":"250"}}}}
{"direction":"server","message":{"op":26,"requestId":"stock","seq":2,"packetId":1}}
{"direction":"server","message":{"op":19,"requestId":"stock","seq":3,"streamId":7,"itemSeq":0,"data":{"warehouse_id":"kitchen-1","ingredient_id":"cheese","available":{"exponent":-3,"coefficient":"10250"}}}}
```

The delta is `250 × 10^-3 = 0.250`; the balance is `10.250`. The codec resolves
`available` using the request selection and descriptor. Input DTO fields and
output projection slots may have different native IDs, but JSON keeps their names.

Packet 3 follows with packet 2 absent. Nack `MISSING` settles the gap; nack
`REJECTED` reports that packet 3 was not applied. `input_end` carries
`lastPacketId:3` and closes input. Another output item arrives before stream_end
and complete. Envelope sequence numbers are consecutive in each direction;
packet IDs identify application inputs and may have gaps. Acks/nacks consume no
output credit and do not imply application output.

Ack modes are `none`, `optional`, and `required`. A required stream settles every
ID through `lastPacketId`; a unary update settles implicit packet 0. The silent
example uses `none` and an empty selection dictionary, so lifecycle controls
contain a null root result and no application data or acknowledgments. Application
handlers decide when a packet is durably applied and only then emit ack.

## Streaming reads and unions

[stream-read](stream-read/exchange.json) declares finite stream 9 and delivers two
OrderEvent items. Their `at_ms` values are exact u64 strings and `status` values
are enum names. `stream_end` closes that producer before `complete` closes the
operation. Stream item decoding uses the item projection remembered from the
stream reference, including nested fields and aliases.

The reply alternatives `Data<T> | Ack | Nack` are distinguished by numeric `op`.
Application unions use a separate named discriminator. `OrderLookup` declares
`order:Order` and `payment:Payment`. Both examples select both variants and return
one concrete value. The [Payment result](union-payment-read/server.ndjson) contains:

```json
{"variant":"payment","value":{"id":"payment-105","status":"paid"}}
```

The agreed descriptor maps `order` to stable variant ID 1 and `payment` to ID 2
in MessagePack. The JSON codec validates the selected variant and its payload.
Unknown or unselected variants fail. Union variants cannot be aliased; fields
inside their model payloads may be aliased normally.

## Run and verification

From the repository root, after `python3 libs/bootstrap.py`:

```bash
# Replay both actual JSON streams and numeric captures through both endpoint roles.
node examples/session/replay.mjs examples/session/duplex-update/manifest.json

# Generate or verify all 85 files from the ten shared session scenarios.
node examples/session/generate.mjs
node examples/session/generate.mjs --check

# Check typed meaning, framing, binary identity, and all three SDKs.
python3 examples/session/check_json.py

# All unit tests, real Chromium, conformance corpora, and example checks.
python3 libs/run_tests.py
```

`JSONSession.encodeEvent` returns one UTF-8 document, `encodeLine` adds LF, and
`decodeEvent` returns a validated native event. Each call advances the owned
session exactly once. `JSONLineDecoder(session,direction)` accepts arbitrary byte
chunks and returns complete validated events; finish both directional decoders
before finishing the logical session. Empty lines, raw CR/CRLF, malformed UTF-8,
BOM, duplicate keys, invalid types, and a missing final LF fail permanently.

Documents are bounded at 8 MiB, depth 128, and 200000 raw nodes, then pass the
existing native codec and schema limits. The proposed NDJSON media type is
`application/x-ndjson;profile=lita-0.6`; the WebSocket subprotocol is
`lita.v0.6.json`. Encoding is selected before messages, with no automatic fallback.
The examples exercise the codec and session locally; they do not start a network
listener or database. See [JavaScript API](../../libs/js/README.md),
[verification results](../../libs/TEST_RESULTS.md), and the exported
[pizza session descriptor](../../libs/contracts/pizza-session.json).
