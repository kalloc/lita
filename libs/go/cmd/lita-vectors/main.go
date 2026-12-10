// lita-vectors is a test-only NDJSON adapter. Tagged JSON is not the Lita wire.
package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"os"
	"regexp"
	"sort"
	"strconv"
	"time"
	"unicode/utf8"

	lita "lita.local/sdk"
)

var canonicalInteger = regexp.MustCompile(`^(0|-?[1-9][0-9]*)$`)

func intText(value any) (*big.Int, error) {
	s, ok := value.(string)
	if !ok || len(s) > 10000 || !canonicalInteger.MatchString(s) {
		return nil, errors.New("invalid decimal integer string")
	}
	v, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return nil, errors.New("invalid integer")
	}
	return v, nil
}
func array(value any) ([]any, error) {
	a, ok := value.([]any)
	if !ok {
		return nil, errors.New("expected JSON array")
	}
	return a, nil
}
func jsonInt(value any, min, max int64) (int64, error) {
	n, ok := value.(json.Number)
	if !ok {
		return 0, errors.New("expected JSON integer")
	}
	v, err := n.Int64()
	if err != nil || v < min || v > max {
		return 0, errors.New("JSON integer out of range")
	}
	return v, nil
}
func bytesHex(value any) ([]byte, error) {
	s, ok := value.(string)
	if !ok {
		return nil, errors.New("expected hex string")
	}
	return hex.DecodeString(s)
}

func schemaHashHex(value any) ([]byte, error) {
	s, ok := value.(string)
	if !ok || len(s) != 64 {
		return nil, errors.New("schema hash must be 64 lowercase hex characters")
	}
	for _, char := range s {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f') {
			return nil, errors.New("schema hash must be 64 lowercase hex characters")
		}
	}
	return hex.DecodeString(s)
}

func untag(value any, depth int) (any, error) {
	if depth > 128 {
		return nil, errors.New("tagged input too deep")
	}
	a, err := array(value)
	if err != nil || len(a) == 0 {
		return nil, errors.New("expected tagged array")
	}
	tag, ok := a[0].(string)
	if !ok {
		return nil, errors.New("missing tag")
	}
	sizes := map[string]int{"null": 1, "bool": 2, "int": 2, "float64": 2, "str": 2, "bin": 2, "array": 2, "map": 2, "stream": 4, "bigint": 2, "decimal": 3, "i64": 2, "u64": 2}
	if sizes[tag] != len(a) {
		return nil, errors.New("unknown tag or wrong arity")
	}
	switch tag {
	case "null":
		return nil, nil
	case "bool":
		v, ok := a[1].(bool)
		if !ok {
			return nil, errors.New("expected bool")
		}
		return v, nil
	case "str":
		v, ok := a[1].(string)
		if !ok || !utf8.ValidString(v) {
			return nil, errors.New("expected UTF-8 string")
		}
		return v, nil
	case "bin":
		return bytesHex(a[1])
	case "float64":
		b, err := bytesHex(a[1])
		if err != nil || len(b) != 8 {
			return nil, errors.New("float64 requires8 bytes")
		}
		return math.Float64frombits(binary.BigEndian.Uint64(b)), nil
	case "int", "i64", "u64", "bigint":
		v, err := intText(a[1])
		if err != nil {
			return nil, err
		}
		if tag == "bigint" {
			return lita.BigInt{Value: v}, nil
		}
		if tag == "i64" {
			if !v.IsInt64() {
				return nil, errors.New("i64 out of range")
			}
			return lita.I64(v.Int64()), nil
		}
		if tag == "u64" {
			if !v.IsUint64() {
				return nil, errors.New("u64 out of range")
			}
			return lita.U64(v.Uint64()), nil
		}
		if v.Sign() < 0 {
			if !v.IsInt64() {
				return nil, errors.New("integer out of range")
			}
			return v.Int64(), nil
		}
		if !v.IsUint64() {
			return nil, errors.New("integer out of range")
		}
		return v.Uint64(), nil
	case "decimal":
		e, err := jsonInt(a[1], math.MinInt32, math.MaxInt32)
		if err != nil {
			return nil, err
		}
		v, err := intText(a[2])
		if err != nil {
			return nil, err
		}
		return lita.Decimal{Exponent: int32(e), Coefficient: v}, nil
	case "stream":
		id, err := jsonInt(a[1], 1, math.MaxUint32)
		if err != nil {
			return nil, err
		}
		mode, err := jsonInt(a[2], 0, 1)
		if err != nil {
			return nil, err
		}
		order, err := jsonInt(a[3], 0, 1)
		if err != nil {
			return nil, err
		}
		return lita.StreamRef{ID: uint32(id), Mode: uint8(mode), Order: uint8(order)}, nil
	case "array":
		children, err := array(a[1])
		if err != nil {
			return nil, err
		}
		out := make([]any, len(children))
		for i, child := range children {
			out[i], err = untag(child, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case "map":
		pairs, err := array(a[1])
		if err != nil {
			return nil, err
		}
		out := make(lita.Map, len(pairs))
		for _, pair := range pairs {
			p, err := array(pair)
			if err != nil || len(p) != 2 {
				return nil, errors.New("invalid map pair")
			}
			id, err := jsonInt(p[0], 1, math.MaxUint32)
			if err != nil {
				return nil, err
			}
			if _, exists := out[uint32(id)]; exists {
				return nil, errors.New("duplicate map key")
			}
			out[uint32(id)], err = untag(p[1], depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	}
	return nil, errors.New("unsupported tag")
}
func tag(value any) (any, error) {
	switch v := value.(type) {
	case nil:
		return []any{"null"}, nil
	case bool:
		return []any{"bool", v}, nil
	case string:
		return []any{"str", v}, nil
	case []byte:
		return []any{"bin", hex.EncodeToString(v)}, nil
	case uint64:
		return []any{"int", strconv.FormatUint(v, 10)}, nil
	case int64:
		return []any{"int", strconv.FormatInt(v, 10)}, nil
	case float64:
		b := make([]byte, 8)
		binary.BigEndian.PutUint64(b, math.Float64bits(v))
		return []any{"float64", hex.EncodeToString(b)}, nil
	case lita.I64:
		return []any{"i64", strconv.FormatInt(int64(v), 10)}, nil
	case lita.U64:
		return []any{"u64", strconv.FormatUint(uint64(v), 10)}, nil
	case lita.BigInt:
		return []any{"bigint", v.Value.String()}, nil
	case lita.Decimal:
		return []any{"decimal", v.Exponent, v.Coefficient.String()}, nil
	case lita.StreamRef:
		return []any{"stream", v.ID, v.Mode, v.Order}, nil
	case []any:
		out := make([]any, len(v))
		for i, child := range v {
			n, err := tag(child)
			if err != nil {
				return nil, err
			}
			out[i] = n
		}
		return []any{"array", out}, nil
	case lita.Map:
		keys := make([]uint32, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
		out := make([]any, 0, len(keys))
		for _, key := range keys {
			n, err := tag(v[key])
			if err != nil {
				return nil, err
			}
			out = append(out, []any{key, n})
		}
		return []any{"map", out}, nil
	default:
		return nil, fmt.Errorf("unsupported diagnostic value %T", value)
	}
}
func event(value any) (lita.Map, error) {
	v, err := untag(value, 0)
	if err != nil {
		return nil, err
	}
	m, ok := v.(lita.Map)
	if !ok {
		return nil, errors.New("event must be a Map")
	}
	return m, nil
}
func profile(command map[string]any) (lita.Profile, error) {
	v, present := command["profile"]
	if !present || v == "0.5" {
		return lita.AST05, nil
	}
	if v == "0.4" {
		return lita.Source04, nil
	}
	if v == "0.6" {
		return lita.Session06, nil
	}
	return 0, errors.New("unknown profile")
}
func direction(value any, optional bool) (lita.Direction, error) {
	if value == nil && optional {
		return lita.AnyDirection, nil
	}
	if value == "client" {
		return lita.ClientToServer, nil
	}
	if value == "server" {
		return lita.ServerToClient, nil
	}
	return 0, errors.New("unknown direction")
}
func finishFlag(command map[string]any) (bool, error) {
	v, present := command["finish"]
	if !present {
		return true, nil
	}
	flag, ok := v.(bool)
	if !ok {
		return false, errors.New("finish must be bool")
	}
	return flag, nil
}

func jwtKeys(value any) ([]lita.JWTKey, error) {
	if value == nil {
		return nil, nil
	}
	items, err := array(value)
	if err != nil {
		return nil, err
	}
	keys := make([]lita.JWTKey, 0, len(items))
	for _, item := range items {
		record, ok := item.(map[string]any)
		if !ok || len(record) != 3 {
			return nil, errors.New("invalid JWT key record")
		}
		kid, ok := record["kid"].(string)
		if !ok {
			return nil, errors.New("missing JWT key ID")
		}
		algorithm, ok := record["alg"].(string)
		if !ok {
			return nil, errors.New("missing JWT algorithm")
		}
		key, err := bytesHex(record["key"])
		if err != nil || hex.EncodeToString(key) != record["key"] {
			return nil, errors.New("invalid lowercase key hex")
		}
		keys = append(keys, lita.JWTKey{Kid: kid, Algorithm: algorithm, Key: key})
	}
	return keys, nil
}
func clockAndLeeway(command map[string]any) (int64, int, error) {
	now := time.Now().Unix()
	if value, exists := command["now"]; exists {
		var err error
		now, err = jsonInt(value, 0, int64(lita.MaxSafeInteger))
		if err != nil {
			return 0, 0, err
		}
	}
	leeway := int64(0)
	if value, exists := command["leeway"]; exists {
		var err error
		leeway, err = jsonInt(value, 0, 60)
		if err != nil {
			return 0, 0, err
		}
	}
	return now, int(leeway), nil
}

func execute(command map[string]any) (map[string]any, error) {
	c := lita.DefaultCodec()
	op, ok := command["op"].(string)
	if !ok {
		return nil, errors.New("missing op")
	}
	out := map[string]any{"ok": true}
	switch op {
	case "json_session":
		return executeJSONSession(command)
	case "descriptor":
		value, err := event(command["value"])
		if err != nil {
			return nil, err
		}
		descriptor, err := lita.NewDescriptor(value)
		if err != nil {
			return nil, err
		}
		out["contract"] = hex.EncodeToString(descriptor.Contract())
	case "jwt_verify":
		token, ok := command["token"].(string)
		if !ok {
			return nil, errors.New("missing token")
		}
		issuer, ok := command["issuer"].(string)
		if !ok {
			return nil, errors.New("missing issuer")
		}
		audience, ok := command["audience"].(string)
		if !ok {
			return nil, errors.New("missing audience")
		}
		keys, err := jwtKeys(command["keys"])
		if err != nil {
			return nil, err
		}
		items, err := array(command["roles"])
		if err != nil {
			return nil, err
		}
		roles := make([]string, len(items))
		for i, item := range items {
			text, ok := item.(string)
			if !ok {
				return nil, errors.New("invalid role name")
			}
			roles[i] = text
		}
		now, leeway, err := clockAndLeeway(command)
		if err != nil {
			return nil, err
		}
		principal, err := lita.VerifyJWT(token, lita.JWTConfig{Issuer: issuer, Audience: audience, Keys: keys, Roles: roles, Now: func() int64 { return now }, Leeway: leeway})
		if err != nil {
			return nil, err
		}
		out["subject"], out["roles"], out["expires_at"] = principal.Subject, principal.Roles, principal.ExpiresAt
	case "protocol_session":
		if value, exists := command["profile"]; exists && value != "0.6" {
			return nil, errors.New("protocol_session requires profile 0.6")
		}
		side := "server"
		if value, exists := command["side"]; exists {
			var ok bool
			side, ok = value.(string)
			if !ok {
				return nil, errors.New("invalid session side")
			}
		}
		var descriptor *lita.Descriptor
		if value, exists := command["descriptor"]; exists {
			record, err := event(value)
			if err != nil {
				return nil, err
			}
			descriptor, err = lita.NewDescriptor(record)
			if err != nil {
				return nil, err
			}
		}
		keys, err := jwtKeys(command["keys"])
		if err != nil {
			return nil, err
		}
		now, leeway, err := clockAndLeeway(command)
		if err != nil {
			return nil, err
		}
		session, err := lita.NewProtocolSession(lita.ProtocolSessionOptions{Side: side, Descriptor: descriptor, Keys: keys, Now: func() int64 { return now }, Leeway: leeway})
		if err != nil {
			return nil, err
		}
		if value, exists := command["binding"]; exists {
			binding, ok := value.(map[string]any)
			if !ok || len(binding) != 3 {
				return nil, errors.New("invalid transport binding")
			}
			controlID, ok := binding["control_id"].(string)
			if !ok {
				return nil, errors.New("invalid transport binding control ID")
			}
			requested, err := schemaHashHex(binding["requested"])
			if err != nil {
				return nil, err
			}
			accepted, err := schemaHashHex(binding["accepted"])
			if err != nil {
				return nil, err
			}
			if err = session.BindContract(controlID, requested, accepted); err != nil {
				return nil, err
			}
		}
		steps, err := array(command["steps"])
		if err != nil {
			return nil, err
		}
		for _, value := range steps {
			step, ok := value.(map[string]any)
			if !ok {
				return nil, errors.New("invalid session step")
			}
			if value, exists := step["now"]; exists {
				now, err = jsonInt(value, 0, int64(lita.MaxSafeInteger))
				if err != nil {
					return nil, err
				}
			}
			d, err := direction(step["direction"], false)
			if err != nil {
				return nil, err
			}
			message, err := event(step["event"])
			if err != nil {
				return nil, err
			}
			if err = session.Accept(d, message); err != nil {
				return nil, err
			}
		}
		finish, err := finishFlag(command)
		if err != nil {
			return nil, err
		}
		if finish {
			if err = session.Finish(); err != nil {
				return nil, err
			}
		}
		out["state"], out["active_operations"], out["roles"], out["subject"] = session.State(), session.ActiveOperations(), session.Roles(), nil
		if principal := session.Principal(); principal != nil {
			out["subject"] = principal.Subject
		}
	case "encode":
		v, err := untag(command["value"], 0)
		if err != nil {
			return nil, err
		}
		b, err := c.Encode(v)
		if err != nil {
			return nil, err
		}
		out["hex"] = hex.EncodeToString(b)
	case "decode":
		b, err := bytesHex(command["hex"])
		if err != nil {
			return nil, err
		}
		v, err := c.Decode(b)
		if err != nil {
			return nil, err
		}
		out["value"], err = tag(v)
		if err != nil {
			return nil, err
		}
	case "encode_event", "decode_event":
		p, err := profile(command)
		if err != nil {
			return nil, err
		}
		d, err := direction(command["direction"], true)
		if err != nil {
			return nil, err
		}
		if op == "encode_event" {
			v, err := event(command["value"])
			if err != nil {
				return nil, err
			}
			b, err := c.EncodeEvent(v, p, d)
			if err != nil {
				return nil, err
			}
			out["hex"] = hex.EncodeToString(b)
		} else {
			b, err := bytesHex(command["hex"])
			if err != nil {
				return nil, err
			}
			v, err := c.DecodeEvent(b, p, d)
			if err != nil {
				return nil, err
			}
			out["value"], err = tag(v)
			if err != nil {
				return nil, err
			}
		}
	case "frame_encode":
		p, err := profile(command)
		if err != nil {
			return nil, err
		}
		values, err := array(command["events"])
		if err != nil {
			return nil, err
		}
		events := make([]lita.Map, len(values))
		for i, v := range values {
			events[i], err = event(v)
			if err != nil {
				return nil, err
			}
		}
		b, err := c.EncodeFrames(p, lita.AnyDirection, events)
		if err != nil {
			return nil, err
		}
		out["hex"] = hex.EncodeToString(b)
	case "frames":
		p, err := profile(command)
		if err != nil {
			return nil, err
		}
		chunks, err := array(command["chunks"])
		if err != nil {
			return nil, err
		}
		decoder, err := lita.NewFrameDecoder(p)
		if err != nil {
			return nil, err
		}
		events := make([]any, 0)
		for _, v := range chunks {
			b, err := bytesHex(v)
			if err != nil {
				return nil, err
			}
			decoded, err := decoder.Feed(b)
			if err != nil {
				return nil, err
			}
			for _, e := range decoded {
				t, err := tag(e)
				if err != nil {
					return nil, err
				}
				events = append(events, t)
			}
		}
		finish, err := finishFlag(command)
		if err != nil {
			return nil, err
		}
		if finish {
			if err = decoder.Finish(); err != nil {
				return nil, err
			}
		}
		out["events"] = events
	case "session":
		p, err := profile(command)
		if err != nil {
			return nil, err
		}
		var expected []byte
		if v, present := command["expected_contract"]; present {
			expected, err = bytesHex(v)
			if err != nil {
				return nil, err
			}
		}
		operation, err := lita.NewOperation(p, expected)
		if err != nil {
			return nil, err
		}
		steps, err := array(command["steps"])
		if err != nil {
			return nil, err
		}
		for _, v := range steps {
			step, ok := v.(map[string]any)
			if !ok {
				return nil, errors.New("invalid session step")
			}
			d, err := direction(step["direction"], false)
			if err != nil {
				return nil, err
			}
			e, err := event(step["event"])
			if err != nil {
				return nil, err
			}
			if err = operation.Apply(d, e); err != nil {
				return nil, err
			}
		}
		finish, err := finishFlag(command)
		if err != nil {
			return nil, err
		}
		if finish {
			if err = operation.Finish(); err != nil {
				return nil, err
			}
		}
		out["state"] = operation.State()
		if v, present := command["descendants_of"]; present {
			id, err := jsonInt(v, 1, math.MaxUint32)
			if err != nil {
				return nil, err
			}
			descendants, err := operation.ActiveDescendants(uint32(id))
			if err != nil {
				return nil, err
			}
			out["active_descendants"] = descendants
		}
	default:
		return nil, errors.New("unknown operation")
	}
	return out, nil
}

// encoding/json replaces invalid surrogate escapes. Reject them before parsing
// so the diagnostic bridge cannot hide an invalid string from the SDK tests.
func validJSONUnicode(raw []byte) bool {
	if !utf8.Valid(raw) {
		return false
	}
	inside := false
	for i := 0; i < len(raw); i++ {
		if raw[i] == '"' {
			inside = !inside
			continue
		}
		if !inside || raw[i] != '\\' {
			continue
		}
		i++
		if i >= len(raw) {
			return false
		}
		if raw[i] != 'u' {
			continue
		}
		if i+4 >= len(raw) {
			return false
		}
		value, err := strconv.ParseUint(string(raw[i+1:i+5]), 16, 16)
		if err != nil {
			return false
		}
		i += 4
		if value >= 0xd800 && value <= 0xdbff {
			if i+6 >= len(raw) || raw[i+1] != '\\' || raw[i+2] != 'u' {
				return false
			}
			low, err := strconv.ParseUint(string(raw[i+3:i+7]), 16, 16)
			if err != nil || low < 0xdc00 || low > 0xdfff {
				return false
			}
			i += 6
		} else if value >= 0xdc00 && value <= 0xdfff {
			return false
		}
	}
	return true
}
func runLine(line []byte) (response map[string]any) {
	defer func() {
		if value := recover(); value != nil {
			response = map[string]any{"ok": false, "error": fmt.Sprint("unexpected diagnostic panic: ", value)}
		}
	}()
	if !validJSONUnicode(line) {
		return map[string]any{"ok": false, "error": "invalid JSON Unicode"}
	}
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var command map[string]any
	if err := decoder.Decode(&command); err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	if command == nil {
		return map[string]any{"ok": false, "error": "command must be an object"}
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return map[string]any{"ok": false, "error": "trailing JSON command data"}
	}
	result, err := execute(command)
	if err != nil {
		return map[string]any{"ok": false, "error": err.Error()}
	}
	return result
}
func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 65536), 64<<20)
	writer := bufio.NewWriter(os.Stdout)
	defer writer.Flush()
	for scanner.Scan() {
		response := runLine(scanner.Bytes())
		encoded, err := json.Marshal(response)
		if err != nil {
			encoded = []byte(`{"ok":false,"error":"diagnostic serialization failed"}`)
		}
		writer.Write(encoded)
		writer.WriteByte('\n')
		writer.Flush()
	}
	if err := scanner.Err(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
