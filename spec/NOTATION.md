# Lita: Model and Query Notation

**Date:** 2026-12-10. **Language version:** notation-draft-0.6. **Status:** the numeric descriptor, model binding, authorization, and update sessions are implemented in SDK 0.2; the textual parser, adapter generator, and executor are not implemented.

Lita is an independent language: `model`, `enum`, and `union` describe data; `api` declares `read` and `update` operations; `role` defines access; and `request` describes a specific client query. Explicit declaration of typed fields is the reference point for the model. Nested selections use `{ ... }` blocks; this project defines filter, stream, and execution behavior.

The description language and binary representation are considered separately. This document takes precedence for the current textual notation proposal. [PROTOCOL_0_6.md](PROTOCOL_0_6.md) defines the implemented session profile: schema selection, built-in discovery, optional JWT authorization, model binding, and duplex updates. It extends the numeric AST from [BINARY_QUERY.md](BINARY_QUERY.md) and the types, numeric maps, and base lifecycle from [NUMERIC_WIRE.md](NUMERIC_WIRE.md). Source profile 0.4 and AST profile 0.5 remain explicit compatibility profiles; a 0.6 session does not execute textual source.

The protocol is transport-independent. One operation and event contract can be carried over HTTP, WebSocket, TCP, or a pipe. The implemented session representations are numeric MessagePack and [named JSON 0.6](JSON_0_6.md). Their codecs use the selected descriptor and request projection to validate values and map field names to native IDs and slots. RPC calls and HTTP routes can normalize to one plan; proposed channel and format-selection rules are in [TRANSPORTS.md](TRANSPORTS.md).

Version 0.4 replaced `pick(...)` with a terminal selection block `{ ... }`, retained in 0.6. This is the only full projection form in the active grammar. A selected field may have its own where and take pipeline before the block. Dotted paths remain shorthand for a simple projection; the field-numbering rule from version 0.2 is unchanged. The source filter syntax below is a proposal; the current SDK does not execute it.

## 1. Documents and Examples

- [pizza-model.lita](../pizza-model.lita) — pizzeria models, unions, read/update operations, and roles.
- [PROTOCOL_0_6.md](PROTOCOL_0_6.md) — implemented discovery, authorization, updates, and exact numeric descriptor rules.
- [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) — content-hash schema versions, cached clients, connection selection, and transport headers.
- [pizza-session.json](../libs/contracts/pizza-session.json) — the exported numeric example descriptor and fingerprint.
- [SERVER_ADAPTER.md](SERVER_ADAPTER.md) — server adapter generation for application types and handlers.
- [TRANSPORTS.md](TRANSPORTS.md) — the universal protocol, RPC/HTTP and pipes, and response-format negotiation.
- [JSON_0_6.md](JSON_0_6.md) — implemented JSON dictionaries, named projections, typed values, and incremental NDJSON.
- [JSON_STREAM.md](JSON_STREAM.md) — the historical JSON 0.3 design.
- [pizza-requests.lita](../pizza-requests.lita) — independent queries for the order screen, filtering, stream fields, stock, and chat, including operations on nested collections.

This is a domain subset for evaluating the language. It does not provide complete accounting or inventory management, and payment states are deliberately simplified.

## 2. Data Model

```text
model Order {
    id: string;                              // 1
    status: OrderStatus;                      // 2
    100 customer: Customer;                   // 100
    items: list<OrderItem>;                   // 101
    total: Money;                            // 102
    events: stream<OrderEvent, open>;         // 103
}
```

The number before a field name is optional. Each model has its own counter, starting at 1 by default. An explicit number assigns that ID to the current field; the next implicit number is that number plus one. The number is a field identifier, not a default value or a stream instance ID.

### Numbering Rule

The user specified this rule: **computed field numbers must increase strictly in declaration order**. Forward jumps are allowed; an equal or smaller number is a schema error.

```text
previous = 0
for each field in declaration order:
    number = the explicit number, if present, otherwise previous + 1
    require number > previous
    store number in the field descriptor
    previous = number
```

An initial previous = 0 makes the first number positive: automatically it is 1, or an explicit first number may be, for example, 100. Strict increase ensures uniqueness; there is no separate rule for finding an available number. Skipped intervals are not filled automatically.

| Declared numbers (`auto` means omitted) | Computed numbers / outcome |
|---|---|
| auto, auto, auto | 1, 2, 3 |
| auto, auto, 100, auto, auto | 1, 2, 100, 101, 102 |
| 100, auto, 200, auto | 100, 101, 200, 201 |
| auto, 1 | Error: 1 is not greater than the previous 1 |
| 100, 99 | Error: 99 is less than the previous 100 |
| 100, auto, 101 | Error: the final 101 equals the previous computed 101 |

In the model above, events receives computed ID 103, while its type remains `stream<OrderEvent, open>`. Number 1 in Order and number 1 in Money are independent.

The normalized descriptor for this model version records each field's computed number. This makes the description unambiguous for consumers, but does not freeze automatic numbers for future source revisions. Inserting, deleting, or reordering fields recalculates them up to the next explicit number. If the new order violates strict increase, the model is rejected.

Reserving removed numbers and checking cross-version compatibility are considered separately from number assignment [1]. In the minimal 0.2 variant, reserve was removed from the active grammar; the counter skips nothing through a hidden rule.

Renaming a field while retaining its number does not automatically preserve old textual queries. Compatible schema names/aliases require a separate policy decision. For reads addressed by name, the name remains part of the public API.

`model` describes available data. Storage, SQL tables, external APIs, ORM methods, and resolver implementation bindings belong in the server program.

### Types

| Syntax | Meaning |
|---|---|
| `bool`, `string`, `bytes` | Boolean value, string, binary data |
| `i32`, `u32`, `i64`, `u64` | An integer with an explicit range limit |
| `f64` | A finite double-precision number |
| `bigint`, `decimal` | An arbitrary-precision integer or exact decimal value |
| `Money`, `OrderStatus`, `OrderLookup` | A declared model, enum, or named union |
| `T?` | A value of T or explicit null |
| `list<T>` | A finite collection as one ordinary value |
| `stream<T, finite>` | Sequential emission with an expected end of the source |
| `stream<T, open>` | Sequential emission without a promised natural end |
| `void` | No application result; valid only as an update's root result type |

`finite` does not mean a known item count, a snapshot, or a promised response deadline. Errors, a stalled source, cancellation, and deadlines require handling regardless of mode. `open` may end successfully or with an error.

In output types, `stream<T, open>?` allows the stream itself to be absent, and a stream may be nested in a model or in an item of another stream. `stream<T?, open>` allows null as an item. List fields and ordinary models remain ordinary values when a stream field is selected alongside them. Update input has one lane: a streamed input must be exactly a top-level `stream<T, mode>`, without an outer nullable marker or streams inside T. Ordinary arguments and unary input cannot contain streams.

In the money example, `Money.minor` holds integer minor currency units; for RUB these are kopecks. The example's `at_ms` and `sent_at_ms` fields hold milliseconds of Unix time. These meanings are conventions of the demonstration model.

### Enum

```text
enum OrderStatus {
    1 accepted;
    2 preparing;
    3 ready;
    4 delivering;
    5 delivered;
    6 cancelled;
}
```

Numbers are constant variant codes within an enum. A zero value is not created automatically. A selected variant literal is written `OrderStatus.ready`. An unknown code is not implicitly converted to a known variant or null; compatibility with future enum values must be specified before implementation.

### Named Union

```text
union OrderLookup {
    1 order: Order;
    2 payment: Payment;
}
```

A union has explicitly numbered variants with unique names and strictly increasing positive IDs. Its binary value is `{1: variantId, 2: value}`. The chosen variant ID is stable: it is not renumbered when a query selects a subset of variants. For example, `lookup(id: "order-105") { order { id, status }, payment { id } }` selects variant 1 with an Order projection and variant 2 with a Payment projection. Fields inside either model payload still use local output slots starting at 1. Unknown or unselected variants are rejected. Named application unions are separate from the protocol's `Data | Ack | Nack` reply union.

## 3. Server Operation Contract

```text
api Pizza {
    read order(id: string) -> Order?;
    read orders(kitchen_id: string) -> stream<Order, finite>;
    read payment(order_id: string) -> Payment?;
    read lookup(id: string) -> OrderLookup;

    update set_order_status(input: OrderStatusChange) -> OrderEvent | Ack | Nack;
    update adjust_stock(kitchen_id: string, input: stream<StockAdjustment, open>)
        -> stream<StockBalance, open> | Ack | Nack;
    update record_receipts(order_id: string, input: stream<Receipt, finite>)
        -> void | Ack | Nack;
}
```

`api` is a named set of operations. `read` declares a read operation, its arguments, and its result type. `update` declares an operation that accepts a dedicated input value or stream. Implementations are bound in server code. All ordinary arguments and input object fields are required; a nullable type allows explicit null, not omission. Selected output slots are also required. Default arguments are deferred.

In profile 0.6, reads return model or union projections, optionally wrapped in nullable/list/stream types. Updates may also return scalar data; `void` is valid only as an update's root result type. Inputs and outputs are validated against the declared types before application dispatch or delivery.

`input` is a reserved update declaration keyword, separate from ordinary method arguments. In the exported descriptor, `kitchen_id` is an argument and the `stream<StockAdjustment, open>` type is the method's dedicated input type. Unary input is carried in the update event with implicit packet ID 0. Streamed input arrives through subsequent `input` events and ends with `input_end`. These events do not need a source-language expression naming a local stream; programmatic SDK APIs supply their values.

The suffix `| Ack | Nack` describes protocol replies, not extra application models. The descriptor's result type is only `OrderEvent`, `stream<StockBalance, open>`, or `void` in the examples. The operation chooses acknowledgment mode `none`, `optional`, or `required`; data does not implicitly acknowledge a packet. An ACK means the handler applied it according to its declared durability policy. A NACK means it was not applied; code `MISSING` can report a skipped input packet ID. The event opcode discriminates application data, ACK, and NACK without an additional union wrapper.

Input and output end independently. Normal completion waits for input closure, all root results and output streams, and required acknowledgments. Request cancellation permits unsettled input outcomes. An empty update projection suppresses all application output and resolves its root to null; `void` requires this projection. With acknowledgment mode `none`, only the ordinary lifecycle control events remain.

### Discovery and Roles

```text
role guest {
    allow PizzaVariant: read;
}

role operator {
    allow *: read;
    allow Order, StockBalance: update;
}

role admin {
    allow *: *;
}
```

The predefined `discover` method is supported by every 0.6 implementation and is not declared as an application API method. Without a hash it returns the current schema; with a hash it requests the exact schema version. Its numeric descriptor contains model, API, union, enum, role, and auth metadata. Clients that already have that descriptor can skip discovery. Discovery names are string values in numeric records, not string keys attached to application data.

Every data session selects one descriptor hash through `connect` / `connected` or equivalent transport headers. Both sides validate their local descriptor against that hash; discovery itself does not establish the binding. Connection messages contain no descriptor, and subsequent ASTs may omit the repeated hash. The selected schema and policy remain fixed until the logical session ends. Hash-addressed versions are independent of the wire-profile version; a registry serving multiple schemas will be added later. [SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) defines the exact rules.

JWT authorization is optional. With `required = false`, the configured anonymous roles apply after schema selection. With `required = true`, the session waits for a verified token. An optional upgrade is allowed only before the first data operation. Invalid supplied credentials fail the session without anonymous fallback. JWT role names select definitions from the trusted server descriptor; tokens cannot define grants. Issuer, audience, algorithms, anonymous roles, and trusted verification keys are deployment/export settings, not inferred from `role` declarations. Keys never appear in discovery.

`*` in the entity position means any model; `*` in the mode position means any supported mode. Missing grants deny access, and grants from assigned roles combine. Reads require `read` on the method's declared entity and every selected result model. Updates require `update` on the method's entity and `read` on selected application result models; input DTO names do not add unrelated permissions. The method-to-entity binding is explicit in the exported descriptor. Row ownership and business constraints remain handler checks. The complete JWT profile and validation rules are in [PROTOCOL_0_6.md](PROTOCOL_0_6.md).

An API operation does not fix a URL or network protocol. For example, Pizza.order can be exposed through RPC or GET/POST `/api/v1/order`. A full query with several branches and a single-operation route use the same models and generated operations. A single-operation HTTP route has root branch name result; arguments and the selection suffix map according to the [binding rules](TRANSPORTS.md). A pipe call requires neither HTTP headers nor a route.

A model is declared independently of a specific projection: one Order supports many valid selected-field sets. The chosen server implementation approach generates an adapter for application types and handlers. The model contract and explicit bindings are used at build time to create field access, relationship loading, and response encoding. A specific query determines the projection and operation plan at runtime. A separate class or codec for every field combination is unnecessary.

Bindings describe storage and source capabilities. The generator may use declared batch loaders and push suitable operations into the source while preserving semantics. The model alone does not say where data resides or what SQL to execute. The detailed contract is in [SERVER_ADAPTER.md](SERVER_ADAPTER.md). Client code generation remains optional.

## 4. A Specific Client Query

```text
request OrderScreen {
    purchase = Pizza.order(id: "order-105") {
        id,
        status,
        items { name, quantity },
        total { minor, currency }
    };

    payment = Pizza.payment(order_id: "order-105") {
        status,
        amount { minor, currency }
    };
}
```

OrderScreen is an optional local document name, not a requestId or saved-query key. One request executes as one Lita operation. If a file contains several requests, the application explicitly selects one; the others do not execute automatically.

purchase and payment name independent response branches. Declaration order is not completion order. Each branch can return a result while another is still running. The scheduler accounts for actual dependencies and concurrency limits.

The right side of `=` calls a server read operation with named arguments. Argument names and types and every selected path are checked against the model. A branch name cannot be implicitly used in another branch's arguments. Dependent operations will require a separate explicit construct later.

A call may be followed by `|> where` and `|> take` stages, then a `{ ... }` selection block. The block applies to the entire preceding pipeline and terminates it; it is not an argument to the last operator. A branch ends with a semicolon after the block. Items inside the block are comma-separated. Version 0.4 introduces neither optional commas nor a comma after the last item.

`|>` specifies server-side processing. The client need not receive the entire collection to execute the stages. For stream emission, processing applies as items arrive.

## 5. Nested Selections and Field Pipelines

A `{ ... }` block selects fields of the current model. Each selected direct model member may have its own pipeline. A nested block projects a model or its collection's items; where and take operate on the collection at the level where they are written.

```text
request ChatFiltered {
    chat = Pizza.conversation(id: "chat-42") {
        id,
        participants |> take 20 {
            user {
                id,
                name,
                profile { avatar_url, bio }
            }
        },
        new_messages
            |> where "expr/1" "row.sender.id != params.muted_user"
                with {
                    muted_user: string = "user-7";
                }
            |> take 100 {
                id,
                text,
                sender {
                    id,
                    name,
                    profile { avatar_url }
                }
            }
    };
}
```

participants remains a list of participants; user and profile remain nested objects. new_messages remains a stream of messages, and its nested selection applies to every arriving Message. All containers on the selected path are preserved.

This query returns the first 20 participants in source order and emits at most 100 matching new messages. take here does not mean the last 100 messages from history. If the source remains open and fewer than 100 matching messages arrive, the query may continue waiting; for a continuous subscription without an item-count limit, omit the take stage on new_messages.

### Operation Scope

The order is the same at each level: zero or more where stages, then an optional take, then a terminal projection. An optimization may combine loads or push work into the source only while preserving these semantics.

| Construct | Input | Result |
|---|---|---|
| `where` | A non-null outer list or stream | The same collection kind with matching items |
| `take N` | A non-null outer list or stream | The first at most N items after filtering |
| `{ fields }` | A model or collection of models; nullable wrappers allowed | Selected fields, preserving nullability and containers |

For expr/1, row denotes the current source item of this particular collection. In a participants filter it is ConversationParticipant; in a new_messages filter it is Message. Names inside a nested block resolve against the corresponding model: User fields are available inside sender. There is no implicit access to an outer row. Each with block belongs only to its own where; parameters from sibling or outer filters are not inherited.

Filtering a nested collection does not remove its owner. If where leaves a chat with no participants, participants is an empty list and the chat itself remains. A finite stream with no matches completes successfully without items; an open stream with no matches may keep waiting. Filtering the owners themselves requires a where on a collection of owners, if the API exposes one.

take has a separate counter for each concrete nested collection instance, not a query-wide counter. For example, within a stream of orders, `items |> take 5 { name }` limits each order's items separately. Filters and limits do not change sibling fields, underlying stored data, or another independent branch's result.

The `with { ... }` parameter block is recognized by the with keyword; it contains typed assignments terminated by semicolons. The following selection block contains field names and nested pipelines separated by commas. These two blocks have different roles in the grammar.

### Short Paths and Full Form

Dotted syntax remains shorthand only for a pure projection. These two block fragments are equivalent:

```text
{ items.name, items.quantity }
{ items { name, quantity } }
```

Both forms select one items list, with name and quantity in every item. Paths with a common prefix are merged; data is not flattened into rows.

A nested pipeline and explicit selection block start with one direct field name. Operations at a deeper level require explicitly expanding the corresponding block: `participants { user { profile { avatar_url } } }`. The multi-component path `participants.user.profile.avatar_url` remains valid shorthand without a pipeline or additional block after it.

Every terminal selection must resolve to a scalar/enum or a container of such values. A model requires an explicit nested block or expansion through terminal dotted paths. A lone sender does not select the whole User. There is no automatic all-fields selection or `*`. If a read or field pipeline returns a scalar/enum or a collection of such values, the selection block may be omitted: the result already has a terminal form. For example, a future operation `read health() -> bool;` permits `alive = Pizza.health();`. A scalar takes no selection block. An empty projection `{}` is outside the grammar.

### Aliases, Merging, and Repeated Selection

An alias names the selected result field and appears before its pipeline and block:

```text
items as bulk_items
    |> where "expr/1" "row.quantity > params.minimum"
        with {
            minimum: u32 = 1;
        }
    |> take 5 {
        name,
        quantity
    }
```

The owner's result contains a bulk_items field. The source model and relationship-resolution path are unchanged. The short form `customer.name as display_name` renames only the terminal field, producing customer.display_name.

Output names are validated after expanding dotted paths and aliases:

- Adjacent pure paths `user.id, user.name` merge into one user projection.
- At one level, fields with an explicitly written pipeline or block must have distinct output names. `user.id, user { name }` is rejected: write one `user { id, name }` instead. This prevents ambiguous propagation of where and take to sibling selections.
- Repeated leaves and conflicting output names are rejected, including after aliasing.
- One ordinary scalar may be selected under different names: `id as a, id as b`. An ordinary model or list may likewise be selected under different names with independent pipelines, provided the selected values do not duplicate a source stream.

One source stream may be selected only once per owner path within one branch. Selecting several of its fields inside one block forms one stream projection. Two consumers of that stream cannot be created through different aliases, including through two representations of its parent model. Validation uses source paths after alias resolution; different actual owners within a collection still have different stream instances. Selecting a stream in two independent root branches creates two independent instances. Sharing one source among consumers requires a separate extension.

### Relationships, Nullability, and Data Readiness

A field typed as another model creates a nested API structure. ConversationParticipant.user has type User, User.profile has type Profile?, and Message.sender has type User. The model declares an available relationship; the server binding determines how to load it. For example, Message.sender can be resolved through an internal sender_id, and User.profile through a user ID. An internal key required for loading need not be selected in the response. Separate client requests for every user and profile are unnecessary.

The generated adapter and query plan account for relationship-resolution dependencies. Already known IDs may be loaded in bounded batches, and repeated accesses may be combined within the current work. An open stream cannot be awaited to completion for batching, nor can a profile be promised indefinite caching: data may change. The specific freshness and cache policy remains an implementation responsibility.

If profile is null, `profile { avatar_url }` also returns null without evaluating the child projection. If the profile exists but has no image, the result is a profile object with avatar_url = null. A loading error does not become an absent profile. An unrequested field is absent from the response; waiting for a result is not encoded as null. A selection block preserves nullable wrappers, but this version does not allow where or take on a nullable outer collection.

Selected ordinary nested values must be ready before their owner is published. Profiles of participants in an ordinary list may therefore delay the initial Conversation. A selected sender profile may delay its corresponding new_messages item and subsequent items when ordering is preserved. Nested pipelines do not by themselves permit reordering messages by readiness. The first Conversation does not wait for the first message: it contains a StreamRef for new_messages. The current notation does not promise automatic delivery of individual ordinary fields.

### Extending the Operation Set

A field pipeline provides a place for future operations, but every new operator requires its own input/output type contract. Version 0.4 defines where, take, and a terminal projection block. sort, map, count, sum, grouping, and window operations are not yet part of the grammar.

A future sort or final aggregate over a stream will require an explicit bound on the data set, such as a finite source or window. A take on an open source limits item count but does not guarantee that those items will ever arrive. An intermediate changing aggregate needs its own streaming contract. Adding such operators must not implicitly change a field's type or force waiting for an entire open stream to finish.

## 6. Server-Side Filter

```text
request ReadyOrders {
    ready = Pizza.orders(kitchen_id: "kitchen-1")
        |> where "expr/1"
            "row.status == params.wanted && row.total.currency == params.currency && row.total.minor <= params.max"
            with {
                wanted: OrderStatus = OrderStatus.ready;
                currency: string = "RUB";
                max: i64 = 150000;
            }
        |> take 20 {
            id,
            status,
            total.minor,
            total.currency
        };
}
```

`expr/1` denotes the proposed identifier of a registered adapter and its version. The example adapter is not yet implemented. The identifier contains exactly one `/` separator; both parts must be nonempty.

The main language reads the string and typed parameters. The adapter parses the string's contents; the expression syntax can be any language it supports. Parameters are passed as values and are not interpolated into the source text. `row` and `params` are conventions of the demonstration expr/1 only, not required names for all future dialects.

In the current notation, filter source is a string literal. Expression trees can be passed inside a string for the corresponding dialect; native source object literals are a separate future extension.

`where` applies to list or stream items at the current pipeline level, before take and the terminal selection block. This applies equally to a read result and a nested field. The filter sees the source item in an authorized environment and may use fields absent from the projection. For an allowed relationship field, the server may first load the required data; where does not promise that all fields are already in memory. The server checks permission to read a field separately from permission to filter by it. Unbounded reading of a nested open stream inside an ordinary predicate is not allowed.

`take N` accepts a positive integer, passes through the first N matching items, and ends emission for this collection. If a finite source ends sooner, fewer items are emitted. An open source is not guaranteed to reach N: take limits count but does not by itself establish finiteness in time. Completion of an owner does not close already declared child streams.

When take reaches its normal limit, the client sees successful completion of emission; stopping further unneeded source work is an internal operation. Previously selected child streams continue according to their own contracts.

where and take preserve the outer container kind and declared stream mode: a list remains a list, finite remains finite, and open remains open. Reaching N successfully ends a particular open-stream instance without turning its contract into a completion promise for every execution. A selection block also preserves the modes of selected streams.

Emission preserves source order. take does not mean “cheapest” or “newest” without a separate source ordering rule. Sorting and cursor pagination are outside the current minimal stage set.

## 7. Streams in a Specific Query

```text
request LiveOrder {
    purchase = Pizza.order(id: "order-105") {
        id,
        status,
        events { id, status, at_ms }
    };
}
```

The model declares events as a stream. After checking Order and access, the server resolves the root with ordinary fields and a stream reference, then sends events items. The first Order does not wait for the first event. A slow ordinary field in the same projection may still delay the initial root value.

In this example, computed field ID 103 identifies events in model Order. streamId identifies a particular order's event-stream instance within an operation. These identifiers are not interchangeable.

The order's current status is a snapshot; subsequent events do not automatically rewrite the received object. Client logic determines how to apply events to interface state.

In the demonstration API, live sources connect after access checks, emit new events from the moment of connection, and remain active until the query closes or the producer ends. A separate history read followed by a separate subscription does not promise gap-free delivery. Such a guarantee requires an agreed cursor or a unified snapshot+updates contract.

A root containing a StreamRef is considered resolved. Overall complete waits for every root outcome and every declared stream. A finite order stream may finish while open event streams in already emitted orders remain active. Updates additionally wait for input closure and required acknowledgments, subject to the cancellation rules in section 3.

## 8. Minimal Grammar Outline

The following is an outline of the proposed constructs, not a finished formal parser grammar. Lexical details of Unicode, escapes, and numeric literals require a separate specification.

```ebnf
model       = "model", name, "{", { field }, "}" ;
field       = [ positive_integer ], name, ":", type, ";" ;
enum        = "enum", name, "{", { positive_integer, name, ";" }, "}" ;
union       = "union", name, "{", union_variant, { union_variant }, "}" ;
union_variant = positive_integer, name, ":", type, ";" ;
type        = type_base, [ "?" ] ;
type_base   = primitive | name
            | "list", "<", type, ">"
            | "stream", "<", type, ",", mode, ">" ;
mode        = "finite" | "open" ;
api         = "api", name, "{", { read | update }, "}" ;
read        = "read", name, "(", [ typed_arguments ], ")", "->", type, ";" ;
update      = "update", name, "(", { typed_argument, "," },
              "input", ":", type, ")", "->", update_reply, ";" ;
typed_arguments = typed_argument, { ",", typed_argument } ;
typed_argument = argument_name, ":", type ;
update_reply = ( type | "void" ), [ "|", "Ack", "|", "Nack" ] ;
role        = "role", name, "{", { grant }, "}" ;
grant       = "allow", entities, ":", modes, ";" ;
entities    = "*" | name, { ",", name } ;
modes       = "*" | permission, { ",", permission } ;
permission  = "read" | "update" ;
request     = "request", [ name ], "{", branch, { branch }, "}" ;
branch      = name, "=", call, operations, [ selection ], ";" ;
call        = name, ".", name, "(", [ named_values ], ")" ;
operations  = { where }, [ take ] ;
where       = "|>", "where", string_literal, string_literal, [ bindings ] ;
bindings    = "with", "{", { name, ":", type, "=", literal, ";" }, "}" ;
take        = "|>", "take", positive_integer ;
selection   = "{", [ selection_item, { ",", selection_item } ], "}" ;
selection_item = name, [ alias ], operations, [ selection ]
               | dotted_path, [ alias ] ;
alias       = "as", name ;
dotted_path = name, ".", name, { ".", name } ;
```

Branch names are unique within a request block. Field names are unique within a model, and computed numbers increase strictly according to the algorithm in section 2; enum codes are unique within their enum. Union variant IDs are explicit and strictly increasing. Model, enum, and union names cannot collide. All type references are resolved after reading the document, so model declaration order does not matter; field order within a model affects numbering. An `argument_name` cannot be the reserved word `input`. The `Ack` and `Nack` names in `update_reply` describe protocol outcomes and are not exported application variants.

A `//` comment continues to the end of the line. A semicolon terminates a model field, enum member, union variant, read/update declaration, grant, with parameter, or request root branch. Inside a selection, items are comma-separated; a trailing comma is forbidden. An empty root block is allowed only for an update that suppresses application output. Reads of models/unions require nonempty projections. An alias precedes operations and selection. No further stages may follow a selection in this version.

Whether selection may be omitted in a root or nested pipeline is checked against the result type according to section 5. A nested pipeline begins with a direct field name; a multi-component dotted_path is used only for a pure projection. where and take are valid only for a non-null outer list/stream collection; this version does not include rules for handling a nullable collection before those stages. A selection recursively contains further selection_item values, so nesting depth is syntactically unbounded; the server limits the allowed cost and depth of a specific query.

Within a named union selection, item names denote variants and resolve to stable variant IDs. Their child selections project the variant payload; the ordinary model-field alias and pipeline rules do not rename a variant's identity. A 0.6 update operation has exactly one root branch, and its input is supplied through the dedicated SDK input channel rather than an ordinary named argument in `call`. The grammar describes declarations and projection syntax; it does not provide a textual parser or application stream producer.

Filtering a single object, resolver arguments for an individual field, explicit joins, computed expressions, additional operators, inter-branch dependencies, and transaction policies require further decisions. The retained 0.4 query syntax covers recursive projection and where/take pipelines over read-returned and nested collections; 0.6 adds update declarations and protocol input/output lifecycle.

## 9. Schema, Generated Adapter, and Data Representations

An explicit model is compatible with arbitrary projection: the client selects a subset of fields, while the server knows their validity and types. A response is a model projection, not a mandatory full serialization of all its fields. The server adapter is generated for application code and uses the specific query's plan; a separate adapter variant for every selected-field combination is unnecessary. The client may use a generic decoder or a separately generated SDK.

The adapter reads selected values and allowed dependencies required for relationship keys, filters, and access checks. Suitable bindings can therefore avoid loading unneeded data. If a handler returns an already assembled full entity, generation alone cannot remove loading already performed: that optimization needs support from the handler or source.

In binary profiles 0.4, 0.5, and 0.6, model result-record keys are numeric slots of a particular projection. After dotted paths are expanded and merged, each output field receives a slot 1..N in order of first occurrence; counting starts over at each nested level. Model field numbers and output slot numbers differ: for example, customer with model field ID 100 may occupy the second slot in `{ id, customer { name } }`. The plan retains the association between each slot, source field, alias, and child selection. Exact rules are in [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md); 0.6 adds the stable union variant IDs described above.

One plan emits logical events. The selected encoder turns them into binary frames or JSON records under [JSON_0_6.md](JSON_0_6.md). The JSON encoder and decoder own name-to-field and alias-to-slot mapping, including type validation; callers do not build entry-pair arrays. Input query form and response form are independent. In HTTP, Accept selects response encoding; other bindings use channel configuration or negotiation. This does not change query semantics or stream lifecycle.

A generic binary decoder parses types, values, and container boundaries without an API model. Restoring names from an original textual query uses that query and its projection-numbering rules. A numeric AST instead needs the descriptor or an already prepared layout to recover names. Validating allowed fields and exact API types requires the model contract, and the 0.6 session performs that binding. Aliases and the domain meaning of values cannot be recovered from a standalone numeric tree.

A computed model field ID identifies the source field in a specific model version and is used by generated dispatch. Response slots allow that field to be selected multiple times under different aliases without duplicate map keys. Binary-profile root branches receive indices 1..N in declaration order; the branch name remains in the local plan. These rules do not change the model-numbering algorithm or claim compatibility with the Protobuf format.

In [JSON profile 0.6](JSON_0_6.md), arguments, projections, and model values are dictionaries with declared names or selected aliases. JSONSession retains the selected descriptor and each operation's projection, so object-member order does not determine meaning. A JSON-originated selection may request the same field under distinct aliases; a native selection without an alias context cannot unambiguously encode repeated fields. Source profile 0.4 retains DSL text as a string. Numeric profiles 0.5 and 0.6 use API, method, argument, and field IDs; 0.6 selects a descriptor from the client's cache or obtained through discovery by its hash. The [JSON 0.3 design](JSON_STREAM.md) is historical. [SERVER_ADAPTER.md](SERVER_ADAPTER.md) describes the still-unimplemented generation and execution stages.

## Reference Sources

1. [Protocol Buffers: Do not reuse tag numbers](https://protobuf.dev/best-practices/dos-donts/) — a reference for a future, separate discussion of version compatibility and removed fields; not an additional condition on the current numbering algorithm.
2. [Protocol Buffers: Encoding](https://protobuf.dev/programming-guides/encoding/) — the distinction between field numbers, wire types, and schema information.

The remaining notation and its semantics are a Lita design proposal, not properties of an existing implementation.
