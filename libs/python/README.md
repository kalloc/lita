# Lita MessagePack for Python

Transport-neutral SDK 0.1 for Python 3.10+: numeric MessagePack, special types, event validation, incremental framing, and the lifecycle of a streaming operation. Profile `0.5` with a numeric AST is explicitly selected by default; source profile `0.4` is available through a separate setting.

The package uses standard [`msgpack`](https://msgpack-python.readthedocs.io/en/latest/api.html), pinned to `msgpack==1.2.4`. There is no WASM or hidden name table. All application maps use positive numeric keys. Full cross-language contract: [SDK_CONTRACT.md](../SDK_CONTRACT.md).

## Installation

From this directory:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/python run_tests.py
.venv/bin/python examples/chat.py
```

For development, `python -m pip install -e .` can be used instead of a regular installation. The package is prepared for local installation; it has not been published to PyPI.

Without installing the package itself, if the dependency is already available:

```bash
PYTHONPATH=src python3 -m lita.interop
python3 run_tests.py
```

`requirements-dev.txt` pins the runtime dependency; tests use the standard `unittest` module.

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

`query()` builds profile 0.5; `source_query(request_id, source)` builds profile 0.4. For a source query, also pass `profile="0.4"` to the event codec, framing, and Operation. The profile is not inferred automatically.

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

There is no DSL parser, model code generator, filter/query executor, transport authentication, or server resolver here. The library preserves protocol semantics and leaves network I/O to the application.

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
