package lita

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"math/big"
	"strconv"
)

func jsonScalar(value any, typ *typeRef, encode bool) (any, error) {
	if encode {
		if err := scalarValue(value, typ); err != nil {
			return nil, err
		}
		switch typ.name {
		case "i64":
			return strconv.FormatInt(int64(value.(I64)), 10), nil
		case "u64":
			return strconv.FormatUint(uint64(value.(U64)), 10), nil
		case "bytes":
			return base64.StdEncoding.EncodeToString(value.([]byte)), nil
		case "decimal":
			decimal := value.(Decimal)
			if decimal.Coefficient == nil || decimal.Coefficient.BitLen() > MaxBigIntBytes*8 {
				return nil, jsonError("invalid decimal coefficient")
			}
			return map[string]any{"exponent": decimal.Exponent, "coefficient": decimal.Coefficient.String()}, nil
		default:
			return value, nil
		}
	}
	switch typ.name {
	case "bool":
		if _, ok := value.(bool); !ok {
			return nil, jsonError("expected boolean")
		}
		return value, nil
	case "string":
		if _, ok := value.(string); !ok {
			return nil, jsonError("expected string")
		}
		return value, nil
	case "i32":
		return jsonSigned(value, math.MinInt32, math.MaxInt32)
	case "u32":
		return jsonUnsigned(value, 0, math.MaxUint32)
	case "f64":
		n, ok := value.(json.Number)
		if !ok {
			return nil, jsonError("expected f64 number")
		}
		parsed, err := strconv.ParseFloat(string(n), 64)
		if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
			return nil, jsonError("invalid finite f64 number")
		}
		return parsed, nil
	case "i64", "u64":
		text, ok := value.(string)
		if !ok || !canonicalJSONInteger(text) {
			return nil, jsonError("expected canonical integer string")
		}
		if typ.name == "i64" {
			parsed, err := strconv.ParseInt(text, 10, 64)
			if err != nil {
				return nil, jsonError("i64 string is out of range")
			}
			return I64(parsed), nil
		}
		parsed, err := strconv.ParseUint(text, 10, 64)
		if err != nil {
			return nil, jsonError("u64 string is out of range")
		}
		return U64(parsed), nil
	case "bytes":
		text, ok := value.(string)
		if !ok {
			return nil, jsonError("expected base64 string")
		}
		parsed, err := base64.StdEncoding.Strict().DecodeString(text)
		if err != nil || base64.StdEncoding.EncodeToString(parsed) != text {
			return nil, jsonError("bytes require canonical padded base64")
		}
		return parsed, nil
	case "decimal":
		record, err := jsonRecord(value, map[uint32]string{1: "exponent", 2: "coefficient"}, 1, 2)
		if err != nil {
			return nil, err
		}
		exponent, err := jsonSigned(record[1], math.MinInt32, math.MaxInt32)
		if err != nil {
			return nil, err
		}
		coefficient, ok := record[2].(string)
		if !ok || len(coefficient) > 10000 || !canonicalJSONInteger(coefficient) {
			return nil, jsonError("expected canonical decimal coefficient")
		}
		parsed, ok := new(big.Int).SetString(coefficient, 10)
		if !ok || parsed.BitLen() > MaxBigIntBytes*8 {
			return nil, jsonError("decimal coefficient budget exceeded")
		}
		return Decimal{Exponent: int32(exponent), Coefficient: parsed}, nil
	default:
		return nil, jsonError("unsupported scalar type")
	}
}

func jsonEnum(d *Descriptor, typ *typeRef, value any, encode bool) (any, error) {
	definition := d.enums[typ.name]
	if encode {
		code, ok := unsigned(value)
		name, found := definition.members[code]
		if !ok || !found {
			return nil, jsonError("unknown enum member")
		}
		return name, nil
	}
	name, ok := value.(string)
	if ok {
		for code, member := range definition.members {
			if member == name {
				return code, nil
			}
		}
	}
	return nil, jsonError("unknown enum member name")
}

func jsonUnionValue(d *Descriptor, typ *typeRef, value any, encode bool) (*schemaField, any, error) {
	if encode {
		record, err := requiredKeys(value, []uint32{1, 2}, nil)
		if err != nil {
			return nil, nil, err
		}
		id, err := recordID(record[1])
		if err != nil {
			return nil, nil, err
		}
		variant := d.unions[typ.name].byID[id]
		if variant == nil {
			return nil, nil, jsonError("unknown union variant")
		}
		return variant, record[2], nil
	}
	record, err := jsonRecord(value, map[uint32]string{1: "variant", 2: "value"}, 1, 2)
	if err != nil {
		return nil, nil, err
	}
	name, ok := record[1].(string)
	if ok {
		for _, variant := range d.unions[typ.name].variants {
			if variant.name == name {
				return variant, record[2], nil
			}
		}
	}
	return nil, nil, jsonError("unknown union variant name")
}

func fullJSONValue(d *Descriptor, typ *typeRef, value any, encode bool, depth int) (any, error) {
	if depth > MaxDepth {
		return nil, jsonError("typed value depth exceeded")
	}
	switch typ.kind {
	case "nullable":
		if value == nil {
			return nil, nil
		}
		return fullJSONValue(d, typ.inner, value, encode, depth+1)
	case "list":
		items, err := jsonArray(value)
		if err != nil {
			return nil, err
		}
		out := make([]any, len(items))
		for index, child := range items {
			out[index], err = fullJSONValue(d, typ.inner, child, encode, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case "model":
		model := d.modelsByName[typ.name]
		if encode {
			record, ok := value.(Map)
			if !ok || len(record) != len(model.fields) {
				return nil, jsonError("input members do not match model")
			}
			out := make(map[string]any, len(model.fields))
			for _, field := range model.fields {
				child, exists := record[field.id]
				if !exists {
					return nil, jsonError("missing input model member")
				}
				converted, err := fullJSONValue(d, field.typ, child, encode, depth+1)
				if err != nil {
					return nil, err
				}
				out[field.name] = converted
			}
			return out, nil
		}
		object, err := jsonObject(value)
		if err != nil || len(object) != len(model.fields) {
			return nil, jsonError("input members do not match model")
		}
		out := make(Map, len(model.fields))
		for _, field := range model.fields {
			child, exists := object[field.name]
			if !exists {
				return nil, jsonError("missing input model member")
			}
			out[field.id], err = fullJSONValue(d, field.typ, child, encode, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case "union":
		variant, child, err := jsonUnionValue(d, typ, value, encode)
		if err != nil {
			return nil, err
		}
		converted, err := fullJSONValue(d, variant.typ, child, encode, depth+1)
		if err != nil {
			return nil, err
		}
		if encode {
			return map[string]any{"variant": variant.name, "value": converted}, nil
		}
		return Map{1: uint64(variant.id), 2: converted}, nil
	case "enum":
		return jsonEnum(d, typ, value, encode)
	case "scalar":
		return jsonScalar(value, typ, encode)
	default:
		return nil, jsonError("input cannot contain stream references or void")
	}
}

func projectedJSONValue(d *Descriptor, plan *jsonProjection, value any, encode bool, streams, added map[uint32]*jsonProjection, depth int) (any, error) {
	if depth > MaxDepth {
		return nil, jsonError("projected value depth exceeded")
	}
	typ := plan.typ
	switch typ.kind {
	case "nullable":
		if value == nil {
			return nil, nil
		}
		return projectedJSONValue(d, jsonWithType(plan, typ.inner), value, encode, streams, added, depth+1)
	case "list":
		items, err := jsonArray(value)
		if err != nil {
			return nil, err
		}
		out := make([]any, len(items))
		for index, child := range items {
			out[index], err = projectedJSONValue(d, jsonWithType(plan, typ.inner), child, encode, streams, added, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case "model":
		if encode {
			record, ok := value.(Map)
			if !ok || len(record) != len(plan.fields) {
				return nil, jsonError("output slots do not match projection")
			}
			out := make(map[string]any, len(plan.fields))
			for index, field := range plan.fields {
				child, exists := record[uint32(index+1)]
				if !exists {
					return nil, jsonError("missing output slot")
				}
				converted, err := projectedJSONValue(d, field.plan, child, encode, streams, added, depth+1)
				if err != nil {
					return nil, err
				}
				out[field.name] = converted
			}
			return out, nil
		}
		object, err := jsonObject(value)
		if err != nil || len(object) != len(plan.fields) {
			return nil, jsonError("output members do not match projection")
		}
		out := make(Map, len(plan.fields))
		for index, field := range plan.fields {
			child, exists := object[field.name]
			if !exists {
				return nil, jsonError("missing selected output member")
			}
			out[uint32(index+1)], err = projectedJSONValue(d, field.plan, child, encode, streams, added, depth+1)
			if err != nil {
				return nil, err
			}
		}
		return out, nil
	case "union":
		variant, child, err := jsonUnionValue(d, typ, value, encode)
		if err != nil {
			return nil, err
		}
		childPlan := plan.variants[variant.id]
		if childPlan == nil {
			return nil, jsonError("unselected union variant")
		}
		converted, err := projectedJSONValue(d, childPlan, child, encode, streams, added, depth+1)
		if err != nil {
			return nil, err
		}
		if encode {
			return map[string]any{"variant": variant.name, "value": converted}, nil
		}
		return Map{1: uint64(variant.id), 2: converted}, nil
	case "stream":
		var ref StreamRef
		if encode {
			var ok bool
			ref, ok = value.(StreamRef)
			if !ok || ref.ID == 0 || ref.Mode > 1 || ref.Order > 1 {
				return nil, jsonError("invalid stream reference")
			}
		} else {
			record, err := jsonRecord(value, map[uint32]string{1: "streamId", 2: "mode", 3: "order"}, 1, 2, 3)
			if err != nil {
				return nil, err
			}
			id, err := jsonUnsigned(record[1], 1, math.MaxUint32)
			if err != nil {
				return nil, err
			}
			mode, err := jsonChoice(record[2], []string{"finite", "open"})
			if err != nil {
				return nil, err
			}
			order, err := jsonChoice(record[3], []string{"source", "readiness"})
			if err != nil {
				return nil, err
			}
			ref = StreamRef{ID: uint32(id), Mode: uint8(mode), Order: uint8(order)}
		}
		if ref.Mode != typ.mode || streams[ref.ID] != nil || added[ref.ID] != nil {
			return nil, jsonError("stream mode mismatch or reused stream ID")
		}
		added[ref.ID] = jsonWithType(plan, typ.inner)
		if encode {
			return map[string]any{"streamId": ref.ID, "mode": []string{"finite", "open"}[ref.Mode], "order": []string{"source", "readiness"}[ref.Order]}, nil
		}
		return ref, nil
	case "scalar", "enum":
		return fullJSONValue(d, typ, value, encode, depth)
	default:
		return nil, jsonError("invalid projected output type")
	}
}
