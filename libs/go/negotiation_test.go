package lita

import (
	"bytes"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func negotiationSession06(t *testing.T, descriptor *Descriptor, side string) *ProtocolSession {
	t.Helper()
	session, err := NewProtocolSession(ProtocolSessionOptions{Side: side, Descriptor: descriptor,
		Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: testHMACKey()}}, Now: func() int64 { return 100 }})
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func compactRead06(t *testing.T, id string) Map {
	t.Helper()
	event, err := SessionQuery(id, []any{branch06(1, []any{uint64(1)})}, 0)
	if err != nil {
		t.Fatal(err)
	}
	return event
}

func completeRead06(t *testing.T, session *ProtocolSession, id string) {
	t.Helper()
	accept06(t, session, ServerToClient, message06(OpStart, id, 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	accept06(t, session, ServerToClient, message06(OpResult, id, 1, Map{8: uint64(1), 9: Map{1: "item-1"}}))
	accept06(t, session, ServerToClient, complete06(id, 2, 0))
}

func alternateDescriptor06(t *testing.T, descriptor *Descriptor) *Descriptor {
	t.Helper()
	wire := descriptor.Wire()
	wire[5].(Map)[5] = []any{"reader"}
	alternate, err := NewDescriptor(wire)
	if err != nil {
		t.Fatal(err)
	}
	return alternate
}

func TestConnect06CachedCompactRequests(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	for _, side := range []string{"server", "client"} {
		t.Run(side, func(t *testing.T) {
			session := negotiationSession06(t, descriptor, side)
			offer := Connect("control", descriptor.Contract())
			accept06(t, session, ClientToServer, offer)
			if session.State() != "connecting" || len(session.Roles()) != 0 {
				t.Fatal("offered schema became ready before acknowledgment")
			}
			// Mutating caller-owned data cannot alter the pending offer.
			offer[24].([]byte)[0] ^= 0xff
			accept06(t, session, ServerToClient, Connected("control", descriptor.Contract()))
			if session.State() != "ready" || !reflect.DeepEqual(session.Roles(), []string{"admin"}) {
				t.Fatal("cached negotiation did not establish the descriptor policy")
			}
			query := compactRead06(t, "compact")
			before, _ := Encode(query)
			accept06(t, session, ClientToServer, query)
			after, _ := Encode(query)
			if !bytes.Equal(before, after) {
				t.Fatal("session modified the caller's compact query")
			}
			if _, present := query[4].(Map)[2]; present {
				t.Fatal("compact query repeats the schema hash")
			}
			completeRead06(t, session, "compact")
			legacy := Query("legacy", descriptor.Contract(), []any{branch06(1, []any{uint64(1)})})
			accept06(t, session, ClientToServer, legacy)
			completeRead06(t, session, "legacy")
			update, err := SessionUpdate("write", branch06(3, []any{}), AckRequired, Map{1: uint64(4)})
			if err != nil {
				t.Fatal(err)
			}
			before, _ = Encode(update)
			accept06(t, session, ClientToServer, update)
			after, _ = Encode(update)
			if !bytes.Equal(before, after) {
				t.Fatal("session modified the caller's suppressed update")
			}
			accept06(t, session, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
			accept06(t, session, ServerToClient, message06(OpResult, "write", 1, Map{8: uint64(1), 9: nil}))
			accept06(t, session, ServerToClient, Ack("write", 2, 0))
			accept06(t, session, ServerToClient, complete06("write", 3, 0))
			if err := session.Finish(); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestConnect06FailsClosed(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	wrong := descriptor.Contract()
	wrong[0] ^= 0xff
	for _, side := range []string{"server", "client"} {
		for _, name := range []string{"before-offer", "before-ack", "wrong-request", "wrong-ack", "wrong-id", "rebind", "per-request-switch", "incomplete"} {
			t.Run(side+"/"+name, func(t *testing.T) {
				session := negotiationSession06(t, descriptor, side)
				var err error
				switch name {
				case "before-offer":
					err = session.Accept(ClientToServer, compactRead06(t, "read"))
				case "wrong-request":
					err = session.Accept(ClientToServer, Connect("control", wrong))
				default:
					accept06(t, session, ClientToServer, Connect("control", descriptor.Contract()))
					switch name {
					case "before-ack":
						err = session.Accept(ClientToServer, compactRead06(t, "read"))
					case "wrong-ack":
						err = session.Accept(ServerToClient, Connected("control", wrong))
					case "wrong-id":
						err = session.Accept(ServerToClient, Connected("other", descriptor.Contract()))
					case "incomplete":
						err = session.Finish()
					default:
						accept06(t, session, ServerToClient, Connected("control", descriptor.Contract()))
						if name == "rebind" {
							err = session.Accept(ClientToServer, Connect("other", descriptor.Contract()))
						} else {
							err = session.Accept(ClientToServer, Query("switch", wrong, []any{branch06(1, []any{uint64(1)})}))
						}
					}
				}
				if err == nil || session.State() != "failed" {
					t.Fatal("invalid negotiation was accepted")
				}
			})
		}
	}
	client := negotiationSession06(t, nil, "client")
	if err := client.Accept(ClientToServer, Connect("control", descriptor.Contract())); err == nil {
		t.Fatal("client connected without a matching local descriptor")
	}
}

func TestDiscovery06MetadataOnlyAndColdBinding(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	for _, side := range []string{"server", "client"} {
		t.Run(side, func(t *testing.T) {
			configured := descriptor
			if side == "client" {
				configured = nil
			}
			session := negotiationSession06(t, configured, side)
			accept06(t, session, ClientToServer, DiscoverContract("schema", descriptor.Contract()))
			accept06(t, session, ServerToClient, Discovered("schema", descriptor))
			if session.State() != "new" || len(session.Roles()) != 0 || !bytes.Equal(session.Descriptor().Contract(), descriptor.Contract()) {
				t.Fatal("discovery selected a schema or did not populate the client cache")
			}
			if err := session.Finish(); err != nil {
				t.Fatal("completed metadata-only exchange cannot finish", err)
			}
			session = negotiationSession06(t, configured, side)
			accept06(t, session, ClientToServer, Discover("schema"))
			accept06(t, session, ServerToClient, Discovered("schema", descriptor))
			if err := session.Accept(ClientToServer, compactRead06(t, "read")); err == nil {
				t.Fatal("discovery alone authorized application data")
			}
			session = negotiationSession06(t, configured, side)
			accept06(t, session, ClientToServer, Discover("schema"))
			accept06(t, session, ServerToClient, Discovered("schema", descriptor))
			accept06(t, session, ClientToServer, Connect("control", descriptor.Contract()))
			accept06(t, session, ServerToClient, Connected("control", descriptor.Contract()))
			accept06(t, session, ClientToServer, compactRead06(t, "read"))
			completeRead06(t, session, "read")
			if err := session.Finish(); err != nil {
				t.Fatal(err)
			}
		})
	}
	untouched := negotiationSession06(t, descriptor, "server")
	if err := untouched.Finish(); err == nil {
		t.Fatal("untouched session finished without a completed exchange")
	}
	alternate := alternateDescriptor06(t, descriptor)
	client := negotiationSession06(t, alternate, "client")
	accept06(t, client, ClientToServer, DiscoverContract("schema", descriptor.Contract()))
	accept06(t, client, ServerToClient, Discovered("schema", descriptor))
	if !bytes.Equal(client.Descriptor().Contract(), descriptor.Contract()) {
		t.Fatal("unbound client did not refresh its stale descriptor")
	}
}

func TestProtocolFinish06RejectsReuse(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	for _, side := range []string{"server", "client"} {
		for _, phase := range []string{"metadata", "bound"} {
			for _, action := range []string{"finish", "accept", "binding"} {
				t.Run(side+"/"+phase+"/"+action, func(t *testing.T) {
					session := negotiationSession06(t, descriptor, side)
					if phase == "metadata" {
						accept06(t, session, ClientToServer, Discover("schema"))
						accept06(t, session, ServerToClient, Discovered("schema", descriptor))
					} else if err := session.BindContract("control", descriptor.Contract(), descriptor.Contract()); err != nil {
						t.Fatal(err)
					}
					if err := session.Finish(); err != nil {
						t.Fatal(err)
					}
					var err error
					switch action {
					case "finish":
						err = session.Finish()
					case "accept":
						// Discovery would be valid in either pre-finish state.
						err = session.Accept(ClientToServer, Discover("another-schema"))
					case "binding":
						err = session.BindContract("another-control", descriptor.Contract(), descriptor.Contract())
					}
					if err == nil || !strings.Contains(err.Error(), "closed") || session.State() != "failed" {
						t.Fatalf("finished session accepted reuse: state=%s error=%v", session.State(), err)
					}
				})
			}
		}
	}
}

func TestDiscovery06KeepsBoundSchemaAndOperations(t *testing.T) {
	descriptor := testDescriptor06(t, true, false)
	for _, side := range []string{"server", "client"} {
		t.Run(side, func(t *testing.T) {
			session := negotiationSession06(t, descriptor, side)
			accept06(t, session, ClientToServer, Connect("control", descriptor.Contract()))
			accept06(t, session, ServerToClient, Connected("control", descriptor.Contract()))
			accept06(t, session, ClientToServer, Auth("control", testToken06("writer", 200)))
			accept06(t, session, ServerToClient, Authenticated("control", Principal{Subject: "user-1", Roles: []string{"writer"}, ExpiresAt: 200}))
			accept06(t, session, ClientToServer, compactRead06(t, "read"))
			accept06(t, session, ClientToServer, Discover("metadata"))
			if session.State() != "ready" || session.ActiveOperations() != 1 {
				t.Fatal("discovery disturbed an active bound session")
			}
			completeRead06(t, session, "read")
			accept06(t, session, ServerToClient, Discovered("metadata", descriptor))
			if !reflect.DeepEqual(session.Roles(), []string{"writer"}) || session.Principal().Subject != "user-1" || !bytes.Equal(session.Descriptor().Contract(), descriptor.Contract()) {
				t.Fatal("discovery changed the selected policy or authenticated principal")
			}
			if err := session.Finish(); err != nil {
				t.Fatal(err)
			}
		})
	}
	// Metadata about another hash cannot replace an already selected client policy.
	disabled := testDescriptor06(t, false, false)
	alternate := alternateDescriptor06(t, disabled)
	client := negotiationSession06(t, disabled, "client")
	if err := client.BindContract("control", disabled.Contract(), disabled.Contract()); err != nil {
		t.Fatal(err)
	}
	accept06(t, client, ClientToServer, DiscoverContract("metadata", alternate.Contract()))
	accept06(t, client, ServerToClient, Discovered("metadata", alternate))
	if !bytes.Equal(client.Descriptor().Contract(), disabled.Contract()) || !reflect.DeepEqual(client.Roles(), []string{"admin"}) {
		t.Fatal("bound client silently adopted discovered metadata as its policy")
	}
}

func TestDiscovery06RejectsUnrequestedSchemasAndIDReuse(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	alternate := alternateDescriptor06(t, descriptor)
	server := negotiationSession06(t, descriptor, "server")
	if err := server.Accept(ClientToServer, DiscoverContract("schema", alternate.Contract())); err == nil {
		t.Fatal("server silently substituted its default for a requested hash")
	}
	server = negotiationSession06(t, descriptor, "server")
	accept06(t, server, ClientToServer, Discover("schema"))
	if err := server.Accept(ServerToClient, Discovered("schema", alternate)); err == nil {
		t.Fatal("server published an unconfigured descriptor")
	}
	client := negotiationSession06(t, nil, "client")
	accept06(t, client, ClientToServer, DiscoverContract("schema", descriptor.Contract()))
	if err := client.Accept(ServerToClient, Discovered("schema", alternate)); err == nil {
		t.Fatal("client accepted another schema than the requested version")
	}
	for _, name := range []string{"discovery", "connect", "data", "control", "old-operation"} {
		t.Run(name, func(t *testing.T) {
			session := negotiationSession06(t, descriptor, "server")
			accept06(t, session, ClientToServer, Discover("schema"))
			accept06(t, session, ServerToClient, Discovered("schema", descriptor))
			var err error
			if name == "discovery" {
				err = session.Accept(ClientToServer, Discover("schema"))
			} else if name == "connect" {
				err = session.Accept(ClientToServer, Connect("schema", descriptor.Contract()))
			} else {
				if err := session.BindContract("control", descriptor.Contract(), descriptor.Contract()); err != nil {
					t.Fatal(err)
				}
				if name == "data" {
					err = session.Accept(ClientToServer, compactRead06(t, "schema"))
				} else if name == "control" {
					err = session.Accept(ClientToServer, Discover("control"))
				} else {
					accept06(t, session, ClientToServer, compactRead06(t, "old"))
					completeRead06(t, session, "old")
					err = session.Accept(ClientToServer, Discover("old"))
				}
			}
			if err == nil {
				t.Fatal("control/discovery/data ID collision was accepted")
			}
		})
	}
}

func TestDiscovery06PendingAndInvocationBudget(t *testing.T) {
	descriptor := testDescriptor06(t, true, false)
	for _, bound := range []bool{false, true} {
		for _, action := range []string{"discover", "bind", "finish", "auth"} {
			t.Run(fmt.Sprintf("bound=%v/%s", bound, action), func(t *testing.T) {
				session := negotiationSession06(t, descriptor, "server")
				if bound {
					if err := session.BindContract("control", descriptor.Contract(), descriptor.Contract()); err != nil {
						t.Fatal(err)
					}
				}
				accept06(t, session, ClientToServer, Discover("pending"))
				var err error
				switch action {
				case "discover":
					err = session.Accept(ClientToServer, Discover("parallel"))
				case "bind":
					err = session.BindContract("new-control", descriptor.Contract(), descriptor.Contract())
				case "finish":
					err = session.Finish()
				case "auth":
					err = session.Accept(ClientToServer, Auth("control", testToken06("writer", 200)))
				}
				if err == nil || session.State() != "failed" {
					t.Fatal("pending discovery did not block incompatible action")
				}
			})
		}
	}
	session := negotiationSession06(t, descriptor, "server")
	for i := 0; i < MaxSessionDiscoveries; i++ {
		id := fmt.Sprintf("schema-%d", i)
		accept06(t, session, ClientToServer, Discover(id))
		accept06(t, session, ServerToClient, Discovered(id, descriptor))
	}
	if err := session.Accept(ClientToServer, Discover("overflow")); err == nil {
		t.Fatal("unbounded discovery invocation history")
	}
}

func TestHeaderBinding06PreservesAuthenticationRequirements(t *testing.T) {
	descriptor := testDescriptor06(t, true, true)
	for _, side := range []string{"server", "client"} {
		t.Run(side, func(t *testing.T) {
			session := negotiationSession06(t, descriptor, side)
			requested, accepted := descriptor.Contract(), descriptor.Contract()
			if err := session.BindContract("headers", requested, accepted); err != nil {
				t.Fatal(err)
			}
			requested[0] ^= 0xff
			accepted[1] ^= 0xff
			if session.State() != "negotiated" || len(session.Roles()) != 0 {
				t.Fatal("header binding bypassed required JWT authentication")
			}
			accept06(t, session, ClientToServer, Auth("headers", testToken06("writer", 200)))
			accept06(t, session, ServerToClient, Authenticated("headers", Principal{Subject: "user-1", Roles: []string{"writer"}, ExpiresAt: 200}))
			accept06(t, session, ClientToServer, compactRead06(t, "read"))
			completeRead06(t, session, "read")
			if err := session.Finish(); err != nil {
				t.Fatal(err)
			}
			for _, which := range []string{"requested", "accepted"} {
				bad := negotiationSession06(t, descriptor, side)
				requested, accepted := descriptor.Contract(), descriptor.Contract()
				if which == "requested" {
					requested[0] ^= 0xff
				} else {
					accepted[0] ^= 0xff
				}
				if err := bad.BindContract("headers", requested, accepted); err == nil || bad.State() != "failed" {
					t.Fatal("header binding accepted mismatched hashes")
				}
			}
		})
	}
}

func TestSession06CompactCodecKeepsLegacyStrict(t *testing.T) {
	query := compactRead06(t, "read")
	if err := ValidateEvent(query, Session06, ClientToServer); err != nil {
		t.Fatal(err)
	}
	if err := ValidateEvent(query, AST05, ClientToServer); err == nil {
		t.Fatal("standalone 0.5 accepted an omitted schema hash")
	}
	for _, event := range []Map{Connect("control", make([]byte, 32)), Connected("control", make([]byte, 32)), DiscoverContract("schema", make([]byte, 32))} {
		direction := ClientToServer
		if event[1] == OpConnected {
			direction = ServerToClient
		}
		if err := ValidateEvent(event, Session06, direction); err != nil {
			t.Fatal(err)
		}
		if err := ValidateEvent(event, AST05, direction); err == nil {
			t.Fatal("legacy profile accepted session negotiation")
		}
		event[24] = make([]byte, 31)
		if err := ValidateEvent(event, Session06, direction); err == nil {
			t.Fatal("accepted malformed schema hash")
		}
	}
}
