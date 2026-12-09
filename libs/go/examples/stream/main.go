// This example supplies transport-independent events. The application owns I/O.
package main

import (
	"fmt"
	"log"

	lita "lita.local/sdk"
)

func main() {
	branch, err := lita.Branch(1, 6, lita.Map{1: "chat-42"}, []any{uint64(1), uint64(4)})
	if err != nil {
		log.Fatal(err)
	}
	query, err := lita.NewQuery("chat-1", make([]byte, 32), []any{branch}, 0)
	if err != nil {
		log.Fatal(err)
	}
	codec := lita.DefaultCodec()
	operation, err := lita.NewOperation(lita.AST05, make([]byte, 32))
	if err != nil {
		log.Fatal(err)
	}
	if err = operation.Apply(lita.ClientToServer, query); err != nil {
		log.Fatal(err)
	}
	serverEvents := []lita.Map{
		{1: lita.OpStart, 2: "chat-1", 3: uint64(0), 6: []any{uint64(1)}, 7: uint64(0)},
		{1: lita.OpResult, 2: "chat-1", 3: uint64(1), 8: uint64(1), 9: lita.Map{1: "chat-42", 2: lita.StreamRef{ID: 1, Mode: 1, Order: 0}}},
		{1: lita.OpStreamItem, 2: "chat-1", 3: uint64(2), 11: uint64(1), 12: uint64(0), 9: lita.Map{1: "message-1", 2: "Pizza is ready"}},
	}
	for _, event := range serverEvents {
		wire, err := codec.EncodeEvent(event, lita.AST05, lita.ServerToClient)
		if err != nil {
			log.Fatal(err)
		}
		// One such payload is one binary WebSocket message; no prefix is added.
		decoded, err := codec.DecodeEvent(wire, lita.AST05, lita.ServerToClient)
		if err != nil {
			log.Fatal(err)
		}
		if err = operation.Apply(lita.ServerToClient, decoded); err != nil {
			log.Fatal(err)
		}
		fmt.Printf("event %v: %d bytes\n", decoded[1], len(wire))
	}
	// Cancel is a command. It does not close the WebSocket or invent stream_end.
	if err = operation.Apply(lita.ClientToServer, lita.CancelStream("chat-1", 1, 1)); err != nil {
		log.Fatal(err)
	}
	active, err := operation.ActiveDescendants(1)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("application should cancel tasks %v; state remains %s\n", active, operation.State())
}
