# Lita: Queries as Numeric Binary Trees

**Status:** numeric AST format `1` is implemented in the [SDKs for Go, JavaScript/TypeScript, and Python](../libs/README.md), 2026-12-09. The SDKs default to MessagePack wire **0.5**; source profile **0.4** is selected explicitly. The exact prefix, WebSocket subprotocol, media type, and validation rules are specified in [libs/SDK_CONTRACT.md](../libs/SDK_CONTRACT.md). The historical `lita/query-ast/0.5` experiment and its limited measurement adapter are preserved separately; the executor is not implemented.

This document describes standalone **0.5** ASTs and their historical measurements.
New [0.6 sessions](PROTOCOL_0_6.md) select a descriptor by hash at connection
establishment, bind IDs and values against that descriptor, and may omit the
repeated AST hash. Discovery is optional when a client already has the descriptor;
[SCHEMA_NEGOTIATION.md](SCHEMA_NEGOTIATION.md) defines that revised session contract.
The 0.5 encoding and measured sizes below remain unchanged.

Current [JSON 0.6](JSON_0_6.md) is a separate implemented representation of those
sessions. It uses ordinary named dictionaries for arguments, selections, and
model values, and maps names/aliases through the selected descriptor and local
request plan. It is not the historical benchmark's JSON AST adapter below.

## What Changes

A binary query transmits the numbers of APIs, methods, arguments, and selected fields. It contains no DSL source string. The generic SDK accepts a numeric tree and provides helpers to construct it. The historical measurement adapter additionally accepts a named tree and converts it to a numeric tree using its descriptor; this model binding is not part of the generic SDK.

This removes a limitation of the earlier measurement: for the order-and-chat query, the DSL string accounted for 475 of the first MessagePack message's 509 bytes. The new first query takes **191 bytes**, including the 32-byte contract fingerprint; the previous JSON with DSL takes 566 bytes. Detailed sizes and measurements are in [QUERY_BENCHMARKS.md](../benchmarks/reports/QUERY_BENCHMARKS.md).

Below, `{ 1: value }` denotes a map with an **integer key**. This is diagnostic notation, not JSON with the string key `"1"`.

## Contract and Numbers

[benchmarks/query-contract.json](../benchmarks/query-contract.json) defines the models, enums, APIs, methods, arguments, and their numeric IDs for the measurement example. Its SDK copy is in [libs/contracts/pizza-query.json](../libs/contracts/pizza-query.json). API and method numbers are explicit; they are not derived from JavaScript object traversal order during a query. The generic SDK checks ID shape and range; checking IDs against the published model remains an application responsibility.

| Object | ID / rule |
| --- | --- |
| API `Pizza` | 1 |
| Method `order` | 1 |
| Method `orders` | 2 |
| Method `payment` | 3 |
| Method `menu` | 4 |
| Method `stock` | 5 |
| Method `conversation` | 6 |
| Method `order_history` | 7 |
| Method `order_changes` | 8 |
| Argument `id` of methods `order` / `conversation` | 1 within the respective method |
| Model fields | Numbers from `pizza-model.lita`; an omitted number = previous number + 1 |

For example, `Order` has fields `id=1`, `status=2`, `customer=100`, `items=101`, `total=102`, and `events=103`. Numbering is separate inside `Customer`: `id=1`, `name=2`, `user=3`. A nested selection changes the model context; each field does not need a globally unique number.

Once published, numbers are part of the contract. A removed ID should not be reused, and an existing ID's meaning should not be changed. Generation must record implicit numbering in the descriptor so that later model edits do not silently renumber fields.

### Fingerprint

Every AST 0.5 query contains a 32-byte contract fingerprint. In this example, it is the SHA-256 of the descriptor's **exact published bytes**. The file contains 4213 UTF-8 bytes, with no trailing newline. This is not a general canonicalization algorithm for arbitrary JSON: changing formatting or key order in the file changes its fingerprint.

```text
SHA-256: ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd
Base64:  rOLUzMywVkv9//NlFXNbo5JAjMMRUye+tb393DYVdL0=
```

Binary carries the 32 bytes as MessagePack `bin`; the historical harness's named JSON AST represents them as a Base64 string. Loading the descriptor and computing the hash take place before measurement. Transmission of the descriptor itself is not included in these sizes: both sides already have it.

The legacy 0.5 operation API validates the fingerprint's type and length. If `expectedContract` is set, it also checks equality with the expected bytes. That API does not bind every ID to a model. The current 0.6 session API adds descriptor binding, loading through discovery or a local cache, and negotiation by hash.

## Message Shape

```text
Query = {
  1: 1,                 // op = query
  2: requestId,         // string: a value, not a field name
  3: 0,                 // first client seq
  4: {
    1: 1,               // format = AST-v1
    2: contractHash,    // bin, exactly 32 bytes
    3: [Branch, ...]
  }
}

Branch = {
  1: apiId,
  2: methodId,
  3: { argumentId: value, ... },
  4: Selection
}

Selection = [Field, ...]
Field = fieldId | { 1: fieldId, 2: Selection }
```

A leaf field is transmitted as a single number. A nested model, list of models, or stream of models is transmitted as a field number and child selection. The result type itself, including `stream<Message,open>`, is determined by the contract. The query does not repeat its textual name.

Branch order assigns `branchId` values starting at 1. The order of `Selection` items assigns output slots starting at 1. A model field ID and an output slot number serve different purposes; see [NUMERIC_PROJECTIONS.md](NUMERIC_PROJECTIONS.md).

A selection is an explicitly ordered array. The generic SDK already allows repeated selection of one `fieldId`, including with different child selections; each occurrence occupies its own output slot. Textual aliases and processing stages are not encoded in this AST form.

The historical measurement's compact named JSON AST supports only unique fields and preserves JavaScript key insertion order. Its reverse adapter rejects repeated fields because a named object cannot preserve those occurrences. This is a limitation of the old adapter, not of the generic SDK or numeric AST.

## Exact Small Example

Selection: `Pizza.order(id: "order-000000") { id, status, customer { name } }`.

The historical measurement's named JSON text, **260 UTF-8 bytes**, without spaces or a newline. This is a harness representation, not a separate SDK JSON wire profile:

```json
{"op":1,"requestId":"req-query-0","seq":0,"select":{"format":1,"contract":"rOLUzMywVkv9//NlFXNbo5JAjMMRUye+tb393DYVdL0=","branches":[{"api":"Pizza","method":"order","args":{"id":"order-000000"},"selection":{"id":true,"status":true,"customer":{"name":true}}}]}}
```

Its numeric structure:

```text
{
  1: 1,
  2: "req-query-0",
  3: 0,
  4: {
    1: 1,
    2: <32 SHA-256 bytes>,
    3: [{
      1: 1,
      2: 1,
      3: { 1: "order-000000" },
      4: [1, 2, { 1: 100, 2: [2] }]
    }]
  }
}
```

MessagePack, **90 bytes**; this is the complete payload:

```text
00000000: 84 01 01 02 ab 72 65 71 2d 71 75 65 72 79 2d 30  .....req-query-0
00000010: 03 00 04 83 01 01 02 c4 20 ac e2 d4 cc cc b0 56  ........ ......V
00000020: 4b fd ff f3 65 15 73 5b a3 92 40 8c c3 11 53 27  K...e.s[..@...S'
00000030: be b5 bd fd dc 36 15 74 bd 03 91 84 01 01 02 01  .....6.t........
00000040: 03 81 01 ac 6f 72 64 65 72 2d 30 30 30 30 30 30  ....order-000000
00000050: 04 93 01 02 82 01 64 02 91 02                    ......d...
```

The names `Pizza`, `order`, `customer`, and `name` are absent from binary. The strings `req-query-0` and `order-000000` remain: they are query values. The descriptor is not transmitted as a hidden dictionary inside the message.

Unformatted source files: [JSON](../benchmarks/query-results/examples/small_order-named.json), [binary](../benchmarks/query-results/examples/small_order.bin), [hex](../benchmarks/query-results/examples/small_order.xxd.txt). For order and chat: [JSON](../benchmarks/query-results/examples/full_screen-named.json), [binary](../benchmarks/query-results/examples/full_screen.bin), [hex](../benchmarks/query-results/examples/full_screen.xxd.txt).

## Where Schema, Names, and Aliases Remain

A generic MessagePack decoder can parse numbers, strings, byte buffers, arrays, and maps without a Lita model. To know that number `100` means `Order.customer`, the server needs a contract. Schemaless therefore refers to **parsing the container**, not to the absence of an agreement about ID meanings.

The local branch names `order` and `chat` are included in neither the measurement's named AST nor its binary counterpart. The client associates them with branch positions. Historical JSON with DSL includes these aliases, so it is shown only as the original size-comparison baseline.

AST 0.5 uses numeric result addressing. The current JSON 0.6 codec instead retains aliases in named projection dictionaries and maps result keys through that local context. Those rules do not change the legacy 0.5 wire profile or the benchmark adapter's limits. MessagePack support does not imply automatic compatibility with every previous `Accept` variant.

## Implemented Scope

### Generic SDK

Following the user's choice, ordinary MessagePack and libraries for Go, JavaScript/TypeScript, and Python are implemented. They include:

- Encoding and decoding of numeric maps, scalars, and explicit `StreamRef`, `I64`, `U64`, `BigInt`, and `Decimal`, with type, UTF-8, duplicate-key, and limit checks.
- Event and AST structure validation, `field`, `branch`, and `query` helpers, and nested ordered selections with repeated IDs.
- Byte framing with an incremental decoder and immediate delivery of completed frames.
- A lifecycle tracker for independent results, nested streams, credit, cancellation, `complete`/`reject`, and EOF.

Exact rules, including the boundary of structural AST validation, are in [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md). The full shared corpus performs **2316 checks** across the three implementations; run it with [libs/run_tests.py](../libs/run_tests.py).

The legacy generic operation API neither binds IDs to a model nor executes a query. Current 0.6 sessions implement model binding; a source notation parser, filters, executor, server codegen, and network sockets remain future stages. Selecting a stream field does not by itself start its source: the application publishes a `StreamRef` and subsequent events.

### Historical Measurement Adapter

The preserved harness adapter supports representations of read-method calls from its descriptor, `string` and `u32` arguments, scalar fields, and recursive projections of models, lists, and streams. Selecting a stream field does not open a stream in the benchmark: it contains no executor. Historical sources and measured payloads are unchanged.

Filters, processing stages, repeated field representations with aliases, data writes, and a source notation parser are not implemented. Unknown branch keys/stages are rejected. Named-to-numeric tree conversion validates fields and arguments; the reverse adapter rejects unknown IDs and repeated fields that cannot be represented losslessly in the compact named object.

The harness's JSON named decode validates the header, fingerprint, and methods; its numeric IR decode validates the numeric header, fingerprint, and branch shape. These fast measurement paths are not complete validators for untrusted input. The generic SDK separately implements strict wire and AST shape validation, and current 0.6 sessions add semantic validation of models and arguments against the selected descriptor.

## Versions and Transport

In wire 0.4, `select` means `{1: notation, 2: source}`. In wire 0.5, it means `{1: format, 2: contract, 3: branches}`. The SDK defaults to 0.5; profile 0.4 is enabled explicitly. These forms are not mixed under one agreed wire profile and are not detected automatically from the contents.

`lita/query-ast/0.5` remains the name of the historical experiment, which measured payloads without HTTP/WebSocket/pipe framing. The current version 0.5 bindings to a prefix, WebSocket subprotocol, and HTTP media type are already specified in [SDK_CONTRACT.md](../libs/SDK_CONTRACT.md). A byte stream uses a prefix and frame length; WebSocket uses one encoded event per binary message, without an additional prefix/length. The SDK implements these byte transformations, while the application opens and manages the network connection.

Results, subscriptions, and cancellation retain the shared lifecycle. Equality with an expected fingerprint can be checked through `expectedContract`; full network negotiation of the application model is outside the SDK.
