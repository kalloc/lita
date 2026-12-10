package lita

import "bytes"

// JSONLineDecoder incrementally decodes LF-terminated named JSON records for
// one direction. Finish closes only this framing direction, not the session.
type JSONLineDecoder struct {
	session   *JSONSession
	direction Direction
	buffer    []byte
	failed    error
	closed    bool
}

func NewJSONLineDecoder(session *JSONSession, direction Direction) (*JSONLineDecoder, error) {
	if session == nil || direction > ServerToClient {
		return nil, jsonError("line decoder requires a session and direction")
	}
	return &JSONLineDecoder{session: session, direction: direction}, nil
}

func (d *JSONLineDecoder) fail(err error) error {
	if d.failed == nil {
		d.failed = d.session.fail(err)
		d.buffer = nil
	}
	return d.failed
}

func (d *JSONLineDecoder) Feed(chunk []byte) ([]Map, error) {
	if d.failed != nil {
		return nil, d.failed
	}
	if d.closed {
		return nil, d.fail(jsonError("line decoder is closed"))
	}
	if err := d.session.open(); err != nil {
		return nil, d.fail(err)
	}
	events := make([]Map, 0)
	for _, char := range chunk {
		if char == '\r' {
			return nil, d.fail(jsonError("raw CR is not allowed in NDJSON"))
		}
		if char != '\n' {
			if len(d.buffer) == MaxJSONDocumentBytes {
				return nil, d.fail(jsonError("line byte budget exceeded"))
			}
			d.buffer = append(d.buffer, char)
			continue
		}
		if len(bytes.TrimSpace(d.buffer)) == 0 {
			return nil, d.fail(jsonError("empty NDJSON record"))
		}
		event, err := d.session.Decode(d.direction, d.buffer)
		if err != nil {
			return nil, d.fail(err)
		}
		events = append(events, event)
		d.buffer = d.buffer[:0]
	}
	return events, nil
}

func (d *JSONLineDecoder) Finish() error {
	if d.failed != nil {
		return d.failed
	}
	if d.closed {
		return d.fail(jsonError("line decoder is closed"))
	}
	if len(d.buffer) != 0 {
		return d.fail(jsonError("NDJSON ended before terminating LF"))
	}
	d.closed = true
	return nil
}
