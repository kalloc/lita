package lita

import (
	"bytes"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// JWTKey binds trusted key material to one algorithm and key ID.
// Ed25519 keys are public keys; HS256 keys are server-side shared secrets.
type JWTKey struct {
	Kid, Algorithm string
	Key            []byte
}
type JWTConfig struct {
	Issuer, Audience string
	Keys             []JWTKey
	Roles            []string
	Algorithms       []string
	Leeway           int
	Now              func() int64
}
type Principal struct {
	Subject                     string
	Roles                       []string
	ExpiresAt                   uint64
	issuedAt, notBefore         uint64
	verifiedTimes, hasNotBefore bool
}

func (p Principal) Wire() Map { return Map{1: p.Subject, 2: stringArray(p.Roles), 3: p.ExpiresAt} }

type JWTVerifier struct {
	config     JWTConfig
	keys       map[string]JWTKey
	roles      map[string]bool
	algorithms map[string]bool
}

func NewJWTVerifier(config JWTConfig) (*JWTVerifier, error) {
	if config.Issuer == "" || config.Audience == "" || config.Leeway < 0 || config.Leeway > 60 {
		return nil, errors.New("lita: invalid JWT verifier configuration")
	}
	if config.Now == nil {
		config.Now = func() int64 { return time.Now().Unix() }
	}
	v := &JWTVerifier{config: config, keys: make(map[string]JWTKey), roles: make(map[string]bool), algorithms: make(map[string]bool)}
	for _, key := range config.Keys {
		if key.Kid == "" {
			return nil, errors.New("lita: JWT key ID is required")
		}
		if _, exists := v.keys[key.Kid]; exists {
			return nil, errors.New("lita: duplicate JWT key ID")
		}
		switch key.Algorithm {
		case "HS256":
			if len(key.Key) < 32 {
				return nil, errors.New("lita: HS256 key must be at least 32 bytes")
			}
		case "Ed25519":
			if len(key.Key) != ed25519.PublicKeySize {
				return nil, errors.New("lita: Ed25519 public key must be 32 bytes")
			}
		default:
			return nil, errors.New("lita: unsupported trusted JWT algorithm")
		}
		key.Key = append([]byte(nil), key.Key...)
		v.keys[key.Kid] = key
	}
	if len(v.keys) == 0 {
		return nil, errors.New("lita: JWT verifier requires trusted keys")
	}
	if len(config.Algorithms) == 0 {
		for _, key := range v.keys {
			v.algorithms[key.Algorithm] = true
		}
	} else {
		for _, algorithm := range config.Algorithms {
			if (algorithm != "HS256" && algorithm != "Ed25519") || v.algorithms[algorithm] {
				return nil, errors.New("lita: invalid JWT algorithm allowlist")
			}
			v.algorithms[algorithm] = true
			found := false
			for _, key := range v.keys {
				if key.Algorithm == algorithm {
					found = true
				}
			}
			if !found {
				return nil, errors.New("lita: advertised JWT algorithm has no trusted key")
			}
		}
	}
	for _, role := range config.Roles {
		if role == "" || v.roles[role] {
			return nil, errors.New("lita: invalid known role list")
		}
		v.roles[role] = true
	}
	return v, nil
}

// Reject invalid UTF-8 and unpaired surrogate escapes instead of accepting
// encoding/json's replacement characters in authenticated JSON.
func strictUnicode(raw []byte) bool {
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

func strictJSONValue(decoder *json.Decoder, depth int) (any, error) {
	if depth > 16 {
		return nil, errors.New("lita: JWT JSON depth exceeded")
	}
	token, err := decoder.Token()
	if err != nil {
		return nil, errors.New("lita: invalid JWT JSON")
	}
	delimiter, container := token.(json.Delim)
	if !container {
		return token, nil
	}
	switch delimiter {
	case '{':
		out := make(map[string]any)
		for decoder.More() {
			keyToken, err := decoder.Token()
			if err != nil {
				return nil, errors.New("lita: invalid JWT JSON key")
			}
			key, ok := keyToken.(string)
			if !ok {
				return nil, errors.New("lita: invalid JWT JSON key")
			}
			if _, exists := out[key]; exists {
				return nil, errors.New("lita: duplicate JWT JSON key")
			}
			value, err := strictJSONValue(decoder, depth+1)
			if err != nil {
				return nil, err
			}
			out[key] = value
		}
		end, err := decoder.Token()
		if err != nil || end != json.Delim('}') {
			return nil, errors.New("lita: invalid JWT JSON object")
		}
		return out, nil
	case '[':
		out := make([]any, 0)
		for decoder.More() {
			value, err := strictJSONValue(decoder, depth+1)
			if err != nil {
				return nil, err
			}
			out = append(out, value)
		}
		end, err := decoder.Token()
		if err != nil || end != json.Delim(']') {
			return nil, errors.New("lita: invalid JWT JSON array")
		}
		return out, nil
	default:
		return nil, errors.New("lita: invalid JWT JSON delimiter")
	}
}
func strictJSONObject(raw []byte) (map[string]any, error) {
	if !strictUnicode(raw) {
		return nil, errors.New("lita: invalid JWT JSON Unicode")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	value, err := strictJSONValue(decoder, 0)
	if err != nil {
		return nil, err
	}
	if _, err = decoder.Token(); err != io.EOF {
		return nil, errors.New("lita: trailing JWT JSON data")
	}
	object, ok := value.(map[string]any)
	if !ok {
		return nil, errors.New("lita: JWT JSON must be an object")
	}
	return object, nil
}
func rawURL(segment string) ([]byte, error) {
	if segment == "" {
		return nil, errors.New("lita: empty JWS segment")
	}
	for i := range segment {
		c := segment[i]
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return nil, errors.New("lita: invalid base64url JWS segment")
		}
	}
	decoded, err := base64.RawURLEncoding.Strict().DecodeString(segment)
	if err != nil || base64.RawURLEncoding.EncodeToString(decoded) != segment {
		return nil, errors.New("lita: noncanonical JWS base64url")
	}
	return decoded, nil
}
func numericDate(value any) (uint64, error) {
	n, ok := value.(json.Number)
	if !ok {
		return 0, errors.New("lita: JWT NumericDate must be an integer")
	}
	text := n.String()
	if text == "" || len(text) > 1 && text[0] == '0' {
		return 0, errors.New("lita: invalid JWT NumericDate")
	}
	for i := range text {
		if text[i] < '0' || text[i] > '9' {
			return 0, errors.New("lita: JWT NumericDate must be a nonnegative integer")
		}
	}
	valueNumber, err := strconv.ParseUint(text, 10, 64)
	if err != nil || valueNumber > MaxSafeInteger {
		return 0, errors.New("lita: JWT NumericDate out of range")
	}
	return valueNumber, nil
}

func (v *JWTVerifier) Verify(token string) (Principal, error) {
	var zero Principal
	if len(token) == 0 || len(token) > 16384 {
		return zero, errors.New("lita: invalid compact JWS size")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return zero, errors.New("lita: compact JWS requires three segments")
	}
	headerBytes, err := rawURL(parts[0])
	if err != nil {
		return zero, err
	}
	payload, err := rawURL(parts[1])
	if err != nil {
		return zero, err
	}
	signature, err := rawURL(parts[2])
	if err != nil {
		return zero, err
	}
	header, err := strictJSONObject(headerBytes)
	if err != nil {
		return zero, err
	}
	if len(header) != 3 || header["typ"] != "lita+jwt" {
		return zero, errors.New("lita: invalid protected JWT header")
	}
	algorithm, ok := header["alg"].(string)
	if !ok || !v.algorithms[algorithm] {
		return zero, errors.New("lita: JWT algorithm is not allowed")
	}
	kid, ok := header["kid"].(string)
	if !ok || kid == "" {
		return zero, errors.New("lita: JWT key ID missing")
	}
	key, exists := v.keys[kid]
	if !exists || key.Algorithm != algorithm {
		return zero, errors.New("lita: no matching trusted JWT key")
	}
	signed := []byte(parts[0] + "." + parts[1])
	valid := false
	if algorithm == "HS256" {
		mac := hmac.New(sha256.New, key.Key)
		_, _ = mac.Write(signed)
		valid = hmac.Equal(signature, mac.Sum(nil))
	} else {
		valid = ed25519.Verify(ed25519.PublicKey(key.Key), signed, signature)
	}
	if !valid {
		return zero, errors.New("lita: JWT signature verification failed")
	}
	claims, err := strictJSONObject(payload)
	if err != nil {
		return zero, err
	}
	issuer, ok := claims["iss"].(string)
	if !ok || issuer != v.config.Issuer {
		return zero, errors.New("lita: JWT issuer mismatch")
	}
	audienceOK := false
	switch audience := claims["aud"].(type) {
	case string:
		audienceOK = audience == v.config.Audience
	case []any:
		if len(audience) == 0 {
			return zero, errors.New("lita: JWT audience array is empty")
		}
		for _, item := range audience {
			entry, ok := item.(string)
			if !ok {
				return zero, errors.New("lita: invalid JWT audience")
			}
			if entry == v.config.Audience {
				audienceOK = true
			}
		}
	}
	if !audienceOK {
		return zero, errors.New("lita: JWT audience mismatch")
	}
	subject, ok := claims["sub"].(string)
	if !ok || subject == "" {
		return zero, errors.New("lita: JWT subject missing")
	}
	roles, err := stringList(claims["roles"], false)
	if err != nil {
		return zero, errors.New("lita: invalid JWT roles")
	}
	for _, role := range roles {
		if !v.roles[role] {
			return zero, errors.New("lita: unknown JWT role")
		}
	}
	iat, err := numericDate(claims["iat"])
	if err != nil {
		return zero, err
	}
	exp, err := numericDate(claims["exp"])
	if err != nil {
		return zero, err
	}
	clock := v.config.Now()
	if clock < 0 || uint64(clock) > MaxSafeInteger {
		return zero, errors.New("lita: invalid JWT clock")
	}
	now, leeway := uint64(clock), uint64(v.config.Leeway)
	if exp <= iat || iat > now+leeway || now >= exp+leeway {
		return zero, errors.New("lita: JWT time constraints failed")
	}
	var notBefore uint64
	hasNotBefore := false
	if raw, exists := claims["nbf"]; exists {
		nbf, err := numericDate(raw)
		if err != nil {
			return zero, err
		}
		if nbf >= exp || nbf > now+leeway {
			return zero, errors.New("lita: JWT not-before constraints failed")
		}
		notBefore, hasNotBefore = nbf, true
	}
	return Principal{Subject: subject, Roles: roles, ExpiresAt: exp, issuedAt: iat,
		notBefore: notBefore, verifiedTimes: true, hasNotBefore: hasNotBefore}, nil
}

func VerifyJWT(token string, config JWTConfig) (Principal, error) {
	verifier, err := NewJWTVerifier(config)
	if err != nil {
		return Principal{}, err
	}
	return verifier.Verify(token)
}
