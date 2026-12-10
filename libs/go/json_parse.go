package lita

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strconv"
)

const MaxJSONDocumentBytes = 8 << 20
const MaxJSONDepth = 128
const MaxJSONNodes = 200000

func jsonError(message string) error { return errors.New("lita: JSON " + message) }

type namedJSONParser struct {
	decoder *json.Decoder
	nodes   int
}

func (p *namedJSONParser) take() error {
	p.nodes++
	if p.nodes > MaxJSONNodes {
		return jsonError("node budget exceeded")
	}
	return nil
}

func (p *namedJSONParser) value(depth int) (any, error) {
	if depth > MaxJSONDepth {
		return nil, jsonError("depth budget exceeded")
	}
	if err := p.take(); err != nil {
		return nil, err
	}
	token, err := p.decoder.Token()
	if err != nil {
		return nil, jsonError("invalid document")
	}
	delim, container := token.(json.Delim)
	if !container {
		return token, nil
	}
	switch delim {
	case '{':
		out := make(map[string]any)
		for p.decoder.More() {
			if err := p.take(); err != nil {
				return nil, err
			}
			keyToken, err := p.decoder.Token()
			if err != nil {
				return nil, jsonError("invalid object key")
			}
			key, ok := keyToken.(string)
			if !ok {
				return nil, jsonError("invalid object key")
			}
			if _, exists := out[key]; exists {
				return nil, jsonError("duplicate object key")
			}
			child, err := p.value(depth + 1)
			if err != nil {
				return nil, err
			}
			out[key] = child
		}
		end, err := p.decoder.Token()
		if err != nil || end != json.Delim('}') {
			return nil, jsonError("invalid object")
		}
		return out, nil
	case '[':
		out := make([]any, 0)
		for p.decoder.More() {
			child, err := p.value(depth + 1)
			if err != nil {
				return nil, err
			}
			out = append(out, child)
		}
		end, err := p.decoder.Token()
		if err != nil || end != json.Delim(']') {
			return nil, jsonError("invalid array")
		}
		return out, nil
	default:
		return nil, jsonError("invalid delimiter")
	}
}

func parseNamedJSON(raw []byte) (map[string]any, error) {
	if len(raw) == 0 || len(raw) > MaxJSONDocumentBytes {
		return nil, jsonError("document byte budget exceeded")
	}
	if !strictUnicode(raw) {
		return nil, jsonError("invalid Unicode")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	parser := namedJSONParser{decoder: decoder}
	value, err := parser.value(0)
	if err != nil {
		return nil, err
	}
	if _, err = decoder.Token(); err != io.EOF {
		return nil, jsonError("trailing document data")
	}
	return jsonObject(value)
}

func jsonObject(value any) (map[string]any, error) {
	object, ok := value.(map[string]any)
	if !ok {
		return nil, jsonError("expected named object")
	}
	return object, nil
}

func jsonArray(value any) ([]any, error) {
	items, ok := value.([]any)
	if !ok {
		return nil, jsonError("expected array")
	}
	return items, nil
}

func jsonRecord(value any, names map[uint32]string, required ...uint32) (Map, error) {
	object, err := jsonObject(value)
	if err != nil {
		return nil, err
	}
	out := make(Map, len(object))
	for key, child := range object {
		found := false
		for id, name := range names {
			if key == name {
				out[id], found = child, true
				break
			}
		}
		if !found {
			return nil, jsonError("unknown record member")
		}
	}
	for _, key := range required {
		if _, exists := out[key]; !exists {
			return nil, jsonError("missing required record member")
		}
	}
	return out, nil
}

func namedRecord(value any, names map[uint32]string) (map[string]any, error) {
	record, ok := value.(Map)
	if !ok {
		return nil, jsonError("expected native record")
	}
	out := make(map[string]any, len(record))
	for id, child := range record {
		name, exists := names[id]
		if !exists {
			return nil, jsonError("unknown native record member")
		}
		out[name] = child
	}
	return out, nil
}

func canonicalJSONInteger(text string) bool {
	if text == "0" {
		return true
	}
	if len(text) == 0 {
		return false
	}
	if text[0] == '-' {
		text = text[1:]
	}
	if len(text) == 0 || text[0] < '1' || text[0] > '9' {
		return false
	}
	for _, char := range text[1:] {
		if char < '0' || char > '9' {
			return false
		}
	}
	return true
}

func jsonUnsigned(value any, min, max uint64) (uint64, error) {
	n, ok := value.(json.Number)
	if !ok || !canonicalJSONInteger(string(n)) {
		return 0, jsonError("expected canonical integer number")
	}
	parsed, err := strconv.ParseUint(string(n), 10, 64)
	if err != nil || parsed < min || parsed > max {
		return 0, jsonError("integer number is out of range")
	}
	return parsed, nil
}

func jsonSigned(value any, min, max int64) (int64, error) {
	n, ok := value.(json.Number)
	if !ok || !canonicalJSONInteger(string(n)) {
		return 0, jsonError("expected canonical integer number")
	}
	parsed, err := strconv.ParseInt(string(n), 10, 64)
	if err != nil || parsed < min || parsed > max {
		return 0, jsonError("integer number is out of range")
	}
	return parsed, nil
}

func jsonChoice(value any, names []string) (uint64, error) {
	text, ok := value.(string)
	if !ok {
		return 0, jsonError("expected named choice")
	}
	for index, name := range names {
		if text == name {
			return uint64(index), nil
		}
	}
	return 0, jsonError("unknown named choice")
}

func namedChoice(value any, names []string) (string, error) {
	n, err := number(value, 0, uint64(len(names)-1))
	if err != nil {
		return "", err
	}
	return names[n], nil
}

func jsonHash(value any) ([]byte, error) {
	text, ok := value.(string)
	if !ok || len(text) != 64 {
		return nil, jsonError("contract must be 64 lowercase hex characters")
	}
	for _, char := range text {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f') {
			return nil, jsonError("contract must be 64 lowercase hex characters")
		}
	}
	return hex.DecodeString(text)
}
