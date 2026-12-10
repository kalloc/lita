# Lita: Generated Server Adapter

**Date:** 2026-12-10. **Version:** server-adapter-draft-0.6. **Status:** architecture design; the generator and executor are not implemented. SDK 0.2 implements the model binder, numeric MessagePack and named JSON codecs, and protocol-session validation described below.

This refines the server architecture for [notation 0.6](NOTATION.md). The user's direction is to generate an adapter for application code so the server can efficiently load and emit the requested data. Textual selections retain `{ ... }` blocks. The operation and event core is transport-independent: [sessions 0.6](PROTOCOL_0_6.md) extend the numeric AST and wire contract and support [named JSON dictionaries](JSON_0_6.md). Legacy source 0.4, AST 0.5, and the historical [JSON stream 0.3](JSON_STREAM.md) remain separate profiles. HTTP, RPC, WebSocket, and pipe have separate [bindings](TRANSPORTS.md).

## Implemented 0.6 Boundary

Every data session selects the trusted server descriptor by hash before calling an operation, using `connect` / `connected` or completed transport-header negotiation. A cached client can skip discovery. The built-in `discover` method independently returns the current schema without a hash, or requests a particular version when a hash is supplied. The selected descriptor stays fixed for the logical connection, and application ASTs may omit the repeated hash. The current SDK instance owns one descriptor; a registry routing several schemas by hash is future work. See [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md).

The SDK binds method, argument, input, and projection IDs to the selected descriptor. Authorization is optional: required sessions wait for a verified JWT; other sessions use configured anonymous roles after schema selection. Role grants permit `read` and/or `update` on named entities or explicit wildcards, with default denial. A read checks its method entity and selected nested models; an update checks its entity and read permission for selected output. The application dispatches only after session validation succeeds, and still enforces ownership and business constraints.

An update handler receives ordinary arguments plus a dedicated unary input or input stream. `input_end` closes only input, and ending output does not close input. Completion also waits for required packet acknowledgments. `Data<T> | Ack | Nack` is discriminated by protocol opcodes; data is not an implicit ACK. Handlers emit ACK after applying a packet under their declared durability policy, or NACK when it was not applied. Empty projections allow only acknowledgments or an application-silent response. Input backpressure remains the binding's responsibility; existing credit controls output streams. Named application unions use stable variant IDs and local projection slots inside their model payloads.

These are implemented validation and state-management rules, not generated application code. The adapter proposed below must connect them to actual storage, stream producers, mutation handlers, cancellation, and transport I/O. [PROTOCOL_0_6.md](PROTOCOL_0_6.md) is authoritative for exact rules and limits.

## 1. Main Decision

The primary server path uses a **generated adapter to application types, handlers, and sources**. Models, fields, relationships, value types, and user-code call sites are known at build time. At query time, the executor binds a specific projection and parameters to these prepared operations.

The work is divided into three stages:

| Stage | What is known | What is produced |
|---|---|---|
| Generation and build | The `.lita` contract, application types, handler bindings, source capabilities | A typed server adapter and its descriptor |
| Query preparation | Selected fields, pipelines, parameters, access context | A validated plan for the specific operation |
| Execution | Plan, arguments, current data, and source state | Ready root results and stream items |

A separate class and codec are not generated for every combination of selected fields. The adapter is reused across queries; it receives a projection as a validated plan. Ahead-of-time compilation of particular known queries is possible as an additional optimization, but is not required for arbitrary selections.

Client generation remains optional. Choosing a server-side generator does not require the browser to have a compiled class for every response.

Generated application functions and the scheduler do not depend on GET, POST, Accept, a socket, or a pipe. The transport layer parses the input into a query representation that can be validated, then connects the appropriate encoder and output channel. The data source itself may also be a local function, RPC, or an external HTTP API: its binding is independent of the transport between the Lita client and server.

## 2. Generator Inputs

At this stage, `.lita` defines the public API contract, while existing application code implements it. The generator needs explicit bindings between them:

| Binding | Example purpose |
|---|---|
| Model to an application type or representation | `User` to a typed user record |
| Ordinary field to a value read | `User.name` to a record field or accessor function |
| Relationship to a loader and internal keys | `Message.sender` to loading a user by `sender_id` |
| Batched relationship loading | Fetching several users by a set of IDs |
| `read` operation to a handler | `Pizza.conversation` to reading a chat accessible to the user |
| `update` operation and its input to a handler | `Pizza.adjust_stock` to applying independent input packets and producing stock updates |
| Stream field to a source | `Conversation.new_messages` to a source of new messages |
| Access check and its dependencies | User, owner, or tenant context |
| Source capabilities | Supported projections, filters, ordering, limits, and cancellation |

A public model need not match a physical storage object. For example, a source Message record may contain `sender_id`, while the public `sender` field is provided through a loader. Fully constructing User and Profile is unnecessary if the bindings can read the required parts.

The generator checks type compatibility and binding completeness. It does not derive correct SQL queries, access rules, or external API behavior from arbitrary code without descriptions of those capabilities. If a handler always loads the full object and accepts no projection, the adapter can reduce the response, but cannot eliminate loading already performed inside that handler.

The exact form of bindings—annotations, a separate file, or a registration API for the generator—has not yet been chosen. The table above describes the required information, not a new query-language syntax.

## 3. Generated Components

The adapter must provide the following components:

1. **Contract descriptor.** Allowed names, computed field numbers, types, nullable wrappers, stream modes, operations, argument/input types, union variant IDs, role grants, and public auth settings. Numbers follow the model rule: start at 1, an implicit value is the previous value plus 1, and an explicit value is strictly greater than the previous one. The numeric 0.6 descriptor format and fingerprint are implemented; generating it from textual source remains future work. Verification keys are separate server configuration.
2. **Typed access operations.** Prepared calls for ordinary fields, relationships, root handlers, and stream sources. The hot path must not require repeated string-based lookup of application properties or general reflection for every value.
3. **Loading interfaces.** Passing selected fields and required dependencies to a handler, invoking available batch loading, and converting results to public types.
4. **Projection encoding.** Reading only the required values and writing selected fields through the agreed binary or JSON encoder, with validation of types and value bounds.
5. **Lifecycle adaptation.** Connecting a source, retrieving the next item, propagating errors, cancelling, and releasing resources according to the executor contract.

The executor remains a shared library component: it prepares the plan, manages budgets and dependencies, schedules calls to generated operations, and creates protocol events. The division between function tables and specialized code will depend on the chosen language and measurements.

With separate configuration, the generator may also emit transport integration: an RPC operation table, HTTP routes, argument decoding, and normalization of a single call into a one-branch query. These components use the shared application adapter. The HTTP binding handles Accept; the universal executor receives an already selected encoding profile.

## 4. Preparing a Specific Query

Example projection:

```text
request Chat {
    chat = Pizza.conversation(id: "chat-42") {
        id,
        new_messages
            |> where "expr/1" "row.sender.id != params.muted_user"
                with {
                    muted_user: string = "user-7";
                } {
                    id,
                    text,
                    sender {
                        name,
                        profile { avatar_url }
                    }
                }
    };
}
```

The planner resolves names and paths in the descriptor, checks stage types and dialect parameters, then binds query nodes to generated operations. The output projection is stored separately from the data needed to compute it. Under the [numeric projection rules](NUMERIC_PROJECTIONS.md), the plan records each root branch's index and each selected field's local output slot. For each slot, it retains the source model field ID, output name including any alias, pipeline, and child layout. Computation optimizations do not change this numbering.

In this example, the client needs the message ID and text, sender name, and avatar URL. The server may additionally need the internal `sender_id`, user ID for the filter and profile relationship, and access-check data. These dependencies may be loaded even when they are not selected for the response. Unrequested fields must not be added to the response automatically.

The plan may obtain the sender ID directly from the message record if the binding explicitly guarantees that it is the same value the expression obtains through `sender.id`. Matching names alone do not justify assuming this shortcut.

An unsupported operation or dialect is rejected. If a supported operation cannot be pushed into the source, a server stage executes it; pushdown is not a condition for query correctness.

### Filter Adapter Contract

The server advertises its registered dialect/version pairs. An adapter parses an expression with useful error positions, validates names and types against an authorized environment, declares required fields and cost metrics, and produces a side-effect-free predicate that can be evaluated within a budget. A supported source translation must explicitly identify any residual condition left for server evaluation.

Adapters share predicate semantics for an explicitly declared common subset; they do not have to force every language into one minimal AST. Differences in operators, null and missing values, numeric bounds, strings, and errors must be documented. Unknown dialects or versions are rejected before resolvers start. Bound parameters remain values rather than interpolated source text or executable host code.

## 5. Permitted Optimizations

### Selecting Required Data

The projection and its allowed dependencies are passed to the source when it supports field selection. The encoder can avoid a mandatory intermediate full model and a general conversion of the entire object into a map. It must still wait for selected ordinary nested values needed by the result being published.

### Pushing Filters and Limits into the Source

A filter can be pushed into a database or external service only through a declared capability of the particular dialect adapter and source. Pushdown must preserve comparisons, null and error handling, access checks, and item order. Support for a similar database operator does not by itself guarantee this.

take applies after every preceding filter in its pipeline. If part of the filter remains in the executor, limiting the source read to the first N rows is generally invalid: those rows may contain fewer than N matching items. In that case, the source continues to be read until enough matches are found, the source ends, or the budget is exhausted, unless the adapter supplies a demonstrably equivalent plan. Budget exhaustion is an explicit error, not a successful shortened page.

### Batch Loading and Repeated Relationships

Already known keys may be combined into bounded batches. For a stream, both item count and waiting time bound a batch; waiting for an open stream to finish before performing one combined load is forbidden.

Combining repeated accesses takes access scope and data freshness into account. User data does not become a shared indefinite cache. A profile loaded for one message cannot be assumed unchanged for the duration of a long subscription without a separate freshness policy.

These techniques offer optimization opportunities, but do not promise a universally optimal plan. Their effects are measured for specific sources using time to first result, time to subsequent items, load count, CPU, allocations, and response size.

## 6. Result Delivery and Streams

Independent root branches are scheduled with bounded concurrency and may complete separately. One slow root does not create a global barrier before another ready root can be published.

For a selected stream field, a `StreamRef` is published first, followed by its item events. Connection and emission account for the owner's access checks and dependencies. An ordinary nested model does not become a deferred field merely because a generator or `{ ... }` block exists: a slow selected profile may delay its corresponding message.

Notation 0.4 preserves source order. A later message whose loading finishes earlier may not be emitted before an earlier message. The wire contract has a separate readiness mode, but the generator does not automatically switch the current query into it.

The adapter and executor propagate backpressure to the source where supported and bound queues, active loads, and buffering. A source that cannot be paused needs an explicitly chosen overload policy; an infinite buffer is invalid. Cancellation and deadlines are propagated to running operations, while errors and terminal outcomes follow the wire contract.

Completion of an owner does not close already declared child streams. Overall complete is sent only after every root outcome and completion of every open stream. For updates, normal completion additionally waits for input closure and required acknowledgments; request cancellation permits unknown packet outcomes. The adapter must not treat a finished output stream as permission to discard still-open input.

A list remains one ordinary value. It must not be silently converted into a sequence of stream_item events. In the byte-stream binding, a binary frame contains a length and one complete event, while a JSON record ends with LF. The WebSocket binding sends one event per message. The encoder may use a bounded buffer for the current record or an equivalent size calculation. Delivery as results become ready does not promise zero buffering or arbitrary splitting of one field; limit violations are handled according to the selected profile.

## 7. Representation and Output Channel

Generated model field IDs access source fields in a particular contract version. Binary profiles 0.4, 0.5, and 0.6 write model results as maps with local numeric slots of the selected projection; field names and aliases are not repeated in response keys. Branches are addressed by indices 1..N in original query order. A 0.6 application union preserves its stable variant ID in `{1: variantId, 2: value}`. Named JSON 0.6 retains numeric branch IDs but writes model values as dictionaries of field names or selected aliases, and unions as `{ "variant": "name", "value": ... }`. JSONSession maps these names through its descriptor and local request/stream plans. The string keys of the older binary wire 0.3 are not the current binary representation.

A result slot is not a model field ID and does not depend on value readiness order. Two valid projections of one source field under different aliases have separate slots and may have different child layouts. The adapter does not merge those results by a shared model field ID. The numeric record of each non-null projected object contains exactly the slots in its layout; a selected nullable field is explicitly transmitted as null, and a missing or extra slot is a shape mismatch. [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md) defines normalization, nested containers, and streams in detail.

Special numeric formats, nullable values, and StreamRef are encoded according to the selected profile. JSON 0.6 uses schema-directed values: exact decimal strings for i64/u64, explicit decimal and stream-reference records, base64 for bytes, and declared names for enums and union variants. Ordinary models need no diagnostic type tags or map escaping. Precision loss or treating an absent value as pending is forbidden. A generic client parses binary containers without an API model; recovering names and checking API values require the selected descriptor and request projection. The implemented JSON encoder/decoder owns this mapping and validation and accepts each event through the common session gate exactly once. Standalone conversion of a numeric response without that context is undefined; the generated adapter still owns application execution and data access.

The legacy binary source form still transmits DSL source as a string. Names in the query program and arbitrary filter text remain string data even though binary map keys are numeric. Source profile 0.4 does not add a hidden name dictionary or numeric API identifiers. [AST profile 0.5](BINARY_QUERY.md) introduced numeric API, method, argument, and field IDs. Profile 0.6 implements their model binding and validation; application execution still belongs to the future adapter.

Channel directions may use different representations, such as JSON input and MessagePack output. The selection is known before reading the corresponding body; guessing from the first bytes does not replace negotiation. In HTTP, incoming Content-Type and outgoing Accept are handled independently, and the response declares its actual Content-Type. Pipe formats are set during channel configuration. Encoding, framing, and delivery do not change the shared meaning of result, stream_item, or complete.

## 8. Prepared Plan Cache

A plan may be reused when every fact affecting its correctness matches: versions of the contract, bindings, and their capabilities; query structure; dialect version; and filter source or a canonical form provided by its adapter. Parameter types are always considered; if an optimization depends on particular values, those values must also be included in the key or the plan must be specialized again.

A shared plan contains no permission to read another user's data. Access is checked for the current context on every execution. If the plan itself depends on a role, tenant, or access-rule version, these differences must be considered when preparing and reusing it.

Plan caching and result caching are different mechanisms. Retaining a plan does not retain loaded profiles, messages, or another user's parameters for the next user. Cache size and lifetime are bounded.

## 9. Next Decisions Before Implementation

- The first server implementation language and how the generator integrates with the build.
- The exact binding notation for existing types, handlers, and batch loaders.
- The capability contract for sources and filter translators.
- The validated plan representation, specialization boundaries, and profiling.

These points do not change the accepted direction: the server adapter is generated for application code, and a specific query selects operations and a projection from the available contract.
