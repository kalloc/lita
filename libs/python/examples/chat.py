"""Runnable transport-neutral chat lifecycle: stream cancellation keeps the channel."""
from lita import (
    FrameDecoder, Operation, StreamRef, branch, field, query,
    encode_event, iter_frames,
)

contract_hash = bytes.fromhex("ace2d4ccccb0564bfdfff36515735ba392408cc3115327beb5bdfddc361574bd")
request_id = "req-chat-1"
request = query(request_id, contract_hash, [
    branch(1, 6, {1: "chat-42"}, [field(1), field(4, [field(1), field(3)])]),
])
operation = Operation(expected_contract=contract_hash)
operation.accept("client", request)
print("query payload:", encode_event(request, direction="client").hex())


def event(op, seq, fields):
    return {1: op, 2: request_id, 3: seq, **fields}


# Deterministic events from a simulated application resolver; no database needed.
server_events = [
    event(16, 0, {6: [1], 7: 0}),
    event(17, 1, {8: 1, 9: {1: "chat-42", 2: StreamRef(7, 1, 0)}}),
    event(19, 2, {11: 7, 12: 0, 9: {1: "message-1", 2: "The pizza is already on its way 🍕"}}),
    event(20, 3, {11: 7, 14: 2, 10: {1: "CANCELLED", 2: "Subscription cancelled"}}),
    event(21, 4, {14: 3, 15: 0, 16: {
        1: {1: 1, 2: 1, 3: 0, 4: 0},
        2: {1: 1, 2: 0, 3: 0, 4: 1},
    }}),
]

decoder = FrameDecoder(direction="server")
for frame in iter_frames(server_events, direction="server"):
    # Real channels may fragment anywhere. Here every chunk is at most 3 bytes.
    for offset in range(0, len(frame), 3):
        for incoming in decoder.feed(frame[offset:offset + 3]):
            operation.accept("server", incoming)
            print("received op", incoming[1], "seq", incoming[3])
            if incoming[1] == 19:
                cancel = event(33, 1, {17: 1, 11: 7})
                operation.accept("client", cancel)
                print("cancel payload:", encode_event(cancel, direction="client").hex())
                print("application should cancel tasks:", operation.active_descendants(7))

decoder.finish()
print("operation:", operation.finish())
print("The application may keep its WebSocket open for other request IDs.")
