package lita

import "math"

type jsonIntegerRange struct{ min, max uint64 }
type jsonRecordSpec struct {
	names       map[uint32]string
	required    []uint32
	integers    map[uint32]jsonIntegerRange
	choices     map[uint32][]string
	choiceLists map[uint32][]string
	children    map[uint32]*jsonRecordSpec
	lists       map[uint32]*jsonRecordSpec
}

var jsonFieldRecord = jsonRecordSpec{
	names: map[uint32]string{1: "id", 2: "name", 3: "type"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}},
}
var jsonModelRecord = jsonRecordSpec{
	names: map[uint32]string{1: "id", 2: "name", 3: "fields"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}}, lists: map[uint32]*jsonRecordSpec{3: &jsonFieldRecord},
}
var jsonMethodRecord = jsonRecordSpec{
	names:    map[uint32]string{1: "id", 2: "name", 3: "mode", 4: "entity", 5: "arguments", 6: "result", 7: "input"},
	required: []uint32{1, 2, 3, 4, 5, 6}, integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}, 4: {1, math.MaxUint32}},
	choices: map[uint32][]string{3: {"*", "read", "update"}}, lists: map[uint32]*jsonRecordSpec{5: &jsonFieldRecord},
}
var jsonAPIRecord = jsonRecordSpec{
	names: map[uint32]string{1: "id", 2: "name", 3: "methods"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}}, lists: map[uint32]*jsonRecordSpec{3: &jsonMethodRecord},
}
var jsonGrantRecord = jsonRecordSpec{
	names: map[uint32]string{1: "entity", 2: "modes"}, required: []uint32{1, 2},
	integers: map[uint32]jsonIntegerRange{1: {0, math.MaxUint32}}, choiceLists: map[uint32][]string{2: {"*", "read", "update"}},
}
var jsonRoleRecord = jsonRecordSpec{
	names: map[uint32]string{1: "name", 2: "grants"}, required: []uint32{1, 2}, lists: map[uint32]*jsonRecordSpec{2: &jsonGrantRecord},
}
var jsonAuthRecord = jsonRecordSpec{
	names:    map[uint32]string{1: "required", 2: "issuer", 3: "audience", 4: "algorithms", 5: "anonymousRoles", 6: "tokenType"},
	required: []uint32{1, 2, 3, 4, 5, 6},
}
var jsonUnionRecord = jsonRecordSpec{
	names: map[uint32]string{1: "id", 2: "name", 3: "variants"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}}, lists: map[uint32]*jsonRecordSpec{3: &jsonFieldRecord},
}
var jsonEnumMemberRecord = jsonRecordSpec{
	names: map[uint32]string{1: "code", 2: "name"}, required: []uint32{1, 2}, integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}},
}
var jsonEnumRecord = jsonRecordSpec{
	names: map[uint32]string{1: "id", 2: "name", 3: "members"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{1: {1, math.MaxUint32}}, lists: map[uint32]*jsonRecordSpec{3: &jsonEnumMemberRecord},
}
var jsonDescriptorRecord = jsonRecordSpec{
	names:    map[uint32]string{1: "format", 2: "models", 3: "apis", 4: "roles", 5: "auth", 6: "unions", 7: "enums"},
	required: []uint32{1, 2, 3, 4, 5}, integers: map[uint32]jsonIntegerRange{1: {1, 1}},
	children: map[uint32]*jsonRecordSpec{5: &jsonAuthRecord},
	lists:    map[uint32]*jsonRecordSpec{2: &jsonModelRecord, 3: &jsonAPIRecord, 4: &jsonRoleRecord, 6: &jsonUnionRecord, 7: &jsonEnumRecord},
}
var jsonOptionsRecord = jsonRecordSpec{
	names: map[uint32]string{1: "flow"}, choices: map[uint32][]string{1: {"transport", "credit"}},
}
var jsonErrorRecord = jsonRecordSpec{
	names: map[uint32]string{1: "code", 2: "message", 3: "retryable"}, required: []uint32{1, 2},
}
var jsonPrincipalRecord = jsonRecordSpec{
	names: map[uint32]string{1: "subject", 2: "roles", 3: "expiresAt"}, required: []uint32{1, 2, 3},
	integers: map[uint32]jsonIntegerRange{3: {0, MaxSafeInteger}},
}
var jsonRootsRecord = jsonRecordSpec{
	names: map[uint32]string{1: "total", 2: "succeeded", 3: "failed", 4: "cancelled"}, required: []uint32{1, 2, 3, 4},
	integers: map[uint32]jsonIntegerRange{1: {0, MaxSafeInteger}, 2: {0, MaxSafeInteger}, 3: {0, MaxSafeInteger}, 4: {0, MaxSafeInteger}},
}
var jsonStreamsRecord = jsonRecordSpec{
	names: map[uint32]string{1: "opened", 2: "succeeded", 3: "failed", 4: "cancelled"}, required: []uint32{1, 2, 3, 4},
	integers: map[uint32]jsonIntegerRange{1: {0, MaxSafeInteger}, 2: {0, MaxSafeInteger}, 3: {0, MaxSafeInteger}, 4: {0, MaxSafeInteger}},
}
var jsonSummaryRecord = jsonRecordSpec{
	names: map[uint32]string{1: "roots", 2: "streams"}, required: []uint32{1, 2},
	children: map[uint32]*jsonRecordSpec{1: &jsonRootsRecord, 2: &jsonStreamsRecord},
}

func convertJSONRecord(value any, spec *jsonRecordSpec, encode bool) (any, error) {
	var record Map
	var err error
	if encode {
		var ok bool
		record, ok = value.(Map)
		if !ok {
			return nil, jsonError("expected native record")
		}
		record = copyMap(record)
	} else {
		record, err = jsonRecord(value, spec.names, spec.required...)
		if err != nil {
			return nil, err
		}
	}
	for key, bounds := range spec.integers {
		if child, exists := record[key]; exists {
			if encode {
				record[key], err = number(child, bounds.min, bounds.max)
			} else {
				record[key], err = jsonUnsigned(child, bounds.min, bounds.max)
			}
			if err != nil {
				return nil, err
			}
		}
	}
	for key, names := range spec.choices {
		if child, exists := record[key]; exists {
			if encode {
				record[key], err = namedChoice(child, names)
			} else {
				record[key], err = jsonChoice(child, names)
			}
			if err != nil {
				return nil, err
			}
		}
	}
	for key, names := range spec.choiceLists {
		if child, exists := record[key]; exists {
			items, err := jsonArray(child)
			if err != nil {
				return nil, err
			}
			out := make([]any, len(items))
			for index, item := range items {
				if encode {
					out[index], err = namedChoice(item, names)
				} else {
					out[index], err = jsonChoice(item, names)
				}
				if err != nil {
					return nil, err
				}
			}
			record[key] = out
		}
	}
	for key, childSpec := range spec.children {
		if child, exists := record[key]; exists {
			record[key], err = convertJSONRecord(child, childSpec, encode)
			if err != nil {
				return nil, err
			}
		}
	}
	for key, childSpec := range spec.lists {
		if child, exists := record[key]; exists {
			items, err := jsonArray(child)
			if err != nil {
				return nil, err
			}
			out := make([]any, len(items))
			for index, item := range items {
				out[index], err = convertJSONRecord(item, childSpec, encode)
				if err != nil {
					return nil, err
				}
			}
			record[key] = out
		}
	}
	if encode {
		return namedRecord(record, spec.names)
	}
	return record, nil
}
