package lita

import (
	"bytes"
	"errors"
)

// BindContract records completed transport metadata negotiation. The adapter
// supplies both the requested and acknowledged hashes, after checking their
// transport provenance. This selects a schema; JWT authentication is separate.
// Both sides need their own validated descriptor. Failures are terminal, just
// as they are for Accept. The hash slices are copied, not retained from callers.
func (s *ProtocolSession) BindContract(controlID string, requestedHash, acceptedHash []byte) error {
	if err := s.Accept(ClientToServer, Connect(controlID, requestedHash)); err != nil {
		return err
	}
	return s.Accept(ServerToClient, Connected(controlID, acceptedHash))
}

func (s *ProtocolSession) negotiate(direction Direction, event Map) error {
	op, _ := unsigned(event[1])
	id := event[2].(string)
	hash := event[24].([]byte)
	if op == OpConnect {
		if s.bound || s.state != "new" || s.discoveryID != "" || direction != ClientToServer {
			return errors.New("lita: connect requires an unbound session with no pending discovery")
		}
		if s.discoveryIDs[id] || s.seen[id] {
			return errors.New("lita: connection control ID was already used")
		}
		if s.descriptor == nil || !bytes.Equal(hash, s.descriptor.contract) {
			return errors.New("lita: requested schema does not match the local descriptor")
		}
		s.controlID = id
		s.requestedContract = append([]byte(nil), hash...)
		s.state = "connecting"
		return nil
	}
	if op != OpConnected || s.state != "connecting" || direction != ServerToClient || id != s.controlID {
		return errors.New("lita: unexpected connected event")
	}
	if s.descriptor == nil || !bytes.Equal(hash, s.requestedContract) || !bytes.Equal(hash, s.descriptor.contract) {
		return errors.New("lita: accepted schema differs from the requested local descriptor")
	}
	s.bound = true
	s.requestedContract = nil
	s.roles = append([]string{}, s.descriptor.auth.anonymous...)
	s.state = "ready"
	if s.descriptor.auth.required {
		s.state = "negotiated"
	}
	return nil
}

func (s *ProtocolSession) discovery(direction Direction, event Map) error {
	op, _ := unsigned(event[1])
	id := event[2].(string)
	if op == OpDiscover {
		if direction != ClientToServer || (s.state != "new" && s.state != "negotiated" && s.state != "ready") || s.discoveryID != "" {
			return errors.New("lita: discovery is unavailable in this state or already pending")
		}
		if id == s.controlID || s.seen[id] || s.discoveryIDs[id] {
			return errors.New("lita: discovery request ID was already used")
		}
		if len(s.discoveryIDs) >= MaxSessionDiscoveries {
			return errors.New("lita: discovery invocation limit exceeded")
		}
		var requested []byte
		if value, exists := event[24]; exists {
			requested = value.([]byte)
			if s.side == "server" && !bytes.Equal(requested, s.descriptor.contract) {
				return errors.New("lita: requested discovery schema is unavailable")
			}
		}
		s.discoveryID = id
		s.discoveryHash = append([]byte(nil), requested...)
		s.discoveryIDs[id] = true
		if s.state == "new" {
			s.state = "discovering"
		}
		return nil
	}
	if op != OpDiscovered || direction != ServerToClient || s.discoveryID == "" || id != s.discoveryID {
		return errors.New("lita: unexpected discovered event")
	}
	descriptor, err := NewDescriptor(event[19].(Map))
	if err != nil {
		return err
	}
	hash := event[24].([]byte)
	if !bytes.Equal(hash, descriptor.contract) || (s.discoveryHash != nil && !bytes.Equal(hash, s.discoveryHash)) {
		return errors.New("lita: discovery response does not match the requested schema")
	}
	if s.side == "server" && !bytes.Equal(descriptor.encoded, s.descriptor.encoded) {
		return errors.New("lita: discovery response differs from the configured server descriptor")
	}
	if s.side == "client" && !s.bound {
		s.descriptor = descriptor
	}
	s.discoveryID = ""
	s.discoveryHash = nil
	if s.state == "discovering" {
		s.state = "new"
	}
	return nil
}
