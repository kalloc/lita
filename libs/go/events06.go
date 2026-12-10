package lita

import (
	"bytes"
	"errors"
	"math"
)

const (
	OpDiscover      uint64 = 2
	OpAuth          uint64 = 3
	OpUpdate        uint64 = 4
	OpConnect       uint64 = 5
	OpDiscovered    uint64 = 23
	OpAuthenticated uint64 = 24
	OpAuthError     uint64 = 25
	OpAck           uint64 = 26
	OpNack          uint64 = 27
	OpConnected     uint64 = 28
	OpInput         uint64 = 34
	OpInputEnd      uint64 = 35
	AckNone         uint8  = 0
	AckOptional     uint8  = 1
	AckRequired     uint8  = 2
	ModeRead        uint32 = 1
	ModeUpdate      uint32 = 2
)

func copyMap(value Map) Map {
	out := make(Map, len(value))
	for key, child := range value {
		out[key] = child
	}
	return out
}

func stringList(value any, nonempty bool) ([]string, error) {
	items, ok := value.([]any)
	if !ok || nonempty && len(items) == 0 {
		return nil, errors.New("lita: expected string array")
	}
	out := make([]string, len(items))
	seen := make(map[string]bool)
	for i, item := range items {
		text, ok := item.(string)
		if !ok || text == "" || seen[text] {
			return nil, errors.New("lita: invalid or duplicate string array entry")
		}
		seen[text] = true
		out[i] = text
	}
	return out, nil
}

func stringArray(items []string) []any {
	out := make([]any, len(items))
	for i, item := range items {
		out[i] = item
	}
	return out
}

func validatePrincipal(value any) error {
	m, err := requiredKeys(value, []uint32{1, 2, 3}, nil)
	if err != nil {
		return err
	}
	if subject, ok := m[1].(string); !ok || subject == "" {
		return errors.New("lita: invalid principal subject")
	}
	if _, err = stringList(m[2], false); err != nil {
		return err
	}
	_, err = number(m[3], 0, MaxSafeInteger)
	return err
}

func validateEvent06(event Map, direction Direction) error {
	op, err := number(event[1], 1, 255)
	if err != nil {
		return err
	}
	if op == OpStart || op == OpResult || op == OpError || op == OpStreamItem || op == OpStreamEnd || op == OpComplete || op == OpReject || op == OpCredit || op == OpCancel {
		return validateEvent(event, AST05, direction)
	}
	required, optional := []uint32{1, 2, 3}, []uint32{255}
	client := op == OpQuery || op == OpDiscover || op == OpAuth || op == OpUpdate || op == OpConnect || op == OpInput || op == OpInputEnd
	if direction != AnyDirection && client != (direction == ClientToServer) {
		return errors.New("lita: event direction mismatch")
	}
	switch op {
	case OpDiscover:
		optional = append(optional, 24)
	case OpConnect, OpConnected:
		required = append(required, 24)
	case OpDiscovered:
		required = append(required, 19, 24)
	case OpAuth:
		required = append(required, 20)
	case OpAuthenticated:
		required = append(required, 21)
	case OpAuthError:
		required = append(required, 10)
	case OpUpdate:
		required = append(required, 4, 22)
		optional = append(optional, 5, 9)
	case OpQuery:
		required = append(required, 4)
		optional = append(optional, 5)
	case OpInput:
		required = append(required, 23, 9)
	case OpInputEnd, OpAck:
		required = append(required, 23)
	case OpNack:
		required = append(required, 23, 10)
	default:
		return errors.New("lita: unknown operation")
	}
	if _, err = requiredKeys(event, required, optional); err != nil {
		return err
	}
	id, ok := event[2].(string)
	if !ok || !requestIDPattern.MatchString(id) {
		return errors.New("lita: invalid request ID")
	}
	seq, err := number(event[3], 0, MaxSafeInteger)
	if err != nil {
		return err
	}
	if meta, exists := event[255]; exists {
		if _, ok := meta.(Map); !ok {
			return errors.New("lita: metadata must be a Map")
		}
	}
	for _, value := range event {
		if hasStreamRef(value) {
			return errors.New("lita: StreamRef only permitted in server result/item data")
		}
	}
	if (op == OpDiscover || op == OpDiscovered || op == OpConnect || op == OpConnected || op == OpQuery || op == OpUpdate) && seq != 0 {
		return errors.New("lita: initial event sequence must be zero")
	}
	if (op == OpAuth || op == OpAuthenticated || op == OpAuthError) && seq != 1 {
		return errors.New("lita: authentication sequence must be one")
	}
	switch op {
	case OpDiscover, OpConnect, OpConnected:
		if value, exists := event[24]; exists {
			if hash, ok := value.([]byte); !ok || len(hash) != 32 {
				return errors.New("lita: schema hash must be 32 bytes")
			}
		}
	case OpDiscovered:
		value, ok := event[19].(Map)
		if !ok {
			return errors.New("lita: descriptor must be a Map")
		}
		d, err := NewDescriptor(value)
		if err != nil {
			return err
		}
		hash, ok := event[24].([]byte)
		if !ok || !bytes.Equal(hash, d.Contract()) {
			return errors.New("lita: discovery contract fingerprint mismatch")
		}
	case OpAuth:
		token, ok := event[20].(string)
		if !ok || len(token) == 0 || len(token) > 16384 {
			return errors.New("lita: invalid token size")
		}
		for i := range token {
			if token[i] > 127 {
				return errors.New("lita: token must be ASCII")
			}
		}
	case OpAuthenticated:
		return validatePrincipal(event[21])
	case OpAuthError, OpNack:
		if _, err = errorValue(event[10]); err != nil {
			return err
		}
	case OpQuery, OpUpdate:
		if err = validateSessionAST(event[4], op == OpUpdate); err != nil {
			return err
		}
		if op == OpUpdate {
			if _, err = number(event[22], 0, 2); err != nil {
				return err
			}
		}
		if options, exists := event[5]; exists {
			m, err := requiredKeys(options, nil, []uint32{1})
			if err != nil {
				return err
			}
			if flow, exists := m[1]; exists {
				if _, err = number(flow, 0, 1); err != nil {
					return err
				}
			}
		}
	}
	if op == OpInput || op == OpInputEnd || op == OpAck || op == OpNack {
		minimum := uint64(0)
		if op == OpInput {
			minimum = 1
		}
		_, err = number(event[23], minimum, 100000)
	}
	return err
}

func validateSessionAST(value any, update bool) error {
	m, err := requiredKeys(value, []uint32{1, 3}, []uint32{2})
	if err != nil {
		return err
	}
	if _, err = number(m[1], 1, 1); err != nil {
		return err
	}
	if value, exists := m[2]; exists {
		if hash, ok := value.([]byte); !ok || len(hash) != 32 {
			return errors.New("lita: contract fingerprint must be 32 bytes")
		}
	}
	branches, ok := m[3].([]any)
	if !ok || len(branches) == 0 || update && len(branches) != 1 {
		return errors.New("lita: query requires branches; update requires exactly one branch")
	}
	for _, branch := range branches {
		b, err := requiredKeys(branch, []uint32{1, 2, 3, 4}, nil)
		if err != nil {
			return err
		}
		for _, key := range []uint32{1, 2} {
			if _, err = number(b[key], 1, math.MaxUint32); err != nil {
				return err
			}
		}
		if _, ok := b[3].(Map); !ok {
			return errors.New("lita: arguments must be a Map")
		}
		selection, ok := b[4].([]any)
		if !ok {
			return errors.New("lita: selection must be an array")
		}
		if !update || len(selection) > 0 {
			if err = validateSelection(selection); err != nil {
				return err
			}
		}
	}
	return nil
}

func Discover(requestID string) Map { return Map{1: OpDiscover, 2: requestID, 3: uint64(0)} }

// DiscoverContract invokes built-in discovery for one content-addressed schema version.
func DiscoverContract(requestID string, requestedHash []byte) Map {
	event := Discover(requestID)
	event[24] = append([]byte(nil), requestedHash...)
	return event
}
func Discovered(requestID string, descriptor *Descriptor) Map {
	return Map{1: OpDiscovered, 2: requestID, 3: uint64(0), 19: descriptor.Wire(), 24: descriptor.Contract()}
}
func Connect(requestID string, requestedHash []byte) Map {
	return Map{1: OpConnect, 2: requestID, 3: uint64(0), 24: append([]byte(nil), requestedHash...)}
}
func Connected(requestID string, acceptedHash []byte) Map {
	return Map{1: OpConnected, 2: requestID, 3: uint64(0), 24: append([]byte(nil), acceptedHash...)}
}

// SessionQuery omits the per-operation hash; ProtocolSession must first bind the schema.
func SessionQuery(requestID string, branches []any, flow uint8) (Map, error) {
	event := Map{1: OpQuery, 2: requestID, 3: uint64(0), 4: Map{1: uint64(1), 3: branches}}
	if flow != 0 {
		event[5] = Map{1: flow}
	}
	if err := ValidateEvent(event, Session06, ClientToServer); err != nil {
		return nil, err
	}
	return event, nil
}

// SessionUpdate uses the connection's pinned schema and otherwise follows Update.
func SessionUpdate(requestID string, branch Map, ackMode uint8, input ...any) (Map, error) {
	if len(input) > 1 {
		return nil, errors.New("lita: update accepts at most one initial input")
	}
	event := Map{1: OpUpdate, 2: requestID, 3: uint64(0), 4: Map{1: uint64(1), 3: []any{branch}}, 22: ackMode}
	if len(input) == 1 {
		event[9] = input[0]
	}
	if err := ValidateEvent(event, Session06, ClientToServer); err != nil {
		return nil, err
	}
	return event, nil
}
func Auth(requestID, token string) Map { return Map{1: OpAuth, 2: requestID, 3: uint64(1), 20: token} }
func Authenticated(requestID string, principal Principal) Map {
	return Map{1: OpAuthenticated, 2: requestID, 3: uint64(1), 21: principal.Wire()}
}
func Input(requestID string, seq, packetID uint64, data any) Map {
	return Map{1: OpInput, 2: requestID, 3: seq, 23: packetID, 9: data}
}
func InputEnd(requestID string, seq, lastPacketID uint64) Map {
	return Map{1: OpInputEnd, 2: requestID, 3: seq, 23: lastPacketID}
}
func Ack(requestID string, seq, packetID uint64) Map {
	return Map{1: OpAck, 2: requestID, 3: seq, 23: packetID}
}
func Nack(requestID string, seq, packetID uint64, failure Map) Map {
	return Map{1: OpNack, 2: requestID, 3: seq, 23: packetID, 10: failure}
}
func Update(requestID string, contract []byte, branch Map, ackMode uint8, input ...any) (Map, error) {
	if len(input) > 1 {
		return nil, errors.New("lita: update accepts at most one initial input")
	}
	event := Query(requestID, contract, []any{branch})
	event[1] = OpUpdate
	event[22] = ackMode
	if len(input) == 1 {
		event[9] = input[0]
	}
	if err := ValidateEvent(event, Session06, ClientToServer); err != nil {
		return nil, err
	}
	return event, nil
}

// UpdateBranch permits an empty result selection for an acknowledgment-only
// update. Method and argument binding happens inside ProtocolSession.
func UpdateBranch(apiID, methodID uint32, args Map, selection []any) (Map, error) {
	branch := Map{1: apiID, 2: methodID, 3: args, 4: selection}
	if _, err := Update("validation", make([]byte, 32), branch, AckNone); err != nil {
		return nil, err
	}
	return branch, nil
}
func Variant(id uint32, value any) (Map, error) {
	if id == 0 {
		return nil, errors.New("lita: variant ID must be positive")
	}
	result := Map{1: id, 2: value}
	_, err := Encode(result)
	return result, err
}
