import { Codec, profileInfo } from './protocol.mjs';
import { fail } from './types.mjs';

export class FrameEncoder {
  constructor(options = {}) { this.codec = new Codec(options); this.started = false; }
  encode(event, direction) {
    const payload = this.codec.encodeEvent(event, direction), start = this.started ? 0 : 8;
    const output = new Uint8Array(start + 4 + payload.length);
    if (start) output.set(profileInfo(this.codec.profile).prefix);
    new DataView(output.buffer).setUint32(start, payload.length);
    output.set(payload, start + 4); this.started = true; return output;
  }
}

export function encodeFrames(events, options = {}) {
  const encoder = new FrameEncoder(options), parts = []; let size = 0;
  for (const event of events) { const frame = encoder.encode(event, options.direction); parts.push(frame); size += frame.length; }
  if (!parts.length) return profileInfo(encoder.codec.profile).prefix;
  const output = new Uint8Array(size); let offset = 0;
  for (const part of parts) { output.set(part, offset); offset += part.length; }
  return output;
}

export class FrameDecoder {
  constructor({ direction, ...options } = {}) {
    this.codec = new Codec(options); this.direction = direction;
    this.expectedPrefix = profileInfo(this.codec.profile).prefix;
    this.prefix = new Uint8Array(8); this.prefixUsed = 0;
    this.header = new Uint8Array(4); this.headerUsed = 0;
    this.body = null; this.bodyUsed = 0; this.closed = false;
  }
  feed(chunk) {
    if (this.closed) fail('framing', 'frame decoder is closed');
    try {
      if (!(chunk instanceof Uint8Array)) fail('framing', 'expected Uint8Array chunk');
      const events = []; let position = 0;
      while (position < chunk.length) {
        if (this.prefixUsed < 8) {
          const count = Math.min(8 - this.prefixUsed, chunk.length - position);
          this.prefix.set(chunk.subarray(position, position + count), this.prefixUsed); this.prefixUsed += count; position += count;
          if (this.prefixUsed === 8 && this.prefix.some((byte, i) => byte !== this.expectedPrefix[i])) fail('profile', 'unsupported Lita stream prefix');
          continue;
        }
        if (this.body === null) {
          const count = Math.min(4 - this.headerUsed, chunk.length - position);
          this.header.set(chunk.subarray(position, position + count), this.headerUsed); this.headerUsed += count; position += count;
          if (this.headerUsed < 4) continue;
          const length = new DataView(this.header.buffer).getUint32(0);
          if (length < 1 || length > this.codec.values.limits.maxBytes) fail('limit', 'frame length out of range');
          this.body = new Uint8Array(length); this.bodyUsed = 0; this.headerUsed = 0;
        }
        const count = Math.min(this.body.length - this.bodyUsed, chunk.length - position);
        this.body.set(chunk.subarray(position, position + count), this.bodyUsed); this.bodyUsed += count; position += count;
        if (this.bodyUsed === this.body.length) {
          events.push(this.codec.decodeEvent(this.body, this.direction)); this.body = null; this.bodyUsed = 0;
        }
      }
      return events;
    } catch (error) { this.closed = true; this.body = null; throw error; }
  }
  finish() {
    if (this.closed) fail('framing', 'frame decoder is closed');
    this.closed = true;
    if (this.prefixUsed !== 8 || this.headerUsed !== 0 || this.body !== null) { this.body = null; fail('incomplete', 'truncated Lita stream prefix/header/body'); }
  }
}
