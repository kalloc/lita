# Lita: Universal Protocol and Transport Bindings

**Date:** 2026-12-09. **Version:** transport-bindings-draft-0.3 with an AST 0.5 binding. **Status:** the MessagePack codec, byte framing, and lifecycle validation are implemented in SDK 0.1; network adapters and the executor remain designs.

Lita can run over HTTP, WebSocket, a pipe, or another channel. RPC calls and HTTP routes use a shared server contract. Delivery, encoding, and execution are specified separately.

[SDK 0.1 for Go, JavaScript, and Python](libs/README.md) provides event encoding, strict validation, incremental frame parsing, and state for an individual operation. [SDK_CONTRACT.md](libs/SDK_CONTRACT.md) defines its implemented boundary. HTTP/WebSocket sockets, `Accept` parsing, routing multiple `requestId` values, authentication, queues with backpressure, and starting or cancelling computations are application responsibilities. The routes and network negotiation rules below do not mean that the SDK starts a ready-made server or client. SDK 0.1 supports ordinary MessagePack; CBOR and named JSON remain separate design representations and are not part of this SDK.

## 1. Layers and Document Precedence

| Layer | Responsibility |
|---|---|
| Protocol core | Events, identifiers, ordering, errors, root and stream completion |
| Representation | Binary frames or JSON events with defined boundaries |
| Transport binding | Opening a channel, selecting a representation, delivery, backpressure, and available control commands |
| Server adapter | Binding public operations to application code and executing a validated projection |

Events, lifecycle, and special types build on [WIRE_FORMAT.md](WIRE_FORMAT.md), version 0.3. [NUMERIC_WIRE.md](NUMERIC_WIRE.md), version 0.4, defines binary envelopes and responses with numeric keys; it replaces the previous rules for string keys, protocol enums, and branch representation. Source profile 0.4 carries [notation 0.4](NOTATION.md) text, while the SDK's default [AST profile 0.5](BINARY_QUERY.md) carries a numeric query tree. Exact implemented rules for both profiles are defined in [SDK_CONTRACT.md](libs/SDK_CONTRACT.md). [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md) defines how results relate to selections. The named JSON representation retains profile `lita-0.3` under [JSON_STREAM.md](JSON_STREAM.md). Server-side generation is described in [SERVER_ADAPTER.md](SERVER_ADAPTER.md).

This document refines the transport layer and, **for the new HTTP binding, replaces** the provisions in WIRE_FORMAT.md §2 concerning selection of the response codec through the request prefix, the mandatory match between input and output codecs, and the provisional `application/octet-stream`. The `415` rule belongs to HTTP, not the core. The §9 restriction to a single binary query frame in an HTTP request body is replaced by the input forms listed below. The LITA prefix structure and `u32be` length framing remain in use for byte channels; the prefix declares the selected version, 0.5 or 0.4. The WebSocket binding in section 7 uses WebSocket message boundaries with events of the selected profile.

## 2. Channel and Representation Selection

The base profile contains one operation per logical channel. One physical channel may serve several logical channels when their separation is explicitly defined. Section 7 defines this separation by requestId for WebSocket; it is not automatically enabled for other channels.

A binding provides an ordered sequence of bytes or complete events and reports channel errors or closure. If the underlying transport can lose or reorder messages, its binding must restore ordering or fail explicitly. Lita does not require a network.

Each direction's representation is selected **before transmitting its events**, through channel configuration or the mechanism of the particular binding. Input and output may use different representations. HTTP uses Content-Type and Accept; a pipe need not have HTTP headers. No new hello event is introduced; format guessing and content-based automatic fallback are forbidden.

A binary byte direction uses an eight-byte LITA prefix with the selected version and frames with a `u32be` length. SDK 0.1 defaults to MessagePack with AST profile 0.5; source profile 0.4 is enabled explicitly:

| Profile | Byte-direction prefix | `query.select` shape |
|---|---|---|
| MessagePack 0.5, default | `4c 49 54 41 00 05 01 00` | Numeric AST and a 32-byte contract fingerprint |
| MessagePack 0.4, separate setting | `4c 49 54 41 00 04 01 00` | Notation `lita/0.4` and a source string |

The SDK checks that the prefix matches the configured profile; versions do not switch automatically. A JSON byte stream uses framing from JSON_STREAM.md. Byte-channel read boundaries are not event boundaries: one read may contain part of an event or multiple events. The SDK's incremental decoder immediately returns completed frames, retaining only a bounded unfinished frame. A binding with its own message boundaries may explicitly specify different framing, as WebSocket does below.

All representations preserve `requestId`, `seq`, `streamId`, `itemSeq`, and the lifecycle. Binary 0.4 and 0.5 address branches by numbers 1..N in query order; named JSON 0.3 uses root aliases. These are two forms of the same branches, linked by the query plan. Likewise, numeric result-field slots map to the names and aliases of selected fields. The first response is start or reject. A StreamRef is declared before its stream's events. complete is allowed after every root outcome and completion of every declared stream. After start, the response ending without complete means incomplete; a fully received reject is a standalone terminal refusal.

Converting binary 0.4 or 0.5 to named JSON requires a plan for result branches and fields. NUMERIC_WIRE.md supplies the protocol key and enum tables. An arbitrary numeric map without a known name mapping cannot automatically become a named object: this binding does not promise universal transcoding. No name dictionary is added to the wire. This does not change reading, filters, ordering, or operation completion.

### Pipe

An example process binding uses stdin for client events, stdout for responses, and stderr for diagnostics. Command-line options or configuration set both directions' formats. Logs must not be mixed with stdout events.

Closing stdin after a complete query means that no further input commands will arrive; it does not by itself cancel an ongoing response. stdout EOF is assessed using the completion rules above. Losing the response consumer triggers best-effort cancellation of the work.

Queues and buffers are bounded; the binding describes producer suspension and cancellation capabilities. cancel and credit commands are available only when the corresponding control direction and agreed mode are supported. A pipe does not by itself enable credit. Equivalent requirements apply to other channels.

## 3. One Operation over HTTP: Source Form

This section preserves the proposed binding for textual notation 0.4. The examples below use named JSON or binary source profile 0.4. Argument and DSL parsing, query normalization, and execution belong to the application adapter; SDK 0.1 does not implement these steps.

A published route is bound to a specific read operation, such as `/api/v1/order` to `Pizza.order`. Obtaining arguments and a selection is separate from selecting the response representation.

### GET

```http
GET /api/v1/order?args=%7B%22id%22%3A%22order-105%22%7D&select=%7B%20id%2C%20status%20%7D
Accept: application/x-ndjson;profile=lita-0.3
```

args contains an argument object in the JSON value representation from JSON_STREAM.md, then URL-encoded. select contains the text of the end of a pipeline: zero or more where stages, an optional take, and a selection block according to the result type. In the example, URL-decoding yields `{ id, status }`. Repeating a protocol parameter is rejected.

The current GET exposes only read operations and has no request body; this matches GET's role as a safe method [1]. POST is used for large arguments and long selections. An empty set of arguments is written as object `{}`; a model selection remains required.

### POST

```http
POST /api/v1/order
Content-Type: application/json
Accept: application/vnd.lita.stream;version=0.4;codec=msgpack
```

```json
{
  "args": {"id": "order-105"},
  "select": "{ id, status, total { minor, currency } }"
}
```

args uses the same JSON value profile. select has the same semantics as in GET. POST to a read operation remains a read: the HTTP method alone does not add data writes.

Both forms normalize to one branch with alias `result`: JSON transmits `branchId = "result"`, while binary 0.4 uses branch number `1`. The binding assigns an operation identifier and reports it in response events. Arguments are parsed and type-checked, and select is checked against the grammar; the route and parsed nodes form a typed intermediate representation. Unvalidated arguments and selection text must not be concatenated into executable source.

Method-name routing and resource-oriented HTTP routes may have different publication rules, but resolve to the same server operations. Adapter configuration defines the publication policy.

## 4. Full RPC Query

The proposed `POST /lita/query` accepts a complete query with one or more independent branches. The application adapter's capabilities determine the input forms:

- Lita AST 0.5 binary body: a version 0.5 prefix and exactly one query frame with numeric keys.
- Lita source 0.4 binary body, when explicitly supported: a version 0.4 prefix and exactly one query frame with numeric keys.
- `application/json`: exactly one JSON query event object.
- `application/x-ndjson;profile=lita-0.3`: exactly one JSON query event record according to JSON_STREAM.md.

In AST profile 0.5, `query.select` contains a numeric map with key `1` for format=`1`, `2` for the contract fingerprint as `bin` of length 32 bytes, and `3` for the branch array. Methods, arguments, and selections use numeric IDs under [BINARY_QUERY.md](BINARY_QUERY.md) and [SDK_CONTRACT.md](libs/SDK_CONTRACT.md). The SDK validates structure; the application selects the descriptor, checks IDs against it, and executes the query. The `expectedContract` setting checks fingerprint equality against a known contract; it does not transmit or negotiate the descriptor itself.

The following example retains **source form 0.4**: query.select contains `notation = "lita/0.4"` and source. This is the named JSON representation of a source query, not a JSON encoding of AST 0.5:

```json
{
  "op": 1,
  "requestId": "req-105",
  "seq": 0,
  "select": {
    "notation": "lita/0.4",
    "source": "request One { result = Pizza.order(id: \"order-105\") { id, status }; }"
  }
}
```

In binary 0.4, the same select corresponds to a map with numeric keys: `1` for notation and `2` for source; select itself is under protocol key `4` in the query event. The select and envelope key names are not transmitted. The source string remains DSL text: its value may contain operation names, field names, and aliases. Removing string map keys does not make the query source a numeric AST. Source is parsed as a document of the selected notation, then validated normally. HTTP routes from section 3 construct an equivalent plan directly.

The SDK does not automatically convert source text to an AST: that requires a parser and a known model contract in the application. Versions of path `/api/v1`, notation `lita/0.4`, binary profile `0.4` or `0.5`, and named JSON profile `lita-0.3` are independent. Changing one number does not automatically change the others.

## 5. Accept and Content-Type

The request Content-Type specifies its body representation; Accept specifies acceptable response representations [2, 3]. A JSON request may receive a binary response, and a binary request may receive a JSON stream.

This project's proposed types are:

| Representation | Response Content-Type |
|---|---|
| MessagePack AST 0.5; default SDK profile | `application/vnd.lita.stream;version=0.5;codec=msgpack` |
| MessagePack source 0.4; explicitly selected profile | `application/vnd.lita.stream;version=0.4;codec=msgpack` |
| CBOR 0.4; design profile, not implemented in SDK 0.1 | `application/vnd.lita.stream;version=0.4;codec=cbor` |
| JSON update stream; design profile, not implemented in SDK 0.1 | `application/x-ndjson;profile=lita-0.3` |

The binary media type is a provisional, unregistered project assignment. The body includes Lita framing, so it is not declared to be an ordinary MessagePack document. For an incoming binary body, Content-Type parameters must match the prefix; a contradictory declaration is rejected.

The older binary profile `version=0.3` with string keys is allowed only as an explicitly supported legacy option outside SDK 0.1. It is not equivalent to binary 0.4 or 0.5 and is not enabled automatically. A receiver neither guesses the profile from the first key's type nor switches after a decoding error. Retaining JSON profile `lita-0.3` does not retain the old binary representation as the default.

Selection considers q weights, media-range specificity, and `q=0` exclusions under HTTP [3]. For an adapter supporting AST 0.5, the preferred representation when Accept is absent is MessagePack 0.5; an adapter supporting only source profile 0.4 sets that profile explicitly. Equal nonzero preferences among available variants are resolved using server priority. The presence of `*/*` does not override a higher weight for a specific acceptable representation. A bare `Accept: application/x-ndjson` accepts the declared Lita profile; an explicitly incompatible profile does not match. The server does not select a representation forbidden by a more specific rule merely because a wildcard is present. The application's HTTP adapter parses headers and chooses the format; the SDK accepts an already selected profile and does not convert between source and AST during response negotiation.

The response reports the actual Content-Type with version/codec or profile and `Vary: Accept` [4]. The representation is fixed before the body begins and does not change after start. An ordinary JSON response document is outside the streaming profile: `application/json` does not mean NDJSON. Current personalized streams use `Cache-Control: no-store`; GET does not introduce automatic result caching.

## 6. Rejections and Control

An unsupported input representation yields HTTP 415; the absence of an acceptable response representation yields 406 [5]. If rejection occurs before the response format is selected and an operation context is created, the body is empty. In particular, the server does not replace failed negotiation with an unexpected JSON body.

Before start, validation of the route, arguments, notation, access, and budgets may produce an unsuccessful HTTP status. Once format and context are known, the body contains reject in the selected representation with `seq = 0`; neither start nor complete follows. Query parsing or validation errors use 400; access failures use the appropriate 401/403. HTTP URI-length and body-size limits are enforced before operation acceptance.

After start, the HTTP status no longer describes the operation's outcome. Root errors are carried by error, stream errors by stream_end, and the overall result by complete. An interrupted connection retains the incomplete rule and does not create a false successful completion.

The base HTTP binding uses `flow = "transport"`: bounded buffering, response backpressure, and cancellation when the channel ends. Individual stream-control commands require an agreed return channel; its HTTP endpoint is not defined here. These HTTP constraints do not limit the capabilities of other bindings.

## 7. WebSocket

The proposed endpoint is `wss://<host>/lita`. Connection establishment selects one subprotocol through Sec-WebSocket-Protocol; browsers pass it as a WebSocket constructor argument [6, 7]. The names below are experimental Lita identifiers:

| Subprotocol | Both connection directions |
|---|---|
| `lita.v0.5.msgpack` | One AST profile 0.5 event in a binary message; preferred SDK option |
| `lita.v0.4.msgpack` | One source profile 0.4 event with numeric keys; explicitly selected option |
| `lita.v0.4.cbor` | Design profile CBOR 0.4; not implemented in SDK 0.1 |
| `lita.v0.3.json` | One named JSON event object in a text message; not implemented in SDK 0.1 |

The client offers supported options and the server selects one. Without an agreed subprotocol, the connection is not used for Lita. The choice holds for the entire connection; this binding uses the selected encoding in both directions. Accept from the ordinary HTTP API does not select the WebSocket message format.

Subprotocols `lita.v0.3.msgpack` and `lita.v0.3.cbor` may be supported separately for the older binary profile with string keys outside SDK 0.1. They must be offered and selected explicitly; they are not fallbacks for `lita.v0.4.*` or `lita.v0.5.msgpack`. Profiles are not mixed within one connection. The SDK provides the codec for the selected MessagePack profile; the application implements the WebSocket handshake and message sending.

### One Message per Event

The payload of one application WebSocket message contains exactly one Lita event. WebSocket transport fragmentation is possible, but individual transport frames do not become Lita events [6]. The text/binary type must match the selected subprotocol.

The JSON variant uses the values and tags from JSON_STREAM.md, but the WebSocket message defines the boundary: no LF delimiter is required. Ordinary formatting spaces and newlines around members of one JSON object are allowed. Concatenating several objects or placing an array of events in one message is forbidden.

In the binary variants `lita.v0.5.msgpack` and `lita.v0.4.msgpack`, the payload directly contains one numeric-key event under NUMERIC_WIRE.md; the selected profile determines the shape of `query.select`. Value types and extensions retain the explicitly inherited rules of wire draft-0.3; string map-key rules are replaced. The LITA prefix and outer u32be length are not repeated: the subprotocol and WebSocket message already identify the version, codec, and boundary. This is separate transport framing, not a change to the selected profile's event bytes. Neither a second value nor trailing bytes are allowed after the decoded object.

The payload limit for one message is 1 MiB for a binary event and 8 MiB of UTF-8 for JSON, after fragment reassembly and removal of agreed transport transformations. Logical value budgets remain in force; an implementation bounds message accumulation before full reassembly.

### Operations on a Connection

The client sends query with a new requestId and seq=0, and the server replies with start or reject for that requestId. In `lita.v0.5.msgpack`, `query.select` has the numeric AST form; in `lita.v0.4.msgpack` and named JSON, it has the source form from section 4. Messages from several operations may interleave on one connection; the application routes them by requestId to separate SDK operation states.

seq is counted separately in each direction of each operation. streamId is scoped to the operation; itemSeq is counted separately for each stream within it. requestId is not reused until the connection closes, including IDs of completed and rejected operations; exhausting the bounded identifier budget requires a new connection. The server limits the number of simultaneously active operations and total queues.

complete ends only its operation, preserving the connection for other queries. Closing the connection before an operation's terminal outcome produces incomplete and best-effort cancellation of its work; normal WebSocket closure does not replace complete.

SDK lifecycle validation tracks outcomes, credit, and cancellation, but neither closes WebSocket nor interrupts resolver tasks. The application delivers commands, cancels computations, and emits the corresponding terminal events.

The reverse direction allows cancel and, when flow=credit is explicitly agreed, credit. The example uses flow=transport; WebSocket availability does not by itself enable credit. Send and computation queues are bounded; a connection does not promise unlimited buffering for a slow client.

An invalid query with a validated context is refused through reject. Corrupted JSON/codec data, an incorrect WebSocket message type, or an ambiguous requestId violates the binding and terminates the connection; unfinished operations do not receive a false success.

A complete example with different root delays and a nested stream is in [WEBSOCKET_EXAMPLE.md](WEBSOCKET_EXAMPLE.md).

## HTTP and WebSocket Sources

1. [RFC 9110, §9.3.1 GET](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.1).
2. [RFC 9110, §8.3 Content-Type](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.3).
3. [RFC 9110, §12.5.1 Accept](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.1).
4. [RFC 9110, §12.5.5 Vary](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.5).
5. [RFC 9110, §15.5 Client Error](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5).
6. [RFC 6455, WebSocket: handshake and messages](https://www.rfc-editor.org/rfc/rfc6455.html).
7. [WHATWG WebSockets: browser interface and subprotocol selection](https://websockets.spec.whatwg.org/#the-websocket-interface).

The specific Lita routes, media types, subprotocols, normalization rules, and event-to-message mapping are Lita design decisions.
