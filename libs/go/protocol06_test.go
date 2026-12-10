package lita

import (
	"bytes"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func testDescriptor06(t *testing.T, authEnabled, required bool) *Descriptor {
	t.Helper()
	field := func(id uint64, name, typ string) Map { return Map{1: id, 2: name, 3: typ} }
	issuer, audience := "", ""
	algorithms := []any{}
	anonymous := []any{"admin"}
	if authEnabled {
		issuer, audience = "issuer", "audience"
		algorithms = []any{"HS256"}
		anonymous = []any{"reader"}
	}
	if required {
		anonymous = []any{}
	}
	value := Map{1: uint64(1), 2: []any{
		Map{1: uint64(1), 2: "Item", 3: []any{field(1, "id", "string"), field(2, "count", "u32"), field(3, "profile", "Profile?")}},
		Map{1: uint64(2), 2: "Patch", 3: []any{field(1, "count", "u32")}},
		Map{1: uint64(3), 2: "Profile", 3: []any{field(1, "name", "string")}},
	}, 3: []any{Map{1: uint64(1), 2: "Store", 3: []any{
		Map{1: uint64(1), 2: "item", 3: uint64(1), 4: uint64(1), 5: []any{field(1, "id", "string")}, 6: "Item"},
		Map{1: uint64(2), 2: "changes", 3: uint64(2), 4: uint64(1), 5: []any{field(1, "id", "string")}, 6: "stream<Item,open>", 7: "stream<Patch,finite>"},
		Map{1: uint64(3), 2: "set", 3: uint64(2), 4: uint64(1), 5: []any{field(1, "id", "string")}, 6: "void", 7: "Patch"},
		Map{1: uint64(4), 2: "choice", 3: uint64(1), 4: uint64(1), 5: []any{}, 6: "Choice"},
	}}}, 4: []any{
		Map{1: "reader", 2: []any{Map{1: uint64(1), 2: []any{uint64(1)}}}},
		Map{1: "writer", 2: []any{Map{1: uint64(1), 2: []any{uint64(1), uint64(2)}}}},
		Map{1: "admin", 2: []any{Map{1: uint64(0), 2: []any{uint64(0)}}}},
	}, 5: Map{1: required, 2: issuer, 3: audience, 4: algorithms, 5: anonymous, 6: "lita+jwt"},
		6: []any{Map{1: uint64(1), 2: "Choice", 3: []any{field(1, "item", "Item"), field(2, "text", "string")}}}}
	d, err := NewDescriptor(value)
	if err != nil {
		t.Fatal(err)
	}
	return d
}
func testHMACKey() []byte { return bytes.Repeat([]byte{0x42}, 32) }
func signTestJWT(header, payload string, key []byte, ed bool) string {
	encode := base64.RawURLEncoding.EncodeToString
	message := encode([]byte(header)) + "." + encode([]byte(payload))
	var signature []byte
	if ed {
		signature = ed25519.Sign(ed25519.PrivateKey(key), []byte(message))
	} else {
		mac := hmac.New(sha256.New, key)
		mac.Write([]byte(message))
		signature = mac.Sum(nil)
	}
	return message + "." + encode(signature)
}
func testToken06(role string, expiry int) string {
	return signTestJWT(`{"alg":"HS256","kid":"test","typ":"lita+jwt"}`, fmt.Sprintf(`{"iss":"issuer","aud":"audience","sub":"user-1","iat":90,"exp":%d,"roles":[%q]}`, expiry, role), testHMACKey(), false)
}
func newTestSession06(t *testing.T, d *Descriptor, now *int64) *ProtocolSession {
	t.Helper()
	s, err := NewProtocolSession(ProtocolSessionOptions{Descriptor: d, Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: testHMACKey()}}, Now: func() int64 { return *now }})
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func accept06(t *testing.T, s *ProtocolSession, d Direction, event Map) {
	t.Helper()
	if err := s.Accept(d, event); err != nil {
		t.Fatalf("op %v seq %v: %v", event[1], event[3], err)
	}
}
func ready06(t *testing.T, s *ProtocolSession, d *Descriptor, role string, expiry uint64) {
	t.Helper()
	accept06(t, s, ClientToServer, Discover("schema"))
	accept06(t, s, ServerToClient, Discovered("schema", d))
	accept06(t, s, ClientToServer, Connect("control", d.Contract()))
	accept06(t, s, ServerToClient, Connected("control", d.Contract()))
	if role != "" {
		accept06(t, s, ClientToServer, Auth("control", testToken06(role, int(expiry))))
		accept06(t, s, ServerToClient, Authenticated("control", Principal{Subject: "user-1", Roles: []string{role}, ExpiresAt: expiry}))
	}
}
func message06(op uint64, id string, seq uint64, extra Map) Map {
	m := Map{1: op, 2: id, 3: seq}
	for key, value := range extra {
		m[key] = value
	}
	return m
}
func branch06(method uint64, selection []any) Map {
	return Map{1: uint64(1), 2: method, 3: Map{1: "item-1"}, 4: selection}
}
func complete06(id string, seq uint64, streams uint64) Map {
	return message06(OpComplete, id, seq, Map{14: uint64(0), 15: uint64(0), 16: Map{1: Map{1: uint64(1), 2: uint64(1), 3: uint64(0), 4: uint64(0)}, 2: Map{1: streams, 2: streams, 3: uint64(0), 4: uint64(0)}}})
}

func TestJWT06AlgorithmsAndStrictClaims(t *testing.T) {
	seed := bytes.Repeat([]byte{7}, 32)
	private := ed25519.NewKeyFromSeed(seed)
	public := private.Public().(ed25519.PublicKey)
	config := JWTConfig{Issuer: "issuer", Audience: "audience", Roles: []string{"writer"}, Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: testHMACKey()}, {Kid: "ed", Algorithm: "Ed25519", Key: public}}, Now: func() int64 { return 100 }}
	payload := `{"iss":"issuer","aud":["other","audience"],"sub":"user-1","iat":90,"exp":200,"roles":["writer"]}`
	for _, ed := range []bool{false, true} {
		header := `{"alg":"HS256","kid":"test","typ":"lita+jwt"}`
		key := testHMACKey()
		if ed {
			header = `{"alg":"Ed25519","kid":"ed","typ":"lita+jwt"}`
			key = private
		}
		principal, err := VerifyJWT(signTestJWT(header, payload, key, ed), config)
		if err != nil || principal.Subject != "user-1" || principal.ExpiresAt != 200 {
			t.Fatalf("algorithm verification: %+v %v", principal, err)
		}
	}
	badPayloads := []string{
		strings.Replace(payload, `"exp":200`, `"exp":100`, 1),
		strings.Replace(payload, `"iat":90`, `"iat":101`, 1),
		strings.Replace(payload, `"iat":90`, `"iat":90.0`, 1),
		strings.Replace(payload, `"iat":90`, `"iat":9e1`, 1),
		strings.Replace(payload, `"exp":200`, `"exp":200,"exp":300`, 1),
		strings.Replace(payload, `"user-1"`, `"\ud800"`, 1),
		strings.Replace(payload, `"writer"`, `"admin"`, 1),
		strings.Replace(payload, `["writer"]`, `["writer","writer"]`, 1),
		strings.Replace(payload, `"roles"`, `"missing"`, 1),
		strings.Replace(payload, `"exp":200`, `"nbf":201,"exp":200`, 1),
		payload[:len(payload)-1] + `,"extension":{"a":1,"a":2}}`,
		payload[:len(payload)-1] + `,"extension":` + strings.Repeat("[", 17) + "0" + strings.Repeat("]", 17) + "}",
	}
	for index, payload := range badPayloads {
		if _, err := VerifyJWT(signTestJWT(`{"alg":"HS256","kid":"test","typ":"lita+jwt"}`, payload, testHMACKey(), false), config); err == nil {
			t.Errorf("accepted invalid claim case %d", index)
		}
	}
	for _, header := range []string{`{"alg":"none","kid":"test","typ":"lita+jwt"}`, `{"alg":"EdDSA","kid":"ed","typ":"lita+jwt"}`, `{"alg":"HS256","kid":"test","typ":"JWT"}`, `{"alg":"HS256","kid":"test","typ":"lita+jwt","crit":[]}`, `{"alg":"HS256","kid":"ed","typ":"lita+jwt"}`} {
		if _, err := VerifyJWT(signTestJWT(header, payload, testHMACKey(), false), config); err == nil {
			t.Error("accepted invalid protected header")
		}
	}
	valid := testToken06("writer", 200)
	parts := strings.Split(valid, ".")
	parts[0] += "="
	if _, err := VerifyJWT(strings.Join(parts, "."), config); err == nil {
		t.Fatal("accepted padded base64url")
	}
	parts = strings.Split(valid, ".")
	parts[2] = "A" + parts[2][1:]
	if _, err := VerifyJWT(strings.Join(parts, "."), config); err == nil {
		t.Fatal("accepted invalid signature")
	}
	config.Leeway = 1
	if _, err := VerifyJWT(testToken06("writer", 100), config); err != nil {
		t.Fatal("leeway boundary", err)
	}
	config.Leeway = 61
	if _, err := NewJWTVerifier(config); err == nil {
		t.Fatal("accepted excessive leeway")
	}
}

func TestDiscovery06AndPermissions(t *testing.T) {
	now := int64(100)
	descriptor := testDescriptor06(t, true, false)
	query := Query("read", descriptor.Contract(), []any{branch06(1, []any{uint64(1)})})
	session := newTestSession06(t, descriptor, &now)
	if err := session.Accept(ClientToServer, query); err == nil || session.State() != "failed" {
		t.Fatal("query bypassed schema negotiation")
	}
	session = newTestSession06(t, descriptor, &now)
	ready06(t, session, descriptor, "", 0)
	accept06(t, session, ClientToServer, query)
	if err := session.Accept(ClientToServer, Auth("control", testToken06("writer", 200))); err == nil {
		t.Fatal("authentication after data was allowed")
	}
	nested := Map{1: uint64(3), 2: []any{uint64(1)}}
	session = newTestSession06(t, descriptor, &now)
	ready06(t, session, descriptor, "", 0)
	if err := session.Accept(ClientToServer, Query("read", descriptor.Contract(), []any{branch06(1, []any{nested})})); err == nil {
		t.Fatal("nested model escaped role check")
	}
	session = newTestSession06(t, descriptor, &now)
	ready06(t, session, descriptor, "writer", 200)
	update, err := Update("write", descriptor.Contract(), branch06(3, []any{}), AckRequired, Map{1: uint64(3)})
	if err != nil {
		t.Fatal(err)
	}
	accept06(t, session, ClientToServer, update)
	// The writer has no permission on the Patch DTO's model ID. DTO type names
	// must not introduce unrelated entity grants for the method's input.
	if session.ActiveOperations() != 1 {
		t.Fatal("update did not start")
	}
	owned := descriptor.Wire()
	owned[1] = uint64(2)
	if value, _ := unsigned(descriptor.Wire()[1]); value != 1 {
		t.Fatal("descriptor snapshot aliases policy")
	}
	hash := descriptor.Contract()
	hash[0] ^= 255
	if bytes.Equal(hash, descriptor.Contract()) {
		t.Fatal("descriptor hash was not copied")
	}
	client, err := NewProtocolSession(ProtocolSessionOptions{Side: "client", Now: func() int64 { return now }})
	if err != nil {
		t.Fatal(err)
	}
	ready06(t, client, descriptor, "", 0)
	if client.State() != "ready" || len(client.Roles()) != 1 {
		t.Fatal("anonymous client discovery")
	}
	if _, err := NewOperation(Session06, nil); err == nil {
		t.Fatal("operation-only API bypassed session gate")
	}
}

func TestDuplex06GapsAndIndependentHalfClose(t *testing.T) {
	for _, outputFirst := range []bool{false, true} {
		t.Run(fmt.Sprint(outputFirst), func(t *testing.T) {
			now := int64(100)
			descriptor := testDescriptor06(t, false, false)
			session := newTestSession06(t, descriptor, &now)
			ready06(t, session, descriptor, "", 0)
			update, err := Update("write", descriptor.Contract(), branch06(2, []any{uint64(1), uint64(2)}), AckRequired)
			if err != nil {
				t.Fatal(err)
			}
			accept06(t, session, ClientToServer, update)
			accept06(t, session, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
			accept06(t, session, ServerToClient, message06(OpResult, "write", 1, Map{8: uint64(1), 9: StreamRef{ID: 7, Mode: 1}}))
			seq := uint64(2)
			if outputFirst {
				accept06(t, session, ServerToClient, message06(OpStreamEnd, "write", seq, Map{11: uint64(7), 14: uint64(0)}))
				seq++
			}
			accept06(t, session, ClientToServer, Input("write", 1, 1, Map{1: uint64(1)}))
			accept06(t, session, ClientToServer, Input("write", 2, 3, Map{1: uint64(3)}))
			accept06(t, session, ServerToClient, Ack("write", seq, 1))
			seq++
			accept06(t, session, ServerToClient, Nack("write", seq, 2, Map{1: "MISSING", 2: "Packet was skipped"}))
			seq++
			accept06(t, session, ClientToServer, InputEnd("write", 3, 3))
			accept06(t, session, ServerToClient, Nack("write", seq, 3, Map{1: "REJECTED", 2: "Validation failed"}))
			seq++
			if !outputFirst {
				accept06(t, session, ServerToClient, message06(OpStreamItem, "write", seq, Map{11: uint64(7), 12: uint64(0), 9: Map{1: "item-1", 2: uint64(1)}}))
				seq++
				accept06(t, session, ServerToClient, message06(OpStreamEnd, "write", seq, Map{11: uint64(7), 14: uint64(0)}))
				seq++
			}
			accept06(t, session, ServerToClient, complete06("write", seq, 1))
			if err := session.Finish(); err != nil {
				t.Fatal(err)
			}
			if session.ActiveOperations() != 0 || session.packetCount != 0 {
				t.Fatal("completed operation retains packets")
			}
		})
	}
}

func TestAcknowledgments06Policies(t *testing.T) {
	for _, test := range []struct {
		name      string
		mode      uint8
		ack       bool
		wantError bool
	}{{"none silent", 0, false, false}, {"optional silent", 1, false, false}, {"required missing", 2, false, true}, {"required ack", 2, true, false}, {"none rejects ack", 0, true, true}} {
		t.Run(test.name, func(t *testing.T) {
			now := int64(100)
			d := testDescriptor06(t, false, false)
			s := newTestSession06(t, d, &now)
			ready06(t, s, d, "", 0)
			update, err := Update("write", d.Contract(), branch06(3, []any{}), test.mode, Map{1: uint64(1)})
			if err != nil {
				t.Fatal(err)
			}
			accept06(t, s, ClientToServer, update)
			accept06(t, s, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
			accept06(t, s, ServerToClient, message06(OpResult, "write", 1, Map{8: uint64(1), 9: nil}))
			seq := uint64(2)
			if test.ack {
				err = s.Accept(ServerToClient, Ack("write", seq, 0))
				seq++
			}
			if err == nil {
				err = s.Accept(ServerToClient, complete06("write", seq, 0))
			}
			if (err != nil) != test.wantError {
				t.Fatalf("error=%v", err)
			}
		})
	}
	now := int64(100)
	d := testDescriptor06(t, false, false)
	s := newTestSession06(t, d, &now)
	ready06(t, s, d, "", 0)
	update, _ := Update("write", d.Contract(), branch06(3, []any{}), AckOptional, Map{1: uint64(1)})
	accept06(t, s, ClientToServer, update)
	accept06(t, s, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	accept06(t, s, ServerToClient, Ack("write", 1, 0))
	if err := s.Accept(ServerToClient, Nack("write", 2, 0, Map{1: "REJECTED", 2: "Duplicate result"})); err == nil {
		t.Fatal("packet was both acked and nacked")
	}
}

func TestExpiry06AndCancellationHousekeeping(t *testing.T) {
	now := int64(100)
	d := testDescriptor06(t, true, true)
	s := newTestSession06(t, d, &now)
	ready06(t, s, d, "writer", 101)
	update, _ := Update("write", d.Contract(), branch06(2, []any{}), AckRequired)
	accept06(t, s, ClientToServer, update)
	accept06(t, s, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	accept06(t, s, ClientToServer, Input("write", 1, 1, Map{1: uint64(1)}))
	now = 101
	accept06(t, s, ClientToServer, CancelRequest("write", 2))
	accept06(t, s, ServerToClient, message06(OpResult, "write", 1, Map{8: uint64(1), 9: nil}))
	accept06(t, s, ServerToClient, complete06("write", 2, 0))
	if err := s.Finish(); err != nil {
		t.Fatal(err)
	}
	now = 100
	s = newTestSession06(t, d, &now)
	ready06(t, s, d, "writer", 101)
	accept06(t, s, ClientToServer, Query("read", d.Contract(), []any{branch06(1, []any{uint64(1)})}))
	accept06(t, s, ServerToClient, message06(OpStart, "read", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	now = 101
	if err := s.Accept(ServerToClient, message06(OpResult, "read", 1, Map{8: uint64(1), 9: Map{1: "item-1"}})); err == nil {
		t.Fatal("expired token delivered application data")
	}
}

func TestJWT06ClockRollback(t *testing.T) {
	for _, nbf := range []bool{false, true} {
		t.Run(fmt.Sprint(nbf), func(t *testing.T) {
			now := int64(100)
			d := testDescriptor06(t, true, true)
			s := newTestSession06(t, d, &now)
			accept06(t, s, ClientToServer, Connect("control", d.Contract()))
			accept06(t, s, ServerToClient, Connected("control", d.Contract()))
			payload := `{"iss":"issuer","aud":"audience","sub":"user-1","iat":90,"exp":200,"roles":["writer"]}`
			if nbf {
				payload = payload[:len(payload)-1] + `,"nbf":95}`
			}
			token := signTestJWT(`{"alg":"HS256","kid":"test","typ":"lita+jwt"}`, payload, testHMACKey(), false)
			accept06(t, s, ClientToServer, Auth("control", token))
			accept06(t, s, ServerToClient, Authenticated("control", Principal{Subject: "user-1", Roles: []string{"writer"}, ExpiresAt: 200}))
			now = 80
			if nbf {
				now = 90
			}
			if err := s.Accept(ClientToServer, Query("read", d.Contract(), []any{branch06(1, []any{uint64(1)})})); err == nil {
				t.Fatal("clock rollback bypassed verified time claims")
			}
		})
	}
}

func TestDescriptor06InputGraphsAndUnionSlots(t *testing.T) {
	d := testDescriptor06(t, false, false)
	for _, input := range []string{"stream<Patch,finite>?", "list<stream<Patch,finite>>", "stream<stream<Patch,finite>,finite>"} {
		wire := d.Wire()
		method := wire[3].([]any)[0].(Map)[3].([]any)[1].(Map)
		method[7] = input
		if _, err := NewDescriptor(wire); err == nil {
			t.Errorf("accepted nested input type %s", input)
		}
	}
	wire := d.Wire()
	wire[2].([]any)[1].(Map)[3].([]any)[0].(Map)[3] = "stream<Item,open>"
	if _, err := NewDescriptor(wire); err == nil {
		t.Fatal("DTO graph accepted a nested stream")
	}
	now := int64(100)
	s := newTestSession06(t, d, &now)
	ready06(t, s, d, "", 0)
	selection := []any{Map{1: uint64(1), 2: []any{uint64(2)}}}
	branch := Map{1: uint64(1), 2: uint64(4), 3: Map{}, 4: selection}
	accept06(t, s, ClientToServer, Query("union", d.Contract(), []any{branch}))
	accept06(t, s, ServerToClient, message06(OpStart, "union", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	variant, _ := Variant(1, Map{1: uint64(42)})
	accept06(t, s, ServerToClient, message06(OpResult, "union", 1, Map{8: uint64(1), 9: variant}))
	accept06(t, s, ServerToClient, complete06("union", 2, 0))
	if err := s.Finish(); err != nil {
		t.Fatal(err)
	}
}

func TestSession06ResourceBounds(t *testing.T) {
	now := int64(100)
	d := testDescriptor06(t, false, false)
	s := newTestSession06(t, d, &now)
	ready06(t, s, d, "", 0)
	for i := 0; i < MaxSessionOperations; i++ {
		accept06(t, s, ClientToServer, Query(fmt.Sprintf("r-%d", i), d.Contract(), []any{branch06(1, []any{uint64(1)})}))
	}
	if err := s.Accept(ClientToServer, Query("overflow", d.Contract(), []any{branch06(1, []any{uint64(1)})})); err == nil {
		t.Fatal("accepted too many active operations")
	}
	s = newTestSession06(t, d, &now)
	ready06(t, s, d, "", 0)
	update, _ := Update("bulk", d.Contract(), branch06(2, []any{}), AckNone)
	accept06(t, s, ClientToServer, update)
	accept06(t, s, ServerToClient, message06(OpStart, "bulk", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	for id := uint64(1); id <= MaxSessionPackets; id++ {
		accept06(t, s, ClientToServer, Input("bulk", id, id, Map{1: uint64(1)}))
	}
	other, _ := Update("other", d.Contract(), branch06(3, []any{}), AckNone, Map{1: uint64(1)})
	if err := s.Accept(ClientToServer, other); err == nil {
		t.Fatal("input budget was not shared across updates")
	}
}

func TestJWT06ErrorRedaction(t *testing.T) {
	secret := testHMACKey()
	token := testToken06("writer", 200) + "secret-token-tail"
	_, err := VerifyJWT(token, JWTConfig{Issuer: "issuer", Audience: "audience", Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: secret}}, Roles: []string{"writer"}, Now: func() int64 { return 100 }})
	if err == nil || strings.Contains(err.Error(), token) || strings.Contains(err.Error(), string(secret)) {
		t.Fatal("JWT error leaked sensitive material")
	}
	// A paired surrogate remains valid Unicode, while the malformed pair above
	// is rejected before the standard JSON decoder can replace it.
	payload := `{"iss":"issuer","aud":"audience","sub":"\ud83d\ude00","iat":90,"exp":200,"roles":["writer"]}`
	principal, err := VerifyJWT(signTestJWT(`{"alg":"HS256","kid":"test","typ":"lita+jwt"}`, payload, secret, false), JWTConfig{Issuer: "issuer", Audience: "audience", Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: secret}}, Roles: []string{"writer"}, Now: func() int64 { return 100 }})
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(principal.Subject)
	if string(encoded) == `"\ufffd"` {
		t.Fatal("valid Unicode was replaced")
	}
}
