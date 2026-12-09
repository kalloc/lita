package lita

import (
	"errors"
	"fmt"
	"math"
	"regexp"
)

type Direction uint8

const (
	ClientToServer Direction = iota
	ServerToClient
	AnyDirection
)
const (
	OpQuery      uint64 = 1
	OpStart      uint64 = 16
	OpResult     uint64 = 17
	OpError      uint64 = 18
	OpStreamItem uint64 = 19
	OpStreamEnd  uint64 = 20
	OpComplete   uint64 = 21
	OpReject     uint64 = 22
	OpCredit     uint64 = 32
	OpCancel     uint64 = 33
)

var requestIDPattern = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,64}$`)

func unsigned(value any) (uint64, bool) {
	switch v := value.(type) {
	case uint:
		return uint64(v), true
	case uint8:
		return uint64(v), true
	case uint16:
		return uint64(v), true
	case uint32:
		return uint64(v), true
	case uint64:
		return v, true
	case int:
		if v >= 0 {
			return uint64(v), true
		}
	case int8:
		if v >= 0 {
			return uint64(v), true
		}
	case int16:
		if v >= 0 {
			return uint64(v), true
		}
	case int32:
		if v >= 0 {
			return uint64(v), true
		}
	case int64:
		if v >= 0 {
			return uint64(v), true
		}
	}
	return 0, false
}
func number(value any, min, max uint64) (uint64, error) {
	v, ok := unsigned(value)
	if !ok || v < min || v > max {
		return 0, errors.New("lita: invalid integer field")
	}
	return v, nil
}
func requiredKeys(value any, required, optional []uint32) (Map, error) {
	m, ok := value.(Map)
	if !ok {
		return nil, errors.New("lita: expected numeric Map")
	}
	allowed := make(map[uint32]bool, len(required)+len(optional))
	for _, key := range required {
		allowed[key] = true
		if _, ok = m[key]; !ok {
			return nil, fmt.Errorf("lita: missing field %d", key)
		}
	}
	for _, key := range optional {
		allowed[key] = true
	}
	for key := range m {
		if !allowed[key] {
			return nil, fmt.Errorf("lita: unexpected field %d", key)
		}
	}
	return m, nil
}
func errorValue(value any) (Map, error) {
	m, err := requiredKeys(value, []uint32{1, 2}, []uint32{3})
	if err != nil {
		return nil, err
	}
	code, ok := m[1].(string)
	if !ok || code == "" {
		return nil, errors.New("lita: invalid error code")
	}
	if _, ok = m[2].(string); !ok {
		return nil, errors.New("lita: invalid error message")
	}
	if v, exists := m[3]; exists {
		if _, ok = v.(bool); !ok {
			return nil, errors.New("lita: invalid retryable")
		}
	}
	return m, nil
}
func hasStreamRef(v any) bool {
	switch x := v.(type) {
	case StreamRef:
		return true
	case []any:
		for _, child := range x {
			if hasStreamRef(child) {
				return true
			}
		}
	case Map:
		for _, child := range x {
			if hasStreamRef(child) {
				return true
			}
		}
	}
	return false
}

// ValidateEvent checks the value budget, direction, negotiated query profile,
// and event shape. It does not resolve application model IDs or execute a DSL.
func ValidateEvent(event Map, profile Profile, direction Direction) error {
	if _, err := Encode(event); err != nil {
		return err
	}
	return validateEvent(event, profile, direction)
}
func (c *Codec) EncodeEvent(event Map, profile Profile, direction Direction) ([]byte, error) {
	wire, err := c.Encode(event)
	if err != nil {
		return nil, err
	}
	if err = validateEvent(event, profile, direction); err != nil {
		return nil, err
	}
	return wire, nil
}
func (c *Codec) DecodeEvent(wire []byte, profile Profile, direction Direction) (Map, error) {
	value, err := c.Decode(wire)
	if err != nil {
		return nil, err
	}
	event, ok := value.(Map)
	if !ok {
		return nil, errors.New("lita: event must be a Map")
	}
	if err = validateEvent(event, profile, direction); err != nil {
		return nil, err
	}
	return event, nil
}

func validateEvent(event Map, profile Profile, direction Direction) error {
	if !validProfile(profile) || direction > AnyDirection {
		return errors.New("lita: unsupported profile or direction")
	}
	if profile == Session06 {
		return validateEvent06(event, direction)
	}
	op, err := number(event[1], 1, 255)
	if err != nil {
		return err
	}
	required := []uint32{1, 2, 3}
	optional := []uint32{255}
	client := op == OpQuery || op == OpCredit || op == OpCancel
	if direction != AnyDirection && client != (direction == ClientToServer) {
		return errors.New("lita: event direction mismatch")
	}
	switch op {
	case OpQuery:
		required = append(required, 4)
		optional = append(optional, 5)
	case OpStart:
		required = append(required, 6, 7)
	case OpResult:
		required = append(required, 8, 9)
	case OpError:
		required = append(required, 8, 10)
	case OpStreamItem:
		required = append(required, 11, 12, 9)
		optional = append(optional, 13)
	case OpStreamEnd:
		required = append(required, 11, 14)
		optional = append(optional, 10)
	case OpComplete:
		required = append(required, 14, 15, 16)
	case OpReject:
		required = append(required, 10)
	case OpCredit:
		required = append(required, 11, 18)
	case OpCancel:
		required = append(required, 17)
		optional = append(optional, 11)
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
	if meta, present := event[255]; present {
		if _, ok := meta.(Map); !ok {
			return errors.New("lita: metadata must be a Map")
		}
	}
	for key, value := range event {
		if key != 9 || op != OpResult && op != OpStreamItem {
			if hasStreamRef(value) {
				return errors.New("lita: StreamRef only permitted in result/item data")
			}
		}
	}
	if op == OpQuery {
		if seq != 0 {
			return errors.New("lita: query seq must be zero")
		}
		if profile == Source04 {
			m, err := requiredKeys(event[4], []uint32{1, 2}, nil)
			if err != nil {
				return err
			}
			if m[1] != "lita/0.4" {
				return errors.New("lita: invalid source notation")
			}
			source, ok := m[2].(string)
			if !ok || source == "" {
				return errors.New("lita: source must be a nonempty string")
			}
		} else {
			if err = validateAST(event[4]); err != nil {
				return err
			}
		}
		if options, present := event[5]; present {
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
		return nil
	}
	if op == OpStart {
		if seq != 0 {
			return errors.New("lita: start seq must be zero")
		}
		branches, ok := event[6].([]any)
		if !ok || len(branches) == 0 {
			return errors.New("lita: nonempty branches required")
		}
		for i, value := range branches {
			v, err := number(value, 1, math.MaxUint32)
			if err != nil || v != uint64(i+1) {
				return errors.New("lita: branches must be 1..N")
			}
		}
		_, err = number(event[7], 0, 1)
		return err
	}
	if op == OpResult || op == OpError {
		if _, err = number(event[8], 1, math.MaxUint32); err != nil {
			return err
		}
	}
	if op == OpError || op == OpReject {
		if op == OpReject && seq != 0 {
			return errors.New("lita: reject seq must be zero")
		}
		_, err = errorValue(event[10])
		return err
	}
	if op == OpStreamItem || op == OpStreamEnd || op == OpCredit {
		if _, err = number(event[11], 1, math.MaxUint32); err != nil {
			return err
		}
	}
	if op == OpStreamItem {
		if _, err = number(event[12], 0, MaxSafeInteger); err != nil {
			return err
		}
		if position, present := event[13]; present {
			_, err = number(position, 0, MaxSafeInteger)
		}
		return err
	}
	if op == OpStreamEnd {
		status, err := number(event[14], 0, 2)
		if err != nil {
			return err
		}
		failure, present := event[10]
		if status == 0 {
			if present {
				return errors.New("lita: successful stream end cannot contain error")
			}
			return nil
		}
		if !present {
			return errors.New("lita: failed stream end requires error")
		}
		m, err := errorValue(failure)
		if err != nil {
			return err
		}
		if (status == 2) != (m[1] == "CANCELLED") {
			return errors.New("lita: stream cancellation code/status mismatch")
		}
		return nil
	}
	if op == OpCredit {
		_, err = number(event[18], 1, 65535)
		return err
	}
	if op == OpCancel {
		target, err := number(event[17], 0, 1)
		if err != nil {
			return err
		}
		stream, present := event[11]
		if target == 0 {
			if present {
				return errors.New("lita: request cancellation cannot contain stream ID")
			}
			return nil
		}
		if !present {
			return errors.New("lita: stream cancellation requires stream ID")
		}
		_, err = number(stream, 1, math.MaxUint32)
		return err
	}
	if op == OpComplete {
		status, err := number(event[14], 0, 3)
		if err != nil {
			return err
		}
		reason, err := number(event[15], 0, 2)
		if err != nil {
			return err
		}
		m, err := requiredKeys(event[16], []uint32{1, 2}, nil)
		if err != nil {
			return err
		}
		var success, failed, cancelled uint64
		for _, key := range []uint32{1, 2} {
			counts, err := requiredKeys(m[key], []uint32{1, 2, 3, 4}, nil)
			if err != nil {
				return err
			}
			v := [4]uint64{}
			for i := range v {
				v[i], err = number(counts[uint32(i+1)], 0, MaxSafeInteger)
				if err != nil {
					return err
				}
			}
			if v[1]+v[2]+v[3] != v[0] {
				return errors.New("lita: inconsistent summary totals")
			}
			success += v[1]
			failed += v[2]
			cancelled += v[3]
		}
		if reason == 2 {
			if status != 2 {
				return errors.New("lita: cancelled reason requires cancelled status")
			}
		} else {
			expected := uint64(0)
			if failed+cancelled > 0 {
				expected = 1
				if success > 0 {
					expected = 3
				}
			}
			if status != expected {
				return errors.New("lita: complete status disagrees with outcomes")
			}
		}
	}
	return nil
}
func validateAST(value any) error {
	m, err := requiredKeys(value, []uint32{1, 2, 3}, nil)
	if err != nil {
		return err
	}
	format, err := number(m[1], 1, 1)
	if err != nil || format != 1 {
		return errors.New("lita: unsupported AST format")
	}
	digest, ok := m[2].([]byte)
	if !ok || len(digest) != 32 {
		return errors.New("lita: contract fingerprint must be 32 bytes")
	}
	branches, ok := m[3].([]any)
	if !ok || len(branches) == 0 {
		return errors.New("lita: nonempty AST branches required")
	}
	for _, value := range branches {
		branch, err := requiredKeys(value, []uint32{1, 2, 3, 4}, nil)
		if err != nil {
			return err
		}
		for _, key := range []uint32{1, 2} {
			if _, err = number(branch[key], 1, math.MaxUint32); err != nil {
				return err
			}
		}
		if _, ok = branch[3].(Map); !ok {
			return errors.New("lita: arguments must be a Map")
		}
		if err = validateSelection(branch[4]); err != nil {
			return err
		}
	}
	return nil
}
func validateSelection(value any) error {
	selection, ok := value.([]any)
	if !ok || len(selection) == 0 {
		return errors.New("lita: nonempty selection required")
	}
	for _, field := range selection {
		if _, ok := unsigned(field); ok {
			if _, err := number(field, 1, math.MaxUint32); err != nil {
				return err
			}
			continue
		}
		nested, err := requiredKeys(field, []uint32{1, 2}, nil)
		if err != nil {
			return err
		}
		if _, err = number(nested[1], 1, math.MaxUint32); err != nil {
			return err
		}
		if err = validateSelection(nested[2]); err != nil {
			return err
		}
	}
	return nil
}

func Query(requestID string, contract []byte, branches []any) Map {
	return Map{1: OpQuery, 2: requestID, 3: uint64(0), 4: Map{1: uint64(1), 2: append([]byte(nil), contract...), 3: branches}}
}
func SourceQuery(requestID, source string) Map {
	return Map{1: OpQuery, 2: requestID, 3: uint64(0), 4: Map{1: "lita/0.4", 2: source}}
}
func CancelStream(requestID string, seq uint64, streamID uint32) Map {
	return Map{1: OpCancel, 2: requestID, 3: seq, 11: streamID, 17: uint64(1)}
}
func CancelRequest(requestID string, seq uint64) Map {
	return Map{1: OpCancel, 2: requestID, 3: seq, 17: uint64(0)}
}

func Field(id uint32, children ...any) (any, error) {
	if id == 0 {
		return nil, errors.New("lita: field ID must be positive")
	}
	if len(children) == 0 {
		return id, nil
	}
	nested := Map{1: id, 2: children}
	// This public helper can receive caller-created cycles or oversized values.
	// Bound the whole tree before the semantic selection recursion.
	if _, err := Encode(nested); err != nil {
		return nil, err
	}
	if err := validateSelection([]any{nested}); err != nil {
		return nil, err
	}
	return nested, nil
}
func Branch(apiID, methodID uint32, args Map, selection []any) (Map, error) {
	b := Map{1: apiID, 2: methodID, 3: args, 4: selection}
	q := Query("validation", make([]byte, 32), []any{b})
	if err := ValidateEvent(q, AST05, ClientToServer); err != nil {
		return nil, err
	}
	return b, nil
}
func NewQuery(requestID string, contract []byte, branches []any, flow uint8) (Map, error) {
	q := Query(requestID, contract, branches)
	if flow != 0 {
		q[5] = Map{1: flow}
	}
	if err := ValidateEvent(q, AST05, ClientToServer); err != nil {
		return nil, err
	}
	return q, nil
}
