package main

import (
	"encoding/hex"
	"errors"

	lita "lita.local/sdk"
)

func jsonChunk(value any) ([]byte, error) {
	text, ok := value.(string)
	if !ok || len(text)%2 != 0 {
		return nil, errors.New("JSON chunks require lowercase even-length hex")
	}
	for _, char := range text {
		if !(char >= '0' && char <= '9' || char >= 'a' && char <= 'f') {
			return nil, errors.New("JSON chunks require lowercase even-length hex")
		}
	}
	return hex.DecodeString(text)
}

func executeJSONSession(command map[string]any) (map[string]any, error) {
	if value, exists := command["profile"]; exists && value != "0.6" {
		return nil, errors.New("json_session requires profile 0.6")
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
	session, err := lita.NewJSONSession(lita.JSONSessionOptions{Side: side, Descriptor: descriptor, Keys: keys,
		Now: func() int64 { return now }, Leeway: leeway})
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
	results := make([]any, 0, len(steps))
	decoders := make(map[lita.Direction]*lita.JSONLineDecoder)
	for _, value := range steps {
		step, ok := value.(map[string]any)
		if !ok {
			return nil, errors.New("invalid JSON session step")
		}
		kind, count := "", 0
		for key := range step {
			switch key {
			case "event", "json", "json_chunks":
				kind, count = key, count+1
			case "direction", "now", "line":
			default:
				return nil, errors.New("unknown JSON session step member")
			}
		}
		if count != 1 {
			return nil, errors.New("JSON step requires exactly one event, json, or json_chunks")
		}
		line := false
		if value, exists := step["line"]; exists {
			var ok bool
			line, ok = value.(bool)
			if !ok || kind != "event" {
				return nil, errors.New("line applies only to native event encoding")
			}
		}
		if value, exists := step["now"]; exists {
			now, err = jsonInt(value, 0, int64(lita.MaxSafeInteger))
			if err != nil {
				return nil, err
			}
		}
		direction, err := direction(step["direction"], false)
		if err != nil {
			return nil, err
		}
		switch kind {
		case "event":
			native, err := event(step["event"])
			if err != nil {
				return nil, err
			}
			var encoded []byte
			if line {
				encoded, err = session.EncodeLine(direction, native)
			} else {
				encoded, err = session.Encode(direction, native)
			}
			if err != nil {
				return nil, err
			}
			results = append(results, map[string]any{"json": string(encoded)})
		case "json":
			text, ok := step["json"].(string)
			if !ok {
				return nil, errors.New("json step requires text")
			}
			native, err := session.Decode(direction, []byte(text))
			if err != nil {
				return nil, err
			}
			tagged, err := tag(native)
			if err != nil {
				return nil, err
			}
			results = append(results, map[string]any{"event": tagged})
		case "json_chunks":
			decoder := decoders[direction]
			if decoder == nil {
				decoder, err = lita.NewJSONLineDecoder(session, direction)
				if err != nil {
					return nil, err
				}
				decoders[direction] = decoder
			}
			chunks, err := array(step["json_chunks"])
			if err != nil {
				return nil, err
			}
			events := make([]any, 0)
			for _, chunk := range chunks {
				raw, err := jsonChunk(chunk)
				if err != nil {
					return nil, err
				}
				native, err := decoder.Feed(raw)
				if err != nil {
					return nil, err
				}
				for _, message := range native {
					tagged, err := tag(message)
					if err != nil {
						return nil, err
					}
					events = append(events, tagged)
				}
			}
			results = append(results, map[string]any{"events": events})
		}
	}
	finish, err := finishFlag(command)
	if err != nil {
		return nil, err
	}
	if finish {
		for _, decoder := range decoders {
			if err = decoder.Finish(); err != nil {
				return nil, err
			}
		}
		if err = session.Finish(); err != nil {
			return nil, err
		}
	}
	out := map[string]any{"ok": true, "steps": results, "state": session.State(), "active_operations": session.ActiveOperations(),
		"subject": nil, "roles": session.Roles()}
	if principal := session.Principal(); principal != nil {
		out["subject"] = principal.Subject
	}
	return out, nil
}
