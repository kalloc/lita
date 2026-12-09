package lita

import (
	"bytes"
	"encoding/hex"
	"math"
	"math/big"
	"reflect"
	"testing"
)

func hexBytes(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
func integer(t *testing.T, s string) *big.Int {
	t.Helper()
	v, ok := new(big.Int).SetString(s, 10)
	if !ok {
		t.Fatal(s)
	}
	return v
}
func TestExactWireAndTruncation(t *testing.T) {
	cases := []struct {
		name  string
		value any
		wire  string
	}{
		{"nil", nil, "c0"}, {"true", true, "c3"}, {"zero", uint64(0), "00"}, {"uint8", uint64(128), "cc80"}, {"uint16", uint64(256), "cd0100"}, {"uint32", uint64(65536), "ce00010000"},
		{"uint64", uint64(math.MaxUint64), "cfffffffffffffffff"}, {"int64", int64(math.MinInt64), "d38000000000000000"}, {"negative_fix", int64(-32), "e0"}, {"negative_int8", int64(-33), "d0df"},
		{"float_integer", float64(1), "cb3ff0000000000000"}, {"negative_zero", math.Copysign(0, -1), "cb8000000000000000"}, {"bin_empty", []byte{}, "c400"}, {"bin_nil", []byte(nil), "c400"},
		{"unicode", "\u044f", "a2d18f"}, {"bom", "\ufeffx", "a4efbbbf78"}, {"map_sorted", Map{100: "x", 1: nil}, "8201c064a178"},
		{"stream", StreamRef{1, 1, 0}, "c70601000000010100"}, {"bigint_zero", BigInt{new(big.Int)}, "d40200"}, {"bigint_minus_one", BigInt{big.NewInt(-1)}, "d5020101"},
		{"decimal", Decimal{-2, big.NewInt(12345)}, "c70703fffffffe003039"}, {"i64_small", I64(1), "d7040000000000000001"}, {"u64_max", U64(math.MaxUint64), "d705ffffffffffffffff"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			wire, err := Encode(tc.value)
			if err != nil {
				t.Fatal(err)
			}
			if hex.EncodeToString(wire) != tc.wire {
				t.Fatalf("got%x want%s", wire, tc.wire)
			}
			decoded, err := Decode(wire)
			if err != nil {
				t.Fatal(err)
			}
			reencoded, err := Encode(decoded)
			if err != nil || !bytes.Equal(wire, reencoded) {
				t.Fatalf("roundtrip mismatch:%x %v", reencoded, err)
			}
			for n := 0; n < len(wire); n++ {
				if _, err = Decode(wire[:n]); err == nil {
					t.Fatalf("accepted truncated prefix%d", n)
				}
			}
		})
	}
}
func TestMalformed(t *testing.T) {
	bad := []string{"", "c000", "c1", "ca3f800000", "cb7ff0000000000000", "cb7ff8000000000001", "a1ff", "a2c080", "a3eda080", "8100c0", "81ffc0", "81a131c0", "81c3c0", "81cb3ff0000000000000c0", "8201c001c0", "8201c0cc01c0", "8201c0d10001c0", "ddffffffff", "dfffffffff", "dbffffffff", "c6ffffffff", "c7007f", "d4ff00", "d40201", "d5020000", "d5020201", "c705010000000100", "c70601000000000100", "c70601000000010200", "c70004", "c70005", "c7040300000000"}
	for _, wire := range bad {
		t.Run(wire, func(t *testing.T) {
			if _, err := Decode(hexBytes(t, wire)); err == nil {
				t.Fatalf("accepted malformed%x", wire)
			}
		})
	}
	if _, err := Decode(hexBytes(t, "81d10001c0")); err != nil {
		t.Fatalf("positive signed encoding must be accepted:%v", err)
	}
}
func TestEncodeRejectsInvalidValues(t *testing.T) {
	cyclic := Map{}
	cyclic[1] = cyclic
	cases := []any{Map{0: nil}, map[string]any{"1": nil}, float32(1), math.Inf(1), math.NaN(), string([]byte{0xff}), BigInt{nil}, BigInt{new(big.Int).Lsh(big.NewInt(1), 4096*8)}, StreamRef{0, 0, 0}, StreamRef{1, 2, 0}, cyclic}
	for _, v := range cases {
		if _, err := Encode(v); err == nil {
			t.Fatalf("accepted invalid%T", v)
		}
	}
}
func TestDepthAndBudgets(t *testing.T) {
	var v any = nil
	for i := 0; i < 64; i++ {
		v = []any{v}
	}
	wire, err := Encode(v)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = Decode(wire); err != nil {
		t.Fatal(err)
	}
	if _, err = Encode([]any{v}); err == nil {
		t.Fatal("depth accepted")
	}
	small, err := NewCodec(Limits{Values: 2})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = small.Encode([]any{uint64(1), uint64(2)}); err == nil {
		t.Fatal("encode node budget")
	}
	if _, err = small.Decode([]byte{0x92, 1, 2}); err == nil {
		t.Fatal("decode node budget")
	}
	if _, err = Decode(bytes.Repeat([]byte{0}, MaxFrameBytes+1)); err == nil {
		t.Fatal("frame budget")
	}
	if _, err = NewCodec(Limits{Depth: 65}); err == nil {
		t.Fatal("invalid limits")
	}
}
func TestOwnership(t *testing.T) {
	input := []byte{1, 2, 3}
	wire, err := Encode(Map{1: input})
	if err != nil {
		t.Fatal(err)
	}
	original := append([]byte(nil), wire...)
	input[0] = 99
	decoded, err := Decode(wire)
	if err != nil {
		t.Fatal(err)
	}
	for i := range wire {
		wire[i] = 0
	}
	if !reflect.DeepEqual(decoded, Map{1: []byte{1, 2, 3}}) {
		t.Fatal("decoded aliases input")
	}
	fresh, err := Encode(Map{1: []byte{1, 2, 3}})
	if err != nil || !bytes.Equal(fresh, original) {
		t.Fatal("encode aliases input")
	}
}
