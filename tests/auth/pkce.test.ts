import { describe, expect, it } from "vitest";
import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generateState,
} from "../../src/auth/pkce.js";

/** RFC 7636 appendix B test vector. */
const RFC7636_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC7636_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const UNRESERVED = /^[A-Za-z0-9\-._~]+$/;
const BASE64URL = /^[A-Za-z0-9\-_]+$/;

describe("generateCodeChallenge", () => {
  it("matches the RFC 7636 appendix B S256 test vector", () => {
    expect(generateCodeChallenge(RFC7636_VERIFIER)).toBe(RFC7636_CHALLENGE);
  });

  it("is deterministic for a given verifier", () => {
    expect(generateCodeChallenge(RFC7636_VERIFIER)).toBe(
      generateCodeChallenge(RFC7636_VERIFIER),
    );
  });

  it("emits a 43-char base64url string for a generated verifier", () => {
    const challenge = generateCodeChallenge(generateCodeVerifier());
    expect(challenge).toMatch(BASE64URL);
    expect(challenge).toHaveLength(43);
  });
});

describe("generateCodeVerifier", () => {
  it("stays within the RFC 7636 charset and length bounds", () => {
    for (let i = 0; i < 20; i += 1) {
      const verifier = generateCodeVerifier();
      expect(verifier).toMatch(UNRESERVED);
      expect(verifier.length).toBeGreaterThanOrEqual(43);
      expect(verifier.length).toBeLessThanOrEqual(128);
    }
  });

  it("produces distinct verifiers", () => {
    const seen = new Set(Array.from({ length: 32 }, () => generateCodeVerifier()));
    expect(seen.size).toBe(32);
  });
});

describe("generateState / generateNonce", () => {
  it("produces distinct unguessable state values", () => {
    const states = Array.from({ length: 32 }, () => generateState());
    expect(new Set(states).size).toBe(32);
    for (const state of states) {
      expect(state).toMatch(BASE64URL);
      expect(state.length).toBeGreaterThanOrEqual(32);
    }
  });

  it("produces distinct unguessable nonce values", () => {
    const nonces = Array.from({ length: 32 }, () => generateNonce());
    expect(new Set(nonces).size).toBe(32);
    for (const nonce of nonces) {
      expect(nonce).toMatch(BASE64URL);
      expect(nonce.length).toBeGreaterThanOrEqual(32);
    }
  });

  it("keeps state, nonce and verifier values disjoint", () => {
    const values = new Set([
      generateState(),
      generateState(),
      generateNonce(),
      generateNonce(),
      generateCodeVerifier(),
      generateCodeVerifier(),
    ]);
    expect(values.size).toBe(6);
  });
});
