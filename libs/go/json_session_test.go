package lita

import (
	"bytes"
	"math"
	"reflect"
	"strings"
	"testing"
)

func jsonSession06(t *testing.T, descriptor *Descriptor, side string) *JSONSession {
	t.Helper()
	session, err := NewJSONSession(JSONSessionOptions{Side: side, Descriptor: descriptor,
		Keys: []JWTKey{{Kid: "test", Algorithm: "HS256", Key: testHMACKey()}}, Now: func() int64 { return 100 }})
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func bindJSON06(t *testing.T, session *JSONSession, descriptor *Descriptor) {
	t.Helper()
	if err := session.BindContract("control", descriptor.Contract(), descriptor.Contract()); err != nil {
		t.Fatal(err)
	}
}

func encodeJSON06(t *testing.T, session *JSONSession, direction Direction, event Map) []byte {
	t.Helper()
	raw, err := session.Encode(direction, event)
	if err != nil {
		t.Fatalf("encode op %v: %v", event[1], err)
	}
	return raw
}

func decodeJSON06(t *testing.T, session *JSONSession, direction Direction, raw []byte) Map {
	t.Helper()
	event, err := session.Decode(direction, raw)
	if err != nil {
		t.Fatal(err)
	}
	return event
}

func TestJSONSession06MapsDifferentLocalSlotOrders(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	client := jsonSession06(t, descriptor, "client")
	server := jsonSession06(t, descriptor, "server")
	decodeJSON06(t, server, ClientToServer, encodeJSON06(t, client, ClientToServer, Connect("control", descriptor.Contract())))
	decodeJSON06(t, client, ServerToClient, encodeJSON06(t, server, ServerToClient, Connected("control", descriptor.Contract())))
	query, err := SessionQuery("read", []any{branch06(1, []any{uint64(1), uint64(2)})}, 0)
	if err != nil {
		t.Fatal(err)
	}
	request := decodeJSON06(t, server, ClientToServer, encodeJSON06(t, client, ClientToServer, query))
	selected := request[4].(Map)[3].([]any)[0].(Map)[4]
	if !reflect.DeepEqual(selected, []any{uint64(2), uint64(1)}) {
		t.Fatalf("JSON request did not use sorted names: %v", selected)
	}
	decodeJSON06(t, client, ServerToClient, encodeJSON06(t, server, ServerToClient,
		message06(OpStart, "read", 0, Map{6: []any{uint64(1)}, 7: uint64(0)})))
	result := decodeJSON06(t, client, ServerToClient, encodeJSON06(t, server, ServerToClient,
		message06(OpResult, "read", 1, Map{8: uint64(1), 9: Map{1: uint64(3), 2: "item-1"}})))
	if !reflect.DeepEqual(result[9], Map{1: "item-1", 2: uint64(3)}) {
		t.Fatalf("response did not restore the client's own slots: %v", result[9])
	}
	decodeJSON06(t, client, ServerToClient, encodeJSON06(t, server, ServerToClient, complete06("read", 2, 0)))
	for _, session := range []*JSONSession{client, server} {
		if err := session.Finish(); err != nil {
			t.Fatal(err)
		}
		if err := session.BindContract("again", descriptor.Contract(), descriptor.Contract()); err == nil {
			t.Fatal("finished JSON session was reused")
		}
	}
}

func TestJSONSession06AliasesAndAmbiguousNativeFields(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	session := jsonSession06(t, descriptor, "server")
	bindJSON06(t, session, descriptor)
	request := decodeJSON06(t, session, ClientToServer, []byte(`{"op":1,"requestId":"read","seq":0,"select":{"format":1,"branches":[{"api":"Store","method":"item","args":{"id":"item-1"},"select":{"z":{"field":"id"},"a":{"field":"id"}}}]}}`))
	if !reflect.DeepEqual(request[4].(Map)[3].([]any)[0].(Map)[4], []any{uint64(1), uint64(1)}) {
		t.Fatal("explicit aliases did not retain both selected values")
	}
	encodeJSON06(t, session, ServerToClient, message06(OpStart, "read", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
	raw := encodeJSON06(t, session, ServerToClient, message06(OpResult, "read", 1, Map{8: uint64(1), 9: Map{1: "first", 2: "second"}}))
	object, err := parseNamedJSON(raw)
	if err != nil || !reflect.DeepEqual(object["data"], map[string]any{"a": "first", "z": "second"}) {
		t.Fatalf("alias values were lost: %s (%v)", raw, err)
	}
	encodeJSON06(t, session, ServerToClient, complete06("read", 2, 0))
	if err := session.Finish(); err != nil {
		t.Fatal(err)
	}
	bad := jsonSession06(t, descriptor, "server")
	bindJSON06(t, bad, descriptor)
	query, err := SessionQuery("read", []any{branch06(1, []any{uint64(1), uint64(1)})}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = bad.Encode(ClientToServer, query); err == nil || bad.State() != "failed" {
		t.Fatal("ambiguous native selection did not fail permanently")
	}
	if _, err = bad.Encode(ClientToServer, Discover("later")); err == nil {
		t.Fatal("mapping failure was repaired by a later event")
	}
}

func TestJSONSession06ColdDiscoveryPreservesDescriptor(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	server := jsonSession06(t, descriptor, "server")
	client := jsonSession06(t, nil, "client")
	decodeJSON06(t, server, ClientToServer, encodeJSON06(t, client, ClientToServer, Discover("schema")))
	raw := encodeJSON06(t, server, ServerToClient, Discovered("schema", descriptor))
	decodeJSON06(t, client, ServerToClient, raw)
	if !bytes.Equal(client.Descriptor().Contract(), descriptor.Contract()) || client.Contract() != nil || len(client.Roles()) != 0 {
		t.Fatal("discovery changed the descriptor or selected a schema")
	}
	for _, session := range []*JSONSession{server, client} {
		if session.State() != "new" {
			t.Fatal("metadata discovery did not return to new")
		}
		if err := session.Finish(); err != nil {
			t.Fatal(err)
		}
	}
}

func jsonScalarDescriptor06(t *testing.T) *Descriptor {
	t.Helper()
	wire := testDescriptor06(t, false, false).Wire()
	model := wire[2].([]any)[0].(Map)
	fields := model[3].([]any)
	for index, item := range [][2]string{{"signed", "i64"}, {"unsigned", "u64"}, {"floating", "f64"}, {"amount", "decimal"}, {"binary", "bytes"}, {"color", "Color"}, {"choice", "Choice"}} {
		fields = append(fields, Map{1: uint64(index + 4), 2: item[0], 3: item[1]})
	}
	model[3] = fields
	wire[7] = []any{Map{1: uint64(1), 2: "Color", 3: []any{Map{1: uint64(7), 2: "red"}, Map{1: uint64(13), 2: "blue"}}}}
	wire[3].([]any)[0].(Map)[3].([]any)[2].(Map)[7] = "Item"
	descriptor, err := NewDescriptor(wire)
	if err != nil {
		t.Fatal(err)
	}
	return descriptor
}

const typedJSONUpdate06 = `{"op":4,"requestId":"write","seq":0,"ackMode":"none","select":{"format":1,"branches":[{"api":"Store","method":"set","args":{"id":"item-1"},"select":{}}]},"data":{"id":"item-1","count":3,"profile":null,"signed":"-9223372036854775808","unsigned":"18446744073709551615","floating":-0,"amount":{"exponent":-3,"coefficient":"250"},"binary":"AAE=","color":"blue","choice":{"variant":"text","value":"hello"}}}`

func TestJSONSession06ExactTypedValues(t *testing.T) {
	descriptor := jsonScalarDescriptor06(t)
	decoder := jsonSession06(t, descriptor, "server")
	bindJSON06(t, decoder, descriptor)
	native := decodeJSON06(t, decoder, ClientToServer, []byte(typedJSONUpdate06))
	value := native[9].(Map)
	if value[4] != I64(math.MinInt64) || value[5] != U64(math.MaxUint64) || math.Float64bits(value[6].(float64)) != 1<<63 {
		t.Fatal("integer width, exact range or negative zero changed")
	}
	amount := value[7].(Decimal)
	if amount.Exponent != -3 || amount.Coefficient.String() != "250" || !bytes.Equal(value[8].([]byte), []byte{0, 1}) || value[9] != uint64(13) {
		t.Fatal("decimal, bytes or enum changed")
	}
	if !reflect.DeepEqual(value[10], Map{1: uint64(2), 2: "hello"}) {
		t.Fatal("union name did not resolve its stable ID")
	}
	encoder := jsonSession06(t, descriptor, "client")
	bindJSON06(t, encoder, descriptor)
	raw := encodeJSON06(t, encoder, ClientToServer, native)
	if !bytes.Contains(raw, []byte(`"floating":-0`)) || !bytes.Contains(raw, []byte(`"signed":"-9223372036854775808"`)) {
		t.Fatalf("exact scalar representation changed: %s", raw)
	}
	for _, session := range []*JSONSession{encoder, decoder} {
		encodeJSON06(t, session, ServerToClient, message06(OpStart, "write", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
		encodeJSON06(t, session, ServerToClient, message06(OpResult, "write", 1, Map{8: uint64(1), 9: nil}))
		encodeJSON06(t, session, ServerToClient, complete06("write", 2, 0))
		if err := session.Finish(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestJSONSession06RejectsInvalidTypedValues(t *testing.T) {
	descriptor := jsonScalarDescriptor06(t)
	for name, replacement := range map[string][2]string{
		"integer-lexeme":        {`"count":3`, `"count":3.0`},
		"integer-exponent":      {`"count":3`, `"count":3e0`},
		"integer-negative-zero": {`"count":3`, `"count":-0`},
		"i64-number":            {`"signed":"-9223372036854775808"`, `"signed":1`},
		"u64-leading-zero":      {`"unsigned":"18446744073709551615"`, `"unsigned":"01"`},
		"nonfinite-f64":         {`"floating":-0`, `"floating":1e999`},
		"decimal-scale":         {`"exponent":-3`, `"exponent":-3.0`},
		"base64-bits":           {`"binary":"AAE="`, `"binary":"Zh=="`},
		"enum-name":             {`"color":"blue"`, `"color":"purple"`},
		"union-name":            {`"variant":"text"`, `"variant":"missing"`},
		"missing-nullable":      {`"profile":null,`, ``},
	} {
		t.Run(name, func(t *testing.T) {
			session := jsonSession06(t, descriptor, "server")
			bindJSON06(t, session, descriptor)
			raw := strings.Replace(typedJSONUpdate06, replacement[0], replacement[1], 1)
			if _, err := session.Decode(ClientToServer, []byte(raw)); err == nil || session.State() != "failed" {
				t.Fatal("invalid typed JSON was accepted")
			}
			if err := session.Finish(); err == nil {
				t.Fatal("invalid JSON session finished successfully")
			}
		})
	}
}

func TestJSONSession06StrictDocuments(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	for name, raw := range map[string][]byte{
		"duplicate-escaped-key": []byte(`{"op":2,"requestId":"s","seq":0,"\u0073eq":0}`),
		"surrogate":             []byte(`{"op":2,"requestId":"\ud800","seq":0}`),
		"utf8":                  {'{', '"', 'x', '"', ':', '"', 0xff, '"', '}'},
		"trailing":              []byte(`{"op":2,"requestId":"s","seq":0}{}`),
		"bom":                   append([]byte{0xef, 0xbb, 0xbf}, []byte(`{"op":2,"requestId":"s","seq":0}`)...),
		"fractional-op":         []byte(`{"op":2.0,"requestId":"s","seq":0}`),
		"unknown-member":        []byte(`{"op":2,"requestId":"s","seq":0,"1":2}`),
		"nonempty-meta":         []byte(`{"op":2,"requestId":"s","seq":0,"meta":{"extra":1}}`),
	} {
		t.Run(name, func(t *testing.T) {
			session := jsonSession06(t, descriptor, "server")
			if _, err := session.Decode(ClientToServer, raw); err == nil || session.State() != "failed" {
				t.Fatal("invalid document was accepted")
			}
			if _, err := session.Decode(ClientToServer, []byte(`{"op":2,"requestId":"good","seq":0}`)); err == nil {
				t.Fatal("failed JSON parser resumed")
			}
		})
	}
}

func TestJSONLineDecoder06EverySplitAndFramingFailures(t *testing.T) {
	descriptor := testDescriptor06(t, false, false)
	raw := []byte("{\"op\":1,\"requestId\":\"read\",\"seq\":0,\"select\":{\"format\":1,\"branches\":[{\"api\":\"Store\",\"method\":\"item\",\"args\":{\"id\":\"café\"},\"select\":{\"id\":true}}]}}\n")
	for split := 0; split <= len(raw); split++ {
		session := jsonSession06(t, descriptor, "server")
		bindJSON06(t, session, descriptor)
		decoder, err := NewJSONLineDecoder(session, ClientToServer)
		if err != nil {
			t.Fatal(err)
		}
		first, err := decoder.Feed(raw[:split])
		if err != nil {
			t.Fatalf("split %d: %v", split, err)
		}
		second, err := decoder.Feed(raw[split:])
		if err != nil || len(first)+len(second) != 1 {
			t.Fatalf("split %d did not yield one event: %v", split, err)
		}
		if err := decoder.Finish(); err != nil || session.ActiveOperations() != 1 {
			t.Fatal("framing finish incorrectly finished the logical session", err)
		}
		encodeJSON06(t, session, ServerToClient, message06(OpStart, "read", 0, Map{6: []any{uint64(1)}, 7: uint64(0)}))
		encodeJSON06(t, session, ServerToClient, message06(OpResult, "read", 1, Map{8: uint64(1), 9: Map{1: "café"}}))
		encodeJSON06(t, session, ServerToClient, complete06("read", 2, 0))
		if err := session.Finish(); err != nil {
			t.Fatal(err)
		}
	}
	for _, raw := range []string{"\n", " \t\n", "{}\r\n", `{"op":2,"requestId":"s","seq":0}`} {
		session := jsonSession06(t, descriptor, "server")
		decoder, _ := NewJSONLineDecoder(session, ClientToServer)
		_, err := decoder.Feed([]byte(raw))
		if err == nil {
			err = decoder.Finish()
		}
		if err == nil || session.State() != "failed" {
			t.Fatal("invalid framing did not fail the logical session")
		}
		if _, err = decoder.Feed([]byte("{}\n")); err == nil {
			t.Fatal("failed line decoder resumed")
		}
	}
}
