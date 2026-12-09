# Architecture description — draft-0.1

**Date:** 2026-12-04. **Status:** proposal for discussion and a future prototype.

This document describes a possible way to satisfy the [requirements](REQUIREMENTS.md). Message field names, events, transport, and MVP scope are not yet a public API.

> Historical version 0.1. The update dated 2026-12-08 is in [BINARY_STREAMS.md](BINARY_STREAMS.md), and the exact contract is in [WIRE_FORMAT.md](WIRE_FORMAT.md), draft-0.3; they take precedence for encoding and lifecycle. The primary wire format is now binary. `result` resolves a root with references to `Stream<T>`; `complete` waits for all roots and streams. Whole-operation cancellation has status `cancelled`; `reject` before `start` is terminal without `complete`. NDJSON and atomic branches below remain as the original example. The Lita executor is not implemented; only [codec measurements and a delivery harness](BENCHMARKS.md) have been completed.

## 1. Core concepts

| Concept | Meaning |
| --- | --- |
| Schema | Description of available fields, arguments, relationships, types, and filtering capabilities |
| Selection | Selection of a field or resource with arguments and, if needed, nested selections |
| Branch | Root selection with a unique result name; the unit of independent delivery in the proposed MVP |
| Resolver | Server-side function that obtains data for a field or resource |
| Filter dialect | Registered expression notation with its own version and verifiable semantics |
| Predicate | Validated predicate evaluated over an authorized data row and parameters |
| Request stream | Finite stream of results for one query |

Delivering one query in parts does not imply a subscription to future data changes.

## 2. Library components

| Component | Responsibility |
| --- | --- |
| Schema / registry | Fields, types, arguments, resolvers, allowed dialects, and access policies |
| Validator | Structural query validation, parameter binding, filter checking, and limit assessment |
| Planner | Identifying dependencies, required fields, and source capabilities |
| Executor | Scheduling ready work with bounded concurrency and whole-operation cancellation |
| Filter adapter | Expression parsing and validation, evaluation, and optional translation of part of the condition for a source |
| Source adapter | Data retrieval, sorting, pagination, and supported cancellation |
| Response multiplexer | Shared event queue with a bounded buffer; sending ready results |
| Client decoder | Stream parsing, results by branch ID, and separate pending, success, and error states |

The library core must be independent of HTTP and any particular database. HTTP POST with a streaming NDJSON response is proposed as the first transport. This allows a finite stream for one query to be checked first; SSE and WebSocket can be considered separately.

## 3. Selection description

A JSON envelope with `protocol`, `requestId`, and a nonempty `select` array is proposed. A textual notation or builder API can later be added over the same model.

A `select` node may contain:

| Field | Meaning |
| --- | --- |
| `field` | Field name in the server schema |
| `as` | Result name; defaults to `field` if absent |
| `args` | Resolver arguments validated against the schema |
| `filter` | Selection condition for collection items |
| `orderBy` | List of sorting keys and directions |
| `first` | Maximum number of items after the complete filter |
| `select` | Selection of nested fields |

Result names are unique among siblings. Root selection names become `branchId` values within the query. Names matching `[A-Za-z_][A-Za-z0-9_]*` are proposed for the prototype. Duplicates are not merged implicitly: the query is rejected.

In the first version, `filter`, `orderBy`, and `first` apply only to collections. A filter placed on a nested collection restricts that collection; it does not by itself remove the parent object. Selecting parents based on the existence of matching child records requires a separate operator and is not added implicitly.

Complete example: [examples/request.json](examples/request.json). Its schema is illustrative: `user`, `offers`, and `marketStats` are independent data sources. All values are fictional.

## 4. Pluggable filters

### 4.1. Expression envelope

In the proposed notation, a filter contains `dialect`, `version`, `source`, and `params`.

- `dialect` and `version` select an adapter registered in advance by the server.
- `source` contains a string or structured object in that adapter's notation.
- Each `params` entry contains a declared `type` and serialized `value`.
- The adapter validates parameters against the schema; evaluation exposes already decoded values to the expression.

The example uses a hypothetical `example-infix/0`: `row.price >= params.minPrice && row.currency == params.currency`. This illustrates the desired interface. No parser for this language exists yet.

Arbitrary notation means languages can be added through adapters. The server advertises supported dialect/version pairs in its capability description. An unknown language or version produces an error before resolvers start.

### 4.2. Adapter contract

Each adapter must be able to:

1. Parse an expression and report a clear error position.
2. Validate names, types, and allowed operations in a given environment.
3. Declare required fields and available cost-estimation metrics.
4. Produce a side-effect-free executable predicate and evaluate it within a budget.
5. Where optimization is available, propose a translation of the condition for a particular source and explicitly identify the residual condition that must be evaluated on the server.

A shared predicate contract matters more than a shared AST. A small intermediate representation can be used for a common subset of operations. Not every possible language must be fully expressible through one minimal set of nodes.

Equivalence between two dialects is checked for an explicitly declared common subset. Differences in their own operators must be documented, including `null`, missing values, strings, and numeric boundaries.

### 4.3. Execution semantics

The following logical order is fixed for a collection:

1. Identify data accessible to the current user and tenant.
2. Evaluate the complete user predicate.
3. Order the matching records.
4. Apply pagination and the count limit.
5. Return only the selected fields.

The physical plan may combine stages if it preserves the result and access constraints. A field needed for an authorized filter or sort can be loaded internally without being included in the response. Permission to select a field and permission to filter by it are checked separately.

If the database executed only part of the filter, the server must evaluate the residual condition **before the final `first`**. It continues reading candidates until the requested count is reached, the source is exhausted, or the budget is exhausted. An exhausted budget produces an explicit error, not a successful shortened page.

Pushing a filter into the database is an optimization. Translation is allowed only if numeric, `null`, string, and error semantics are preserved. SQL and other source queries are built with bound parameters. Expression text is not inserted as executable host code.

### 4.4. Types and resources

An exact table of types and operators must be chosen and documented before implementation. The demonstration uses small integer values for `Int`. Large integer and decimal formats require separate codecs; the precision of monetary amounts and on-chain values must be preserved.

Filters need budgets for source size, expression depth, compilation, records read, and evaluation. Extensible functions must honor the same budget. Time limits are required both during expression processing and while working with data.

## 5. Executing independent branches

```mermaid
flowchart TD
  Q["Query"] --> V["Validation and plan"]
  V --> S["Scheduler"]
  S --> A["Profile"]
  S --> B["Offers and filter"]
  S --> C["Statistics"]
  A --> M["Ready event queue"]
  B --> M
  C --> M
  M --> U["Client"]
```

The scheduler does not wait for all resolvers to finish before sending the first result. A completed branch immediately becomes eligible for sending. Maximum concurrency is limited by server configuration.

The guarantee concerns independent computations and the absence of a global barrier. Real dependencies, queuing when concurrency is exhausted, global sorting, and a busy channel can increase latency.

In the first version, one root branch's arguments cannot reference another root's result. A nested relationship depends on its parent, and its latency belongs to the same atomic branch. Dependencies can later be expressed as a separate execution graph.

Batching and deduplication of source requests are allowed if they do not introduce a wait for an unrelated slow branch. Batching needs a bounded accumulation interval, not a barrier waiting for the entire query to finish.

## 6. Proposed MVP event stream

All events are JSON objects, one per line of UTF-8 NDJSON. Each object contains `protocol`, `requestId`, `seq`, and `type`. The `seq` counter starts at zero and increments by one for every event within this stream.

| `type` | Required contents | Meaning |
| --- | --- | --- |
| `start` | `branches` with `branchId` and `path` | The query is validated; the complete list of expected branches is declared |
| `result` | `branchId`, `path`, `data` | Complete successful result of one branch; the branch is terminal |
| `error` | `branchId`, `path`, `error` | Terminal error of one branch |
| `complete` | `status`, `summary` | Query completion after all terminal outcomes |

`start` may include `schemaVersion` and `consistency` metadata. In the example, `consistency: source-defined` means each branch uses its source's guarantees. A shared snapshot across multiple sources is not promised.

`path` identifies the location in the result using response names, including aliases. In the MVP, it is an array containing one root name, such as `["offers"]`. A path array leaves room for explicit addressing of nested parts in a later version.

### Invariants

1. The first event of an accepted query is exactly one `start`.
2. Each declared branch receives exactly one terminal outcome: `result` or `error`, provided the connection and server permit the stream to finish.
3. Events for independent branches may arrive in any order. Declaration order is not delivery order.
4. No new data arrives for a branch after its outcome. Successful results are not revoked because a neighboring branch failed.
5. Exactly one `complete` follows all outcomes; no events follow it.
6. `complete.status` is `success` if every branch succeeded, `partial` if both successes and errors occurred, and `failed` if no branch succeeded.
7. `summary.succeeded + summary.failed` equals the number of declared branches, and counters match their outcomes.
8. Closing the connection without `complete` means the query is incomplete. Even after receiving every expected `result`, the client does not declare protocol success without completion confirmation.

The event counter helps detect stream violations but does not provide resumption after disconnect. Running again creates a new query with a new `requestId`.

### Client state

`start` creates branches in the `pending` state. `result` changes a branch to `success` and stores its data. `error` changes it to `error` and stores the machine-readable code. `complete` closes the query. A disconnect marks the entire query as `incomplete` while retaining known outcomes.

`null` is a valid successful value according to the schema; `[]` is a successful empty collection. Neither represents waiting or an error. A branch error does not automatically propagate `null` to neighboring roots.

## 7. Errors, cancellation, and HTTP

Before the stream starts, errors in format, types, unknown dialect, structure, or statically known permissions reject the whole query. The proposed HTTP profile returns a JSON error with a non-success status: `400` for query validation, `401/403` for access, `413` for size, and `429` for rate limits.

After `start`, the HTTP status code no longer represents the execution outcome. Resolver errors, unavailable records, runtime access checks, deadlines, and branch-specific limits are conveyed through `error`.

An error object contains a stable `code`, a safe `message`, and, if needed, `retryable`. A separate `detailPath` is allowed for an exact location within the branch. `retryable` indicates that a new query may be attempted; it does not mean automatic retry.

Provisional codes: `INVALID_REQUEST`, `UNSUPPORTED_FILTER_DIALECT`, `FILTER_TYPE_ERROR`, `FORBIDDEN`, `RESOLVER_ERROR`, `DEADLINE_EXCEEDED`, `RESOURCE_LIMIT`, `CANCELLED`. A stable catalog must be agreed before coding.

On a whole-query deadline or cancellation, the server stops new work and sends corresponding errors for the remaining branches, **if the channel remains writable**. The final `complete` may additionally specify `reason: deadline` or `reason: cancelled`; `status` is still determined by branch outcomes.

When the connection closes, the server propagates cancellation to resolvers and sources where possible. Sending final events to an already closed connection is not guaranteed. If a source does not support interruption, the library stops consuming its result and releases its own resources; physically stopping external work depends on the adapter.

Process or network failures may interrupt the stream. The protocol does not promise delivery of `complete` if the server fails; the absence of that event is how incompleteness is detected.

## 8. Buffers, transport, and consistency

NDJSON defines message boundaries at the application level. A TCP packet, HTTP chunk, or read-call boundary may split one line or combine several. The client must parse that stream correctly.

The server sends events without waiting for other branches and uses bounded buffers. Integration checks that the HTTP server, compression, and intermediary proxy do not accumulate the entire response before delivery. Configuration parameters for particular servers will be part of the implementation.

An atomic branch needs a serialized-result size limit. The server checks it before including the `result` line in the stream; exceeding it produces `RESOURCE_LIMIT`. A large permitted line still occupies the shared channel. Large collections will need delivery in bounded chunks.

Backpressure pauses extraction of new data and the start of optional work. Event queue size, the number of branches being materialized simultaneously, and the volume read from sources are bounded. An unbounded queue between “fast” computation and a slow client is unacceptable.

The first version has no shared snapshot across sources. Repeating the same query may see new data. Within a collection, the adapter must declare its read guarantees; otherwise, the client must not treat a paginated traversal as an immutable snapshot.

## 9. Evolution: finer-grained parts

These are target capabilities whose formats require separate agreement:

| Capability | What must be defined |
| --- | --- |
| Collection items as they become ready | Stable indexes/keys, ordering, chunks, list end, and partial result on error |
| Independent nested fields | State of unfilled fields, addressing, and subtree completion boundaries |
| List with specified sorting | Preserving logical order independently of readiness order; permitted waiting for earlier items |
| Resumption | Execution identity, event retention period, duplicates, and delivery acknowledgment |

Patches must not change values already delivered merely because of readiness order. If correction, revocation, or recomputation is needed, it must be a separate, explicitly defined event type.

## 10. Design verification before implementation

The main check does not require a real database: ten independent resolvers are controlled by separate barriers. Release nine, observe nine results at the client, then release the tenth and receive completion.

Additional checks cover a single-branch error, `null`, an empty collection, an interrupted stream, and identical filter results under different valid execution plans. The complete list is in [REQUIREMENTS.md](REQUIREMENTS.md).
