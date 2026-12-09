package lita

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"strings"
)

type typeRef struct {
	kind, name string
	inner      *typeRef
	mode       uint8
}
type schemaField struct {
	id      uint32
	name    string
	rawType string
	typ     *typeRef
}
type schemaModel struct {
	id     uint32
	name   string
	fields []*schemaField
	byID   map[uint32]*schemaField
}
type schemaUnion struct {
	id       uint32
	name     string
	variants []*schemaField
	byID     map[uint32]*schemaField
}
type schemaEnum struct {
	id      uint32
	name    string
	members map[uint64]string
}
type schemaMethod struct {
	id                  uint32
	name                string
	mode, entity        uint32
	args                []*schemaField
	resultRaw, inputRaw string
	result, input       *typeRef
}
type schemaAPI struct {
	id      uint32
	name    string
	methods map[uint32]*schemaMethod
}
type grant struct {
	entity uint32
	modes  map[uint32]bool
}
type authConfig struct {
	required              bool
	issuer, audience      string
	algorithms, anonymous []string
}

// Descriptor is an owned, validated profile 0.6 schema and permission policy.
// Wire and Contract return copies; peer metadata cannot replace server policy.
type Descriptor struct {
	wire         Map
	encoded      []byte
	contract     []byte
	models       map[uint32]*schemaModel
	modelsByName map[string]*schemaModel
	unions       map[string]*schemaUnion
	enums        map[string]*schemaEnum
	apis         map[uint32]*schemaAPI
	roles        map[string][]grant
	auth         authConfig
}

func schemaError(message string) error { return errors.New("lita: descriptor " + message) }
func recordID(value any) (uint32, error) {
	id, err := number(value, 1, math.MaxUint32)
	return uint32(id), err
}
func recordName(value any) (string, error) {
	name, ok := value.(string)
	if !ok || name == "" {
		return "", schemaError("name must be nonempty")
	}
	return name, nil
}
func recordArray(value any) ([]any, error) {
	a, ok := value.([]any)
	if !ok {
		return nil, schemaError("record list must be an array")
	}
	return a, nil
}
func uniqueRecord(id uint32, name string, ids map[uint32]bool, names map[string]bool) error {
	if ids[id] || names[name] {
		return schemaError("duplicate ID or name")
	}
	ids[id] = true
	names[name] = true
	return nil
}
func fieldRecords(value any, increasing bool) ([]*schemaField, map[uint32]*schemaField, error) {
	list, err := recordArray(value)
	if err != nil {
		return nil, nil, err
	}
	out := make([]*schemaField, 0, len(list))
	byID := make(map[uint32]*schemaField)
	names := make(map[string]bool)
	var previous uint32
	for _, item := range list {
		m, err := requiredKeys(item, []uint32{1, 2, 3}, nil)
		if err != nil {
			return nil, nil, err
		}
		id, err := recordID(m[1])
		if err != nil {
			return nil, nil, err
		}
		name, err := recordName(m[2])
		if err != nil {
			return nil, nil, err
		}
		raw, err := recordName(m[3])
		if err != nil {
			return nil, nil, err
		}
		if byID[id] != nil || names[name] || increasing && id <= previous {
			return nil, nil, schemaError("duplicate field or nonincreasing field ID")
		}
		field := &schemaField{id: id, name: name, rawType: raw}
		out = append(out, field)
		byID[id] = field
		names[name] = true
		previous = id
	}
	return out, byID, nil
}

func NewDescriptor(value Map) (*Descriptor, error) {
	encoded, err := Encode(value)
	if err != nil {
		return nil, err
	}
	copied, err := Decode(encoded)
	if err != nil {
		return nil, err
	}
	m, err := requiredKeys(copied, []uint32{1, 2, 3, 4, 5}, []uint32{6, 7})
	if err != nil {
		return nil, err
	}
	if _, err = number(m[1], 1, 1); err != nil {
		return nil, err
	}
	hash := sha256.Sum256(encoded)
	d := &Descriptor{wire: m, encoded: encoded, contract: hash[:], models: make(map[uint32]*schemaModel), modelsByName: make(map[string]*schemaModel), unions: make(map[string]*schemaUnion), enums: make(map[string]*schemaEnum), apis: make(map[uint32]*schemaAPI), roles: make(map[string][]grant)}
	typeNames := map[string]bool{"bool": true, "string": true, "bytes": true, "i32": true, "u32": true, "i64": true, "u64": true, "f64": true, "decimal": true, "void": true}
	modelItems, err := recordArray(m[2])
	if err != nil {
		return nil, err
	}
	for _, item := range modelItems {
		record, err := requiredKeys(item, []uint32{1, 2, 3}, nil)
		if err != nil {
			return nil, err
		}
		id, err := recordID(record[1])
		if err != nil {
			return nil, err
		}
		name, err := recordName(record[2])
		if err != nil {
			return nil, err
		}
		if d.models[id] != nil || typeNames[name] {
			return nil, schemaError("duplicate model ID or type name")
		}
		typeNames[name] = true
		fields, byID, err := fieldRecords(record[3], true)
		if err != nil {
			return nil, err
		}
		model := &schemaModel{id: id, name: name, fields: fields, byID: byID}
		d.models[id] = model
		d.modelsByName[name] = model
	}
	for _, kind := range []uint32{6, 7} {
		if _, exists := m[kind]; !exists {
			continue
		}
		items, err := recordArray(m[kind])
		if err != nil {
			return nil, err
		}
		ids := make(map[uint32]bool)
		for _, item := range items {
			record, err := requiredKeys(item, []uint32{1, 2, 3}, nil)
			if err != nil {
				return nil, err
			}
			id, err := recordID(record[1])
			if err != nil {
				return nil, err
			}
			name, err := recordName(record[2])
			if err != nil {
				return nil, err
			}
			if ids[id] || typeNames[name] {
				return nil, schemaError("duplicate enum/union ID or type name")
			}
			ids[id] = true
			typeNames[name] = true
			if kind == 6 {
				variants, byID, err := fieldRecords(record[3], false)
				if err != nil {
					return nil, err
				}
				if len(variants) == 0 {
					return nil, schemaError("union requires variants")
				}
				d.unions[name] = &schemaUnion{id: id, name: name, variants: variants, byID: byID}
			} else {
				members, err := recordArray(record[3])
				if err != nil {
					return nil, err
				}
				if len(members) == 0 {
					return nil, schemaError("enum requires members")
				}
				out := make(map[uint64]string)
				names := make(map[string]bool)
				for _, entry := range members {
					member, err := requiredKeys(entry, []uint32{1, 2}, nil)
					if err != nil {
						return nil, err
					}
					code, err := number(member[1], 1, math.MaxUint32)
					if err != nil {
						return nil, err
					}
					memberName, err := recordName(member[2])
					if err != nil {
						return nil, err
					}
					if _, ok := out[code]; ok || names[memberName] {
						return nil, schemaError("duplicate enum member")
					}
					out[code] = memberName
					names[memberName] = true
				}
				d.enums[name] = &schemaEnum{id: id, name: name, members: out}
			}
		}
	}
	apiItems, err := recordArray(m[3])
	if err != nil {
		return nil, err
	}
	apiNames := make(map[string]bool)
	for _, item := range apiItems {
		record, err := requiredKeys(item, []uint32{1, 2, 3}, nil)
		if err != nil {
			return nil, err
		}
		id, err := recordID(record[1])
		if err != nil {
			return nil, err
		}
		name, err := recordName(record[2])
		if err != nil {
			return nil, err
		}
		if d.apis[id] != nil || apiNames[name] {
			return nil, schemaError("duplicate API")
		}
		apiNames[name] = true
		api := &schemaAPI{id: id, name: name, methods: make(map[uint32]*schemaMethod)}
		methodNames := make(map[string]bool)
		methods, err := recordArray(record[3])
		if err != nil {
			return nil, err
		}
		for _, entry := range methods {
			method, err := requiredKeys(entry, []uint32{1, 2, 3, 4, 5, 6}, []uint32{7})
			if err != nil {
				return nil, err
			}
			methodID, err := recordID(method[1])
			if err != nil {
				return nil, err
			}
			methodName, err := recordName(method[2])
			if err != nil {
				return nil, err
			}
			mode, err := number(method[3], 1, 2)
			if err != nil {
				return nil, err
			}
			entity, err := recordID(method[4])
			if err != nil {
				return nil, err
			}
			if d.models[entity] == nil {
				return nil, schemaError("method refers to unknown entity")
			}
			if api.methods[methodID] != nil || methodNames[methodName] {
				return nil, schemaError("duplicate method")
			}
			methodNames[methodName] = true
			args, _, err := fieldRecords(method[5], false)
			if err != nil {
				return nil, err
			}
			result, err := recordName(method[6])
			if err != nil {
				return nil, err
			}
			input := ""
			if mode == 2 {
				var ok bool
				input, ok = method[7].(string)
				if !ok || input == "" {
					return nil, schemaError("update requires input type")
				}
			} else if _, exists := method[7]; exists {
				return nil, schemaError("read forbids input type")
			}
			api.methods[methodID] = &schemaMethod{id: methodID, name: methodName, mode: uint32(mode), entity: entity, args: args, resultRaw: result, inputRaw: input}
		}
		d.apis[id] = api
	}
	roleItems, err := recordArray(m[4])
	if err != nil {
		return nil, err
	}
	for _, item := range roleItems {
		record, err := requiredKeys(item, []uint32{1, 2}, nil)
		if err != nil {
			return nil, err
		}
		name, err := recordName(record[1])
		if err != nil {
			return nil, err
		}
		if _, exists := d.roles[name]; exists {
			return nil, schemaError("duplicate role")
		}
		items, err := recordArray(record[2])
		if err != nil {
			return nil, err
		}
		grants := make([]grant, 0, len(items))
		for _, item := range items {
			record, err := requiredKeys(item, []uint32{1, 2}, nil)
			if err != nil {
				return nil, err
			}
			entity, err := number(record[1], 0, math.MaxUint32)
			if err != nil {
				return nil, err
			}
			if entity != 0 && d.models[uint32(entity)] == nil {
				return nil, schemaError("grant refers to unknown entity")
			}
			modes, err := recordArray(record[2])
			if err != nil || len(modes) == 0 {
				return nil, schemaError("grant requires modes")
			}
			allowed := make(map[uint32]bool)
			for _, v := range modes {
				mode, err := number(v, 0, 2)
				if err != nil {
					return nil, err
				}
				if allowed[uint32(mode)] || mode == 0 && len(modes) != 1 {
					return nil, schemaError("duplicate or mixed wildcard modes")
				}
				allowed[uint32(mode)] = true
			}
			grants = append(grants, grant{entity: uint32(entity), modes: allowed})
		}
		d.roles[name] = grants
	}
	auth, err := requiredKeys(m[5], []uint32{1, 2, 3, 4, 5, 6}, nil)
	if err != nil {
		return nil, err
	}
	required, ok := auth[1].(bool)
	if !ok {
		return nil, schemaError("auth.required must be bool")
	}
	issuer, ok := auth[2].(string)
	if !ok {
		return nil, schemaError("invalid issuer")
	}
	audience, ok := auth[3].(string)
	if !ok {
		return nil, schemaError("invalid audience")
	}
	algorithms, err := stringList(auth[4], false)
	if err != nil {
		return nil, err
	}
	anonymous, err := stringList(auth[5], false)
	if err != nil {
		return nil, err
	}
	if auth[6] != "lita+jwt" {
		return nil, schemaError("invalid token type")
	}
	for _, alg := range algorithms {
		if alg != "Ed25519" && alg != "HS256" {
			return nil, schemaError("unsupported JWT algorithm")
		}
	}
	if len(algorithms) == 0 {
		if required || issuer != "" || audience != "" {
			return nil, schemaError("disabled auth must be optional with empty issuer/audience")
		}
	} else if issuer == "" || audience == "" {
		return nil, schemaError("enabled auth requires issuer and audience")
	}
	if required && len(anonymous) != 0 {
		return nil, schemaError("required auth forbids anonymous roles")
	}
	for _, role := range anonymous {
		if _, exists := d.roles[role]; !exists {
			return nil, schemaError("unknown anonymous role")
		}
	}
	d.auth = authConfig{required: required, issuer: issuer, audience: audience, algorithms: algorithms, anonymous: anonymous}
	for _, model := range d.models {
		for _, field := range model.fields {
			field.typ, err = d.parseType(field.rawType, 0)
			if err != nil {
				return nil, err
			}
			if containsVoid(field.typ) {
				return nil, schemaError("void is only an update result")
			}
		}
	}
	for _, union := range d.unions {
		for _, variant := range union.variants {
			variant.typ, err = d.parseType(variant.rawType, 0)
			if err != nil {
				return nil, err
			}
			if containsVoid(variant.typ) {
				return nil, schemaError("void union variant")
			}
		}
	}
	for _, api := range d.apis {
		for _, method := range api.methods {
			for _, arg := range method.args {
				arg.typ, err = d.parseType(arg.rawType, 0)
				if err != nil {
					return nil, err
				}
				if containsVoid(arg.typ) {
					return nil, schemaError("void argument")
				}
				if d.inputContainsStream(arg.typ, make(map[string]bool)) {
					return nil, schemaError("arguments cannot contain streams")
				}
			}
			method.result, err = d.parseType(method.resultRaw, 0)
			if err != nil {
				return nil, err
			}
			if containsVoid(method.result) && (method.mode != 2 || method.result.kind != "void") {
				return nil, schemaError("void is only an update result")
			}
			if method.mode == 2 {
				method.input, err = d.parseType(method.inputRaw, 0)
				if err != nil {
					return nil, err
				}
				if containsVoid(method.input) {
					return nil, schemaError("void input")
				}
				input := method.input
				if input.kind == "stream" {
					input = input.inner
				}
				if d.inputContainsStream(input, make(map[string]bool)) {
					return nil, schemaError("input streams are only permitted at the top level")
				}
			}
		}
	}
	return d, nil
}

func (d *Descriptor) inputContainsStream(t *typeRef, seen map[string]bool) bool {
	if t.kind == "stream" {
		return true
	}
	if t.inner != nil {
		return d.inputContainsStream(t.inner, seen)
	}
	if t.kind != "model" && t.kind != "union" {
		return false
	}
	if seen[t.name] {
		return false
	}
	seen[t.name] = true
	var fields []*schemaField
	if t.kind == "model" {
		fields = d.modelsByName[t.name].fields
	} else {
		fields = d.unions[t.name].variants
	}
	for _, field := range fields {
		if d.inputContainsStream(field.typ, seen) {
			return true
		}
	}
	return false
}

func (d *Descriptor) Wire() Map        { copied, _ := Decode(d.encoded); return copied.(Map) }
func (d *Descriptor) Contract() []byte { return append([]byte(nil), d.contract...) }
func (d *Descriptor) RoleNames() []string {
	out := make([]string, 0, len(d.roles))
	for name := range d.roles {
		out = append(out, name)
	}
	return out
}
func containsVoid(t *typeRef) bool {
	return t.kind == "void" || t.inner != nil && containsVoid(t.inner)
}
func (d *Descriptor) parseType(raw string, depth int) (*typeRef, error) {
	if depth > 64 {
		return nil, schemaError("type depth exceeded")
	}
	text := strings.TrimSpace(raw)
	if text == "" {
		return nil, schemaError("empty type")
	}
	if strings.HasSuffix(text, "?") {
		inner, err := d.parseType(text[:len(text)-1], depth+1)
		if err != nil {
			return nil, err
		}
		return &typeRef{kind: "nullable", inner: inner}, nil
	}
	for _, kind := range []string{"list", "stream"} {
		prefix := kind + "<"
		if strings.HasPrefix(text, prefix) && strings.HasSuffix(text, ">") {
			body := text[len(prefix) : len(text)-1]
			mode := uint8(0)
			if kind == "stream" {
				nesting, comma := 0, -1
				for i, char := range body {
					if char == '<' {
						nesting++
					}
					if char == '>' {
						nesting--
					}
					if char == ',' && nesting == 0 {
						if comma != -1 {
							return nil, schemaError("invalid stream type")
						}
						comma = i
					}
				}
				if comma < 0 {
					return nil, schemaError("stream mode required")
				}
				switch strings.TrimSpace(body[comma+1:]) {
				case "finite":
				case "open":
					mode = 1
				default:
					return nil, schemaError("invalid stream mode")
				}
				body = body[:comma]
			}
			inner, err := d.parseType(body, depth+1)
			if err != nil {
				return nil, err
			}
			return &typeRef{kind: kind, inner: inner, mode: mode}, nil
		}
	}
	switch text {
	case "bool", "string", "bytes", "i32", "u32", "i64", "u64", "f64", "decimal":
		return &typeRef{kind: "scalar", name: text}, nil
	case "void":
		return &typeRef{kind: "void"}, nil
	}
	if d.modelsByName[text] != nil {
		return &typeRef{kind: "model", name: text}, nil
	}
	if d.unions[text] != nil {
		return &typeRef{kind: "union", name: text}, nil
	}
	if d.enums[text] != nil {
		return &typeRef{kind: "enum", name: text}, nil
	}
	return nil, schemaError("unknown type " + text)
}

func unwrapType(t *typeRef) *typeRef {
	for t.inner != nil {
		t = t.inner
	}
	return t
}

type projectionField struct {
	field *schemaField
	plan  *projection
}
type projection struct {
	typ      *typeRef
	fields   []projectionField
	variants map[uint32]*projection
}

func withType(plan *projection, t *typeRef) *projection {
	return &projection{typ: t, fields: plan.fields, variants: plan.variants}
}
func (d *Descriptor) bindProjection(t *typeRef, selection []any, empty bool) (*projection, error) {
	plan := &projection{typ: t}
	if len(selection) == 0 {
		if empty {
			return plan, nil
		}
		return nil, schemaError("model/union selection must be nonempty")
	}
	base := unwrapType(t)
	if base.kind != "model" && base.kind != "union" {
		return nil, schemaError("selection requires model or union")
	}
	if base.kind == "union" {
		plan.variants = make(map[uint32]*projection)
	}
	for _, item := range selection {
		var id uint32
		var nested []any
		hasNested := false
		if m, ok := item.(Map); ok {
			raw, err := recordID(m[1])
			if err != nil {
				return nil, err
			}
			id = raw
			nested, ok = m[2].([]any)
			if !ok {
				return nil, schemaError("invalid nested selection")
			}
			hasNested = true
		} else {
			raw, err := recordID(item)
			if err != nil {
				return nil, err
			}
			id = raw
		}
		var field *schemaField
		if base.kind == "model" {
			field = d.modelsByName[base.name].byID[id]
		} else {
			field = d.unions[base.name].byID[id]
		}
		if field == nil {
			return nil, schemaError("unknown selected field/variant")
		}
		childBase := unwrapType(field.typ)
		var child *projection
		var err error
		if childBase.kind == "model" || childBase.kind == "union" {
			if !hasNested {
				return nil, schemaError("structured field requires selection")
			}
			child, err = d.bindProjection(field.typ, nested, false)
			if err != nil {
				return nil, err
			}
		} else {
			if hasNested {
				return nil, schemaError("scalar field forbids child selection")
			}
			child = &projection{typ: field.typ}
		}
		if base.kind == "model" {
			plan.fields = append(plan.fields, projectionField{field: field, plan: child})
		} else {
			if plan.variants[id] != nil {
				return nil, schemaError("duplicate union variant selection")
			}
			plan.variants[id] = child
		}
	}
	return plan, nil
}

func (d *Descriptor) allowed(roles []string, entity, mode uint32) bool {
	for _, role := range roles {
		for _, grant := range d.roles[role] {
			if (grant.entity == 0 || grant.entity == entity) && (grant.modes[0] || grant.modes[mode]) {
				return true
			}
		}
	}
	return false
}
func (d *Descriptor) authorizeProjection(roles []string, plan *projection) error {
	base := unwrapType(plan.typ)
	if base.kind == "model" {
		model := d.modelsByName[base.name]
		if !d.allowed(roles, model.id, ModeRead) {
			return errors.New("lita: read permission denied for selected model")
		}
	}
	for _, field := range plan.fields {
		if err := d.authorizeProjection(roles, field.plan); err != nil {
			return err
		}
	}
	for _, variant := range plan.variants {
		if err := d.authorizeProjection(roles, variant); err != nil {
			return err
		}
	}
	return nil
}

func scalarValue(value any, t *typeRef) error {
	valid := false
	switch t.name {
	case "bool":
		_, valid = value.(bool)
	case "string":
		_, valid = value.(string)
	case "bytes":
		_, valid = value.([]byte)
	case "i32":
		switch v := value.(type) {
		case int:
			valid = int64(v) >= math.MinInt32 && int64(v) <= math.MaxInt32
		case int8, int16, int32:
			valid = true
		case int64:
			valid = v >= math.MinInt32 && v <= math.MaxInt32
		default:
			n, ok := unsigned(value)
			valid = ok && n <= math.MaxInt32
		}
	case "u32":
		n, ok := unsigned(value)
		valid = ok && n <= math.MaxUint32
	case "i64":
		_, valid = value.(I64)
	case "u64":
		_, valid = value.(U64)
	case "f64":
		v, ok := value.(float64)
		valid = ok && !math.IsNaN(v) && !math.IsInf(v, 0)
	case "decimal":
		_, valid = value.(Decimal)
	}
	if !valid {
		return errors.New("lita: value does not match declared " + t.name)
	}
	return nil
}

func (d *Descriptor) validateInput(value any, t *typeRef, depth int) error {
	if depth > 64 {
		return errors.New("lita: input type depth exceeded")
	}
	switch t.kind {
	case "nullable":
		if value == nil {
			return nil
		}
		return d.validateInput(value, t.inner, depth+1)
	case "list":
		items, ok := value.([]any)
		if !ok {
			return errors.New("lita: expected input list")
		}
		for _, item := range items {
			if err := d.validateInput(item, t.inner, depth+1); err != nil {
				return err
			}
		}
		return nil
	case "model":
		m, ok := value.(Map)
		model := d.modelsByName[t.name]
		if !ok || len(m) != len(model.fields) {
			return errors.New("lita: input fields do not match model")
		}
		for _, field := range model.fields {
			child, exists := m[field.id]
			if !exists {
				return errors.New("lita: missing input field")
			}
			if err := d.validateInput(child, field.typ, depth+1); err != nil {
				return err
			}
		}
		return nil
	case "union":
		m, err := requiredKeys(value, []uint32{1, 2}, nil)
		if err != nil {
			return err
		}
		id, err := recordID(m[1])
		if err != nil {
			return err
		}
		variant := d.unions[t.name].byID[id]
		if variant == nil {
			return errors.New("lita: unknown input union variant")
		}
		return d.validateInput(m[2], variant.typ, depth+1)
	case "enum":
		n, ok := unsigned(value)
		if !ok {
			return errors.New("lita: invalid enum value")
		}
		if _, exists := d.enums[t.name].members[n]; !exists {
			return errors.New("lita: unknown enum value")
		}
		return nil
	case "scalar":
		return scalarValue(value, t)
	default:
		return errors.New("lita: stream/void is not an ordinary input value")
	}
}

func (d *Descriptor) validateOutput(value any, plan *projection, register func(uint32, *projection) error, depth int) error {
	if depth > 64 {
		return errors.New("lita: output type depth exceeded")
	}
	t := plan.typ
	switch t.kind {
	case "nullable":
		if value == nil {
			return nil
		}
		return d.validateOutput(value, withType(plan, t.inner), register, depth+1)
	case "list":
		items, ok := value.([]any)
		if !ok {
			return errors.New("lita: expected output list")
		}
		for _, item := range items {
			if err := d.validateOutput(item, withType(plan, t.inner), register, depth+1); err != nil {
				return err
			}
		}
		return nil
	case "stream":
		ref, ok := value.(StreamRef)
		if !ok || ref.Mode != t.mode {
			return errors.New("lita: stream reference does not match declared mode")
		}
		return register(ref.ID, withType(plan, t.inner))
	case "model":
		m, ok := value.(Map)
		if !ok || len(m) != len(plan.fields) {
			return errors.New("lita: output slots do not match projection")
		}
		for index, field := range plan.fields {
			child, exists := m[uint32(index+1)]
			if !exists {
				return errors.New("lita: missing output slot")
			}
			if err := d.validateOutput(child, field.plan, register, depth+1); err != nil {
				return err
			}
		}
		return nil
	case "union":
		m, err := requiredKeys(value, []uint32{1, 2}, nil)
		if err != nil {
			return err
		}
		id, err := recordID(m[1])
		if err != nil {
			return err
		}
		variant := plan.variants[id]
		if variant == nil {
			return errors.New("lita: unselected output union variant")
		}
		return d.validateOutput(m[2], variant, register, depth+1)
	case "enum", "scalar":
		return d.validateInput(value, t, depth)
	default:
		return errors.New("lita: invalid output type")
	}
}

type boundBranch struct {
	method     *schemaMethod
	plan       *projection
	suppressed bool
}

func (d *Descriptor) bindBranches(event Map, roles []string) ([]boundBranch, error) {
	selected := event[4].(Map)
	digest := selected[2].([]byte)
	if string(digest) != string(d.contract) {
		return nil, errors.New("lita: operation contract fingerprint mismatch")
	}
	op, _ := unsigned(event[1])
	mode := ModeRead
	if op == OpUpdate {
		mode = ModeUpdate
	}
	branches := selected[3].([]any)
	out := make([]boundBranch, 0, len(branches))
	for _, value := range branches {
		branch := value.(Map)
		apiID, _ := recordID(branch[1])
		methodID, _ := recordID(branch[2])
		api := d.apis[apiID]
		if api == nil {
			return nil, errors.New("lita: unknown API")
		}
		method := api.methods[methodID]
		if method == nil || method.mode != mode {
			return nil, errors.New("lita: unknown method or wrong mode")
		}
		if !d.allowed(roles, method.entity, mode) {
			return nil, errors.New("lita: method permission denied")
		}
		args := branch[3].(Map)
		if len(args) != len(method.args) {
			return nil, errors.New("lita: arguments do not match method")
		}
		for _, arg := range method.args {
			value, exists := args[arg.id]
			if !exists {
				return nil, errors.New("lita: required argument missing")
			}
			if err := d.validateInput(value, arg.typ, 0); err != nil {
				return nil, fmt.Errorf("lita: invalid argument: %w", err)
			}
		}
		selection := branch[4].([]any)
		suppressed := mode == ModeUpdate && len(selection) == 0
		if method.result.kind == "void" && !suppressed {
			return nil, errors.New("lita: void result requires empty selection")
		}
		plan, err := d.bindProjection(method.result, selection, suppressed)
		if err != nil {
			return nil, err
		}
		if !suppressed {
			if err = d.authorizeProjection(roles, plan); err != nil {
				return nil, err
			}
		}
		out = append(out, boundBranch{method: method, plan: plan, suppressed: suppressed})
	}
	return out, nil
}
