package lita

import "sort"

type jsonProjectionField struct {
	name string
	plan *jsonProjection
}
type jsonProjection struct {
	typ      *typeRef
	fields   []jsonProjectionField
	variants map[uint32]*jsonProjection
}
type jsonBranch struct {
	method     *schemaMethod
	plan       *jsonProjection
	suppressed bool
}
type jsonOperation struct {
	branches []jsonBranch
	streams  map[uint32]*jsonProjection
}

func jsonWithType(plan *jsonProjection, typ *typeRef) *jsonProjection {
	return &jsonProjection{typ: typ, fields: plan.fields, variants: plan.variants}
}

func jsonProjectionFields(d *Descriptor, typ *typeRef) ([]*schemaField, map[uint32]*schemaField, error) {
	base := unwrapType(typ)
	if base.kind == "model" {
		model := d.modelsByName[base.name]
		return model.fields, model.byID, nil
	}
	if base.kind == "union" {
		union := d.unions[base.name]
		return union.variants, union.byID, nil
	}
	return nil, nil, jsonError("selection requires a model or union")
}

func nativeJSONProjection(d *Descriptor, typ *typeRef, selection []any, empty bool, depth int) (map[string]any, *jsonProjection, error) {
	if depth > MaxDepth || len(selection) == 0 && !empty {
		return nil, nil, jsonError("invalid projection")
	}
	plan := &jsonProjection{typ: typ, variants: make(map[uint32]*jsonProjection)}
	out := make(map[string]any, len(selection))
	if len(selection) == 0 {
		return out, plan, nil
	}
	_, byID, err := jsonProjectionFields(d, typ)
	if err != nil {
		return nil, nil, err
	}
	base := unwrapType(typ)
	for _, item := range selection {
		idValue := item
		var nested []any
		hasNested := false
		if record, ok := item.(Map); ok {
			idValue = record[1]
			nested, ok = record[2].([]any)
			if !ok {
				return nil, nil, jsonError("invalid native nested selection")
			}
			hasNested = true
		}
		id, err := recordID(idValue)
		if err != nil {
			return nil, nil, err
		}
		field := byID[id]
		if field == nil {
			return nil, nil, jsonError("unknown selected field or variant")
		}
		if _, exists := out[field.name]; exists {
			return nil, nil, jsonError("repeated native field requires an explicit JSON alias context")
		}
		child := &jsonProjection{typ: field.typ}
		childBase := unwrapType(field.typ)
		if childBase.kind == "model" || childBase.kind == "union" {
			if !hasNested {
				return nil, nil, jsonError("structured selection requires children")
			}
			var selected map[string]any
			selected, child, err = nativeJSONProjection(d, field.typ, nested, false, depth+1)
			if err != nil {
				return nil, nil, err
			}
			out[field.name] = map[string]any{"select": selected}
		} else {
			if hasNested {
				return nil, nil, jsonError("leaf selection forbids children")
			}
			out[field.name] = true
		}
		if base.kind == "model" {
			plan.fields = append(plan.fields, jsonProjectionField{name: field.name, plan: child})
		} else {
			plan.variants[id] = child
		}
	}
	return out, plan, nil
}

func namedJSONProjection(d *Descriptor, typ *typeRef, value any, empty bool, depth int) ([]any, *jsonProjection, error) {
	object, err := jsonObject(value)
	if err != nil || depth > MaxDepth || len(object) == 0 && !empty {
		return nil, nil, jsonError("invalid projection dictionary")
	}
	plan := &jsonProjection{typ: typ, variants: make(map[uint32]*jsonProjection)}
	out := make([]any, 0, len(object))
	if len(object) == 0 {
		return out, plan, nil
	}
	fields, _, err := jsonProjectionFields(d, typ)
	if err != nil {
		return nil, nil, err
	}
	byName := make(map[string]*schemaField, len(fields))
	for _, field := range fields {
		byName[field.name] = field
	}
	names := make([]string, 0, len(object))
	for name := range object {
		if name == "" {
			return nil, nil, jsonError("projection keys must be nonempty")
		}
		names = append(names, name)
	}
	// Go strings compare UTF-8 bytes, giving Unicode scalar order for valid UTF-8.
	sort.Strings(names)
	base := unwrapType(typ)
	for _, alias := range names {
		fieldName := alias
		var nested any
		hasNested := false
		selector := object[alias]
		if leaf, ok := selector.(bool); ok {
			if !leaf {
				return nil, nil, jsonError("selector must be true or an object")
			}
		} else {
			record, err := jsonRecord(selector, map[uint32]string{1: "field", 2: "select"})
			if err != nil {
				return nil, nil, err
			}
			if name, exists := record[1]; exists {
				var ok bool
				fieldName, ok = name.(string)
				if !ok || fieldName == "" {
					return nil, nil, jsonError("selector field must be a nonempty name")
				}
			}
			nested, hasNested = record[2]
		}
		field := byName[fieldName]
		if field == nil || base.kind == "union" && alias != fieldName {
			return nil, nil, jsonError("unknown field or aliased union variant")
		}
		child := &jsonProjection{typ: field.typ}
		childBase := unwrapType(field.typ)
		if childBase.kind == "model" || childBase.kind == "union" {
			if !hasNested {
				return nil, nil, jsonError("structured selector requires select")
			}
			var selection []any
			selection, child, err = namedJSONProjection(d, field.typ, nested, false, depth+1)
			if err != nil {
				return nil, nil, err
			}
			out = append(out, Map{1: uint64(field.id), 2: selection})
		} else {
			if hasNested {
				return nil, nil, jsonError("leaf selector forbids select")
			}
			out = append(out, uint64(field.id))
		}
		if base.kind == "model" {
			plan.fields = append(plan.fields, jsonProjectionField{name: alias, plan: child})
		} else {
			plan.variants[field.id] = child
		}
	}
	return out, plan, nil
}

func jsonArguments(d *Descriptor, method *schemaMethod, value any, encode bool) (any, error) {
	if encode {
		record, ok := value.(Map)
		if !ok || len(record) != len(method.args) {
			return nil, jsonError("arguments do not match method")
		}
		out := make(map[string]any, len(record))
		for _, field := range method.args {
			child, exists := record[field.id]
			if !exists {
				return nil, jsonError("missing argument")
			}
			converted, err := fullJSONValue(d, field.typ, child, encode, 0)
			if err != nil {
				return nil, err
			}
			out[field.name] = converted
		}
		return out, nil
	}
	object, err := jsonObject(value)
	if err != nil || len(object) != len(method.args) {
		return nil, jsonError("arguments do not match method")
	}
	out := make(Map, len(object))
	for _, field := range method.args {
		child, exists := object[field.name]
		if !exists {
			return nil, jsonError("missing argument")
		}
		out[field.id], err = fullJSONValue(d, field.typ, child, encode, 0)
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func jsonRequest(d *Descriptor, value any, updating, encode bool) (any, *jsonOperation, error) {
	if d == nil {
		return nil, nil, jsonError("request requires a local descriptor")
	}
	var selected Map
	var err error
	if encode {
		var ok bool
		selected, ok = value.(Map)
		if !ok {
			return nil, nil, jsonError("invalid native selection")
		}
	} else {
		selected, err = jsonRecord(value, map[uint32]string{1: "format", 2: "contract", 3: "branches"}, 1, 3)
		if err != nil {
			return nil, nil, err
		}
		selected[1], err = jsonUnsigned(selected[1], 1, 1)
		if err != nil {
			return nil, nil, err
		}
		if hash, exists := selected[2]; exists {
			selected[2], err = jsonHash(hash)
			if err != nil {
				return nil, nil, err
			}
		}
	}
	branches, err := jsonArray(selected[3])
	if err != nil || len(branches) == 0 {
		return nil, nil, jsonError("request requires branches")
	}
	out := make([]any, 0, len(branches))
	operation := &jsonOperation{streams: make(map[uint32]*jsonProjection)}
	for _, child := range branches {
		var branch Map
		var api *schemaAPI
		var method *schemaMethod
		if encode {
			var ok bool
			branch, ok = child.(Map)
			if !ok {
				return nil, nil, jsonError("invalid native branch")
			}
			apiID, err := recordID(branch[1])
			if err != nil {
				return nil, nil, err
			}
			methodID, err := recordID(branch[2])
			if err != nil {
				return nil, nil, err
			}
			api = d.apis[apiID]
			if api != nil {
				method = api.methods[methodID]
			}
		} else {
			branch, err = jsonRecord(child, map[uint32]string{1: "api", 2: "method", 3: "args", 4: "select"}, 1, 2, 3, 4)
			if err != nil {
				return nil, nil, err
			}
			apiName, apiOK := branch[1].(string)
			methodName, methodOK := branch[2].(string)
			if apiOK && methodOK {
				for _, candidate := range d.apis {
					if candidate.name == apiName {
						api = candidate
						break
					}
				}
				if api != nil {
					for _, candidate := range api.methods {
						if candidate.name == methodName {
							method = candidate
							break
						}
					}
				}
			}
		}
		if api == nil || method == nil || updating != (method.mode == ModeUpdate) {
			return nil, nil, jsonError("unknown API, method, or operation mode")
		}
		arguments, err := jsonArguments(d, method, branch[3], encode)
		if err != nil {
			return nil, nil, err
		}
		var plan *jsonProjection
		var projection any
		var suppressed bool
		if encode {
			selection, err := jsonArray(branch[4])
			if err != nil {
				return nil, nil, err
			}
			suppressed = updating && len(selection) == 0
			projection, plan, err = nativeJSONProjection(d, method.result, selection, suppressed, 0)
			if err != nil {
				return nil, nil, err
			}
			out = append(out, map[string]any{"api": api.name, "method": method.name, "args": arguments, "select": projection})
		} else {
			selection, err := jsonObject(branch[4])
			if err != nil {
				return nil, nil, err
			}
			suppressed = updating && len(selection) == 0
			projection, plan, err = namedJSONProjection(d, method.result, selection, suppressed, 0)
			if err != nil {
				return nil, nil, err
			}
			out = append(out, Map{1: uint64(api.id), 2: uint64(method.id), 3: arguments, 4: projection})
		}
		operation.branches = append(operation.branches, jsonBranch{method: method, plan: plan, suppressed: suppressed})
	}
	if encode {
		record := map[string]any{"format": uint64(1), "branches": out}
		if hash, exists := selected[2]; exists {
			encoded, err := jsonNativeHash(hash)
			if err != nil {
				return nil, nil, err
			}
			record["contract"] = encoded
		}
		return record, operation, nil
	}
	selected[3] = out
	return selected, operation, nil
}
