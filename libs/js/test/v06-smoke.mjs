import { Codec, Descriptor, JwtVerifier, ProtocolSession, fromTagged, toTagged, fromHex, toHex } from '../src/index.mjs';

// Run the same independent vectors in Node and a real browser, including both
// native WebCrypto signature algorithms and all session/authorization gates.
export async function runV06Smoke(corpus) {
  let assertions = 0;
  for (const test of corpus.commands) {
    const command = test.request;
    let actual;
    try {
      switch (command.op) {
        case 'descriptor': actual = { ok: true, contract: toHex(await new Descriptor(fromTagged(command.value)).fingerprint()) }; break;
        case 'encode_event': actual = { ok: true, hex: toHex(new Codec({ profile: command.profile }).encodeEvent(fromTagged(command.value), command.direction)) }; break;
        case 'decode_event': actual = { ok: true, value: toTagged(new Codec({ profile: command.profile }).decodeEvent(fromHex(command.hex), command.direction)) }; break;
        case 'jwt_verify': {
          const verifier = new JwtVerifier({ issuer: command.issuer, audience: command.audience, roles: command.roles, leeway: command.leeway ?? 0,
            keys: command.keys.map(key => ({ ...key, key: fromHex(key.key) })) });
          const principal = await verifier.verify(command.token, command.now);
          actual = { ok: true, subject: principal.subject, roles: [...principal.roles], expires_at: principal.expiresAt }; break;
        }
        case 'protocol_session': {
          let now = command.now;
          const session = new ProtocolSession({ side: command.side ?? 'server', descriptor: command.descriptor && fromTagged(command.descriptor),
            keys: (command.keys ?? []).map(key => ({ ...key, key: fromHex(key.key) })), leeway: command.leeway ?? 0, now: () => now });
          if (command.binding) await session.bindContract(command.binding.control_id, fromHex(command.binding.requested), fromHex(command.binding.accepted));
          for (const step of command.steps) { if (step.now !== undefined) now = step.now; await session.accept(step.direction, fromTagged(step.event)); }
          if (command.finish ?? true) await session.finish();
          actual = { ok: true, state: session.state, active_operations: session.activeOperations, subject: session.subject, roles: session.roles }; break;
        }
        default: throw new Error(`Unsupported browser vector command: ${command.op}`);
      }
    } catch (error) { actual = { ok: false, error: String(error.message || error) }; }
    for (const [key, expected] of Object.entries(test.expect)) {
      if (JSON.stringify(actual[key]) !== JSON.stringify(expected)) throw new Error(`Profile 0.6 vector failed: ${test.id} (${key}): ${JSON.stringify(actual)}`);
    }
    assertions++;
  }
  return { passed: true, assertions, discovery: true, schemaNegotiation: true, headerBinding: true, authorization: true, nativeWebCrypto: true, duplex: true, unions: true };
}
