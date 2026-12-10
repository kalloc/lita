// This local exchange demonstrates protocol validation, not a network server.
package main

import (
	"fmt"
	"log"

	lita "lita.local/sdk"
)

func main() {
	field := lita.Map{1: 1, 2: "value", 3: "u32"}
	schema := lita.Map{
		1: 1,
		2: []any{lita.Map{1: 1, 2: "State", 3: []any{field}}, lita.Map{1: 2, 2: "Patch", 3: []any{field}}},
		3: []any{lita.Map{1: 1, 2: "Counter", 3: []any{lita.Map{1: 1, 2: "update", 3: 2, 4: 1, 5: []any{}, 6: "stream<State,finite>", 7: "stream<Patch,finite>"}}}},
		4: []any{lita.Map{1: "uploader", 2: []any{lita.Map{1: 1, 2: []any{1, 2}}}}},
		5: lita.Map{1: false, 2: "", 3: "", 4: []any{}, 5: []any{"uploader"}, 6: "lita+jwt"},
	}
	descriptor, err := lita.NewDescriptor(schema)
	if err != nil {
		log.Fatal(err)
	}
	session, err := lita.NewProtocolSession(lita.ProtocolSessionOptions{Descriptor: descriptor})
	if err != nil {
		log.Fatal(err)
	}
	branch, err := lita.UpdateBranch(1, 1, lita.Map{}, []any{1})
	if err != nil {
		log.Fatal(err)
	}
	update, err := lita.SessionUpdate("write-1", branch, lita.AckRequired)
	if err != nil {
		log.Fatal(err)
	}
	event := func(op uint64, seq uint64, extra lita.Map) lita.Map {
		m := lita.Map{1: op, 2: "write-1", 3: seq}
		for key, value := range extra {
			m[key] = value
		}
		return m
	}
	steps := []struct {
		direction lita.Direction
		event     lita.Map
	}{
		// Both peers already have the descriptor: only its hash is negotiated.
		// A cold client can first invoke Discover("schema") / Discovered("schema", descriptor).
		{lita.ClientToServer, lita.Connect("control", descriptor.Contract())},
		{lita.ServerToClient, lita.Connected("control", descriptor.Contract())},
		{lita.ClientToServer, update},
		{lita.ServerToClient, event(lita.OpStart, 0, lita.Map{6: []any{1}, 7: 0})},
		{lita.ServerToClient, event(lita.OpResult, 1, lita.Map{8: 1, 9: lita.StreamRef{ID: 7}})},
		{lita.ClientToServer, lita.Input("write-1", 1, 1, lita.Map{1: 42})},
		{lita.ServerToClient, lita.Ack("write-1", 2, 1)},
		{lita.ClientToServer, lita.Input("write-1", 2, 3, lita.Map{1: 84})},
		{lita.ServerToClient, lita.Nack("write-1", 3, 2, lita.Map{1: "MISSING", 2: "Input packet 2 was skipped"})},
		{lita.ClientToServer, lita.InputEnd("write-1", 3, 3)},
		{lita.ServerToClient, lita.Nack("write-1", 4, 3, lita.Map{1: "REJECTED", 2: "Application rejected packet 3"})},
		{lita.ServerToClient, event(lita.OpStreamItem, 5, lita.Map{11: 7, 12: 0, 9: lita.Map{1: 42}})},
		{lita.ServerToClient, event(lita.OpStreamEnd, 6, lita.Map{11: 7, 14: 0})},
		{lita.ServerToClient, event(lita.OpComplete, 7, lita.Map{14: 0, 15: 0, 16: lita.Map{1: lita.Map{1: 1, 2: 1, 3: 0, 4: 0}, 2: lita.Map{1: 1, 2: 1, 3: 0, 4: 0}}})},
	}
	codec := lita.DefaultCodec()
	for _, step := range steps {
		wire, err := codec.EncodeEvent(step.event, lita.Session06, step.direction)
		if err != nil {
			log.Fatal(err)
		}
		decoded, err := codec.DecodeEvent(wire, lita.Session06, step.direction)
		if err != nil {
			log.Fatal(err)
		}
		if err = session.Accept(step.direction, decoded); err != nil {
			log.Fatal(err)
		}
		direction := "client"
		if step.direction == lita.ServerToClient {
			direction = "server"
		}
		fmt.Printf("%s op=%v seq=%v (%d bytes)\n", direction, decoded[1], decoded[3], len(wire))
	}
	if err = session.Finish(); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Session %s; %d active operations\n", session.State(), session.ActiveOperations())
}
