# Lita: Numeric Result Projections

> The source-normalization design below is historical. Current [0.6 sessions](PROTOCOL_0_6.md)
> implement descriptor-bound numeric projections. [JSON 0.6](JSON_0_6.md) uses
> named dictionaries, with aliases and local slot/stream plans maintained by the
> encoder and decoder; JSON member order does not determine meaning.

**Date:** 2026-12-09. **Version:** numeric-projections-draft-0.1. **Applicability:** binary profile 0.4 and notation 0.4. **Status:** design; no implementation.

This document defines the numeric keys of selected data for [NUMERIC_WIRE.md](NUMERIC_WIRE.md). The root and stream lifecycle is unchanged. The [notation](NOTATION.md) defines valid selections, while this document defines their deterministic mapping into a response. JSON profile lita-0.3 retains named keys.

## 1. Three Distinct Identifiers

| Identifier | Scope | Purpose |
|---|---|---|
| Model field ID | A particular model and contract version | Access to the source field through the server descriptor |
| Output slot | One normalized selection block | The numeric field key in a result record |
| streamId | One running operation | The address of a specific stream instance |

A model field ID follows the established model rule: start at 1, an implicit value is the previous value plus 1, and an explicit number must be strictly greater than the previous one. This algorithm is unchanged. Restructuring a model may change automatic numbers in the next contract version.

Output slots always form the sequence 1..N; the user does not assign them in query text. They are not tied to the model and are not reused across different layouts merely because names match. Each child block starts numbering at 1.

## 2. Normalization and Slot Assignment

Notation validation and normalization take place before numbering. The algorithm for one block is:

1. Visit items in their written order, from left to right.
2. An ordinary direct selection creates one output node. Its name is the alias, when present, or otherwise the source field name. Its pipeline and child block belong specifically to this node.
3. Expand a pure dotted path into a chain of output nodes. A path alias renames only the final component. Merge shared implicit prefixes of pure paths; an existing node retains its first occurrence's position, and new children are appended in order of first occurrence.
4. Reject repeated leaves and output-name conflicts according to the notation rules. An explicit block or pipeline cannot be implicitly merged with a pure path under the same output name. For example, `user.id, user { name }` remains an error.
5. Assign numbers 1..N to direct output nodes in the resulting order. Recursively apply the same algorithm to every child block.

Model validation resolves source names to model field IDs. For each slot, the plan stores the source field, output name, processing stages, and child layout. Slot assignment does not require the numeric values of model field IDs. Sorting nodes by name, model number, or readiness time is forbidden.

For example:

```lita
{
    customer.name,
    id,
    customer.id,
    total.currency,
    total.minor
}
```

The equivalent normalized block is:

```lita
{
    customer { name, id },
    id,
    total { currency, minor }
}
```

| Level | Slots |
|---|---|
| Order | 1 = customer, 2 = id, 3 = total |
| customer | 1 = name, 2 = id |
| total | 1 = currency, 2 = minor |

Filtering and take do not renumber fields. Two texts with the same normalized output order produce the same numbering; reordering outputs may change it.

## 3. Relationship to Model Numbers

In the demonstration Order model, the field numbers are id = 1, customer = 100, and total = 102. For this query:

```lita
request Screen {
    purchase = Pizza.order(id: "order-105") {
        id,
        customer { name },
        total { minor, currency }
    };
}
```

the plan retains the following mapping:

| Order output slot | Model field ID | Output name |
|---:|---:|---|
| 1 | 1 | id |
| 2 | 100 | customer |
| 3 | 102 | total |

The numeric data record has the following form. This is diagnostic map notation, not JSON; I64 denotes a special wire-profile type.

```text
{
    1: "order-105",
    2: { 1: "Anna" },
    3: { 1: I64(129900), 2: "RUB" }
}
```

Number 100 is not a response key in this projection. In the plan, slot 2 accesses model field 100; its output name customer is known from the query.

## 4. Aliases and Repeated Representations

The same source field may be selected multiple times under different output names when the notation permits it:

```lita
{
    id as first,
    id as second,
    profile { avatar_url }
}
```

Here slots 1 and 2 refer to one model field ID but remain separate outputs. An example User response is:

```text
{
    1: "user-7",
    2: "user-7",
    3: { 1: "https://example.test/avatar.png" }
}
```

Two projections of the same ordinary list or model under different aliases also receive separate slots, pipelines, and child layouts. For example, `items as names { name }, items as quantities { quantity }` preserves two results. A shared source field does not permit merging them into one key.

The restriction on repeated selection of a source stream is unchanged: aliases and slots do not authorize two consumers of one source within a branch. Validation uses source paths after alias resolution.

## 5. Nested Values and Streams

For each selected value, the encoder preserves its containers:

- A model with a child selection becomes the numeric record for that layout.
- A list retains its array; the child layout applies to every item, including recursively nested containers of an allowed type.
- A stream carries a StreamRef; the child layout applies to subsequent `stream_item.data` values for that instance.
- null remains null. Nested fields of an absent nullable model are not evaluated.
- A scalar or enum without a child selection is passed as an ordinary value of the corresponding wire type. No artificial record with slot 1 is wrapped around it.

Slots describe an item's shape, not its position in a collection. All items of one list/stream result use the same layout; different concrete owners of a field may have different streamId values at the same slot number.

On receiving a StreamRef at a root or selected field, the client associates its streamId with the child projection at that position before processing further events. Nested StreamRef values in items are registered in the same way. As a result, `stream_item` does not repeat field names, aliases, or the entire model description.

A non-null projected object contains exactly one key for each expected slot 1..N. A missing, repeated, or extra slot is a shape mismatch. A selected nullable field is transmitted as null; omitting its key does not indicate waiting or an absent value. Map pair order does not affect slot numbers and does not replace keys.

The decoder does not guess a name for an unknown slot, ignore a conflict, or continue emitting such an object as valid. Checking API types, such as distinguishing an expected list from a model, requires the contract descriptor; restoring names alone does not replace that check.

## 6. Root Branches

Binary query roots have branchId values 1..N in declaration order. The client retains the association between each index and root alias. Numbering is preserved regardless of response order or the success of individual branches:

```lita
request Screen {
    order = Pizza.order(id: "order-105") { id };
    payment = Pizza.payment(order_id: "order-105") { id };
    chat = Pizza.conversation(id: "chat-42") {
        id,
        new_messages { id, text }
    };
}
```

Here order = 1, payment = 2, and chat = 3. If chat is ready before payment, its result still addresses branch 3. Emitting a new branch or reassigning an index by readiness order is forbidden. A single-operation HTTP route has one branch with index 1 and local name result.

In the binary profile, `start.branches` lists the indices of declared roots. The receiver checks them against the query; a result/error with an unknown index or repeated outcome is not a valid response. Full event rules remain in the wire contract.

## 7. What the Client Needs to Know

A generic decoder obtains a numeric tree without an API model: the codec and wire extensions determine value types and boundaries. Restoring names requires the original query or an already normalized layout. Such a layout can be built from the selection text without the full model descriptor; the server still checks the query against its own contract.

Without a query or layout, the decoder keeps numbers as numbers. It cannot guess whether slot 1 means id, name, or an alias, nor recover a field's domain meaning from its value alone. Client SDK generation remains optional; it can add type checking and convenient interfaces.

JSON lita-0.3 uses output names. One server plan can write named JSON or numeric binary 0.4. A standalone binary → named JSON converter needs root layouts and registered stream projections; a protocol-code table alone is insufficient.

The source form of the query is retained: DSL and arbitrary filter text are transmitted as string values. The profile therefore removes names from binary map keys and repeated response structure, but does not promise that query source contains no names. Numeric ASTs and API method/argument numbers are not introduced here. No hidden dictionary carrying names with each response is used.
