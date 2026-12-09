# Binary protocol and Stream<T>

**Semantic description version:** draft-0.2, refined for draft-0.3. **Date:** 2026-12-08. **Status:** historical design proposal; the Lita executor is not implemented.

> Exact bytes, types, numeric codes, and final-status rules for this historical draft are defined by [WIRE_FORMAT.md](WIRE_FORMAT.md), draft-0.3, which takes precedence. Codec measurements were completed: [BENCHMARKS.md](BENCHMARKS.md). The subsequently implemented SDK contract is documented separately in [libs/SDK_CONTRACT.md](libs/SDK_CONTRACT.md).

## 1. User direction and decision boundaries

The user proposed a binary protocol and a stream as a standalone data type.
Further requirements: a fast schemaless codec, with decoding on both the server and in the browser.
This defines the direction of work. The specific codec, frames, events, and rules below have **DRAFT** status in this historical proposal.
Speed remains a measurement goal; no candidate is declared the fastest here.

Binary encoding and `Stream<T>` solve different problems: message representation and data lifecycle.
The API retains a schema of resources, types, filters, and permissions.
Schemaless means there is no mandatory `.proto` file or codec generation for each payload shape.
Participants still agree on a protocol version and a common profile of special values.

## 2. Proposed codec

**MessagePack is recommended for the prototype:** events and dynamic payloads are represented using ordinary maps/arrays and codec values [1].
After measurement, the initial JS candidate was `msgpackr` in ordinary map mode. This is a design choice based on a limited corpus; no universal CPU advantage over JSON was found. Compatibility across the complete special-type profile remained to be implemented at this stage.

| Candidate | Reason to consider it | What to check for Lita |
|---|---|---|
| MessagePack | Dynamic structures, binary values, and an extension-type mechanism [1] | Common type profile, browser decoder, and actual payloads |
| CBOR | Standard bignum and decimal-fraction tags in RFC 8949 [2] | Support for the selected tags in both SDKs and processing cost |
| FlexBuffers | A standalone schemaless format with data access without fully materializing an object [3] | Suitability for small frames and browser integration |

If standard bigint/decimal representation matters more than a custom extension profile, CBOR is the main alternative candidate.
MessagePack limits built-in integers to the range from `-2^63` through `2^64-1`; larger numbers require an additional agreement [1].
`msgpackr` is a possible implementation, not the definition of Lita’s portable profile.
Its records/shared structures are excluded from the standard profile: they impose additional agreements on representation and decoder state [4].
Including them requires negotiation, an extension specification, and compatible implementations in the target languages.
The initial profile uses ordinary maps and only explicitly specified Lita extensions.

A candidate for the general JS client is `@msgpack/msgpack`: it supports browsers and Node.js, `Uint8Array`, custom extensions, and sequential message decoding [5].
`msgpackr` also runs in browsers [4]; it should be compared with the first candidate using the same portable profile.
For CBOR, the browser candidate is `cbor-x` [6]; additional record extensions likewise require an agreed profile.

## 3. Server, browser, and value precision

In the browser, codec input is binary bytes represented as `Uint8Array`; JSON and base64 are not required.
The server and browser must interpret profile types, extensions, and errors identically.
In draft-0.3, an ordinary integer retains its mathematical value; explicitly declared API types `I64/U64` receive separate extensions/tags and an exact BigInt payload. Native integer width alone cannot preserve the distinction between these API types across all codecs.
The explicit type wrapper is retained even for a small value declared as `I64/U64`.
An intermediate conversion through `Number` is prohibited for values outside the safe integer range.
A larger `BigInt` receives a separate exact extension codec or an agreed CBOR representation.
For decimal, the proposed value is `coefficient × 10^exponent`: an exact integer coefficient and an integer exponent.
In JavaScript, this is a distinct type/object with a `BigInt` coefficient, rather than an implicit conversion to `Number`.
Extension formats and ranges were proposed in wire draft-0.3; their SDK implementations and checks did not yet exist at that stage.

Measurements must separately cover encoding and decoding on the server and in the browser.
Node.js native acceleration and its results do not establish equal performance in the browser SDK.
[BENCHMARKS.md](BENCHMARKS.md) measures synthetic structures and byte sizes and checks early delivery. Actual user payloads, memory use, and full-runtime latency were not yet measured.

## 4. Framing

Prototype proposal: `length prefix + MessagePack event`, one complete event object per frame.
Frame size is checked before allocating the corresponding buffer; decoding depth and complexity are also bounded.
The decoder must accept one frame split across several reads and several frames in one read.
Wire draft-0.3 specifies an eight-byte body prefix, a `u32be` length, a 1 MiB frame limit, and numeric op codes.
The version and codec profile must be known before decoding events that depend on them.
When a length prefix is present, the frame decoder runs first, followed by the MessagePack decoder for one event; the prefix is not part of MessagePack.

A MessagePack array contains its element count [1]; an entire unfinished `Stream<T>` is not encoded as one such array.
A stream is transmitted as a sequence of independent events; an ordinary finite array remains an ordinary value.
A large item requires a size limit; `Stream<Bytes>` can deliver a large binary object in chunks.
A truncated frame or a missing `complete` after an accepted `start` means an incomplete request. A complete `reject` before `start` is a separate terminal rejection that does not require `complete`.

## 5. The Stream<T> type and declarations

`Stream<T>` is allowed at a root, in an object field, and inside an item of another stream.
The first value contains a typed `streamRef`; items are transmitted later using its `streamId`.
Wire draft-0.3 assigns MessagePack application extension `1` with a six-byte body; this is a local assignment within the draft [1]. A separate experimental tag is proposed for CBOR.
An ordinary user object with similar keys must not be interpreted as a reference.
On the SDK side, the proposed reference becomes a stream-consumption object, such as `AsyncIterable<T>` in JavaScript.

A reference implicitly opens a stream; this model requires no separate `stream_open` event.
Its declaration is delivered before any event for that stream.
Identifiers are unique within a request and are never reused; the first version assumes one owner per reference.
Shared references and multiple consumers of one stream require a separate contract.
Ordinary fields do not automatically become lazy: declared `Stream<T>` values provide early access to parts.

## 6. Draft-0.2 events

All events belong to a `requestId`; in draft-0.3, `seq` defines consecutive order independently in each direction of an operation.
The table describes the core semantics. The complete set, including `query`, `reject`, `credit`, and `cancel`, together with codes and layout, is defined in the wire contract.

| Event | Purpose |
|---|---|
| `start` | Announces the request, root selections, and negotiated profile. |
| `result` | Resolves a root value exactly once; it may contain `streamRef`. |
| `error` | Terminal failure to resolve a root value. |
| `stream_item` | Carries `streamId`, `itemSeq`, and an item; the item may declare new streams. |
| `stream_end` | The single terminal outcome of a stream, with status `success`, `error`, or `cancelled`. |
| `complete` | Confirms completion of root computations and every declared stream. |

`result` now means “the root value has been obtained,” not “the entire subtree is complete.”
This changes draft-0.1 semantics and requires explicit version selection.
A root value is not overwritten after `result`; streams declared within it have independent lifetimes.

## 7. Lifecycle and dynamic descendants

An accepted root has exactly one `result/error` outcome while delivery remains healthy.
After `stream_end`, that stream has no new items or repeated terminal outcome.
Successful completion of a parent stream stops its item production but does not close streams inside objects already delivered.
For example, `posts` item number 42 may declare `comments` with a new ID: that ID addresses a specific field instance.
The static path `posts.comments` does not distinguish such instances and does not replace `streamId`.

`complete` arrives only after every root outcome and completion of all dynamically declared streams.
Every published descendant remains in the registry until its own `stream_end`.
The proposed summary is split: `summary.roots` for `result/error`, and `summary.streams` for declared and completed streams.
Stream outcomes `success/error/cancelled` are counted separately; no active streams remain at `complete`.
An overall result cannot be considered successful solely from the number of root `result` events if a descendant ended with an error.
Wire draft-0.3 defines aggregation into `success/partial/failed/cancelled` and a separate `finished/deadline/cancelled` reason; a late descendant error rules out overall success.
If the process or connection fails, terminal events are not guaranteed; previously received data is retained.

## 8. Finiteness, ordering, null, and errors

The schema/capabilities declare `finite` or `open` mode: a finite stream or a stream with no promised end.
An `open` stream may end on its own; the client must not rely on that to complete the request.
`itemSeq` defines ordering within a stream; event order across different streams is independent.
An explicit policy is required: logical source/sort order or readiness order.
Sorting may require waiting for an earlier item; with readiness-order delivery, the original position is transmitted separately when needed.

`Stream<T>? = null` means no stream; `Stream<T?>` allows a `null` item.
A reference followed immediately by `stream_end(success)` means an empty stream; absence of an end does not mean emptiness.
A production error terminates through `stream_end(error)` and does not retract previously delivered items.
Continued processing of errors as data requires an explicit type such as `Stream<Result<T,E>>`.

A stream filter is applied to each candidate on the server before emitting `stream_item`; nonmatching items are not sent.
In the initial version, a predicate uses available ordinary item fields and parameters. Waiting for an entire nested `Stream` within a predicate requires a separate bounded operator.
Global sorting/aggregation of an unbounded `open` stream is not promised; a window or a finite selection limit is required.

## 9. Backpressure, cancellation, and transport

Initial transport option: streaming fetch with a binary response body and request-wide cancellation.
Separate `credit(streamId, …)` and `cancel(streamId)` commands require a reverse control channel.
Options include binary WebSocket or a separate control API associated with the request.
A plain HTTP response stream does not itself define such a channel.

Credit bounds bytes or item count together with an item-size limit.
Queues, open-stream counts, and simultaneously materialized values are bounded.
`stream_end` and control messages must not depend on ordinary data credit.
An unconsumed stream must be cancelled; the SDK should release such resources when its consumer closes.
Proposal: `cancel` cancels a stream and its unfinished descendants; ordinary `stream_end(success)` does not.
Items already in flight may still arrive after cancellation is sent; acknowledgment is the terminal `stream_end`.
Connection loss cancels remaining work on a best-effort basis without promising delivery of completion.

## 10. Acceptance criteria for the future prototype

| ID | Check | Expected result |
|---|---|---|
| BS-01 | Server ↔ browser roundtrip: `uint64` beyond the safe Number range, `null`, bytes, `streamRef`. | Exact types and values; the common profile works without records/shared structures. |
| BS-02 | Frames are split across arbitrary reads or combined; an excessive size is declared. | Correct decoding; the limit is checked before a large memory allocation. |
| BS-03 | Nine streams produce items while the tenth is held by a controlled barrier. | The client sees ready items before the tenth is released; there is no shared delivery barrier. |
| BS-04 | An item declares a nested stream; the parent finishes before its descendant. | The descendant is addressed unambiguously; `complete` waits for it to finish. |
| BS-05 | Absent nullable stream, null item, empty stream, and an error after several items. | Distinct states; data preceding the error is retained; exactly one terminal outcome. |
| BS-06 | Credit/buffer is exhausted, then a stream is cancelled; separately, the connection is interrupted. | Bounded resources; terminal messages are not blocked by data credit; interruption is marked incomplete. |
| BS-07 | Streams finish with success, error, and cancellation in different orders. | Root/stream summaries match events; overall completion follows every terminal outcome. |

## 11. Primary sources

1. [MessagePack specification](https://github.com/msgpack/msgpack/blob/master/spec.md) — types, integer limits, arrays, and extensions.
2. [RFC 8949: CBOR](https://www.rfc-editor.org/rfc/rfc8949.html) — standard bignum and decimal-fraction tags.
3. [FlexBuffers](https://flatbuffers.dev/flexbuffers/) — schemaless format and buffer-access model.
4. [msgpackr](https://github.com/kriszyp/msgpackr) — records, shared structures, and compatibility mode.
5. [MessagePack for JavaScript](https://github.com/msgpack/msgpack-javascript) — browser/Node.js, binary buffers, extensions, and streaming decode.
6. [cbor-x](https://github.com/kriszyp/cbor-x) — a CBOR implementation with a browser build.
