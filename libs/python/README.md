# Lita for Python

Transport-neutral SDK 0.2 for Python 3.10+: numeric MessagePack and named JSON, built-in discovery, schema selection by content hash, optional JWT authorization, typed model binding, duplex updates, and stream lifecycle validation. `ProtocolSession` and `JSONSession` implement profile `0.6`. Legacy codec and `Operation` APIs retain their `0.5` default; source profile `0.4` remains explicit.

The package uses standard [`msgpack`](https://msgpack-python.readthedocs.io/en/latest/api.html), pinned to `msgpack==1.2.4`, and `cryptography>=46.0.5,<47` for Ed25519 verification. HS256 uses Python's `hmac` and `hashlib`. MessagePack application maps use positive numeric keys; JSON application objects use schema names and projection aliases. Full cross-language contracts: [SDK_CONTRACT.md](../SDK_CONTRACT.md), [PROTOCOL_0_6.md](../../spec/PROTOCOL_0_6.md), and [JSON_0_6.md](../../spec/JSON_0_6.md).

## Installation

From this directory:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/python run_tests.py
.venv/bin/python examples/chat.py
.venv/bin/python examples/schema_session.py
.venv/bin/python examples/json_session.py
```

For development, `python -m pip install -e .` can be used instead of a regular installation. The package is prepared for local installation; it has not been published to PyPI.

Without installing the package itself, if its dependencies are already available:

```bash
PYTHONPATH=src python3 -m lita.interop
python3 run_tests.py
```

`requirements-dev.txt` lists the runtime dependencies; tests use the standard `unittest` module.

## Named JSON and NDJSON

`JSONSession(descriptor=None, keys=(), side="server", clock=None, leeway=0)` owns the normal session validator and the request projections needed to translate application names. Configure its descriptor/cache and trusted keys as for `ProtocolSession`. A cold client can discover a schema before connecting; a cached client can connect directly, and `bind_contract` records an already completed transport-header negotiation.

```python
from lita import JSONSession, JSONLineDecoder, connect, connected

server = JSONSession(model, keys=trusted_keys)
client = JSONSession(model, side="client")
server.decode("client", client.encode("client", connect("control", model.contract)))
client.decode("server", server.encode("server", connected("control", model.contract)))

# The request is an ordinary named JSON dictionary on the wire.
request = b'{"op":1,"requestId":"read","seq":0,"select":{"format":1,"branches":[{"api":"Demo","method":"get","args":{"id":"item-1"},"select":{"identifier":{"field":"id"}}}]}}'
native_request = client.decode("client", request)
server_request = server.decode("client", request)
# Dispatch server_request only after decode returns successfully.
```

`encode(direction, native_event)` returns UTF-8 bytes; `decode(direction, bytes_or_text)` returns a validated numeric event. Each call accepts exactly one session transition, so the caller does not submit that event to another validator on the same endpoint. `encode_line` appends LF. The readable state properties are `state`, `subject`, `roles`, `active_operations`, `descriptor`, `contract`, `principal`, and `pending_principal`; descriptor snapshots are independent of the pinned schema.

Selections are dictionaries keyed by output names. A selector is `true` or an object containing optional `field` and `select`; `field` supplies a schema name when the output key is an alias. JSON decoding orders aliases by Unicode scalar values to assign native output slots. Native encoding preserves the supplied slots and writes schema names. Response names come from that endpoint's remembered request plan, so JSON round trips may legitimately use different numeric slots. Stream item plans, nested models, nullable fields, lists, and union variants are translated with their declared types.

Exact scalar mappings are contextual: i64/u64 use canonical decimal strings; decimals use `{"exponent":-3,"coefficient":"250"}`; bytes use padded standard base64; enum values use member names; f64 values use finite JSON numbers and retain negative zero. Protocol integers and i32/u32 positions require canonical integer number lexemes. The parser rejects duplicate decoded keys, invalid UTF-8, unpaired surrogates, unknown members, nonempty metadata, invalid number forms, and documents over 8 MiB. Raw JSON depth/node bounds and the existing native codec budgets both apply.

For a byte stream, create one `JSONLineDecoder(session, direction)` per direction. `feed(chunk)` accepts arbitrary byte boundaries, including inside UTF-8, and returns all complete validated events. Each record requires a final LF. Blank lines, raw CR/CRLF, and an unfinished record at EOF fail. Finish each line decoder before calling `session.finish()`. Any parsing, mapping, serialization, or session failure is permanent; successful logical finish also closes the codec.

The runnable [json_session.py](examples/json_session.py) exchanges named NDJSON between two endpoints for cached, discovery, and header binding. The shared [session examples](../../examples/session/README.md) include incoming updates, JWT authorization, anonymous reads, unary writes, streaming reads, and both union variants. `json_session` in the conformance CLI supports native encoding, named document decoding, and persistent per-direction chunk decoding; its tagged test inputs are separate from the application JSON format.

## Profile 0.6 sessions

Create a server `ProtocolSession` with its trusted numeric `Descriptor`. A client with a cached descriptor selects that version with `connect` / `connected`; it does not fetch the schema again. The fingerprint is SHA-256 of deterministic MessagePack descriptor bytes and identifies a schema version independently of the wire-profile version. Both peers validate the requested and accepted hashes before any application operation. Pass `profile="0.6"` explicitly to event codecs and framing. Calling the legacy `Operation` with 0.6 is rejected so application code uses the negotiation/authorization gate.

```python
from lita import Descriptor, ProtocolSession, connect, connected, session_query, branch

# server_metadata is the numeric descriptor defined by PROTOCOL_0_6.md.
# For an auth-enabled descriptor, trusted_keys must cover its algorithms.
model = Descriptor(server_metadata)
server = ProtocolSession(model, keys=trusted_keys)
client = ProtocolSession(model, side="client")  # Descriptor loaded from a local cache.

request = connect("control", model.contract)
client.accept("client", request)
server.accept("client", request)
response = connected("control", model.contract)
server.accept("server", response)
client.accept("server", response)

# No descriptor or repeated contract hash is sent in application requests.
request = session_query("read-1", [branch(1, 1, {1: "order-105"}, [1, 2])])
# Check permissions through accept() before invoking the application handler.
```

`discover` is a predefined method that every server supports. It is separate from application methods and optional for cached clients. A cold client can request the current schema or a particular hash:

```python
from lita import discover, discovered

client = ProtocolSession(side="client")
server = ProtocolSession(model, keys=trusted_keys)
request = discover("schema")  # Or discover("schema", requested_hash).
client.accept("client", request)
server.accept("client", request)
response = discovered("schema", model)
server.accept("server", response)
client.accept("server", response)
# The client verifies the schema hash; both sessions are still unbound (new).
# Perform connect("control", client.descriptor.contract) / connected next.
```

Discovery alone grants no application access. A completed metadata-only exchange may finish in state `new`. Discovery can also run after connection selection; it does not change the pinned descriptor, roles, principal, or active operations. Its IDs are unique and separate from connection/data IDs. One discovery may be pending at a time, with at most 64 invocations per logical session. A pending discovery blocks connection binding, authentication, and session finish; already active data operations can continue.

An adapter that already completed schema negotiation through transport headers can instead call `session.bind_contract("control", requested_hash, accepted_hash)` on each peer. Both hashes must match the peer's own descriptor. The proposed `Lita-Schema` header contains 64 lowercase hex characters; header parsing and the actual exchange belong to the adapter. The method records a completed negotiation and cannot be called again to change a bound session. It does not authenticate a user. See [SCHEMA_NEGOTIATION.md](../../spec/SCHEMA_NEGOTIATION.md) for the complete contract. The runnable [schema_session.py](examples/schema_session.py) covers cached, cold-discovery, and header-bound sessions.

Authorization is optional. With `auth.required=false`, successful connection negotiation grants exactly the descriptor's anonymous roles; an empty role list grants no data access. If `algorithms=[]`, authentication is disabled. A required-auth session enters `negotiated` and waits for an auth exchange. An optional session may authenticate once, before its first data operation. JWT events use the connection control ID and seq=1, including after header binding.

`TrustedKey(kid, alg, key)` accepts `HS256` with at least 32 secret bytes or `Ed25519` with a 32-byte public key. Configure trusted keys on the server; clients do not need signing secrets. The verifier checks the original compact-JWS signature, exact protected header, issuer, audience, required time claims, and known roles. Token JSON has duplicate-key, depth, UTF-8, and canonical base64url checks. Tokens and keys are omitted from errors.

```python
from lita import auth, authenticated

request = auth("control", access_token)
server.accept("client", request)  # Verifies the token before returning.
response = authenticated("control", server.pending_principal)
server.accept("server", response)
```

`JWTVerifier(issuer, audience, keys, roles, leeway=0, clock=None)` also supports standalone verification. `verify(token)` returns immutable `Principal(subject, roles, expires_at)`. A session checks expiration again before operations, input packets, and application output. `clock` can be injected for deterministic tests; production defaults to wall-clock seconds. Leeway is bounded to 0..60 seconds.

Each accepted query is bound to the selected descriptor's methods, arguments, result selection, and grants. Unknown fields, ungranted nested entities, missing arguments or projected slots, and type mismatches are rejected. The session owns its descriptor; `session.descriptor` returns an independent snapshot. Input objects use model field IDs; result objects use one-based projection slots. Application handlers enforce row ownership and business constraints after `accept()` succeeds.

## Duplex updates and acknowledgments

`session_update(request_id, selected_branch, ack_mode=0, data=..., flow=0)` creates a profile 0.6 update without repeating the selected hash. Use `branch(api, method, args, selection)`; an empty selection suppresses application output. The earlier `update(request_id, contract_hash, selected_branch, ...)` remains valid when its explicit hash matches the bound schema. A unary input passes `data=` and has packet ID 0. A stream input omits `data`; after server `start`, send `input_packet(request_id, seq, packet_id, data)` and then `input_end(request_id, seq, last_packet_id)`.

Input packet IDs increase and may have gaps. Envelope `seq` numbers remain consecutive. Input completion leaves the output stream active; output completion leaves the input side active. `complete` requires both sides to finish, plus any required acknowledgments.

| ack_mode | Behavior |
| --- | --- |
| 0 | Neither ack nor nack; packet application outcomes are unconfirmed |
| 1 | Optional ack/nack; unacknowledged packets have unknown outcomes |
| 2 | One ack or nack for every packet through the declared final ID |

The server calls `ack(request_id, seq, packet_id)` after successful application or `nack(request_id, seq, packet_id, error)` when a packet was not applied. `MISSING` refers to an unreceived ID in an observed gap or the final range. Other nack codes refer to received packets. These controls consume no output credit and do not close streams. Data does not implicitly acknowledge a packet; duplicate or contradictory acknowledgments are rejected.

Protocol replies form `Data | Ack | Nack`, discriminated by event opcode. Named application unions use `variant(variant_id, value)` and descriptor-defined variant selections. They retain numeric variant IDs; projected fields inside a model variant use ordinary result slots.

A session allows 64 simultaneous operations, 4096 lifetime operation IDs, and 100000 tracked input packets. Completed state is discarded while bounded ID tombstones prevent reuse. `finish()` requires a ready session with no unfinished operations or discovery, or an unbound metadata-only session with completed discovery. Every failure poisons the logical session; dispatch no further application work through it. The SDK performs no network I/O or database writes.

## Query and standard MessagePack

```python
from lita import branch, field, query, encode_event, decode_event

# SHA-256 of the selected descriptor's exact bytes; the application loads/verifies it.
contract_hash = bytes.fromhex(
    "ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd"
)

request = query(
    "req-1",
    contract_hash,
    [branch(1, 1, {1: "order-105"}, [field(1), field(100, [field(2)])])],
)

payload = encode_event(request, direction="client")
restored = decode_event(payload, direction="client")
assert restored == request
```

The method, arguments, and selection are sent as numeric IDs. The SDK checks the AST structure; the application checks that a number matches a particular model and verifies access. `field(id, children)` creates a nested selection. A repeated field ID is allowed: output slots are determined by selection order.

`query()` builds profile 0.5 with a required hash; a matching explicit hash is also accepted inside a negotiated 0.6 session. `session_query(request_id, branches, flow=0)` builds the compact 0.6 AST without a hash. `source_query(request_id, source)` builds profile 0.4. For a source query, also pass `profile="0.4"` to the event codec, framing, and Operation. The profile is not inferred automatically.

## Values and types

| Value | Python API |
| --- | --- |
| Numeric map | `dict[int, Value]`, keys from 1 to `2**32-1` |
| Array | `list` or `tuple` on encode; `list` on decode |
| Generic integer | `int` in the range `[-2**63, 2**64-1]` |
| Float64 | Finite `float`, including `-0.0` and `1.0` |
| String | `str`, strict UTF-8, BOM is preserved |
| Bytes | `bytes`, `bytearray`, `memoryview`; decode returns `bytes` |
| Explicit BigInt | `BigInt(value)`; retains its wrapper even for `0`/`1` |
| Explicit signed/unsigned 64-bit | `I64(value)`, `U64(value)` |
| Decimal | `Decimal(exponent, coefficient)`, without changing the scale |
| Stream reference | `StreamRef(stream_id, mode=0, order=0)` |

`StreamRef.mode`: 0 finite, 1 open. `order`: 0 source order, 1 ready order. Declaring a reference does not open a network connection; separate `stream_item`/`stream_end` events refer to that ID.

`encode`/`decode` and their full names `encode_value`/`decode_value` work with any supported generic Value. `encode_event`/`decode_event` also validate the numeric envelope and operation-specific fields. The event codec accepts `direction="client"` or `"server"` as an argument.

All outputs are owned: encoded bytes and decoded bin leaves remain valid after changes to the original buffer and subsequent calls. Unsupported Python objects, cycles, string map keys, and bool/float keys are rejected. An ordinary Python `int` beyond native64 requires explicit `BigInt`; the value is not converted to an imprecise float.

## WebSocket and byte channels

For WebSocket, use one `encode_event(event)` per binary message and one `decode_event(payload)` on receipt. Negotiate `subprotocol()` — `lita.v0.5.msgpack`. The WebSocket payload has no additional prefix/length.

A pipe or HTTP body uses a prefix followed by `u32be length + event`:

```python
from lita import FrameDecoder, iter_frames

# ready_events can be a generator: the next frame is prepared when an event arrives.
for chunk in iter_frames(ready_events, direction="server"):
    write_bytes(chunk)  # application transport function

decoder = FrameDecoder(direction="server")
for chunk in read_chunks():
    for event in decoder.feed(chunk):
        on_event(event)
decoder.finish()
```

`feed()` returns complete events immediately, even if the next frame is not ready yet. Chunks may be fragmented arbitrarily, including one byte at a time. The internal buffer holds at most one incomplete frame. `finish()` checks EOF after a complete prefix with no partial header/body; the decoder cannot be reused after EOF or an error.

For a small, ready list, `encode_frames(events)` collects the entire stream. `encode_frame(event)` returns only the length and payload without a prefix; `prefix()` is called once per byte-stream direction. `content_type()` returns the experimental HTTP value for the selected profile.

## Lifecycle and cancellation

```python
from lita import Operation

operation = Operation(expected_contract=contract_hash)
operation.accept("client", request)

for event in server_events:
    operation.accept("server", event)
    handle_event(event)

operation.finish()  # requires complete or reject
```

One object tracks one operation and maintains separate `seq` counters for both directions. The first client event is query; the first server event is start/reject. Roots may finish in any order. `stream_item` requires a declared active stream, the exact `itemSeq`, and, with flow=credit, positive credit. `complete` requires all outcomes, closed streams, and an exact summary.

Cancelling a stream:

```python
cancel = {1: 33, 2: "req-1", 3: next_client_seq, 17: 1, 11: stream_id}
operation.accept("client", cancel)
send_binary(encode_event(cancel, direction="client"))

# In the server application: cancel computations for the active subtree.
for active_id in operation.active_descendants(stream_id):
    cancel_task(active_id)
```

`active_descendants` includes the stream itself if it is still active; IDs are returned in ascending order. A closed parent can have active descendants. The cancel command does not create terminal events automatically or close the WebSocket. Items already in flight are allowed until `stream_end`. The application cancels tasks and emits separate outcomes.

For the whole operation, target=0 and field11 is absent. Cancel request is allowed after query, including before start. In a race, a successful complete may follow a sent cancel; reason=cancelled requires an observed cancel request command. After an error, the tracker becomes unusable; after complete/reject, new events are forbidden. Concurrent access to one tracker is not guaranteed.

## Limits

- Payload ≤1 MiB; depth ≤64 with root depth0; ≤100000 nodes, including map keys.
- BigInt magnitude ≤4096 bytes; Decimal exponent is signed i32.
- ≤4096 simultaneously active streams; unique ID history ≤100000 per operation.
- Credit adds 1..65535 items, with outstanding ≤65535.

A small structural preflight runs before the native MessagePack decoder: container lengths and budgets, numeric keys/duplicates, float width, and extensions. `msgpack.unpackb` creates the values themselves; maps also use `object_pairs_hook`. This strict SDK performs additional checks compared with the previously measured raw codec; earlier benchmark numbers are not measurements of this library.

There is no DSL parser, model code generator, filter/query executor, TLS binding, or server resolver here. The library validates JWT authorization and protocol semantics and leaves network I/O and application execution to the binding.

## Tests and shared launcher

```bash
python3 run_tests.py
```

Local tests cover numbers and the API identity of special types, negative zero, Unicode/BOM, maximum BigInt, duplicate keys, malformed extensions, every truncated prefix of a selected message, budget boundaries, every split point of a framed stream, early delivery, nested streams, cancellation, credit, EOF, and byte independence.

Shared NDJSON CLI for the cross-language launcher:

```bash
PYTHONPATH=src python3 -m lita.interop <<'EOF'
{"op":"encode","value":["int","42"]}
{"op":"decode","hex":"2a"}
EOF
```

It replies with one JSON line per command, continues after an invalid command, and writes no diagnostic logs to stdout. Tagged JSON is used only by tests. Commands and tags are listed in [SDK_CONTRACT.md](../SDK_CONTRACT.md). Cross-language cases and the shared launcher are one level above, in the `lita/libs` directory.
