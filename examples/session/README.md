# Discovery, authorization, updates, and unions

These executable examples use **wire profile 0.6** and the implemented SDK 0.2
session API. Every exchange begins with discovery. Authorization is optional in
the published pizza descriptor: an unauthenticated client has the `guest` role,
which permits menu reads. Signed JWTs select additional server-defined roles.

| Example | Behavior |
| --- | --- |
| [anonymous-read](anonymous-read/manifest.json) | Required discovery, no JWT, a menu query authorized by the guest role |
| [duplex-update](duplex-update/manifest.json) | Optional JWT authentication, stock input stream, interleaved data/ack/nack, a missing packet, and output after input half-close |
| [unary-update](unary-update/manifest.json) | One order status change; implicit packet 0 receives an ack and a typed result |
| [silent-update](silent-update/manifest.json) | Authorization disabled, an explicit anonymous write grant, streamed receipt input, no application data or acknowledgments |
| [union-read](union-read/manifest.json) | A named application union with stable variant IDs and a selected model payload |

Each directory contains `client.bin`, `server.bin`, `manifest.json`, and an
annotated `wire.txt`. Framed captures use the 0.6 prefix and four-byte big-endian
lengths. The manifest includes exact raw MessagePack payload hex for WebSocket
messages, the descriptor, event order, offsets, hashes, and the fixture clock.
Names in dump comments are diagnostic text; wire maps use numeric keys.

## Run

From the repository root, after `python3 libs/bootstrap.py`:

```bash
# Replay actual framed bytes, validating both the client and the server.
node examples/session/replay.mjs examples/session/duplex-update/manifest.json

# Regenerate captures and annotations from the shared reference scenarios.
node examples/session/generate.mjs
node examples/session/generate.mjs --check

# Verify the new profile with the real Go, JS, and Python SDK processes.
python3 libs/conformance/run_v06.py

# Run legacy and new profile tests, type checks, and real Chromium tests.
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
| discover / discovered | Load the descriptor and verify its fingerprint |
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

The new exported descriptor is [pizza-session.json](../../libs/contracts/pizza-session.json).
The older [binary examples](../binary/README.md) remain reproducible profile 0.5
fixtures. Their payloads are unchanged.
