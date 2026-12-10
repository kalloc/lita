package lita

import (
	"bytes"
	"errors"
	"sort"
)

const MaxActiveStreams = 4096
const MaxStreamHistory = 100000

type streamState struct {
	parent   uint32
	active   bool
	nextItem uint64
	credit   uint64
	children []uint32
}

// Operation validates one logical operation. Apply calls must be serialized.
// Cancellation is observed, not executed; it never closes a transport.
type Operation struct {
	profile          Profile
	expectedContract []byte
	state            string
	failed           error
	requestID        string
	next             [2]uint64
	flow             uint64
	expectedBranches int
	roots            map[uint32]bool
	rootCounts       [4]uint64
	streamCounts     [4]uint64
	streams          map[uint32]*streamState
	activeStreams    int
	requestCancelled bool
}

func NewOperation(profile Profile, expectedContract []byte) (*Operation, error) {
	if profile == Session06 {
		return nil, errors.New("lita: profile 0.6 requires ProtocolSession schema negotiation and authorization")
	}
	if !validProfile(profile) {
		return nil, errors.New("lita: unsupported profile")
	}
	if expectedContract != nil && len(expectedContract) != 32 {
		return nil, errors.New("lita: expected contract must be 32 bytes")
	}
	return &Operation{profile: profile, expectedContract: append([]byte(nil), expectedContract...), state: "new", roots: make(map[uint32]bool), streams: make(map[uint32]*streamState)}, nil
}
func (o *Operation) State() string { return o.state }
func (o *Operation) Apply(direction Direction, event Map) (err error) {
	if o.failed != nil {
		return o.failed
	}
	defer func() {
		if err != nil {
			o.failed = err
		}
	}()
	if direction > ServerToClient {
		return errors.New("lita: operation requires direction")
	}
	if err = ValidateEvent(event, o.profile, direction); err != nil {
		return err
	}
	if o.state == "complete" || o.state == "rejected" {
		return errors.New("lita: event after terminal outcome")
	}
	op, _ := unsigned(event[1])
	seq, _ := unsigned(event[3])
	requestID := event[2].(string)
	if seq != o.next[direction] {
		return errors.New("lita: sequence gap or repetition")
	}
	if o.state == "new" {
		if direction != ClientToServer || op != OpQuery {
			return errors.New("lita: first event must be query")
		}
		o.requestID = requestID
		o.state = "pending"
		if options, present := event[5]; present {
			if flow, ok := options.(Map)[1]; ok {
				o.flow, _ = unsigned(flow)
			}
		}
		if o.profile == AST05 {
			selectValue := event[4].(Map)
			digest := selectValue[2].([]byte)
			if o.expectedContract != nil && !bytes.Equal(o.expectedContract, digest) {
				return errors.New("lita: contract fingerprint mismatch")
			}
			o.expectedBranches = len(selectValue[3].([]any))
		}
		o.next[direction]++
		return nil
	}
	if requestID != o.requestID {
		return errors.New("lita: request ID mismatch")
	}
	if direction == ClientToServer {
		switch op {
		case OpCancel:
			target, _ := unsigned(event[17])
			if target == 0 {
				o.requestCancelled = true
			} else {
				id, _ := unsigned(event[11])
				if _, ok := o.streams[uint32(id)]; !ok {
					return errors.New("lita: cancellation of unknown stream")
				}
			}
		case OpCredit:
			if o.state != "active" || o.flow != 1 {
				return errors.New("lita: credit not negotiated")
			}
			id, _ := unsigned(event[11])
			s := o.streams[uint32(id)]
			if s == nil || !s.active {
				return errors.New("lita: credit requires active stream")
			}
			items, _ := unsigned(event[18])
			if s.credit+items > 65535 {
				return errors.New("lita: outstanding credit exceeded")
			}
			s.credit += items
		default:
			return errors.New("lita: repeated query")
		}
		o.next[direction]++
		return nil
	}
	if o.state == "pending" {
		if op == OpReject {
			o.state = "rejected"
			o.next[direction]++
			return nil
		}
		if op != OpStart {
			return errors.New("lita: first response must be start or reject")
		}
		flow, _ := unsigned(event[7])
		if flow != o.flow {
			return errors.New("lita: start flow differs from query")
		}
		branches := event[6].([]any)
		if o.profile == AST05 && len(branches) != o.expectedBranches {
			return errors.New("lita: start branch count differs from query")
		}
		for _, branch := range branches {
			id, _ := unsigned(branch)
			o.roots[uint32(id)] = false
		}
		o.rootCounts[0] = uint64(len(branches))
		o.state = "active"
		o.next[direction]++
		return nil
	}
	if o.state != "active" {
		return errors.New("lita: invalid operation state")
	}
	switch op {
	case OpResult, OpError:
		id, _ := unsigned(event[8])
		done, exists := o.roots[uint32(id)]
		if !exists || done {
			return errors.New("lita: unknown or completed root")
		}
		if op == OpResult {
			if err = o.register(event[9], 0); err != nil {
				return err
			}
			o.rootCounts[1]++
		} else {
			errorCode := event[10].(Map)[1].(string)
			if errorCode == "CANCELLED" {
				o.rootCounts[3]++
			} else {
				o.rootCounts[2]++
			}
		}
		o.roots[uint32(id)] = true
	case OpStreamItem:
		id, _ := unsigned(event[11])
		s := o.streams[uint32(id)]
		if s == nil || !s.active {
			return errors.New("lita: item for unknown or closed stream")
		}
		itemSeq, _ := unsigned(event[12])
		if itemSeq != s.nextItem {
			return errors.New("lita: item sequence gap or repetition")
		}
		if o.flow == 1 {
			if s.credit == 0 {
				return errors.New("lita: stream credit exhausted")
			}
			s.credit--
		}
		if err = o.register(event[9], uint32(id)); err != nil {
			return err
		}
		s.nextItem++
	case OpStreamEnd:
		id, _ := unsigned(event[11])
		s := o.streams[uint32(id)]
		if s == nil || !s.active {
			return errors.New("lita: end for unknown or closed stream")
		}
		status, _ := unsigned(event[14])
		s.active = false
		o.activeStreams--
		o.streamCounts[status+1]++
	case OpComplete:
		if o.activeStreams != 0 {
			return errors.New("lita: complete while streams remain active")
		}
		for _, done := range o.roots {
			if !done {
				return errors.New("lita: complete before all roots")
			}
		}
		summary := event[16].(Map)
		for index, expected := range [][4]uint64{o.rootCounts, o.streamCounts} {
			counts := summary[uint32(index+1)].(Map)
			for i, want := range expected {
				got, _ := unsigned(counts[uint32(i+1)])
				if got != want {
					return errors.New("lita: summary differs from observed outcomes")
				}
			}
		}
		reason, _ := unsigned(event[15])
		if reason == 2 && !o.requestCancelled {
			return errors.New("lita: cancelled complete without request cancellation")
		}
		o.state = "complete"
	default:
		return errors.New("lita: event not allowed in active operation")
	}
	o.next[direction]++
	return nil
}
func (o *Operation) register(value any, parent uint32) error {
	switch v := value.(type) {
	case StreamRef:
		if _, exists := o.streams[v.ID]; exists {
			return errors.New("lita: stream ID reused")
		}
		if o.activeStreams >= MaxActiveStreams || len(o.streams) >= MaxStreamHistory {
			return errors.New("lita: stream budget exceeded")
		}
		o.streams[v.ID] = &streamState{parent: parent, active: true}
		if parent != 0 {
			o.streams[parent].children = append(o.streams[parent].children, v.ID)
		}
		o.streamCounts[0]++
		o.activeStreams++
	case []any:
		for _, child := range v {
			if err := o.register(child, parent); err != nil {
				return err
			}
		}
	case Map:
		for _, child := range v {
			if err := o.register(child, parent); err != nil {
				return err
			}
		}
	}
	return nil
}
func (o *Operation) ActiveDescendants(id uint32) ([]uint32, error) {
	if o.failed != nil {
		return nil, o.failed
	}
	if _, exists := o.streams[id]; !exists {
		return nil, errors.New("lita: unknown stream")
	}
	result := make([]uint32, 0)
	pending := []uint32{id}
	for len(pending) > 0 {
		current := pending[len(pending)-1]
		pending = pending[:len(pending)-1]
		s := o.streams[current]
		if s.active {
			result = append(result, current)
		}
		pending = append(pending, s.children...)
	}
	sort.Slice(result, func(i, j int) bool { return result[i] < result[j] })
	return result, nil
}
func (o *Operation) Finish() error {
	if o.failed != nil {
		return o.failed
	}
	if o.state != "complete" && o.state != "rejected" {
		o.failed = errors.New("lita: incomplete operation")
		return o.failed
	}
	return nil
}
