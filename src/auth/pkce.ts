/**
 * RFC 7636 PKCE helpers (S256) plus OAuth `state`/`nonce` generation.
 *
 * Pure and synchronous; the only dependency is `node:crypto`. Nothing here
 * touches the network, the filesystem, or logging, so verifier material can
 * never leak from this module.
 */
import { createHash, randomBytes } from "node:crypto";

/**
 * Code verifier: 32 random octets, base64url-encoded — 43 chars, exactly the
 * RFC 7636 §4.1 minimum, all inside the unreserved charset `A-Z a-z 0-9 - . _ ~`.
 */
export function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** S256 challenge: BASE64URL(SHA256(ASCII(verifier))). */
export function generateCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** OAuth `state` parameter — 256 bits of entropy, unguessable. */
export function generateState(): string {
  return randomBytes(32).toString("base64url");
}

/** OAuth `nonce` — sent on the authorize URL for replay binding. */
export function generateNonce(): string {
  return randomBytes(32).toString("base64url");
}
