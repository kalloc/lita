# Lita: Universal Protocol and Transport Bindings

**Date:** 2026-12-10. **Version:** transport-bindings-draft-0.6, retaining legacy 0.4/0.5 and historical JSON 0.3 examples. **Status:** SDK 0.2 implements MessagePack, named JSON 0.6, framing, and protocol-session validation; network adapters and the executor remain designs.

Lita can run over HTTP, WebSocket, a pipe, or another channel. RPC calls and HTTP routes use a shared server contract. Delivery, encoding, and execution are specified separately.

[SDK 0.2 for Go, JavaScript, and Python](../libs/README.md) provides event encoding, strict validation, incremental binary/NDJSON parsing, and 0.6 session state with schema negotiation, discovery, JWT verification, roles, model binding, and multiple operation IDs. [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md), [PROTOCOL_0_6.md](PROTOCOL_0_6.md), [JSON_0_6.md](JSON_0_6.md), and [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) define its implemented boundary. HTTP/WebSocket sockets, `Accept` parsing, associating a transport with a session, trusted key provisioning, bounded queues, and starting or cancelling computations remain application responsibilities. The routes below do not mean that the SDK starts a ready-made server or client. The SDK supports numeric MessagePack and named JSON 0.6; CBOR and historical JSON 0.3 remain design representations.

## 1. Layers and Document Precedence

| Layer | Responsibility |
|---|---|
| Protocol core | Events, identifiers, ordering, errors, root and stream completion |
| Representation | Binary frames or JSON events with defined boundaries |
| Transport binding | Opening a channel, selecting a representation, delivery, backpressure, and available control commands |
| Server adapter | Binding public operations to application code and executing a validated projection |

[NUMERIC_WIRE.md](NUMERIC_WIRE.md) defines common types and the base numeric envelope/lifecycle. Source profile 0.4 carries notation `lita/0.4` text; [AST profile 0.5](BINARY_QUERY.md) carries a numeric query tree and remains the legacy codec default. New session APIs use [profile 0.6](PROTOCOL_0_6.md), which takes precedence for discovery, authorization, updates, and unions. [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md) defines binary result layouts; [JSON_0_6.md](JSON_0_6.md) defines ordinary named dictionaries and the schema/projection-aware codec. The historical JSON design retains profile `lita-0.3` under [JSON_STREAM.md](JSON_STREAM.md). Server-side generation is described in [SERVER_ADAPTER.md](SERVER_ADAPTER.md).

This document defines transport negotiation independently from event encoding. The proposed HTTP binding selects input Content-Type and output Accept separately, among compatible implemented representations; this does not permit silently changing protocol versions. The `415` rule belongs to HTTP, not the core. Legacy HTTP input forms are listed below. The LITA prefix structure and `u32be` length framing remain in use for byte channels; the prefix declares the selected version, 0.6, 0.5, or 0.4. The WebSocket binding in section 7 uses WebSocket message boundaries with events of that profile.

### Profile 0.6 Session Boundary

The binding establishes an ordered, reliable, bidirectional logical session and selects MessagePack or named JSON 0.6 before events begin. The predefined `discover` / `discovered` method is always supported, but need not be called by a client with a cached descriptor. Without a hash, discovery returns the current descriptor and hash; with a hash, it requests that exact version. Discovery only retrieves metadata. `connect` / `connected`, or equivalent transport headers, select one hash before data operations. Each side validates its own descriptor against that hash. The connection exchange contains no descriptor, and subsequent ASTs may omit the already-selected hash.

After schema selection, optional authorization uses exactly the configured anonymous roles until an allowed pre-operation JWT exchange succeeds; required authorization blocks data operations until then. JWT role names refer to trusted server grants, with explicit entity/mode wildcards and default denial. Transport identity and confidentiality, such as TLS for a network binding, remain separate from JWT checks. Schema selection is fixed for the logical connection. A later discovery call cannot change its schema or permissions; changing the server's current version does not repin existing sessions.

After the session is ready, query/update operations can interleave by request ID. Updates have an independent input lane (`input`, `input_end`) and output lane (`result`, `stream_item`, `stream_end`). Ending either lane does not end the other. `Data<T> | Ack | Nack` replies are distinguished by opcode; ACK/NACK carry packet IDs, do not consume output credit, and are not implied by data. Normal completion waits for input closure, all root/stream outcomes, and required acknowledgments. Empty update projections permit acknowledgments without application data, or lifecycle events only. Named application unions retain stable variant IDs across any transport.

The SDK validates this exchange but supplies no HTTP session endpoint, WebSocket server, or pipe process. A network binding must associate both directions with the same session and bound input/output queues. A standalone bare query cannot bypass schema negotiation. Authentication failure or a protocol/security violation ends the logical session; refresh requires a new logical session whose establishment is coordinated by the binding, not necessarily a new physical connection. The legacy one-request HTTP examples below do not define that association for 0.6.

### Schema Selection in Headers

An HTTP adapter may use the proposed `Lita-Schema` request and response header.
Its value is exactly 64 lowercase hexadecimal characters identifying the
descriptor; the response confirms the exact requested value. For the exported
example contract, both directions contain:

```http
Lita-Schema: 986e070f6ef5f75640d02f80272ed994c8a193f9e07de219eaf098ead03fbdc0
```

The adapter passes the decoded requested and accepted byte arrays to
`bindContract(controlId, requestedHash, acceptedHash)` (Go `BindContract`, Python
`bind_contract`) on each side before dispatching data. The method validates the
local descriptor and both hashes through the same gate as `connect` / `connected`.
Unknown, missing, or mismatched selection cannot fall back to the current schema.
Header binding does not authenticate a user or replace required JWT verification.
The application adapter is responsible for parsing the headers and associating
them with the correct authenticated transport and logical session.

A persistent connection negotiates once. Independent HTTP requests each bind
their schema unless the adapter defines an explicit authenticated logical-session
association. The descriptor itself need not be retransmitted; a cold client first
uses the built-in discovery method and verifies the returned hash. The
[header-read example](../examples/session/header-read/exchange.json) exercises
the SDK binding API with fixture metadata, not a running HTTP endpoint.

## 2. Channel and Representation Selection

The legacy 0.4/0.5 base binding contains one operation per logical channel, with explicit multiplexing by requestId for WebSocket. Profile 0.6 instead has a session control exchange and multiple operation IDs on an ordered logical session; its SDK tracks those IDs independently of the transport.

A binding provides an ordered sequence of bytes or complete events and reports channel errors or closure. If the underlying transport can lose or reorder messages, its binding must restore ordering or fail explicitly. Lita does not require a network.

Each direction's representation is selected **before transmitting its events**, through channel configuration or the mechanism of the particular binding. HTTP uses Content-Type and Accept; a pipe need not have HTTP headers. Legacy 0.4/0.5 introduce no hello exchange. Profile 0.6 requires schema negotiation before application operations; discovery is available after representation selection but is optional. Neither discovery nor schema negotiation guesses a different codec. Format guessing and content-based automatic fallback are forbidden.

A binary byte direction uses an eight-byte LITA prefix with the selected version and frames with a `u32be` length. New session APIs use 0.6; the legacy codec API retains its 0.5 default, and source profile 0.4 is enabled explicitly:

| Profile | Byte-direction prefix | `query.select` shape |
|---|---|---|
| MessagePack 0.6, session profile | `4c 49 54 41 00 06 01 00` | Numeric AST bound to the selected schema; repeated fingerprint optional |
| MessagePack 0.5, legacy codec default | `4c 49 54 41 00 05 01 00` | Numeric AST and a 32-byte contract fingerprint |
| MessagePack 0.4, separate setting | `4c 49 54 41 00 04 01 00` | Notation `lita/0.4` and a source string |
| Named JSON 0.6 | No binary prefix; LF-delimited UTF-8 objects | Named API/method/argument records and projection dictionaries; repeated fingerprint optional |

The SDK checks that the binary prefix matches the configured profile; versions do not switch automatically. JSON 0.6 uses the strict UTF-8/LF framing in [JSON_0_6.md](JSON_0_6.md); historical JSON 0.3 has its own rules. Byte-channel read boundaries are not event boundaries: one read may contain part of an event or multiple events. Incremental decoders return completed events and bound unfinished records. A binding with its own message boundaries may explicitly specify different framing, as WebSocket does below.

All representations preserve `requestId`, `seq`, `streamId`, `itemSeq`, and their profile's lifecycle. Binary 0.4/0.5/0.6 and JSON 0.6 address branches by numbers 1..N in query order; historical JSON 0.3 uses root aliases. JSON 0.6 application objects use output-name/alias dictionaries, while binary objects use local projection slots. A data operation's first response is start or reject; 0.6 schema negotiation precedes data operations. A StreamRef is declared before its stream's events. complete waits for every root and declared stream; updates also wait for input closure and required acknowledgments unless cancelled. After start, ending without complete means incomplete; a fully received reject is a standalone terminal refusal.

`JSONSession` maps and validates application dictionaries using the selected descriptor and each request/stream projection. Each encode/decode applies the common session gate exactly once. JSON key order does not determine field identity; new JSON projections map to local slots in Unicode scalar order, and the codec retains aliases for responses. An arbitrary numeric map without a declared mapping cannot automatically become a named object. The initial named profile rejects nonempty untyped metadata, whose extensions have no agreed names/types. This is a schema-aware event codec, not universal transcoding of arbitrary maps.

### Pipe

An example process binding uses stdin for client events, stdout for responses, and stderr for diagnostics. Command-line options or configuration set both directions' formats. Logs must not be mixed with stdout events.

For a legacy unary query, closing stdin after the complete query means that no further input commands will arrive; it does not by itself cancel an ongoing response. In 0.6, streamed input requires explicit `input_end`; EOF cannot replace it or required acknowledgments. Paired pipes can carry both session directions. stdout EOF is assessed using the completion rules above. Losing the response consumer triggers best-effort cancellation of the work.

Queues and buffers are bounded; the binding describes producer suspension and cancellation capabilities. cancel and credit commands are available only when the corresponding control direction and agreed mode are supported. A pipe does not by itself enable credit. Equivalent requirements apply to other channels.

## 3. One Operation over HTTP: Source Form

This section preserves the proposed binding for textual notation 0.4. The examples below use named JSON or binary source profile 0.4. Argument and DSL parsing, query normalization, and execution belong to the application adapter; the SDK does not implement these steps or an HTTP server.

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

This section preserves the legacy 0.4/0.5 one-operation HTTP proposal. A 0.6 HTTP integration must first define the session association and bidirectional event delivery described above. Header negotiation may bind a compact query body; the query body alone does not establish that binding.

The proposed `POST /lita/query` accepts a complete query with one or more independent branches. The application adapter's capabilities determine the input forms:

- Lita AST 0.5 binary body: a version 0.5 prefix and exactly one query frame with numeric keys.
- Lita source 0.4 binary body, when explicitly supported: a version 0.4 prefix and exactly one query frame with numeric keys.
- `application/json`: exactly one JSON query event object.
- `application/x-ndjson;profile=lita-0.3`: exactly one JSON query event record according to JSON_STREAM.md.

In AST profile 0.5, `query.select` contains a numeric map with key `1` for format=`1`, `2` for the contract fingerprint as `bin` of length 32 bytes, and `3` for the branch array. Methods, arguments, and selections use numeric IDs under [BINARY_QUERY.md](BINARY_QUERY.md) and [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md). The SDK validates structure; the application selects the descriptor, checks IDs against it, and executes the query. The `expectedContract` setting checks fingerprint equality against a known contract; it does not transmit or negotiate the descriptor itself.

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

The SDK does not automatically convert source text to an AST: that requires a parser and a known model contract in the application. Versions of path `/api/v1`, textual notation, binary profiles `0.4`/`0.5`/`0.6`, and named JSON profile `lita-0.3` are independent. Changing one number does not automatically change the others.

## 5. Accept and Content-Type

The request Content-Type specifies its body representation; Accept specifies acceptable response representations [2, 3]. Where an application implements compatible bindings, a JSON request may receive a binary response and vice versa. The SDK implements MessagePack and named JSON 0.6 codecs. Historical JSON 0.3 is not a fallback for session profile 0.6.

This project's proposed types are:

| Representation | Response Content-Type |
|---|---|
| MessagePack sessions 0.6 | `application/vnd.lita.stream;version=0.6;codec=msgpack` |
| Named JSON sessions 0.6 | `application/x-ndjson;profile=lita-0.6` |
| MessagePack AST 0.5; legacy codec default | `application/vnd.lita.stream;version=0.5;codec=msgpack` |
| MessagePack source 0.4; explicitly selected profile | `application/vnd.lita.stream;version=0.4;codec=msgpack` |
| CBOR 0.4; design profile, not implemented in the SDK | `application/vnd.lita.stream;version=0.4;codec=cbor` |
| JSON event stream; historical design profile, not implemented in the SDK | `application/x-ndjson;profile=lita-0.3` |

The binary media type is a provisional, unregistered project assignment. The body includes Lita framing, so it is not declared to be an ordinary MessagePack document. For an incoming binary body, Content-Type parameters must match the prefix; a contradictory declaration is rejected.

The older binary profile `version=0.3` with string keys is allowed only as an explicitly supported legacy option outside the SDK. It is not equivalent to numeric binary 0.4/0.5/0.6 and is not enabled automatically. A receiver neither guesses the profile from the first key's type nor switches after a decoding error. Retaining JSON profile `lita-0.3` does not retain the old binary representation as the default.

Selection considers q weights, media-range specificity, and `q=0` exclusions under HTTP [3]. A 0.6 session endpoint selects an explicitly supported 0.6 representation and cannot downgrade away its schema-negotiation/auth rules. A legacy AST 0.5 adapter may default to MessagePack 0.5 when Accept is absent; a source 0.4 adapter selects that profile explicitly. Equal nonzero preferences among compatible variants use server priority. The presence of `*/*` does not override a higher weight for a specific representation. A bare `Accept: application/x-ndjson` accepts a declared Lita JSON profile only where that binding exists; an incompatible profile does not match. A more specific exclusion remains effective despite a wildcard. The application's HTTP adapter parses headers; the SDK accepts an already selected profile and does not translate protocol versions during negotiation.

The response reports the actual Content-Type with version/codec or profile and `Vary: Accept` [4]. The representation is fixed before the body begins and does not change after start. An ordinary JSON response document is outside the streaming profile: `application/json` does not mean NDJSON. Current personalized streams use `Cache-Control: no-store`; GET does not introduce automatic result caching.

## 6. Rejections and Control

An unsupported input representation yields HTTP 415; the absence of an acceptable response representation yields 406 [5]. If rejection occurs before the response format is selected and an operation context is created, the body is empty. In particular, the server does not replace failed negotiation with an unexpected JSON body.

Before start, validation of the route, arguments, notation, access, and budgets may produce an unsuccessful HTTP status. Once format and context are known, the body contains reject in the selected representation with `seq = 0`; neither start nor complete follows. Query parsing or validation errors use 400; access failures use the appropriate 401/403. HTTP URI-length and body-size limits are enforced before operation acceptance.

After start, the HTTP status no longer describes the operation's outcome. Root errors are carried by error, stream errors by stream_end, and the overall result by complete. An interrupted connection retains the incomplete rule and does not create a false successful completion.

The legacy base HTTP binding uses `flow = "transport"`: bounded buffering, response backpressure, and cancellation when the channel ends. Individual stream-control commands require an agreed return channel; its HTTP endpoint is not defined here. Profile 0.6 also requires delivery of any invoked discovery/auth/connection events, input packets, and input closure within the associated logical session; completed header negotiation replaces only the connection events. An invalid token or security/protocol violation fails that session; a binding may encode `auth_error` for the peer after server-side validation fails, but must stop application dispatch. These HTTP constraints do not limit other bindings.

## 7. WebSocket

The proposed endpoint is `wss://<host>/lita`. Connection establishment selects one subprotocol through Sec-WebSocket-Protocol; browsers pass it as a WebSocket constructor argument [6, 7]. The names below are experimental Lita identifiers:

| Subprotocol | Both connection directions |
|---|---|
| `lita.v0.6.msgpack` | One session profile 0.6 event in a binary message; schema negotiation, optional discovery/auth calls, read/update operations |
| `lita.v0.6.json` | One named JSON 0.6 event object in a text message; the same session gate and lifecycle |
| `lita.v0.5.msgpack` | One AST profile 0.5 event in a binary message; legacy codec default |
| `lita.v0.4.msgpack` | One source profile 0.4 event with numeric keys; explicitly selected option |
| `lita.v0.4.cbor` | Design profile CBOR 0.4; not implemented in the SDK |
| `lita.v0.3.json` | One named JSON 0.3 event object in a text message; not implemented in the SDK |

The client offers supported options and the server selects one. Without an agreed subprotocol, the connection is not used for Lita. The choice holds for the entire connection; this binding uses the selected encoding in both directions. Accept from the ordinary HTTP API does not select the WebSocket message format.

Subprotocols `lita.v0.3.msgpack` and `lita.v0.3.cbor` may be supported separately for the older binary profile with string keys outside the SDK. They must be offered and selected explicitly; they are not fallbacks for later profiles. Profiles are not mixed within one connection. The SDK provides the codec and 0.6 session validation; the application implements the WebSocket handshake and message sending.

### One Message per Event

The payload of one application WebSocket message contains exactly one Lita event. WebSocket transport fragmentation is possible, but individual transport frames do not become Lita events [6]. The text/binary type must match the selected subprotocol.

The current JSON variant uses named dictionaries and typed values from [JSON_0_6.md](JSON_0_6.md). Historical `lita.v0.3.json` uses its separate tags from JSON_STREAM.md. The WebSocket message defines the boundary: no LF delimiter is required. Ordinary formatting spaces and newlines around members of one JSON object are allowed. Concatenating several objects or placing an array of events in one message is forbidden.

In `lita.v0.6.msgpack`, `lita.v0.5.msgpack`, and `lita.v0.4.msgpack`, the payload directly contains one numeric-key event under the selected profile. Value types and extensions follow the common rules in NUMERIC_WIRE.md; 0.6 adds its session event shapes under PROTOCOL_0_6.md. All binary maps have numeric keys. The LITA prefix and outer u32be length are not repeated: the subprotocol and WebSocket message already identify the version, codec, and boundary. This changes transport framing, not event bytes. Neither a second value nor trailing bytes are allowed after the decoded object.

The payload limit for one message is 1 MiB for a binary event and 8 MiB of UTF-8 for JSON, after fragment reassembly and removal of agreed transport transformations. Logical value budgets remain in force; an implementation bounds message accumulation before full reassembly.

### Operations on a Connection

In 0.6, the connection first selects a schema through `connect` / `connected` or the header-binding API, then completes any required authentication. A cached client skips discovery; a cold client retrieves the current or requested descriptor before selecting its hash. Once ready, the client sends query or update with a new requestId and seq=0; the server replies with start or reject for that operation. The AST need not repeat the selected hash. The session SDK routes interleaved operations by requestId and checks their lifecycle. JSONSession additionally retains names and aliases for its local projection/stream plans. For legacy `lita.v0.5.msgpack`, a query carries the numeric AST directly without discovery; source 0.4 and historical named JSON use the form from section 4. The legacy operation API requires application routing to separate trackers.

seq is counted separately in each direction of each operation. streamId is scoped to the operation; itemSeq is counted separately for each stream. In 0.6, request IDs are unique for the logical session, including completed/rejected operations, discovery calls, and its exclusive connection control ID; refreshing or exhausting the session budget requires a newly established logical session. The legacy binding scopes this lifetime to the connection. The 0.6 SDK limits active operations and lifetime IDs; the application also bounds queues.

complete ends only its operation, preserving the connection for other queries. Closing the connection before an operation's terminal outcome produces incomplete and best-effort cancellation of its work; normal WebSocket closure does not replace complete.

SDK lifecycle validation tracks outcomes, credit, and cancellation, but neither closes WebSocket nor interrupts resolver tasks. The application delivers commands, cancels computations, and emits the corresponding terminal events.

The client direction allows cancel and, when flow=credit is explicitly agreed, credit. In 0.6 it also carries update input/input_end. Input uses transport backpressure; credit controls only server output streams, and ACK/NACK need no output credit. The legacy JSON example uses flow=transport; WebSocket availability does not by itself enable credit. Send and computation queues are bounded; a connection does not promise unlimited buffering for a slow client.

An invalid query with a validated context is refused through reject. Corrupted JSON/codec data, an incorrect WebSocket message type, or an ambiguous requestId violates the binding and terminates the connection; unfinished operations do not receive a false success.

A historical named JSON 0.3 example with different root delays and a nested stream is in [WEBSOCKET_EXAMPLE.md](WEBSOCKET_EXAMPLE.md). Current [session examples](../examples/session/README.md) include actual named JSON 0.6 streams and corresponding MessagePack captures; the old JSON example is not a 0.6 session.

## HTTP and WebSocket Sources

1. [RFC 9110, §9.3.1 GET](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.3.1).
2. [RFC 9110, §8.3 Content-Type](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.3).
3. [RFC 9110, §12.5.1 Accept](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.1).
4. [RFC 9110, §12.5.5 Vary](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.5).
5. [RFC 9110, §15.5 Client Error](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5).
6. [RFC 6455, WebSocket: handshake and messages](https://www.rfc-editor.org/rfc/rfc6455.html).
7. [WHATWG WebSockets: browser interface and subprotocol selection](https://websockets.spec.whatwg.org/#the-websocket-interface).

The specific Lita routes, media types, subprotocols, normalization rules, and event-to-message mapping are Lita design decisions.
