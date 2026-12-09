# Lita MessagePack for Go

Local module `lita.local/sdk`, package `lita`. The implementation uses `github.com/vmihailenco/msgpack/v5 v5.4.1`; WASM and hidden record dictionaries are not used. The module has not yet been published to a registry. Shared wire contract: [SDK_CONTRACT.md](../SDK_CONTRACT.md).

## Installation and execution

Go 1.22 or later is required. Verified with Go 1.27.5 on Linux amd64. From this directory:

```bash
go mod download
./test.sh
go run -buildvcs=false ./examples/stream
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

For WebSocket, send `EncodeEvent` bytes as one message. For an HTTP body/pipe, use the prefix + length-prefixed frames. Transport, authorization, queue backpressure, and resolver execution remain the application's responsibility.

Operation retains independent client/server seq values, root outcomes, and every declared stream ID. Ending a parent stream does not close its descendants. Cancel only records the command: `ActiveDescendants` returns the active subtree IDs so the application can cancel its tasks/contexts, including descendants of an already closed parent. The application then emits separate terminal events. Cancel allows items already in flight; complete checks the actual counters and termination of all streams. The library does not close the WebSocket.

For `AST05` queries, `expectedContract=nil` checks only the fingerprint's structure. With a 32-byte setting, an `AST05` query must contain those same bytes. `Source04` does not carry a fingerprint. Descriptor matching, filters, an executor, and model code generation are not implemented in this package.

## Tests and interop CLI

```bash
./test.sh
go build -buildvcs=false -o /tmp/lita-go-vectors ./cmd/lita-vectors
printf '%s\n' '{"op":"encode","value":["int","42"]}' | /tmp/lita-go-vectors
```

The CLI reads NDJSON from stdin and replies with one JSON line per command, without additional stdout messages. The diagnostic value format and all commands are defined in the shared SDK contract. An error in one command does not terminate the process. This JSON is not the application wire protocol.

Unit tests check exact encodings and numeric/extension boundaries, truncated messages, duplicate keys using different integer encodings, invalid UTF-8/float32/extensions, limits, owned buffers, every framing split, EOF, closed decoders/trackers, credit, cancel races, and live descendants of a terminated stream. The shared cross-language launcher is in the parent directory and checks producers/consumers from all three languages.
