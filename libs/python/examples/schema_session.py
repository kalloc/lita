"""Runnable cached, cold-discovery and header-bound profile 0.6 sessions."""
from lita import (
    Descriptor, ProtocolSession, branch, connect, connected, discover, discovered,
    decode_event, encode_event, session_query,
)


model = Descriptor({
    1: 1,
    2: [{1: 1, 2: "Item", 3: [{1: 1, 2: "id", 3: "string"}]}],
    3: [{1: 1, 2: "Demo", 3: [{
        1: 1, 2: "get", 3: 1, 4: 1,
        5: [{1: 1, 2: "id", 3: "string"}], 6: "Item",
    }]}],
    4: [{1: "reader", 2: [{1: 1, 2: [1]}]}],
    5: {1: False, 2: "", 3: "", 4: [], 5: ["reader"], 6: "lita+jwt"},
})


def run(mode):
    server = ProtocolSession(model)
    client = ProtocolSession(None if mode == "discovery" else model, side="client")

    def exchange(direction, event):
        payload = encode_event(event, "0.6", direction)
        restored = decode_event(payload, "0.6", direction)
        server.accept(direction, restored)
        client.accept(direction, restored)
        print(mode, direction, "opcode", restored[1], "payload bytes", len(payload))

    if mode == "headers":
        # A real adapter exchanges and validates the Lita-Schema headers first.
        requested = accepted = model.contract
        server.bind_contract("control", requested, accepted)
        client.bind_contract("control", requested, accepted)
    else:
        if mode == "discovery":
            exchange("client", discover("schema"))
            exchange("server", discovered("schema", model))
        exchange("client", connect("control", model.contract))
        exchange("server", connected("control", model.contract))

    request = session_query("read", [branch(1, 1, {1: "item-1"}, [1])])
    assert 2 not in request[4]  # The connection already pins the schema hash.
    exchange("client", request)
    exchange("server", {1: 16, 2: "read", 3: 0, 6: [1], 7: 0})
    exchange("server", {1: 17, 2: "read", 3: 1, 8: 1, 9: {1: "item-1"}})
    exchange("server", {1: 21, 2: "read", 3: 2, 14: 0, 15: 0, 16: {
        1: {1: 1, 2: 1, 3: 0, 4: 0}, 2: {1: 0, 2: 0, 3: 0, 4: 0},
    }})
    assert server.finish() == client.finish() == "ready"


if __name__ == "__main__":
    for mode in ["cached", "discovery", "headers"]:
        run(mode)
