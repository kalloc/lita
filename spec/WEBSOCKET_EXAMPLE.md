# Lita: JSON Stream over WebSocket Example

**Date:** 2026-12-09. **Status:** an illustration of the current contract; the server is not yet implemented. Delays are illustrative.

One query returns three independent root branches: order, payment, and chat. chat contains a new_messages stream. Each response object below is sent as a separate text WebSocket message; timestamps appear only in the explanations.

## 1. Selecting the JSON Representation

The [WebSocket binding](TRANSPORTS.md) selects the experimental subprotocol lita.v0.3.json. Example browser connection:

```javascript
const socket = new WebSocket("wss://example.test/lita", "lita.v0.3.json");
```

Subprotocol selection occurs during the handshake through the WebSocket mechanism. The query object is sent after the connection opens. One WebSocket message defines an event boundary; this transport requires no LF delimiter. Special-value rules come from [JSON_STREAM.md](JSON_STREAM.md).

## 2. Query

```text
request OrderAndChat {
    order = Pizza.order(id: "order-105") {
        id,
        customer { name }
    };

    payment = Pizza.payment(order_id: "order-105") {
        id
    };

    chat = Pizza.conversation(id: "chat-42") {
        id,
        new_messages |> take 2 {
            id,
            text
        }
    };
}
```

take 2 keeps the stream declared as open but ends this instance after two matching messages. If they do not arrive, take alone imposes no completion deadline.

The client WebSocket message payload:

```json
{
  "op": 1,
  "requestId": "req-ws-1",
  "seq": 0,
  "select": {
    "notation": "lita/0.4",
    "source": "request OrderAndChat {\n    order = Pizza.order(id: \"order-105\") {\n        id,\n        customer { name }\n    };\n\n    payment = Pizza.payment(order_id: \"order-105\") {\n        id\n    };\n\n    chat = Pizza.conversation(id: \"chat-42\") {\n        id,\n        new_messages |> take 2 {\n            id,\n            text\n        }\n    };\n}"
  }
}
```

Client seq=0 and server seq=0 belong to different directions of the same operation.

## 3. Timeline

| Illustrative time | Response seq | Event |
|---:|---:|---|
| 0 ms | 0 | start: three branches accepted |
| 20 ms | 1 | result: order ready |
| 60 ms | 2 | result: chat ready, message stream declared |
| 120 ms | 3 | stream_item: first message, payment still loading |
| 850 ms | 4 | result: payment ready |
| 1200 ms | 5 | stream_item: second message |
| 1201 ms | 6 | stream_end: take 2 reached |
| 1202 ms | 7 | complete: entire operation finished |


## 4. Server Messages

### 0 ms — start: Three Branches Accepted

```json
{
  "op": 16,
  "requestId": "req-ws-1",
  "seq": 0,
  "branches": [
    "order",
    "payment",
    "chat"
  ],
  "flow": "transport"
}
```

### 20 ms — result: Order Ready

```json
{
  "op": 17,
  "requestId": "req-ws-1",
  "seq": 1,
  "branchId": "order",
  "data": {
    "id": "order-105",
    "customer": {
      "name": "Anna"
    }
  }
}
```

### 60 ms — result: Chat Ready, Message Stream Declared

```json
{
  "op": 17,
  "requestId": "req-ws-1",
  "seq": 2,
  "branchId": "chat",
  "data": {
    "id": "chat-42",
    "new_messages": {
      "$lita": [
        "stream",
        1,
        1,
        0
      ]
    }
  }
}
```

### 120 ms — stream_item: First Message, Payment Still Loading

```json
{
  "op": 19,
  "requestId": "req-ws-1",
  "seq": 3,
  "streamId": 1,
  "itemSeq": 0,
  "data": {
    "id": "msg-1",
    "text": "Order accepted"
  }
}
```

### 850 ms — result: Payment Ready

```json
{
  "op": 17,
  "requestId": "req-ws-1",
  "seq": 4,
  "branchId": "payment",
  "data": {
    "id": "payment-105"
  }
}
```

### 1200 ms — stream_item: Second Message

```json
{
  "op": 19,
  "requestId": "req-ws-1",
  "seq": 5,
  "streamId": 1,
  "itemSeq": 1,
  "data": {
    "id": "msg-2",
    "text": "The pizza is in the oven"
  }
}
```

### 1201 ms — stream_end: take 2 Reached

```json
{
  "op": 20,
  "requestId": "req-ws-1",
  "seq": 6,
  "streamId": 1,
  "status": "success"
}
```

### 1202 ms — complete: Entire Operation Finished

```json
{
  "op": 21,
  "requestId": "req-ws-1",
  "seq": 7,
  "status": "success",
  "reason": "finished",
  "summary": {
    "roots": {
      "total": 3,
      "succeeded": 3,
      "failed": 0,
      "cancelled": 0
    },
    "streams": {
      "opened": 1,
      "succeeded": 1,
      "failed": 0,
      "cancelled": 0
    }
  }
}
```

## 5. How the Client Sees the Result

At 20 ms, the order can be displayed. At 60 ms, the client receives chat and registers StreamRef ID 1. Its form {"$lita":["stream",1,1,0]} means streamId=1, mode=open, order=source. At 120 ms, the first chat message can already be displayed while the payment branch is still unfinished.

At 850 ms, all three root results have arrived. The operation remains active because new_messages is still open. The second item arrives at 1200 ms, after which take 2 ends the stream and complete becomes valid.

The result for chat finishes retrieval of that root's ordinary part, not its nested stream. complete applies to requestId=req-ws-1; the WebSocket connection can continue serving other operations.

Removing take 2 lets messages continue arriving according to the open source's contract, while complete waits for every active stream to end or be cancelled. Ordinary nested fields selected within one value must still be ready before that value is published.

## 6. Message Files

- [websocket-request.json](../examples/websocket-request.json) — one client query object.
- [websocket-response.jsonl](../examples/websocket-response.jsonl) — eight server payloads in send order.

Each jsonl line represents the payload of one WebSocket message. The LF separator belongs to the example file format and is not a required part of the WebSocket payload. Ordering has been checked against seq, stream declarations, itemSeq, and summary; this example does not measure real delays or network executor behavior.

Subprotocols and messages are described in [WHATWG WebSockets](https://websockets.spec.whatwg.org/#the-websocket-interface) and [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455.html). Lita defines the subprotocol names and event format used here.
