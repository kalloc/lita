// Package lita implements the transport-independent Lita MessagePack profile.
package lita

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"sort"
	"unicode/utf8"

	"github.com/vmihailenco/msgpack/v5"
)

const (
	MaxFrameBytes         = 1 << 20
	MaxDepth              = 64
	MaxValues             = 100000
	MaxBigIntBytes        = 4096
	MaxSafeInteger uint64 = 1<<53 - 1
)

// Map keeps integer field identifiers; it never converts names into wire keys.
type Map map[uint32]any

// I64 and U64 preserve the declared API type even for small values.
type I64 int64
type U64 uint64
type BigInt struct{ Value *big.Int }
type Decimal struct {
	Exponent    int32
	Coefficient *big.Int
}
type StreamRef struct {
	ID    uint32
	Mode  uint8 // 0 finite, 1 open
	Order uint8 // 0 source order, 1 readiness order
}

// Limits may lower the profile ceilings. Zero fields use the profile defaults.
type Limits struct{ FrameBytes, Depth, Values int }
type Codec struct{ limits Limits }

func NewCodec(limits Limits) (*Codec, error) {
	if limits.FrameBytes == 0 {
		limits.FrameBytes = MaxFrameBytes
	}
	if limits.Depth == 0 {
		limits.Depth = MaxDepth
	}
	if limits.Values == 0 {
		limits.Values = MaxValues
	}
	if limits.FrameBytes < 1 || limits.FrameBytes > MaxFrameBytes || limits.Depth < 1 || limits.Depth > MaxDepth || limits.Values < 1 || limits.Values > MaxValues {
		return nil, errors.New("lita: invalid limits")
	}
	return &Codec{limits: limits}, nil
}
func DefaultCodec() *Codec             { c, _ := NewCodec(Limits{}); return c }
func Encode(value any) ([]byte, error) { return DefaultCodec().Encode(value) }
func Decode(wire []byte) (any, error)  { return DefaultCodec().Decode(wire) }

type boundedWriter struct {
	out   bytes.Buffer
	limit int
}

func (w *boundedWriter) Write(p []byte) (int, error) {
	if len(p) > w.limit-w.out.Len() {
		return 0, errors.New("lita: frame byte budget exceeded")
	}
	return w.out.Write(p)
}
func (w *boundedWriter) WriteByte(b byte) error {
	if w.out.Len() == w.limit {
		return errors.New("lita: frame byte budget exceeded")
	}
	return w.out.WriteByte(b)
}

type valueBudget struct {
	limits Limits
	count  int
}

func (b *valueBudget) take(depth int) error {
	if depth > b.limits.Depth {
		return errors.New("lita: depth budget exceeded")
	}
	b.count++
	if b.count > b.limits.Values {
		return errors.New("lita: value budget exceeded")
	}
	return nil
}

func (c *Codec) Encode(value any) ([]byte, error) {
	w := &boundedWriter{limit: c.limits.FrameBytes}
	e := msgpack.NewEncoder(w)
	b := &valueBudget{limits: c.limits}
	if err := encodeValue(e, w, value, 0, b); err != nil {
		return nil, err
	}
	// This writer is private to the call and is never pooled or reused.
	return w.out.Bytes(), nil
}

func encodeValue(e *msgpack.Encoder, w io.Writer, value any, depth int, b *valueBudget) error {
	if err := b.take(depth); err != nil {
		return err
	}
	switch v := value.(type) {
	case nil:
		return e.EncodeNil()
	case bool:
		return e.EncodeBool(v)
	case string:
		if !utf8.ValidString(v) {
			return errors.New("lita: invalid UTF-8 string")
		}
		if len(v) > b.limits.FrameBytes {
			return errors.New("lita: string byte budget exceeded")
		}
		return e.EncodeString(v)
	case []byte:
		if len(v) > b.limits.FrameBytes {
			return errors.New("lita: binary byte budget exceeded")
		}
		if err := e.EncodeBytesLen(len(v)); err != nil {
			return err
		}
		_, err := w.Write(v)
		return err
	case int:
		return e.EncodeInt(int64(v))
	case int8:
		return e.EncodeInt(int64(v))
	case int16:
		return e.EncodeInt(int64(v))
	case int32:
		return e.EncodeInt(int64(v))
	case int64:
		return e.EncodeInt(v)
	case uint:
		return e.EncodeUint(uint64(v))
	case uint8:
		return e.EncodeUint(uint64(v))
	case uint16:
		return e.EncodeUint(uint64(v))
	case uint32:
		return e.EncodeUint(uint64(v))
	case uint64:
		return e.EncodeUint(v)
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return errors.New("lita: nonfinite float")
		}
		return e.EncodeFloat64(v)
	case I64:
		payload := make([]byte, 8)
		binary.BigEndian.PutUint64(payload, uint64(v))
		return encodeExtension(e, w, 4, payload)
	case U64:
		payload := make([]byte, 8)
		binary.BigEndian.PutUint64(payload, uint64(v))
		return encodeExtension(e, w, 5, payload)
	case BigInt:
		payload, err := bigIntBody(v.Value)
		if err != nil {
			return err
		}
		return encodeExtension(e, w, 2, payload)
	case Decimal:
		body, err := bigIntBody(v.Coefficient)
		if err != nil {
			return err
		}
		payload := make([]byte, 4+len(body))
		binary.BigEndian.PutUint32(payload, uint32(v.Exponent))
		copy(payload[4:], body)
		return encodeExtension(e, w, 3, payload)
	case StreamRef:
		if v.ID == 0 || v.Mode > 1 || v.Order > 1 {
			return errors.New("lita: invalid StreamRef")
		}
		payload := make([]byte, 6)
		binary.BigEndian.PutUint32(payload, v.ID)
		payload[4] = v.Mode
		payload[5] = v.Order
		return encodeExtension(e, w, 1, payload)
	case []any:
		if len(v) > b.limits.Values-b.count {
			return errors.New("lita: array value budget exceeded")
		}
		if err := e.EncodeArrayLen(len(v)); err != nil {
			return err
		}
		for _, child := range v {
			if err := encodeValue(e, w, child, depth+1, b); err != nil {
				return err
			}
		}
		return nil
	case Map:
		if len(v) > (b.limits.Values-b.count)/2 {
			return errors.New("lita: map value budget exceeded")
		}
		keys := make([]uint32, 0, len(v))
		for k := range v {
			if k == 0 {
				return errors.New("lita: map key must be positive u32")
			}
			keys = append(keys, k)
		}
		sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
		if err := e.EncodeMapLen(len(keys)); err != nil {
			return err
		}
		for _, k := range keys {
			if err := encodeValue(e, w, k, depth+1, b); err != nil {
				return err
			}
			if err := encodeValue(e, w, v[k], depth+1, b); err != nil {
				return err
			}
		}
		return nil
	default:
		return fmt.Errorf("lita: unsupported Go value %T (use Map and []any)", value)
	}
}
func encodeExtension(e *msgpack.Encoder, w io.Writer, id int8, payload []byte) error {
	if err := e.EncodeExtHeader(id, len(payload)); err != nil {
		return err
	}
	_, err := w.Write(payload)
	return err
}
func bigIntBody(value *big.Int) ([]byte, error) {
	if value == nil {
		return nil, errors.New("lita: nil BigInt")
	}
	if value.BitLen() > MaxBigIntBytes*8 {
		return nil, errors.New("lita: BigInt budget exceeded")
	}
	magnitude := value.Bytes()
	body := make([]byte, len(magnitude)+1)
	if value.Sign() < 0 {
		body[0] = 1
	}
	copy(body[1:], magnitude)
	return body, nil
}
func parseBigInt(body []byte) (*big.Int, error) {
	if len(body) < 1 || len(body) > MaxBigIntBytes+1 || body[0] > 1 {
		return nil, errors.New("lita: malformed BigInt")
	}
	if len(body) > 1 && body[1] == 0 {
		return nil, errors.New("lita: nonminimal BigInt")
	}
	if len(body) == 1 && body[0] != 0 {
		return nil, errors.New("lita: negative BigInt zero")
	}
	v := new(big.Int).SetBytes(body[1:])
	if body[0] == 1 {
		v.Neg(v)
	}
	return v, nil
}

func (c *Codec) Decode(wire []byte) (any, error) {
	if len(wire) < 1 || len(wire) > c.limits.FrameBytes {
		return nil, errors.New("lita: invalid frame byte length")
	}
	r := bytes.NewReader(wire)
	d := msgpack.NewDecoder(r)
	b := &valueBudget{limits: c.limits}
	value, err := decodeValue(d, r, 0, b)
	if err != nil {
		return nil, err
	}
	if r.Len() != 0 {
		return nil, errors.New("lita: trailing bytes")
	}
	return value, nil
}
func decodeValue(d *msgpack.Decoder, r *bytes.Reader, depth int, b *valueBudget) (any, error) {
	if err := b.take(depth); err != nil {
		return nil, err
	}
	code, err := d.PeekCode()
	if err != nil {
		return nil, err
	}
	switch {
	case code <= 0x7f || code >= 0xcc && code <= 0xcf:
		return d.DecodeUint64()
	case code >= 0xe0 || code >= 0xd0 && code <= 0xd3:
		v, err := d.DecodeInt64()
		if err != nil {
			return nil, err
		}
		if v >= 0 {
			return uint64(v), nil
		}
		return v, nil
	case code == 0xc0:
		return nil, d.DecodeNil()
	case code == 0xc2 || code == 0xc3:
		return d.DecodeBool()
	case code == 0xcb:
		v, err := d.DecodeFloat64()
		if err != nil {
			return nil, err
		}
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, errors.New("lita: nonfinite float")
		}
		return v, nil
	case code >= 0xa0 && code <= 0xbf || code >= 0xd9 && code <= 0xdb:
		// DecodeBytesLen accepts the same str headers without allocating payload.
		n, err := d.DecodeBytesLen()
		if err != nil {
			return nil, err
		}
		if n < 0 || n > r.Len() {
			return nil, io.ErrUnexpectedEOF
		}
		payload := make([]byte, n)
		if err = d.ReadFull(payload); err != nil {
			return nil, err
		}
		if !utf8.Valid(payload) {
			return nil, errors.New("lita: invalid UTF-8")
		}
		return string(payload), nil
	case code >= 0xc4 && code <= 0xc6:
		n, err := d.DecodeBytesLen()
		if err != nil {
			return nil, err
		}
		if n < 0 || n > r.Len() {
			return nil, io.ErrUnexpectedEOF
		}
		payload := make([]byte, n)
		if err = d.ReadFull(payload); err != nil {
			return nil, err
		}
		return payload, nil
	case code >= 0x90 && code <= 0x9f || code == 0xdc || code == 0xdd:
		n, err := d.DecodeArrayLen()
		if err != nil {
			return nil, err
		}
		if n < 0 || n > b.limits.Values-b.count || n > r.Len() {
			return nil, errors.New("lita: array size exceeds remaining budget")
		}
		v := make([]any, n)
		for i := range v {
			v[i], err = decodeValue(d, r, depth+1, b)
			if err != nil {
				return nil, err
			}
		}
		return v, nil
	case code >= 0x80 && code <= 0x8f || code == 0xde || code == 0xdf:
		n, err := d.DecodeMapLen()
		if err != nil {
			return nil, err
		}
		if n < 0 || n > (b.limits.Values-b.count)/2 || n > r.Len()/2 {
			return nil, errors.New("lita: map size exceeds remaining budget")
		}
		v := make(Map, n)
		for i := 0; i < n; i++ {
			key, err := decodeValue(d, r, depth+1, b)
			if err != nil {
				return nil, err
			}
			k, ok := key.(uint64)
			if !ok || k < 1 || k > math.MaxUint32 {
				return nil, errors.New("lita: map key must be positive u32")
			}
			if _, exists := v[uint32(k)]; exists {
				return nil, errors.New("lita: duplicate map key")
			}
			child, err := decodeValue(d, r, depth+1, b)
			if err != nil {
				return nil, err
			}
			v[uint32(k)] = child
		}
		return v, nil
	case code >= 0xd4 && code <= 0xd8 || code >= 0xc7 && code <= 0xc9:
		id, n, err := d.DecodeExtHeader()
		if err != nil {
			return nil, err
		}
		if n < 0 || n > r.Len() || n > MaxBigIntBytes+5 {
			return nil, errors.New("lita: invalid extension byte length")
		}
		payload := make([]byte, n)
		if err = d.ReadFull(payload); err != nil {
			return nil, err
		}
		return decodeExtension(id, payload)
	default:
		return nil, fmt.Errorf("lita: unsupported MessagePack code 0x%02x", code)
	}
}
func decodeExtension(id int8, p []byte) (any, error) {
	switch id {
	case 1:
		if len(p) != 6 {
			return nil, errors.New("lita: invalid StreamRef length")
		}
		v := StreamRef{binary.BigEndian.Uint32(p), p[4], p[5]}
		if v.ID == 0 || v.Mode > 1 || v.Order > 1 {
			return nil, errors.New("lita: invalid StreamRef")
		}
		return v, nil
	case 2:
		v, err := parseBigInt(p)
		if err != nil {
			return nil, err
		}
		return BigInt{v}, nil
	case 3:
		if len(p) < 5 {
			return nil, errors.New("lita: invalid Decimal length")
		}
		v, err := parseBigInt(p[4:])
		if err != nil {
			return nil, err
		}
		return Decimal{int32(binary.BigEndian.Uint32(p)), v}, nil
	case 4:
		if len(p) != 8 {
			return nil, errors.New("lita: invalid I64 length")
		}
		return I64(int64(binary.BigEndian.Uint64(p))), nil
	case 5:
		if len(p) != 8 {
			return nil, errors.New("lita: invalid U64 length")
		}
		return U64(binary.BigEndian.Uint64(p)), nil
	default:
		return nil, fmt.Errorf("lita: unknown extension %d", id)
	}
}
