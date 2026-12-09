package lita

import (
	"encoding/binary"
	"errors"
)

// Profile is negotiated explicitly; payload contents never select a version.
type Profile uint8

const (
	Source04  Profile = 4
	AST05     Profile = 5
	Session06 Profile = 6
)

func validProfile(profile Profile) bool {
	return profile == Source04 || profile == AST05 || profile == Session06
}
func Prefix(profile Profile) ([]byte, error) {
	if !validProfile(profile) {
		return nil, errors.New("lita: unsupported profile")
	}
	return []byte{'L', 'I', 'T', 'A', 0, byte(profile), 1, 0}, nil
}
func WebSocketProtocol(profile Profile) (string, error) {
	if profile == Source04 {
		return "lita.v0.4.msgpack", nil
	}
	if profile == AST05 {
		return "lita.v0.5.msgpack", nil
	}
	if profile == Session06 {
		return "lita.v0.6.msgpack", nil
	}
	return "", errors.New("lita: unsupported profile")
}

// Frame wraps one encoded event. WebSocket callers use the event bytes directly.
func Frame(wire []byte) ([]byte, error) {
	if len(wire) < 1 || len(wire) > MaxFrameBytes {
		return nil, errors.New("lita: invalid frame length")
	}
	out := make([]byte, len(wire)+4)
	binary.BigEndian.PutUint32(out, uint32(len(wire)))
	copy(out[4:], wire)
	return out, nil
}

// FrameDecoder accepts arbitrary chunk boundaries, including a split prefix.
// At most one frame payload is buffered. A framing error poisons this decoder.
type FrameDecoder struct {
	profile  Profile
	limit    int
	header   [8]byte
	used     int
	prefixed bool
	payload  []byte
	filled   int
	failed   error
	closed   bool
	codec    *Codec
}

func NewFrameDecoder(profile Profile) (*FrameDecoder, error) {
	if !validProfile(profile) {
		return nil, errors.New("lita: unsupported profile")
	}
	return &FrameDecoder{profile: profile, limit: MaxFrameBytes, codec: DefaultCodec()}, nil
}
func (f *FrameDecoder) Feed(chunk []byte) ([]Map, error) {
	if f.failed != nil {
		return nil, f.failed
	}
	if f.closed {
		return nil, errors.New("lita: frame decoder is closed")
	}
	var output []Map
	for len(chunk) > 0 {
		if !f.prefixed {
			n := copy(f.header[f.used:8], chunk)
			f.used += n
			chunk = chunk[n:]
			if f.used < 8 {
				break
			}
			want, _ := Prefix(f.profile)
			for i := range want {
				if f.header[i] != want[i] {
					f.failed = errors.New("lita: invalid negotiated prefix")
					return nil, f.failed
				}
			}
			f.prefixed = true
			f.used = 0
		}
		if f.payload == nil {
			n := copy(f.header[f.used:4], chunk)
			f.used += n
			chunk = chunk[n:]
			if f.used < 4 {
				break
			}
			size := binary.BigEndian.Uint32(f.header[:4])
			f.used = 0
			if size < 1 || uint64(size) > uint64(f.limit) {
				f.failed = errors.New("lita: invalid frame length")
				return nil, f.failed
			}
			f.payload = make([]byte, int(size))
			f.filled = 0
		}
		n := copy(f.payload[f.filled:], chunk)
		f.filled += n
		chunk = chunk[n:]
		if f.filled == len(f.payload) {
			event, err := f.codec.DecodeEvent(f.payload, f.profile, AnyDirection)
			if err != nil {
				f.failed = err
				return nil, err
			}
			output = append(output, event)
			f.payload = nil
			f.filled = 0
		}
	}
	return output, nil
}
func (f *FrameDecoder) Finish() error {
	if f.failed != nil {
		return f.failed
	}
	f.closed = true
	if !f.prefixed || f.used != 0 || f.payload != nil {
		f.failed = errors.New("lita: incomplete byte stream")
		return f.failed
	}
	return nil
}

// EncodeFrames returns a complete prefixed channel; each event is validated.
func (c *Codec) EncodeFrames(profile Profile, direction Direction, events []Map) ([]byte, error) {
	out, err := Prefix(profile)
	if err != nil {
		return nil, err
	}
	for _, event := range events {
		wire, err := c.EncodeEvent(event, profile, direction)
		if err != nil {
			return nil, err
		}
		frame, err := Frame(wire)
		if err != nil {
			return nil, err
		}
		out = append(out, frame...)
	}
	return out, nil
}
