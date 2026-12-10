export { LitaError, LIMITS, StreamRef, I64, U64, BigInteger, Decimal, Float64 } from './types.mjs';
export { Codec, Op, profileInfo, field, branch, query, sourceQuery, discover, discovered, connect, connected, sessionQuery, sessionUpdate, auth, authenticated, update, updateBranch, input, inputEnd, ack, nack } from './protocol.mjs';
export { FrameEncoder, FrameDecoder, encodeFrames } from './framing.mjs';
export { Operation, OperationTracker } from './operation.mjs';
export { Descriptor, variant } from './descriptor.mjs';
export { JwtVerifier, verifyJWT } from './auth.mjs';
export { ProtocolSession } from './protocol-session.mjs';
export { JSONSession, JSONLineDecoder } from './json-session.mjs';
export { fromTagged, toTagged, fromHex, toHex } from './diagnostic.mjs';

import { Codec } from './protocol.mjs';
const defaultCodec = new Codec();
export const encode = value => defaultCodec.encode(value);
export const decode = bytes => defaultCodec.decode(bytes);
export const validateEvent = (event, direction) => defaultCodec.validateEvent(event, direction);
export const encodeEvent = (event, direction) => defaultCodec.encodeEvent(event, direction);
export const decodeEvent = (bytes, direction) => defaultCodec.decodeEvent(bytes, direction);
