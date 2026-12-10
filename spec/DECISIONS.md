# Decisions, questions, and the next stage

**Started:** 2026-12-04. **Updated:** 2026-12-10. **Status:** design decision log; SDKs 0.2.0 implement profile 0.6 sessions and retain legacy numeric AST 0.5 and explicitly selected source 0.4.

> [PROTOCOL_0_6.md](PROTOCOL_0_6.md) defines the implemented discovery, authorization, binding, update, and union session contract. [JSON_0_6.md](JSON_0_6.md) defines its implemented named JSON representation. [libs/SDK_CONTRACT.md](../libs/SDK_CONTRACT.md) documents the SDK boundary, including the retained **0.5** codec default and explicitly selected **0.4** source profile. New session APIs use **0.6**. The AST structure is described in [BINARY_QUERY.md](BINARY_QUERY.md); numeric envelopes and output slots are in [NUMERIC_WIRE.md](NUMERIC_WIRE.md) and [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md). [TRANSPORTS.md](TRANSPORTS.md) describes proposed bindings, and [JSON_STREAM.md](JSON_STREAM.md) retains the historical named JSON profile. Current decisions take precedence over historical sections.

## Current addition: schema selection, discovery, authorization, and updates

| ID | Decision | Rationale and status |
| --- | --- | --- |
| D-25 | Mandatory built-in discovery method, optional invocation | `discover()` returns the current numeric descriptor and fingerprint; `discover(hash)` requests that exact version. It is independent of the application API and grants no data access. Cached clients can skip it. The descriptor exposes models, APIs, unions, enums, role grants, and auth settings. Legacy 0.4/0.5 do not gain an implicit handshake. |
| D-26 | Optional JWT authorization with explicit anonymous roles | The user clarified that authorization is optional. Required sessions wait for auth; optional sessions use configured anonymous roles. Invalid supplied credentials fail the session. Trusted keys and strict claims validation select known server roles; no token-defined grants or anonymous fallback. |
| D-27 | Entity and mode permissions, default deny | Roles grant `read`/`update`; entity and mode wildcards are explicit. Selected nested output models also require read access. Object ownership and business constraints remain handler checks. |
| D-28 | Unary or streaming input, independent output | Updates have exactly one branch and a reserved input channel separate from ordinary arguments. Input closure, output closure, and final completion are tracked independently. The SDK validates values and lifecycle before application dispatch. |
| D-29 | `Data<T> | Ack | Nack` protocol replies | Existing/new event opcodes discriminate replies. Acknowledgment modes are none/optional/required; data does not implicitly acknowledge. ACK means applied under handler policy. Empty projections support acknowledgment-only or application-silent responses. |
| D-30 | Named application unions with stable variant IDs | Numeric `{1: variantId, 2: value}` values and variant-ID selections are implemented. Model fields inside a variant still use projection slots. No extra MessagePack extension or repeated type-name keys are needed. |
| D-31 | Choose a schema by hash at connection establishment | `connect` / `connected`, or equivalent header binding, validate each side's local descriptor against the requested/accepted hash. Connection messages contain no schema body; subsequent 0.6 requests may omit the hash. Missing caches or unknown/mismatched hashes fail. |
| D-32 | Content hash identifies the schema version | Selection remains fixed for the logical session. Discovery and changing the current server version do not repin existing connections. A registry serving multiple descriptors by hash is future work; the current SDK session owns one configured descriptor. Hashes do not imply version ordering or compatibility. |
| D-33 | JSON uses ordinary named dictionaries | JSON 0.6 model values, arguments, and projections use names and aliases as keys. The encoder/decoder maps them through the selected descriptor and request/stream context and validates types. Numeric MessagePack is unchanged; tagged fixture values and entry-pair lists are not the JSON wire format. |
| D-34 | JSON key order does not determine meaning | A decoded projection assigns native slots by Unicode scalar order and retains the output aliases locally. Results are mapped by keys in any order. Distinct aliases can select one model field repeatedly; union discriminators remain declared variant names. JSONSession applies the existing session transition exactly once per event. |

The shared [numeric 0.6 corpus](../libs/conformance/v06_cases.json) and independent [named JSON corpus](../libs/conformance/json_cases.json) cover these rules and their failure cases, including all implementation producer/consumer pairs. [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) defines exact selection, caching, header-binding, and migration behavior. Generated application executors, source parsing, filter execution, and network adapters remain outside SDK 0.2.

## Current decision: standard MessagePack and three SDKs

| ID | Decision | Rationale and status |
| --- | --- | --- |
| D-21 | Standard MessagePack without WASM for the current libraries | The user selected MessagePack after the measurements. Libraries with numeric map keys and explicit type extensions are implemented. |
| D-22 | Libraries for Go, JavaScript/TypeScript, and Python | The languages were specified by the user. All three SDKs are implemented; JavaScript works in Node and browsers. Code, dependencies, and launchers are in [libs/](../libs/README.md). |
| D-23 | The legacy codec API retains numeric AST 0.5 by default; source 0.4 is enabled explicitly | The `select` structures are incompatible and are not inferred from contents. New session APIs use 0.6 under D-25; exact version-to-transport bindings are defined in the corresponding contracts. |
| D-24 | Shared protocol core: codec, helpers, framing, and lifecycle | Implemented features include value and event validation, `StreamRef`/`I64`/`U64`/`BigInt`/`Decimal`, nested numeric selections, incremental frames, result and stream tracking, credit, cancel, and complete/reject. |

The legacy shared corpus performs **2316 checks**, including exchange between every implementation pair; 0.6 has an additional corpus. Cases and launcher: [libs/conformance/](../libs/conformance/cases.json) and [libs/run_tests.py](../libs/run_tests.py). This verifies the protocol core; earlier codec-only benchmark figures are not measurements of full SDK performance.

The legacy operation API checks numeric AST structure and optional `expectedContract` equality. The 0.6 session also binds IDs, inputs, and projections to the selected descriptor and enforces roles. The notation parser, query and filter execution, server adapter generator, and network sockets are not implemented. Cancellation records intent; the application interrupts its computations and sends terminal events. The library does not close the connection itself.

## Historical update: numeric keys, draft-0.4

| ID | Decision | Rationale and status |
|---|---|---|
| D-17 | Only numeric map keys throughout the binary tree, without a name dictionary | User requirement. Generic parsing is preserved through the selected codec's types and boundaries. |
| D-18 | Output slots separate from model field IDs | Preserves two aliases/representations of the same field; names are restored from the original selection. The algorithm is defined in NUMERIC_PROJECTIONS. |
| D-19 | At the draft-0.4 stage: binary wire 0.4, named JSON lita-0.3 | Representations are negotiated explicitly; types and lifecycle are shared, while keys and output identification differ. The current SDK profile is described in D-23. |
| D-20 | In source profile 0.4, the query remains DSL text | No claim is made that names are absent inside source. A numeric AST and its separate version were subsequently defined in BINARY_QUERY and implemented in the SDK as wire 0.5. |

Exact cancellation examples occupy 19, 56, and 41 bytes for cancel, stream_end, and complete respectively. These are MessagePack payload sizes without transport headers, not a speed benchmark. A strict decoder for the current protocol profile is implemented in the SDK; the server executor remains the next stage.

## Historical update after measurements, draft-0.3

| ID | Proposal | Rationale and status |
|---|---|---|
| D-11 | Start the binary prototype with MessagePack/msgpackr in ordinary map mode | On five of six corpora, encode is faster than cbor-x in both environments; this is not a universal advantage over JSON. At the time, this was a recommendation based on measurements; the user's later selection is recorded in D-21. |
| D-12 | Describe CBOR as a separate codec profile | Exact large integers without a custom BigInt extension; native bignum/decimal. A historical alternative; the current SDKs implement the selected MessagePack option. |
| D-13 | LITA/version/codec prefix + u32be length frames | Concrete format in NUMERIC_WIRE; a frame's contents do not depend on a record dictionary from preceding frames. |
| D-14 | StreamRef + stream_item + stream_end, including nested streams | Implements a stream as a value; ending the parent does not close published descendants. |
| D-15 | Separate I64/U64/BigInt/Decimal extensions | Preserve precision and API type; a generic native integer does not solve both tasks. These extensions are now implemented in all three SDKs. |
| D-16 | Complete accounts for roots and all declared streams | Whole-operation cancellation has its own status; reject before start is terminal without complete. Outcome rules are defined in the wire draft. |

The measurement harness is written in JavaScript for Node.js and the browser. Its initial environment does not constrain the later choice of Go, JavaScript, and Python for the SDKs. Historical harness sources and measured results are preserved separately from the new libraries.

AST-to-model binding is implemented in profile 0.6. The next engineering stage is a minimal application executor with controlled resolvers. The integration criterion is that nine ready entities are available before the tenth, and a nested stream holds complete until its own termination. Event validation and this completion condition are already part of the SDK lifecycle tracker; updates additionally account for input closure and required acknowledgments.

## What the original task specifies

| ID | Requirement | Status |
| --- | --- | --- |
| U-01 | The client describes the required data structure | Specified by the user |
| U-02 | The filter executes on the server; its notation must be extensible | Specified by the user; the exact extension model needs a decision |
| U-03 | Ready independent response parts arrive before the slowest entity | Specified by the user; represented in the protocol by independent roots and explicit Stream<T>; the executor is not yet implemented |
| U-04 | Create a separate directory and begin with requirements and a description | Completed; models, measurements, and SDKs were added later |

## Original draft-0.1 proposals

| ID | Proposal | Rationale | Limitation / alternative |
| --- | --- | --- | --- |
| D-01 | Working name `lita` | Allows documentation and examples to begin | The name is not confirmed; the final phrase may have meant “for the library” |
| D-02 | Three contracts: selection, filter, delivery | New dialects and transports can evolve independently | A small explicit interface between them is needed |
| D-03 | Root alias as the atomic branch of the first prototype | Directly tests independent delivery of ten selections | Does not deliver list rows and slow nested fields separately |
| D-04 | Versioned dialect registry | The server knows how to parse and validate a condition | A client-function option would require a separate execution model |
| D-05 | JSON request envelope | Allows semantics to be checked before developing a separate grammar | A human-readable DSL can be added later |
| D-06 | HTTP POST and NDJSON as the first transport | Suitable for a finite result stream and a simple decoder | SSE / WebSocket require a separate profile |
| D-07 | `start`, `result`, `error`, `complete` | Distinguishes waiting, data, error, and query end | Chunks within one branch require an extended lifecycle |
| D-08 | Execution errors are isolated to independent branches | Data already received remains useful | A global validation error rejects the entire query before execution |
| D-09 | First stage: reading data | Sufficient to test the original idea | Writes, transactions, and subscriptions need additional contracts |
| D-10 | Pushing a filter into the source is optional | Does not tie the filter language to one database | Server-side evaluation is bounded by read and CPU budgets |

Table D-01…D-10 preserves the original draft-0.1 proposals. Their **proposed** status refers to that stage and does not override later user requirements, accepted decisions, or the implemented scope described above.

## Original questions and their current status

### Q-01. What streaming granularity is needed immediately?

Options:

1. Independent root selections. This was the starting point of the MVP draft.
2. Individual collection items. For example, ten requested IDs within one list should arrive independently.
3. Any nested fields. For example, `user.name` arrives before `user.recommendations`.

Update 0.3 proposed independent roots and explicit Stream<T> in any field, including collection items, for the prototype. The protocol SDK now supports these rules: root results may arrive in any order, while nested streams have their own lifecycle. Arbitrary ordinary fields do not become lazy automatically.

### Q-02. Who defines the filter syntax?

The current recommendation is that the server application author registers adapters, and the client selects a supported language and sends an expression. If user functions or a new grammar are to be sent directly in the query, that changes the validation model, limits, and portability.

### Q-03. Which implementation language and integration method?

The user selected **Go, JavaScript, and Python**; libraries for all three environments are implemented. The JavaScript SDK also contains TypeScript declarations and works in the browser. The embeddable protocol core handles encoding, numeric queries, framing, descriptor binding, JWT verification, and multiplexed 0.6 session validation. Legacy one-operation APIs remain available.

A complete execution server, gateway, and network clients are outside this release. The application connects the SDK to its own HTTP, WebSocket, RPC, or pipe; network I/O and resolver execution remain a separate layer. Library code is in `libs/`; the historical measurement harness is in `benchmarks/`.

### Q-04. Is GraphQL compatibility required?

The user explicitly clarified: **GraphQL is not a reference for Lita's design**. Lita is developing its own model notation, query notation, and protocol. Curly braces for nested selection are the chosen notation, not a GraphQL compatibility requirement.

Compatibility with GraphQL schemas, syntax, or execution is not a goal of the current SDK. A custom notation parser and binding its constructs to the numeric AST are not yet implemented.

### Q-05. What should the first filter language be?

| Option | What it provides | What is still needed |
| --- | --- | --- |
| Small JSON predicate representation | A simple programmatic builder with an explicitly defined operation set | Complete type semantics, validation, and user-facing textual syntax if needed |
| CEL as an adapter | Existing expression parsing, typing, and evaluation [1] | Field and parameter environment, limits, access checks, and source integration |
| Custom textual language | Control over syntax and semantics | Grammar, parser, diagnostics, interpreter, and tooling support |

The recommended principle is that the core should not depend on the first selected dialect. CEL is considered a candidate, not a mandatory dependency. Automatic translation of full CEL to SQL is not assumed.

### Q-06. Which type rules are mandatory for the first version?

Exact numeric types, the null/missing distinction, strings, Bytes, and StreamRef are implemented according to [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md). Filters still need separate semantics for comparisons, conversions, time, and sorting. On-chain values and monetary amounts require precision preservation.

### Q-07. Which data sources are needed first?

Controlled in-memory resolvers are sufficient to test streaming. For the first practical application, one source must be chosen and its capabilities described: filtering, sorting, stable ordering, pagination, and cancellation.

## Original draft-0.1 sequence

| Stage | Result | Completion criterion |
| --- | --- | --- |
| 0. Description | Current documents and illustrations | Original goals confirmed and open decisions visible |
| 1. Contract | Message JSON Schema, predicate types, errors, and states | No ambiguity in result assembly or stream completion |
| 2. Prototype | Execution core, one dialect, HTTP stream, and client decoder | Nine results are available while the tenth resolver is held by a barrier |
| 3. Practical source | One DB/API adapter, limits, cancellation, metrics | Filtering, error, and bounded-memory criteria satisfied |
| 4. Finer-grained parts | Collections and/or nested fields | Ordering, identification, and partial errors within one branch agreed |

Update 0.3 moved explicit Stream<T> and streaming collections/fields into the first prototype. The current stage added implementations of [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md), a shared conformance corpus, and launchers; query execution remains ahead.

## What is deliberately left unresolved

The notation parser, query and filter executor, server codegen, and HTTP/WebSocket/RPC network connections are not implemented. The numeric model binder, authorization checks, and read/update session state already exist; they do not replace application handlers or transport I/O.

Result caching, federation, application transaction policies, distributed snapshots, and automatic resumption after disconnect remain unresolved. The current SDKs implement numeric MessagePack and named JSON sessions 0.6 with update lifecycle, legacy AST 0.5, and explicitly selected source 0.4. The JSON codec and NDJSON framing are implemented; HTTP/WebSocket transport I/O still needs application bindings.

## Source

1. [CEL Overview](https://cel.dev/overview/cel-overview), checked on 2026-12-04. The rest of the document records user requirements, design decision history, and the currently implemented [SDK](../libs/README.md) scope.
