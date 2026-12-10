# Lita — requirements

Status: **requirements and design history**, updated 2026-12-10. SDK 0.2 implements the protocol core, descriptor binding, authorization, and update sessions for profile 0.6. The textual parser, Lita executor, filter adapters, generator, and network bindings are not implemented. Sections 1–8 preserve the original draft; current requirements appear in section 12. Implementation evidence and the remaining executor acceptance work are separated in section 10.

> Sections 1–8 record the original draft-0.1. The stream requirements in section 9 and the common [numeric wire contract](NUMERIC_WIRE.md) take precedence: a binary schemaless codec, browser and server support, and the `Stream<T>` type. `result` resolves a root; `complete` also accounts for all declared streams. Whole-operation cancellation has status `cancelled`; a full `reject` before `start` is terminal without `complete`.

> **Addition 2026-12-09:** the requirement for no key names and [NUMERIC_WIRE.md](NUMERIC_WIRE.md), binary draft-0.4, replace the previous string-key binary representation. Section 11 takes precedence where rules differ. Named JSON remains a separate profile.

> **Addition 2026-12-10:** [PROTOCOL_0_6.md](PROTOCOL_0_6.md), [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md), and section 12 take precedence for schema selection, the built-in discovery method, optional authorization, role permissions, updates, and unions. Discovery must be supported, but invoking it in every session is optional. Earlier read-only MVP proposals and one-operation channel assumptions do not restrict 0.6 sessions. Legacy profiles 0.4/0.5 retain their existing contract.

## 1. Confirmed core

| ID | User requirement |
|---|---|
| U-01 | The client describes the data structure it wants to receive. |
| U-02 | The client specifies a filter executed on the server; filter syntax must support extension. |
| U-03 | Ready response parts are available without waiting for the slowest independent entity. |

The remaining requirements below are proposed **DRAFT** clarifications.
The word “must” defines verifiable behavior of the proposed version; it does not assert agreement with the user.
At that original draft stage, the name, implementation language, transport, and specific filter languages remained open. The later selected SDK languages are Go, JavaScript/TypeScript, and Python; the core is transport-independent.

## 2. Terms and proposed MVP scope

| Term | Meaning in this draft |
|---|---|
| Operation | One client query with multiple root selections. |
| Branch | Root selection with a unique alias; the proposed P0 delivery unit. |
| Projection | Requested result fields and nested relationships. |
| Predicate | Data selection condition, independent of the syntax used to express it. |
| Dialect | Server-registered filter syntax with an identifier and version. |
| Terminal outcome | The single `result` or `error` event for an accepted branch. |
| Healthy stream | A connection over which the server can still send events and the client can receive them. |

**P0 proposal:** branches are independent; each is delivered atomically with its nested structure.
A slow nested field may delay its own branch; ready sibling branches do not wait for it.
**P1 target:** deliver nested fields and collection items as separate parts.
Neither scope is an already agreed limitation on the user's intent.

“10 entities” may mean 10 root branches or 10 rows of one collection.
P0 in this document guarantees independent delivery for the first case.
Streaming rows of one collection requires separate ordering, partial-result, and completion semantics.

## 3. Data structure description

### R-01. Explicit projection — P0, DRAFT

The client must be able to select fields and nested relationships of available resources.
The server returns the requested projection and protocol control fields; unrequested data fields are not exposed.
Fields needed only for a predicate may be read by the server without inclusion in the response.

### R-02. Branch identification — P0, DRAFT

Each root selection must have a unique alias within the operation.
The list of accepted identifiers is sent before the first branch outcome.
Duplicate aliases and an empty set of selections are rejected during validation.

### R-03. Schema and validation — P0, DRAFT

Before execution, the server must check resource, field, and argument availability and statically verifiable permissions.
Unknown fields and invalid parameter types must not be silently skipped or coerced to another type.
How the schema is declared, versioned, and obtained by the client remains to be chosen.

### R-04. Reads and dependencies — P0, DRAFT

A P0 operation is intended for reads; mutations are outside the proposed MVP.
Passing one root branch's result as another root's arguments is unsupported in P0.
Nested relationships may have internal dependencies; the scheduler accounts for them within the branch.
A shared source or internal resource does not turn independent branches into a global completion barrier.

## 4. Server-side filters

### R-05. Extensible syntax — P0, DRAFT

A filter is described by a dialect identifier, version, `source` expression, and separate typed parameters.
Arbitrary syntax means that a server-side adapter can be plugged in.
It does not mean automatic recognition of an unknown grammar or client upload of executable code.
An unknown dialect or version must produce an explicit error before the result stream begins.

### R-06. Shared semantics — P0, DRAFT

The adapter must convert an expression into a verifiable typed representation or an equivalent controlled plan.
Different syntaxes must produce the same results for their shared supported semantics.
The set of operators and permitted functions is declared explicitly; unknown constructs are not ignored.
Rules for `null`, missing values, comparisons, and type conversions must be agreed before the prototype.
Neither SQL-like three-valued logic nor another specific model is selected here.

### R-07. Purity and boundedness — P0, DRAFT

The predicate must be pure with respect to operation data: no side effects or arbitrary I/O.
Compilation and evaluation are bounded by time, memory, expression-size, and expression-complexity budgets.
Parameters are sent separately from the text and are not inserted into source commands by string concatenation.
Dialect support does not imply execution of host code, arbitrary database commands, or client modules.

### R-08. Application order — P0, DRAFT

Logical order: rows accessible to the user → complete predicate → sorting → pagination/limit → projection.
User conditions cannot override authorization constraints.
The server obtains authorized predicate dependencies before projection.
Applying a residual filter after `limit` rows have already been selected is not equivalent execution.

### R-09. Pushdown to a source — P0, DRAFT

Pushing a filter into a database or another source is an optimization allowed only when semantics are preserved.
The server interpreter and pushed-down filter must agree over the shared supported domain.
If only part of the condition is pushed down, the residual executes before sorting and limiting the result.
Pushdown support is not promised for every language; a plan that cannot run within budget ends with an explicit error.

### R-10. Access and precision — P0, DRAFT

Permission to select a field and permission to filter by it must be checked against server policy.
Forbidding projection must not accidentally expose private values through a predicate.
Numeric values, including large integers and decimals, must not lose precision during transmission or comparison.
The concrete representation of these types and the MVP type list remain design decisions.

## 5. Execution and delivery

### R-11. Independent readiness — P0, DRAFT

A ready branch outcome must be sent without waiting for other independent branches.
The implementation must not have a global `await-all` before delivering results.
Concurrency is bounded by server resources; no global barrier does not mean unlimited concurrency.
The guarantee concerns scheduling and delivery, not the absence of network or shared-source delays.

### R-12. Event format — P0, DRAFT

Proposed event names: `start`, `result`, `error`, `complete`.
`start` declares the operation and expected branch identifiers; other events unambiguously belong to the operation.
`result` and `error` contain a branch identifier and are its terminal outcomes.
All events have a monotonically increasing `seq` global to the stream.
`seq` defines the observed order but does not by itself promise replay or resumption.

### R-13. Lifecycle — P0, DRAFT

With a healthy stream, each accepted branch must receive exactly one outcome: `result` or `error`.
No new data for that branch is sent after the outcome; a successful result already delivered is not revoked.
Independent branches need not finish in the order they were listed in the query.
Exactly one `complete` follows all outcomes; no operation events are sent after it.

### R-14. Completion and incompleteness — P0, DRAFT

`complete` distinguishes complete success, partial success, and the absence of successful branches.
Proposed statuses: `success`, `partial`, `failed`; a reason such as `deadline` may further qualify the outcome.
Closing the connection without `complete` means the operation is incomplete, even if some results were received.
An empty collection and a successful `null` value are distinct from a branch still pending.
Delivery of terminal events is not guaranteed after a disconnect.

### R-15. Consistency — P0, DRAFT

Ready results from different sources are not declared to be a single transactional snapshot by default.
Snapshot and stable-pagination guarantees are described for the source or mode that supports them.
Cursor pagination needs a total stable order and defined behavior when data changes.
Streaming delivery does not eliminate waiting required by a source to compute sorting or aggregation.

## 6. Errors, cancellation, and resources

### R-16. Error scope — P0, DRAFT

Syntax and global validation errors reject the entire operation before the result stream starts.
Execution errors and row-access errors arising during reads terminate the corresponding branch.
Accessible rows are determined by source policy; permitted exclusion of rows is not necessarily an error.
An error in one branch does not interrupt independent branches or cancel their results.
Neither `null` nor errors propagate across independent root boundaries.

### R-17. Cancellation and deadlines — P0, DRAFT

An operation must support an overall deadline and a cancellation signal.
The overall deadline includes scheduling wait time; concrete limits are configured.
Cancellation, deadline expiry, and disconnect must stop unnecessary work and propagate to sources on a best-effort basis.
With a healthy stream, unfinished branches may receive cancellation or deadline errors, followed by the overall outcome.
Support for cancelling one branch and the exact client cancellation mechanism require a separate decision.

### R-18. Limits and backpressure — P0, DRAFT

Limits must be defined for concurrency, projection depth, request size, result size, and the send queue.
A slow client must not cause unbounded accumulation of results in memory.
The server must pause data production or explicitly terminate work when a budget is exhausted.
The shared channel has finite bandwidth; a fair-send strategy and frame size remain to be chosen.
Success, error, and cancellation must release resources owned by the operation.

## 7. Acceptance criteria for the proposed P0

This specifies future checks; satisfaction of these criteria is not yet claimed.

| ID | Scenario | Expected result |
|---|---|---|
| AC-01 | Fields and a nested relationship are requested; the filter uses an additional authorized field. | Selection is correct; the additional field is not exposed in response data. |
| AC-02 | Unknown field, invalid type, duplicate alias, or empty selection. | The entire operation is rejected before `start`; branches do not execute. |
| AC-03 | Unknown dialect/version or invalid expression. | Explicit validation error; no attempt to infer the language or skip the condition. |
| AC-04 | Equivalent predicates are written in two test dialects. | Identical results within shared semantics, including agreed type and `null` rules. |
| AC-05 | The same filter executes in the source and in the server interpreter. | Results match; numeric boundaries, `null`, and invalid conversions are checked. |
| AC-06 | Matching records remain beyond the first `limit` input rows after filtering. | The limit is applied after the complete condition; available matching rows are not lost. |
| AC-07 | The filter references a private field or attempts to expand access. | The query neither exposes private data nor bypasses policy. |
| AC-08 | 10 independent resolvers start with a sufficient concurrency limit; 9 are released and the tenth is held by a controlled barrier. | The client receives all 9 outcomes before the tenth is released; the test does not use timed `sleep` calls. |
| AC-09 | One branch ends with an execution or read error; the rest succeed. | The others reach `result`; the failed branch has one `error`; the overall outcome is `partial`. |
| AC-10 | A complete stream is observed with branches finishing in different orders. | `start` is first, `seq` increases, each branch has exactly one outcome, and `complete` is last. |
| AC-11 | There are a successful `null`, an empty collection, and a pending branch. | The client distinguishes all three states; sibling results are retained. |
| AC-12 | The connection is interrupted after some results but before `complete`. | The client marks incompleteness; the server starts best-effort cancellation of remaining work. |
| AC-13 | Cancellation or the overall deadline triggers during execution. | No unnecessary new work starts; cancellation is sent to sources; delivered results do not change. |
| AC-14 | The client reads slowly; outcomes exceed the allowed queue volume. | Memory remains within budget; backpressure or an explicit resource error is applied. |
| AC-15 | An excessively complex filter or an oversized result. | The limit is honored; no unbounded computation, accumulation, or silent truncation occurs. |
| AC-16 | Two branches read sources without a shared snapshot. | The response does not claim global atomicity; its stated guarantee matches source capabilities. |

## 8. Decisions before the prototype

Choose the granularity of the first working stream and the interpretation of “10 entities.”
Agree on types, `null` semantics, basic operators, and the first filter dialect.
Choose transport, serialization, event schema, and how server capabilities are declared.
Define the resolver API, source-adapter boundaries, and resource-budget configuration.
Clarify the implementation language and expected library distribution form.

For P1, separately describe partial nested objects, collection append, their addressing, and terminal states.
Under that extension, delivered parts are not revoked, and incomplete results are explicitly distinct from complete ones.

## 9. Addition 2026-12-08 — binary format and Stream<T>

The user proposed a binary protocol, a separate stream type, and a fast schemaless codec; decoding is required on both the server and in the browser. The following are verifiable DRAFT proposals for this direction.

### R-19. Binary serialization without a message schema

A value's structure must decode without generating `.proto`/`.fbs` in advance for every projection. The API schema and type validation remain. All implementations interpret the codec and its extensions consistently.

### R-20. Server and browser

The browser client must work with a binary buffer and preserve the precision of permitted numeric types. Performance is compared separately in the browser and on the server; an advantage from a native server module is not treated as a browser result.

### R-21. Stream as a value type

`Stream<T>` is allowed at the root, in an object field, and inside an item of another stream. The root `result` or parent `stream_item` publishes a typed `streamRef` before events for that stream. Stream identifiers are unique within the query.

### R-22. Stream lifecycle

A stream emits zero or more `stream_item` events and exactly one `stream_end` over a healthy connection. Termination has success, error, or cancelled status. Items already delivered are not revoked. A parent's terminal event does not automatically close streams in previously delivered items.

### R-23. Query completion

`complete` is allowed after the outcomes of every root and the termination of every declared stream. The summary counts roots and streams separately; a late stream error rules out full query success. A stream with no promised end needs explicit cancellation and deadline rules.

### R-24. Ordering and limits

Item order is defined within each stream; order between streams is independent. Frame, item, and queue sizes and the number of open streams are bounded. Unbounded global sorting of a nonterminating stream is not promised.

### R-25. Consumption control

The portable model must support cancellation and backpressure. If per-stream credit is selected, a reverse control channel and declared credit units are required. Terminal and control messages are not blocked by the absence of data-credit.

### R-26. Compatibility and measurements

Checks cover server↔browser roundtrip, large integers without precision loss, bytes, `null`, `streamRef`, and arbitrary input-stream fragmentation. Choosing the fastest codec is allowed only on the basis of measurements using identical data and semantics; the acceptance criteria below distinguish codec checks from executor behavior.

### Stream Acceptance Criteria

| ID | Check | Expected result |
|---|---|---|
| BS-01 | Server/browser roundtrip of integers outside the safe Number range, null, bytes, and StreamRef. | Exact values and API types without records or shared structures. |
| BS-02 | Arbitrarily split/combined frames and oversized declared lengths. | Correct incremental decoding; limits checked before large allocations. |
| BS-03 | Nine streams produce items while the tenth source is held by a controlled barrier. | Ready items arrive without a shared delivery barrier. |
| BS-04 | An item declares a child stream and its parent ends first. | The child remains addressable; complete waits for its own terminal event. |
| BS-05 | Absent nullable stream, null item, empty stream, and an error after several items. | Distinct states; previous items retained; exactly one terminal outcome. |
| BS-06 | Credit/buffers are exhausted, a stream is cancelled, and the connection is separately interrupted. | Bounded resources; terminal events do not need data credit; premature interruption remains incomplete. |
| BS-07 | Success, failure, and cancellation occur in different stream orders. | Root/stream summaries match observed events and complete follows all outcomes. |

## 10. Completed measurements and outstanding criteria

[BENCHMARKS.md](../benchmarks/reports/BENCHMARKS.md) records a comparison of four encoding options in Node.js and Chromium. Shared value-set checks passed; transferring special generic types exposed BigInt limitations in MessagePack without extensions. The HTTP delivery check showed receipt of nine frames before the tenth was released.

The [SDK verification report](../libs/TEST_RESULTS.md) separately records cross-language types, strict decoding, frame fragmentation, nested stream lifecycle, cancellation, limits, and browser checks. These establish protocol-core behavior. AC-08 and the executor portions of BS-03 and BS-06 still require controlled resolvers, actual source interruption, and bounded network queues. Formal executor acceptance is not inferred from codec timings or lifecycle simulation.

## 11. Binary keys without names, 2026-12-09

### R-27. Numeric keys only

Every map in a binary event recursively contains positive integer keys. Field, alias, and control-key names are not transmitted as a separate dictionary. Strings are allowed as values, including message text, requestId, and DSL source. A source query does not promise the absence of names inside program text.

### R-28. Generic decoding

A specific model schema is not needed to determine value types, boundaries, and nesting. Interpreting control numbers requires the protocol contract; projection names require the query plan. A field name cannot be inferred from a field ID or slot ID alone. Numeric keys must remain numbers in the generic SDK.

### R-29. Preserving projections

Model numbers and output-slot numbers are different identities. Existing nested selections, dotted paths, aliases, and independent representations of the same ordinary field are preserved. Outputs are numbered from the normalized query without delivering a name dictionary; exact rules are in [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md).

### R-30. Explicit representation version

Source-query binary is negotiated as wire 0.4; the legacy codec default is numeric AST profile 0.5. New session APIs use wire 0.6 explicitly, with required schema selection and a built-in discovery method that cached clients may skip. These numeric profiles are not presented as compatible with the superseded string-key binary 0.3. Named JSON remains a separate representation; translating selected data into it requires a plan. New payload sizes are checked against actual bytes, and speed superiority is not inferred from earlier measurements of another profile.

## 12. Schema selection, discovery, authorization, and updates, 2026-12-10

These requirements are implemented by the 0.6 protocol-session APIs in all three SDKs. [PROTOCOL_0_6.md](PROTOCOL_0_6.md) defines exact field assignments, validation rules, state transitions, and resource limits; [NOTATION.md](NOTATION.md) describes the corresponding source proposal.

| ID | Requirement |
| --- | --- |
| R-31 | Every implementation supports the predefined `discover` / `discovered` method independently of application schemas. Without a hash, discovery returns the current descriptor and hash; with a hash, it requests that exact version. Clients may skip it when they already have the descriptor. Discovery retrieves metadata and does not select a schema or grant application access. In numeric MessagePack, names appear as descriptor values and application-data map keys remain numeric; JSON uses named dictionaries under R-41. |
| R-32 | JWT authorization is optional. The descriptor declares whether authentication is required and which anonymous roles apply otherwise. A supplied invalid token fails the session without anonymous fallback. Trusted configured keys verify the signature, issuer, audience, subject, times, and known role names; discovery contains no keys. |
| R-33 | Roles grant `read` and/or `update` on explicit entities, with separate entity and mode wildcards. Absent grants deny access. Reads check the method entity and selected result models; updates check the method entity plus read permission for selected output. Input DTO types do not confer entity access. |
| R-34 | An update has one method branch, ordinary arguments, and a separate required input value or top-level input stream. All declared arguments/input fields and selected output slots are required, including explicit null for nullable values. The SDK binds IDs and types before an application handler receives input. |
| R-35 | Input and output close independently. `input_end` does not stop output, and output termination does not close input. Normal completion waits for input closure, all root/stream outcomes, and any required acknowledgments; request cancellation may leave unknown packet outcomes. |
| R-36 | Replies form `Data<T> | Ack | Nack`, discriminated by event opcodes. Modes `none`, `optional`, and `required` control per-packet acknowledgment. ACK means applied under handler policy, not merely received; NACK means not applied and may report a missing packet. Data is not an implicit ACK, and retries do not promise exactly-once effects. |
| R-37 | Empty update projections suppress application output while retaining lifecycle events; `void` requires this projection. An update may emit data, only acknowledgments, or no application reply. ACK/NACK consume no output-stream credit; input backpressure belongs to the transport binding. |
| R-38 | Named application unions use `{1: variantId, 2: value}` with stable positive variant IDs. Selections preserve variant IDs; projected fields inside a model variant retain local output slots. Unknown or unselected variants fail validation. |
| R-39 | Before application operations, select one exact descriptor hash through `connect` / `connected` or equivalent transport headers. Both sides validate their local descriptor and requested/accepted hashes. Missing caches, unknown hashes, and mismatches fail without fallback to the current schema. Connection messages contain no descriptor. Header binding preserves authentication requirements. |
| R-40 | The selected hash identifies a schema version and remains fixed for the logical connection. Later discovery and changes to the deployment's current schema do not replace that selection or its policy. Profile 0.6 requests may omit the repeated AST hash; if supplied, it must match. Wire-profile versions remain independent; standalone 0.5 ASTs still require a hash. A registry serving multiple versions is a later implementation stage. |
| R-41 | JSON 0.6 represents model values, arguments, and projections as dictionaries keyed by declared names or selected aliases. Lists remain lists. The encoder/decoder owns name-to-ID and alias-to-slot mapping and schema/type validation. Dictionary-member order does not change semantics. Distinct aliases may select the same model field; unions carry a declared variant name and its typed value. Numeric MessagePack and its descriptor fingerprint are unchanged. |
| R-42 | JSONSession retains descriptor, request, and stream context and passes each event through the common authorization/lifecycle gate exactly once. Strict parsing rejects duplicate/unknown keys, malformed Unicode, invalid types, and noncanonical exact values. Incremental NDJSON accepts arbitrary byte fragmentation with bounded record memory and requires a final LF. Mapping or framing failures are terminal. [JSON_0_6.md](JSON_0_6.md) defines exact scalar forms, limits, and APIs. |

The shared [numeric 0.6 corpus](../libs/conformance/v06_cases.json) and [launcher](../libs/conformance/run_v06.py) exercise current/by-hash discovery, cached and header negotiation, compact requests, JWT validation, permissions, descriptor binding, duplex lifecycle, acknowledgment gaps, and unions across languages. The [named JSON corpus](../libs/conformance/json_cases.json) and [launcher](../libs/conformance/run_json.py) independently verify named mapping, exact values, aliases, framing, rejection cases, and every implementation pair. These checks do not claim a running network server, multi-schema registry, textual compiler, application mutation executor, or transaction manager. Ownership, business rules, durability, and idempotency remain application responsibilities.
