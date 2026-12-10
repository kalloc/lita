package lita

import (
	"bytes"
	"errors"
	"time"
)

const MaxSessionOperations = 64
const MaxSessionIDs = 4096
const MaxSessionPackets = 100000
const MaxSessionDiscoveries = 64

type ProtocolSessionOptions struct {
	// Side is "server" (default) or "client". Clients never need a signing key.
	Side       string
	Descriptor *Descriptor
	Keys       []JWTKey
	Now        func() int64
	Leeway     int
}
type packetState struct{ received, settled bool }
type protocolOperation struct {
	lifecycle                        *Operation
	next                             [2]uint64
	branches                         []boundBranch
	streams                          map[uint32]*projection
	update, streamInput, inputClosed bool
	inputType                        *typeRef
	ackMode                          uint64
	maxPacket, lastPacket            uint64
	packets                          map[uint64]*packetState
}

// ProtocolSession enforces schema negotiation, optional JWT authorization and typed
// duplex updates. Call Accept sequentially, before invoking application code.
// It records acknowledgments; it does not apply writes or emit them for you.
type ProtocolSession struct {
	side, state                        string
	descriptor                         *Descriptor
	verifier                           *JWTVerifier
	now                                func() int64
	leeway                             uint64
	controlID                          string
	bound                              bool
	requestedContract                  []byte
	discoveryID                        string
	discoveryHash                      []byte
	discoveryIDs                       map[string]bool
	authAttempted, dataStarted, closed bool
	principal, pendingPrincipal        *Principal
	roles                              []string
	operations                         map[string]*protocolOperation
	seen                               map[string]bool
	packetCount                        int
	failed                             error
}

func NewProtocolSession(options ProtocolSessionOptions) (*ProtocolSession, error) {
	if options.Side == "" {
		options.Side = "server"
	}
	if options.Side != "server" && options.Side != "client" {
		return nil, errors.New("lita: session side must be server or client")
	}
	if options.Leeway < 0 || options.Leeway > 60 {
		return nil, errors.New("lita: invalid JWT leeway")
	}
	if options.Now == nil {
		options.Now = func() int64 { return time.Now().Unix() }
	}
	s := &ProtocolSession{side: options.Side, state: "new", descriptor: options.Descriptor, now: options.Now, leeway: uint64(options.Leeway), operations: make(map[string]*protocolOperation), seen: make(map[string]bool), discoveryIDs: make(map[string]bool)}
	if s.side == "server" {
		if s.descriptor == nil {
			return nil, errors.New("lita: server session requires a descriptor")
		}
		if len(s.descriptor.auth.algorithms) > 0 {
			var err error
			s.verifier, err = NewJWTVerifier(JWTConfig{Issuer: s.descriptor.auth.issuer, Audience: s.descriptor.auth.audience, Keys: options.Keys, Roles: s.descriptor.RoleNames(), Algorithms: s.descriptor.auth.algorithms, Leeway: options.Leeway, Now: options.Now})
			if err != nil {
				return nil, err
			}
		}
	}
	return s, nil
}
func (s *ProtocolSession) State() string         { return s.state }
func (s *ProtocolSession) ActiveOperations() int { return len(s.operations) }
func (s *ProtocolSession) Roles() []string       { return append([]string{}, s.roles...) }
func (s *ProtocolSession) Principal() *Principal {
	if s.principal == nil {
		return nil
	}
	p := *s.principal
	p.Roles = append([]string{}, p.Roles...)
	return &p
}

// PendingPrincipal returns the verified server identity while an authenticated
// response is being prepared. It is nil before successful token verification.
func (s *ProtocolSession) PendingPrincipal() *Principal {
	if s.pendingPrincipal == nil {
		return nil
	}
	p := *s.pendingPrincipal
	p.Roles = append([]string{}, p.Roles...)
	return &p
}
func (s *ProtocolSession) Descriptor() *Descriptor { return s.descriptor }

func (s *ProtocolSession) tokenActive(principal *Principal) error {
	if principal == nil {
		return nil
	}
	clock := s.now()
	if clock < 0 || uint64(clock) > MaxSafeInteger {
		return errors.New("lita: invalid session clock")
	}
	if uint64(clock) >= principal.ExpiresAt+s.leeway {
		return errors.New("lita: authenticated token expired")
	}
	if principal.verifiedTimes && (principal.issuedAt > uint64(clock)+s.leeway ||
		principal.hasNotBefore && principal.notBefore > uint64(clock)+s.leeway) {
		return errors.New("lita: authenticated token is not yet valid")
	}
	return nil
}
func principalFromWire(value Map) (Principal, error) {
	if err := validatePrincipal(value); err != nil {
		return Principal{}, err
	}
	roles, _ := stringList(value[2], false)
	exp, _ := unsigned(value[3])
	return Principal{Subject: value[1].(string), Roles: roles, ExpiresAt: exp}, nil
}
func equalPrincipal(a, b Principal) bool {
	if a.Subject != b.Subject || a.ExpiresAt != b.ExpiresAt || len(a.Roles) != len(b.Roles) {
		return false
	}
	for i := range a.Roles {
		if a.Roles[i] != b.Roles[i] {
			return false
		}
	}
	return true
}

func (s *ProtocolSession) Apply(direction Direction, event Map) error {
	return s.Accept(direction, event)
}
func (s *ProtocolSession) Accept(direction Direction, event Map) (err error) {
	if s.failed != nil {
		return s.failed
	}
	defer func() {
		if err != nil {
			s.failed = err
			s.state = "failed"
		}
	}()
	if s.closed {
		return errors.New("lita: session is closed")
	}
	if direction > ServerToClient {
		return errors.New("lita: session requires a direction")
	}
	if err = ValidateEvent(event, Session06, direction); err != nil {
		return err
	}
	op, _ := unsigned(event[1])
	id := event[2].(string)
	if op == OpDiscover || op == OpDiscovered || op == OpConnect || op == OpConnected || op == OpAuth || op == OpAuthenticated || op == OpAuthError {
		return s.control(direction, event)
	}
	if !s.bound || s.state != "ready" {
		return errors.New("lita: schema negotiation/authentication must finish before data operations")
	}
	if id == s.controlID || s.discoveryIDs[id] {
		return errors.New("lita: connection and discovery IDs cannot be used for data operations")
	}
	if op == OpQuery || op == OpUpdate {
		if err = s.tokenActive(s.principal); err != nil {
			return err
		}
		if s.seen[id] {
			return errors.New("lita: operation ID cannot be reused")
		}
		if len(s.operations) >= MaxSessionOperations || len(s.seen) >= MaxSessionIDs {
			return errors.New("lita: session operation limit exceeded")
		}
		operation, err := s.begin(event)
		if err != nil {
			return err
		}
		s.operations[id] = operation
		s.seen[id] = true
		s.dataStarted = true
		return nil
	}
	operation := s.operations[id]
	if operation == nil {
		return errors.New("lita: unknown or completed operation")
	}
	seq, _ := unsigned(event[3])
	if seq != operation.next[direction] {
		return errors.New("lita: operation sequence gap or repetition")
	}
	applicationOutput := op == OpResult || op == OpStreamItem
	if op == OpResult && operation.update && operation.branches[0].suppressed && event[9] == nil {
		applicationOutput = false
	}
	if op == OpInput || applicationOutput {
		if err = s.tokenActive(s.principal); err != nil {
			return err
		}
	}
	switch op {
	case OpInput:
		if !operation.update || !operation.streamInput || operation.inputClosed || operation.lifecycle.State() != "active" {
			return errors.New("lita: input requires an active open update input")
		}
		packet, _ := unsigned(event[23])
		if packet <= operation.maxPacket {
			return errors.New("lita: input packet IDs must strictly increase")
		}
		if err = s.descriptor.validateInput(event[9], operation.inputType, 0); err != nil {
			return err
		}
		if s.packetCount >= MaxSessionPackets {
			return errors.New("lita: session input packet budget exceeded")
		}
		operation.packets[packet] = &packetState{received: true}
		s.packetCount++
		operation.maxPacket = packet
	case OpInputEnd:
		if !operation.update || !operation.streamInput || operation.inputClosed || operation.lifecycle.State() != "active" {
			return errors.New("lita: input_end requires an active open update input")
		}
		last, _ := unsigned(event[23])
		if last < operation.maxPacket {
			return errors.New("lita: last packet ID precedes observed input")
		}
		operation.inputClosed = true
		operation.lastPacket = last
	case OpAck, OpNack:
		if err = s.settle(operation, event); err != nil {
			return err
		}
	default:
		if op == OpResult {
			branchID, _ := unsigned(event[8])
			if branchID == 0 || branchID > uint64(len(operation.branches)) {
				return errors.New("lita: unknown result branch")
			}
			branch := operation.branches[branchID-1]
			if branch.suppressed {
				if event[9] != nil {
					return errors.New("lita: empty update projection requires null result")
				}
			} else {
				if err = s.validateOutput(operation, event[9], branch.plan); err != nil {
					return err
				}
			}
		} else if op == OpStreamItem {
			streamID, _ := unsigned(event[11])
			plan := operation.streams[uint32(streamID)]
			if plan == nil {
				return errors.New("lita: stream has no declared projection")
			}
			if err = s.validateOutput(operation, event[9], plan); err != nil {
				return err
			}
		} else if op == OpComplete && operation.update && !operation.lifecycle.requestCancelled {
			if !operation.inputClosed {
				return errors.New("lita: complete before input half-close")
			}
			if operation.ackMode == uint64(AckRequired) {
				start := uint64(0)
				if operation.streamInput {
					start = 1
				}
				for id := start; id <= operation.lastPacket; id++ {
					packet := operation.packets[id]
					if packet == nil || !packet.settled {
						return errors.New("lita: complete before required acknowledgment")
					}
				}
			}
		}
		translated := copyMap(event)
		translated[3] = operation.lifecycle.next[direction]
		if err = operation.lifecycle.Apply(direction, translated); err != nil {
			return err
		}
	}
	operation.next[direction]++
	if operation.lifecycle.State() == "complete" || operation.lifecycle.State() == "rejected" {
		s.packetCount -= len(operation.packets)
		delete(s.operations, id)
	}
	return nil
}

func (s *ProtocolSession) control(direction Direction, event Map) error {
	op, _ := unsigned(event[1])
	id := event[2].(string)
	if op == OpDiscover || op == OpDiscovered {
		return s.discovery(direction, event)
	}
	if op == OpConnect || op == OpConnected {
		return s.negotiate(direction, event)
	}
	if id != s.controlID {
		return errors.New("lita: control request ID changed")
	}
	if op == OpAuth {
		if !s.bound || (s.state != "ready" && s.state != "negotiated") || s.authAttempted || s.dataStarted || s.discoveryID != "" {
			return errors.New("lita: authentication is only allowed once before data")
		}
		if len(s.descriptor.auth.algorithms) == 0 {
			return errors.New("lita: authorization is disabled")
		}
		s.authAttempted = true
		if s.side == "server" {
			principal, err := s.verifier.Verify(event[20].(string))
			if err != nil {
				return err
			}
			s.pendingPrincipal = &principal
		}
		s.state = "authenticating"
		return nil
	}
	if s.state != "authenticating" || direction != ServerToClient {
		return errors.New("lita: unexpected authentication response")
	}
	if op == OpAuthError {
		return errors.New("lita: authentication rejected")
	}
	if op != OpAuthenticated {
		return errors.New("lita: unexpected control operation")
	}
	principal, err := principalFromWire(event[21].(Map))
	if err != nil {
		return err
	}
	for _, role := range principal.Roles {
		if _, exists := s.descriptor.roles[role]; !exists {
			return errors.New("lita: authenticated response contains unknown role")
		}
	}
	if s.side == "server" && (s.pendingPrincipal == nil || !equalPrincipal(*s.pendingPrincipal, principal)) {
		return errors.New("lita: authenticated principal does not match verified token")
	}
	if s.side == "server" {
		principal = *s.pendingPrincipal
	}
	if err = s.tokenActive(&principal); err != nil {
		return err
	}
	s.principal = &principal
	s.pendingPrincipal = nil
	s.roles = append([]string{}, principal.Roles...)
	s.state = "ready"
	return nil
}

func (s *ProtocolSession) begin(event Map) (*protocolOperation, error) {
	// Legacy lifecycle and binding code retain their strict standalone AST shape.
	// Supply the already negotiated hash only in an owned internal record.
	selected := copyMap(event[4].(Map))
	if digest, exists := selected[2]; exists && !bytes.Equal(digest.([]byte), s.descriptor.contract) {
		return nil, errors.New("lita: operation contract fingerprint mismatch")
	}
	selected[2] = s.descriptor.Contract()
	event = copyMap(event)
	event[4] = selected
	branches, err := s.descriptor.bindBranches(event, s.roles)
	if err != nil {
		return nil, err
	}
	op, _ := unsigned(event[1])
	update := op == OpUpdate
	lifecycle, err := NewOperation(AST05, s.descriptor.contract)
	if err != nil {
		return nil, err
	}
	operation := &protocolOperation{lifecycle: lifecycle, branches: branches, streams: make(map[uint32]*projection), update: update, inputClosed: true, packets: make(map[uint64]*packetState)}
	translated := copyMap(event)
	if update {
		operation.ackMode, _ = unsigned(event[22])
		inputType := branches[0].method.input
		operation.inputType = inputType
		operation.streamInput = inputType.kind == "stream"
		if operation.streamInput {
			if _, exists := event[9]; exists {
				return nil, errors.New("lita: stream input forbids initial data")
			}
			operation.inputClosed = false
			operation.inputType = inputType.inner
		} else {
			input, exists := event[9]
			if !exists {
				return nil, errors.New("lita: unary update requires initial input")
			}
			if err = s.descriptor.validateInput(input, inputType, 0); err != nil {
				return nil, err
			}
			if s.packetCount >= MaxSessionPackets {
				return nil, errors.New("lita: session input packet budget exceeded")
			}
			operation.packets[0] = &packetState{received: true}
		}
		translated[1] = OpQuery
		delete(translated, 22)
		delete(translated, 9)
		if branches[0].suppressed {
			selected := copyMap(event[4].(Map))
			branch := copyMap(selected[3].([]any)[0].(Map))
			branch[4] = []any{uint64(1)}
			selected[3] = []any{branch}
			translated[4] = selected
		}
	}
	if err = lifecycle.Apply(ClientToServer, translated); err != nil {
		return nil, err
	}
	operation.next[ClientToServer] = 1
	s.packetCount += len(operation.packets)
	return operation, nil
}

func (s *ProtocolSession) validateOutput(operation *protocolOperation, value any, plan *projection) error {
	return s.descriptor.validateOutput(value, plan, func(id uint32, item *projection) error {
		if operation.streams[id] != nil {
			return errors.New("lita: output stream ID reused")
		}
		if len(operation.streams) >= MaxStreamHistory {
			return errors.New("lita: output stream history limit exceeded")
		}
		operation.streams[id] = item
		return nil
	}, 0)
}

func (s *ProtocolSession) settle(operation *protocolOperation, event Map) error {
	if !operation.update || operation.ackMode == uint64(AckNone) || operation.lifecycle.State() != "active" {
		return errors.New("lita: acknowledgment not allowed")
	}
	id, _ := unsigned(event[23])
	op, _ := unsigned(event[1])
	packet := operation.packets[id]
	if packet != nil && packet.settled {
		return errors.New("lita: duplicate packet acknowledgment")
	}
	missing := op == OpNack && event[10].(Map)[1] == "MISSING"
	if missing {
		limit := operation.maxPacket
		if operation.inputClosed {
			limit = operation.lastPacket
		}
		if !operation.streamInput || id == 0 || id > limit || packet != nil && packet.received {
			return errors.New("lita: MISSING must refer to an unreceived ID in an observed gap")
		}
		if packet == nil {
			if s.packetCount >= MaxSessionPackets {
				return errors.New("lita: session input packet budget exceeded")
			}
			packet = &packetState{}
			operation.packets[id] = packet
			s.packetCount++
		}
	} else if packet == nil || !packet.received {
		return errors.New("lita: acknowledgment refers to an unreceived packet")
	}
	packet.settled = true
	return nil
}

func (s *ProtocolSession) Finish() error {
	if s.failed != nil {
		return s.failed
	}
	if s.closed {
		s.failed = errors.New("lita: session is closed")
		s.state = "failed"
		return s.failed
	}
	metadataOnly := !s.bound && s.state == "new" && len(s.discoveryIDs) > 0
	if (!metadataOnly && (!s.bound || s.state != "ready")) || len(s.operations) != 0 || s.discoveryID != "" {
		s.failed = errors.New("lita: incomplete protocol session")
		s.state = "failed"
		return s.failed
	}
	s.closed = true
	return nil
}
