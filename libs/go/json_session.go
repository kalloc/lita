package lita

import (
	"encoding/hex"
	"encoding/json"
	"math"
)

// JSONSessionOptions uses the same policy, schema cache and clock as the native session.
type JSONSessionOptions = ProtocolSessionOptions

// JSONSession maps named JSON through the schema and local request projections.
// Encode and Decode each validate and accept one event. Use one sequential codec
// for both directions of a logical session; do not Accept the event a second time.
type JSONSession struct {
	session    *ProtocolSession
	operations map[string]*jsonOperation
	failed     error
	closed     bool
}

func NewJSONSession(options JSONSessionOptions) (*JSONSession, error) {
	session, err := NewProtocolSession(options)
	if err != nil {
		return nil, err
	}
	return &JSONSession{session: session, operations: make(map[string]*jsonOperation)}, nil
}

func (s *JSONSession) State() string                { return s.session.State() }
func (s *JSONSession) ActiveOperations() int        { return s.session.ActiveOperations() }
func (s *JSONSession) Roles() []string              { return s.session.Roles() }
func (s *JSONSession) Descriptor() *Descriptor      { return s.session.Descriptor() }
func (s *JSONSession) Principal() *Principal        { return s.session.Principal() }
func (s *JSONSession) PendingPrincipal() *Principal { return s.session.PendingPrincipal() }
func (s *JSONSession) Subject() string {
	if principal := s.session.Principal(); principal != nil {
		return principal.Subject
	}
	return ""
}
func (s *JSONSession) Contract() []byte {
	if !s.session.bound {
		return nil
	}
	return s.session.descriptor.Contract()
}

func (s *JSONSession) fail(err error) error {
	if s.failed == nil {
		s.failed = err
		s.session.failed = err
		s.session.state = "failed"
	}
	return s.failed
}

func (s *JSONSession) open() error {
	if s.failed != nil {
		return s.failed
	}
	if s.closed {
		return s.fail(jsonError("session is closed"))
	}
	return nil
}

func (s *JSONSession) BindContract(controlID string, requested, accepted []byte) error {
	if err := s.open(); err != nil {
		return err
	}
	if err := s.session.BindContract(controlID, requested, accepted); err != nil {
		return s.fail(err)
	}
	return nil
}

func (s *JSONSession) Finish() error {
	if err := s.open(); err != nil {
		return err
	}
	if err := s.session.Finish(); err != nil {
		return s.fail(err)
	}
	s.closed = true
	return nil
}

func jsonEnvelopeNames(op uint64) map[uint32]string {
	names := map[uint32]string{1: "op", 2: "requestId", 3: "seq", 4: "select", 5: "options", 6: "branches", 7: "flow",
		8: "branchId", 9: "data", 10: "error", 11: "streamId", 12: "itemSeq", 13: "position", 14: "status", 15: "reason",
		16: "summary", 17: "target", 18: "items", 19: "descriptor", 20: "token", 21: "principal", 22: "ackMode",
		23: "packetId", 24: "contract", 255: "meta"}
	if op == OpInputEnd {
		names[23] = "lastPacketId"
	}
	return names
}

func jsonNativeHash(value any) (string, error) {
	hash, ok := value.([]byte)
	if !ok || len(hash) != 32 {
		return "", jsonError("contract must be bin32")
	}
	return hex.EncodeToString(hash), nil
}

func (s *JSONSession) eventData(event Map, operation *jsonOperation, value any, encode bool, added map[uint32]*jsonProjection) (any, error) {
	if operation == nil || len(operation.branches) == 0 {
		return nil, jsonError("data has no request projection")
	}
	op, _ := unsigned(event[1])
	descriptor := s.session.descriptor
	switch op {
	case OpUpdate, OpInput:
		typ := operation.branches[0].method.input
		if typ == nil {
			return nil, jsonError("input data requires an update")
		}
		if op == OpInput {
			if typ.kind != "stream" {
				return nil, jsonError("input event requires a stream input")
			}
			typ = typ.inner
		}
		return fullJSONValue(descriptor, typ, value, encode, 0)
	case OpResult:
		branchID, err := number(event[8], 1, uint64(len(operation.branches)))
		if err != nil {
			return nil, err
		}
		branch := operation.branches[branchID-1]
		if branch.suppressed {
			if value != nil {
				return nil, jsonError("suppressed result must be null")
			}
			return nil, nil
		}
		return projectedJSONValue(descriptor, branch.plan, value, encode, operation.streams, added, 0)
	case OpStreamItem:
		id, err := recordID(event[11])
		if err != nil {
			return nil, err
		}
		plan := operation.streams[id]
		if plan == nil {
			return nil, jsonError("stream item has no declared projection")
		}
		return projectedJSONValue(descriptor, plan, value, encode, operation.streams, added, 0)
	default:
		return nil, jsonError("event does not carry application data")
	}
}

func (s *JSONSession) convertEvent(event Map, encode bool) (Map, *jsonOperation, map[uint32]*jsonProjection, error) {
	op, ok := unsigned(event[1])
	if !ok {
		return nil, nil, nil, jsonError("invalid opcode")
	}
	id, ok := event[2].(string)
	if !ok {
		return nil, nil, nil, jsonError("requestId must be a string")
	}
	out := copyMap(event)
	operation := s.operations[id]
	var created *jsonOperation
	var err error
	added := make(map[uint32]*jsonProjection)
	if value, exists := event[4]; exists {
		out[4], created, err = jsonRequest(s.session.descriptor, value, op == OpUpdate, encode)
		if err != nil {
			return nil, nil, nil, err
		}
		operation = created
	}
	// Restore protocol integers before data conversion needs branch/stream IDs.
	if !encode {
		for _, key := range []uint32{3, 8, 11, 12, 13, 18, 23} {
			if value, exists := event[key]; exists {
				max := MaxSafeInteger
				if key == 8 || key == 11 {
					max = math.MaxUint32
				}
				out[key], err = jsonUnsigned(value, 0, max)
				if err != nil {
					return nil, nil, nil, err
				}
			}
		}
		if value, exists := event[6]; exists {
			items, err := jsonArray(value)
			if err != nil {
				return nil, nil, nil, err
			}
			branches := make([]any, len(items))
			for index, item := range items {
				branches[index], err = jsonUnsigned(item, 1, math.MaxUint32)
				if err != nil {
					return nil, nil, nil, err
				}
			}
			out[6] = branches
		}
	}
	for key, value := range event {
		switch key {
		case 5, 10, 16, 19, 21:
			spec := map[uint32]*jsonRecordSpec{5: &jsonOptionsRecord, 10: &jsonErrorRecord, 16: &jsonSummaryRecord, 19: &jsonDescriptorRecord, 21: &jsonPrincipalRecord}[key]
			out[key], err = convertJSONRecord(value, spec, encode)
		case 7, 14, 15, 17, 22:
			choices := map[uint32][]string{7: {"transport", "credit"}, 14: {"success", "failed", "cancelled", "partial"},
				15: {"finished", "deadline", "cancelled"}, 17: {"request", "stream"}, 22: {"none", "optional", "required"}}[key]
			if key == 14 && op == OpStreamEnd {
				choices = []string{"success", "error", "cancelled"}
			}
			if encode {
				out[key], err = namedChoice(value, choices)
			} else {
				out[key], err = jsonChoice(value, choices)
			}
		case 24:
			if encode {
				out[key], err = jsonNativeHash(value)
			} else {
				out[key], err = jsonHash(value)
			}
		case 255:
			if encode {
				meta, ok := value.(Map)
				if !ok || len(meta) != 0 {
					return nil, nil, nil, jsonError("nonempty metadata has no named mapping")
				}
				out[key] = map[string]any{}
			} else {
				meta, metaErr := jsonObject(value)
				if metaErr != nil || len(meta) != 0 {
					return nil, nil, nil, jsonError("nonempty metadata has no named mapping")
				}
				out[key] = Map{}
			}
		}
		if err != nil {
			return nil, nil, nil, err
		}
	}
	if value, exists := event[9]; exists {
		out[9], err = s.eventData(out, operation, value, encode, added)
		if err != nil {
			return nil, nil, nil, err
		}
	}
	return out, created, added, nil
}

func (s *JSONSession) accept(direction Direction, native Map, created *jsonOperation, added map[uint32]*jsonProjection) error {
	if err := s.session.Accept(direction, native); err != nil {
		return s.fail(err)
	}
	id := native[2].(string)
	if created != nil {
		s.operations[id] = created
	}
	if operation := s.operations[id]; operation != nil {
		for streamID, plan := range added {
			operation.streams[streamID] = plan
		}
	}
	op, _ := unsigned(native[1])
	if op == OpComplete || op == OpReject {
		delete(s.operations, id)
	}
	return nil
}

func (s *JSONSession) Encode(direction Direction, event Map) ([]byte, error) {
	if err := s.open(); err != nil {
		return nil, err
	}
	if err := ValidateEvent(event, Session06, direction); err != nil {
		return nil, s.fail(err)
	}
	converted, created, added, err := s.convertEvent(event, true)
	if err != nil {
		return nil, s.fail(err)
	}
	op, _ := unsigned(event[1])
	object, err := namedRecord(converted, jsonEnvelopeNames(op))
	if err != nil {
		return nil, s.fail(err)
	}
	encoded, err := json.Marshal(object)
	if err != nil {
		return nil, s.fail(jsonError("serialization failed"))
	}
	// Apply the same raw JSON budgets to the encoder and decoder.
	if _, err = parseNamedJSON(encoded); err != nil {
		return nil, s.fail(err)
	}
	if err = s.accept(direction, event, created, added); err != nil {
		return nil, err
	}
	return encoded, nil
}

func (s *JSONSession) EncodeLine(direction Direction, event Map) ([]byte, error) {
	encoded, err := s.Encode(direction, event)
	if err != nil {
		return nil, err
	}
	return append(encoded, '\n'), nil
}

func (s *JSONSession) Decode(direction Direction, raw []byte) (Map, error) {
	if err := s.open(); err != nil {
		return nil, err
	}
	object, err := parseNamedJSON(raw)
	if err != nil {
		return nil, s.fail(err)
	}
	op, err := jsonUnsigned(object["op"], 1, 255)
	if err != nil {
		return nil, s.fail(err)
	}
	record, err := jsonRecord(object, jsonEnvelopeNames(op), 1, 2, 3)
	if err != nil {
		return nil, s.fail(err)
	}
	record[1] = op
	native, created, added, err := s.convertEvent(record, false)
	if err != nil {
		return nil, s.fail(err)
	}
	if err = s.accept(direction, native, created, added); err != nil {
		return nil, err
	}
	return native, nil
}
