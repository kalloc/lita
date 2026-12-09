import { fail, integer, wellFormed } from './types.mjs';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();
const error = () => fail('auth', 'invalid or unauthorized JWT');
const requireAuth = condition => { if (!condition) error(); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.length > 0;

// JSON.parse alone discards duplicate members. This bounded parser preserves
// the duplicate check, including keys spelled with equivalent JSON escapes.
function parseJSON(text) {
  let cursor = 0;
  const space = () => { while (/[ \t\r\n]/.test(text[cursor] ?? '\0')) cursor++; };
  function string() {
    const start = cursor++; requireAuth(text[start] === '"');
    while (cursor < text.length) {
      const char = text[cursor++];
      if (char === '"') { const decoded = JSON.parse(text.slice(start, cursor)); requireAuth(wellFormed(decoded)); return decoded; }
      if (char === '\\') cursor++;
    }
    error();
  }
  function value(depth) {
    requireAuth(depth <= 16); space(); const first = text[cursor];
    if (first === '"') return string();
    if (first === '{') {
      cursor++; space(); const result = Object.create(null), names = new Set();
      if (text[cursor] === '}') { cursor++; return result; }
      while (true) {
        space(); requireAuth(text[cursor] === '"'); const key = string();
        requireAuth(!names.has(key)); names.add(key); space(); requireAuth(text[cursor++] === ':');
        result[key] = value(depth + 1); space(); const next = text[cursor++];
        if (next === '}') return result; requireAuth(next === ',');
      }
    }
    if (first === '[') {
      cursor++; space(); const result = [];
      if (text[cursor] === ']') { cursor++; return result; }
      while (true) {
        result.push(value(depth + 1)); space(); const next = text[cursor++];
        if (next === ']') return result; requireAuth(next === ',');
      }
    }
    const match = /^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(text.slice(cursor));
    requireAuth(match); cursor += match[0].length;
    // Fraction/exponent lexemes retain their distinction for NumericDate checks;
    // unknown claims are still parsed and then ignored by the JWT profile.
    if (/[.eE]/.test(match[0]) && !['true', 'false', 'null'].includes(match[0])) return Object.freeze({ numericLexeme: match[0] });
    return JSON.parse(match[0]);
  }
  const result = value(0); space(); requireAuth(cursor === text.length); return result;
}

function base64url(bytes) {
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}
function decodeSegment(encoded) {
  requireAuth(typeof encoded === 'string' && encoded.length > 0 && !/[^A-Za-z0-9_-]/.test(encoded));
  requireAuth(encoded.length % 4 !== 1);
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - encoded.length % 4) % 4));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0)); requireAuth(base64url(bytes) === encoded); return bytes;
}
function seconds(value) { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0); }

/** Pinned trusted keys; no key discovery is performed from token contents. */
export class JwtVerifier {
  #keys = new Map(); #roles; #issuer; #audience;
  constructor({ issuer, audience, keys, roles, leeway = 0 }) {
    requireAuth(nonempty(issuer) && nonempty(audience) && Array.isArray(keys) && keys.length > 0);
    requireAuth(Array.isArray(roles) && roles.every(nonempty) && new Set(roles).size === roles.length);
    this.leeway = integer(leeway, 0, 60, 'JWT leeway'); this.#issuer = issuer; this.#audience = audience; this.#roles = new Set(roles);
    for (const configured of keys) {
      requireAuth(configured && nonempty(configured.kid) && !this.#keys.has(configured.kid));
      requireAuth(configured.alg === 'HS256' || configured.alg === 'Ed25519');
      requireAuth(configured.key instanceof Uint8Array);
      requireAuth(configured.alg === 'HS256' ? configured.key.length >= 32 : configured.key.length === 32);
      this.#keys.set(configured.kid, { alg: configured.alg, bytes: Uint8Array.from(configured.key) });
    }
  }
  get algorithms() { return [...new Set([...this.#keys.values()].map(key => key.alg))]; }
  validAt(principal, now) {
    requireAuth(seconds(now)); requireAuth(now < principal.expiresAt + this.leeway);
    if (principal.issuedAt !== undefined) requireAuth(principal.issuedAt <= now + this.leeway);
    if (principal.notBefore !== undefined) requireAuth(principal.notBefore <= now + this.leeway);
  }
  async verify(token, now = Math.floor(Date.now() / 1000)) {
    try {
      requireAuth(typeof token === 'string' && token.length > 0 && token.length <= 16384 && !/[^\x00-\x7f]/.test(token));
      requireAuth(seconds(now)); const pieces = token.split('.'); requireAuth(pieces.length === 3);
      const header = parseJSON(utf8.decode(decodeSegment(pieces[0]))), claims = parseJSON(utf8.decode(decodeSegment(pieces[1])));
      requireAuth(object(header) && Object.keys(header).length === 3 && ['alg', 'kid', 'typ'].every(key => Object.hasOwn(header, key)));
      requireAuth(header.typ === 'lita+jwt' && nonempty(header.kid));
      const trusted = this.#keys.get(header.kid); requireAuth(trusted && trusted.alg === header.alg);
      const signature = decodeSegment(pieces[2]); requireAuth(signature.length === (trusted.alg === 'HS256' ? 32 : 64));
      requireAuth(globalThis.crypto?.subtle);
      const algorithm = trusted.alg === 'HS256' ? { name: 'HMAC', hash: 'SHA-256' } : { name: 'Ed25519' };
      const key = await globalThis.crypto.subtle.importKey('raw', trusted.bytes, algorithm, false, ['verify']);
      requireAuth(await globalThis.crypto.subtle.verify(algorithm, key, signature, encoder.encode(`${pieces[0]}.${pieces[1]}`)));
      requireAuth(object(claims) && ['iss', 'aud', 'sub', 'iat', 'exp', 'roles'].every(key => Object.hasOwn(claims, key)));
      requireAuth(claims.iss === this.#issuer && nonempty(claims.sub));
      requireAuth(claims.aud === this.#audience || (Array.isArray(claims.aud) && claims.aud.length > 0 && claims.aud.every(nonempty) && claims.aud.includes(this.#audience)));
      requireAuth(seconds(claims.iat) && seconds(claims.exp) && claims.exp > claims.iat);
      requireAuth(claims.iat <= now + this.leeway && now < claims.exp + this.leeway);
      if (Object.hasOwn(claims, 'nbf')) requireAuth(seconds(claims.nbf) && claims.nbf < claims.exp && claims.nbf <= now + this.leeway);
      requireAuth(Array.isArray(claims.roles) && claims.roles.every(role => nonempty(role) && this.#roles.has(role)) && new Set(claims.roles).size === claims.roles.length);
      return Object.freeze({ subject: claims.sub, roles: Object.freeze([...claims.roles]), expiresAt: claims.exp,
        issuedAt: claims.iat, ...(claims.nbf === undefined ? {} : { notBefore: claims.nbf }) });
    } catch { error(); }
  }
}

export async function verifyJWT(token, options) {
  return new JwtVerifier(options).verify(token, options.now ?? Math.floor(Date.now() / 1000));
}
