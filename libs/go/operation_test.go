package lita

import (
	"bytes"
	"testing"
)

func fixtureQuery() Map {
	return Query("case-1", make([]byte, 32), []any{Map{1: uint64(1), 2: uint64(1), 3: Map{1: "order-1"}, 4: []any{uint64(1)}}})
}
func response(op, seq uint64, fields Map) Map {
	e := Map{1: op, 2: "case-1", 3: seq}
	for k, v := range fields {
		e[k] = v
	}
	return e
}
func complete(seq, status, reason uint64, roots, streams [4]uint64) Map {
	counts := func(v [4]uint64) Map { return Map{1: v[0], 2: v[1], 3: v[2], 4: v[3]} }
	return response(OpComplete, seq, Map{14: status, 15: reason, 16: Map{1: counts(roots), 2: counts(streams)}})
}
func apply(t *testing.T, o *Operation, d Direction, e Map) {
	t.Helper()
	if err := o.Apply(d, e); err != nil {
		t.Fatal(err)
	}
}
func TestNestedStreamsOutliveParentAndCancellation(t *testing.T) {
	o, _ := NewOperation(AST05, make([]byte, 32))
	apply(t, o, ClientToServer, fixtureQuery())
	apply(t, o, ServerToClient, response(OpStart, 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	apply(t, o, ServerToClient, response(OpResult, 1, Map{8: uint64(1), 9: StreamRef{10, 1, 0}}))
	apply(t, o, ServerToClient, response(OpStreamItem, 2, Map{11: uint64(10), 12: uint64(0), 9: Map{1: StreamRef{11, 1, 0}}}))
	apply(t, o, ServerToClient, response(OpStreamEnd, 3, Map{11: uint64(10), 14: uint64(0)}))
	apply(t, o, ClientToServer, CancelStream("case-1", 1, 10))
	desc, err := o.ActiveDescendants(10)
	if err != nil || len(desc) != 1 || desc[0] != 11 {
		t.Fatalf("descendants:%v %v", desc, err)
	}
	apply(t, o, ServerToClient, response(OpStreamItem, 4, Map{11: uint64(11), 12: uint64(0), 9: "in flight"}))
	apply(t, o, ServerToClient, response(OpStreamEnd, 5, Map{11: uint64(11), 14: uint64(2), 10: Map{1: "CANCELLED", 2: "cancelled child"}}))
	apply(t, o, ServerToClient, complete(6, 3, 0, [4]uint64{1, 1, 0, 0}, [4]uint64{2, 1, 0, 1}))
	if o.State() != "complete" || o.Finish() != nil {
		t.Fatal("not complete")
	}
	if err = o.Apply(ClientToServer, CancelRequest("case-1", 2)); err == nil {
		t.Fatal("terminal operation accepted event")
	}
	if o.Finish() == nil {
		t.Fatal("failed tracker revived")
	}
}
func TestCreditAndPoisonedState(t *testing.T) {
	q := fixtureQuery()
	q[5] = Map{1: uint64(1)}
	o, _ := NewOperation(AST05, nil)
	apply(t, o, ClientToServer, q)
	apply(t, o, ServerToClient, response(OpStart, 0, Map{6: []any{uint64(1)}, 7: uint64(1)}))
	apply(t, o, ServerToClient, response(OpResult, 1, Map{8: uint64(1), 9: StreamRef{1, 1, 0}}))
	apply(t, o, ClientToServer, Map{1: OpCredit, 2: "case-1", 3: uint64(1), 11: uint64(1), 18: uint64(1)})
	apply(t, o, ServerToClient, response(OpStreamItem, 2, Map{11: uint64(1), 12: uint64(0), 9: nil}))
	if err := o.Apply(ServerToClient, response(OpStreamItem, 3, Map{11: uint64(1), 12: uint64(1), 9: nil})); err == nil {
		t.Fatal("credit underflow accepted")
	}
	if err := o.Apply(ServerToClient, response(OpStreamEnd, 3, Map{11: uint64(1), 14: uint64(0)})); err == nil {
		t.Fatal("poisoned tracker revived")
	}
}
func TestCancellationBeforeStartAndRace(t *testing.T) {
	for _, cancelled := range []bool{false, true} {
		o, _ := NewOperation(AST05, nil)
		apply(t, o, ClientToServer, fixtureQuery())
		apply(t, o, ClientToServer, CancelRequest("case-1", 1))
		apply(t, o, ServerToClient, response(OpStart, 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
		if cancelled {
			apply(t, o, ServerToClient, response(OpError, 1, Map{8: uint64(1), 10: Map{1: "CANCELLED", 2: "stopped"}}))
			apply(t, o, ServerToClient, complete(2, 2, 2, [4]uint64{1, 0, 0, 1}, [4]uint64{}))
		} else {
			apply(t, o, ServerToClient, response(OpResult, 1, Map{8: uint64(1), 9: nil}))
			apply(t, o, ServerToClient, complete(2, 0, 0, [4]uint64{1, 1, 0, 0}, [4]uint64{}))
		}
		if o.Finish() != nil {
			t.Fatal("race did not complete")
		}
	}
}
func TestRejectAndIncomplete(t *testing.T) {
	o, _ := NewOperation(AST05, nil)
	apply(t, o, ClientToServer, fixtureQuery())
	apply(t, o, ServerToClient, response(OpReject, 0, Map{10: Map{1: "BAD_QUERY", 2: "no"}}))
	if o.State() != "rejected" || o.Finish() != nil {
		t.Fatal("reject not terminal")
	}
	other, _ := NewOperation(AST05, nil)
	apply(t, other, ClientToServer, fixtureQuery())
	if other.Finish() == nil {
		t.Fatal("EOF before terminal accepted")
	}
	wrong, _ := NewOperation(AST05, bytes.Repeat([]byte{1}, 32))
	if wrong.Apply(ClientToServer, fixtureQuery()) == nil {
		t.Fatal("wrong contract accepted")
	}
}
func TestEventValidation(t *testing.T) {
	if ValidateEvent(fixtureQuery(), AST05, ClientToServer) != nil {
		t.Fatal("valid query")
	}
	source := SourceQuery("case-1", "request X {}")
	if ValidateEvent(source, Source04, ClientToServer) != nil {
		t.Fatal("source profile")
	}
	if ValidateEvent(source, AST05, ClientToServer) == nil {
		t.Fatal("profile guessed")
	}
	source[4].(Map)[2] = ""
	if ValidateEvent(source, Source04, ClientToServer) == nil {
		t.Fatal("empty source")
	}
	bad := complete(2, 0, 0, [4]uint64{1, 0, 1, 0}, [4]uint64{})
	if ValidateEvent(bad, AST05, ServerToClient) == nil {
		t.Fatal("bad status accepted")
	}
	q := fixtureQuery()
	q[255] = Map{1: StreamRef{1, 0, 0}}
	if ValidateEvent(q, AST05, ClientToServer) == nil {
		t.Fatal("metadata stream accepted")
	}
}
func TestFramingEverySplitAndClosedDecoder(t *testing.T) {
	codec := DefaultCodec()
	events := []Map{fixtureQuery(), response(OpReject, 0, Map{10: Map{1: "BAD_QUERY", 2: "no"}})}
	wire, err := codec.EncodeFrames(AST05, AnyDirection, events)
	if err != nil {
		t.Fatal(err)
	}
	for split := 0; split <= len(wire); split++ {
		decoder, _ := NewFrameDecoder(AST05)
		first, err := decoder.Feed(wire[:split])
		if err != nil {
			t.Fatal(err)
		}
		second, err := decoder.Feed(wire[split:])
		if err != nil {
			t.Fatal(err)
		}
		if len(first)+len(second) != 2 || decoder.Finish() != nil {
			t.Fatalf("split%d", split)
		}
		if _, err = decoder.Feed(nil); err == nil {
			t.Fatal("feed after finish")
		}
	}
	decoder, _ := NewFrameDecoder(AST05)
	total := 0
	for _, b := range wire {
		events, err := decoder.Feed([]byte{b})
		if err != nil {
			t.Fatal(err)
		}
		total += len(events)
	}
	if total != 2 || decoder.Finish() != nil {
		t.Fatal("bytewise framing")
	}
	for _, bad := range [][]byte{wire[:7], wire[:len(wire)-1], append([]byte{'L', 'I', 'T', 'A', 0, 5, 1, 0}, 0, 0, 0, 0)} {
		d, _ := NewFrameDecoder(AST05)
		_, err = d.Feed(bad)
		if err == nil {
			err = d.Finish()
		}
		if err == nil {
			t.Fatal("invalid frame accepted")
		}
		if _, err = d.Feed(wire); err == nil {
			t.Fatal("poisoned frame decoder revived")
		}
	}
}

func TestFieldHelperRejectsCyclesAndDeepSelections(t *testing.T) {
	cycle := Map{1: uint64(1)}
	cycle[2] = []any{cycle}
	if _, err := Field(1, cycle); err == nil {
		t.Fatal("Field accepted cyclic selection")
	}
	var child any = uint64(1)
	for i := 0; i < 65; i++ {
		child = Map{1: uint64(1), 2: []any{child}}
	}
	if _, err := Field(1, child); err == nil {
		t.Fatal("Field accepted excessively deep selection")
	}
	if _, err := Field(1, Map{1: uint64(2), 2: []any{uint64(3)}}); err != nil {
		t.Fatalf("valid nested selection failed: %v", err)
	}
}
