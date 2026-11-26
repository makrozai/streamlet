/**
 * Loads the product-owned Kick app credentials from the local config file
 * (T13b). `config/kick-app.local.json` is gitignored and read at runtime —
 * its values never appear in code, tests, logs, or error messages. All
 * errors are typed with human messages safe for the UI: they name fields and
 * paths, never values.
 *
 * Env overrides (highest precedence per field): `KICK_CLIENT_ID`,
 * `KICK_CLIENT_SECRET`, `KICK_REDIRECT_URI`.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Default config location: `config/kick-app.local.json` at the repo root. */
const DEFAULT_CONFIG_PATH = "../../../config/kick-app.local.json";

export interface KickAppCredentials {
  clientId: string;
  clientSecret: string;
  /** Optional redirect override; defaults to the registered URI at use sites. */
  redirectUri?: string;
}

export type CredentialsErrorCode =
  | "missing_file"
  | "invalid_json"
  | "invalid_shape"
  | "missing_field"
  | "invalid_field";

/** Typed failure with a human message safe for the UI (never secret-bearing). */
export class CredentialsError extends Error {
  readonly code: CredentialsErrorCode;

  constructor(code: CredentialsErrorCode, message: string) {
    super(message);
    this.name = "CredentialsError";
    this.code = code;
  }
}

export interface LoadCredentialsOptions {
  /** Config file path (default `config/kick-app.local.json` at the repo root). */
  filePath?: string;
  /** Env source (default `process.env`). */
  env?: NodeJS.ProcessEnv;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Non-empty trimmed string, or undefined for absent/blank values. */
function asString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function loadKickCredentials(options: LoadCredentialsOptions = {}): KickAppCredentials {
  const filePath = options.filePath ?? fileURLToPath(new URL(DEFAULT_CONFIG_PATH, import.meta.url));
  const env = options.env ?? process.env;

  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    // The path is safe to show; file content is never echoed.
    throw new CredentialsError(
      "missing_file",
      `Kick app credentials not found at "${filePath}". ` +
        'Add the file with "clientId" and "clientSecret", or set KICK_CLIENT_ID and KICK_CLIENT_SECRET.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CredentialsError(
      "invalid_json",
      `Kick app credentials at "${filePath}" are not valid JSON. Fix the file (its values are never shown).`,
    );
  }
  if (!isRecord(parsed)) {
    throw new CredentialsError(
      "invalid_shape",
      `Kick app credentials at "${filePath}" must be a JSON object with "clientId" and "clientSecret" strings.`,
    );
  }

  const file: Record<string, string | undefined> = {};
  for (const field of ["clientId", "clientSecret", "redirectUri"] as const) {
    const value = parsed[field];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      throw new CredentialsError(
        "invalid_shape",
        `Kick app credentials at "${filePath}": "${field}" must be a string.`,
      );
    }
    file[field] = value.trim();
  }

  // Env overrides win per field (highest precedence).
  const clientId = asString(env["KICK_CLIENT_ID"]) ?? file.clientId;
  const clientSecret = asString(env["KICK_CLIENT_SECRET"]) ?? file.clientSecret;
  const redirectUri = asString(env["KICK_REDIRECT_URI"]) ?? file.redirectUri;

  const missing: string[] = [];
  if (clientId === undefined || clientId === "") missing.push("clientId (KICK_CLIENT_ID)");
  if (clientSecret === undefined || clientSecret === "") missing.push("clientSecret (KICK_CLIENT_SECRET)");
  if (missing.length > 0) {
    throw new CredentialsError(
      "missing_field",
      `Kick app credentials are incomplete: ${missing.join(", ")} missing. ` +
        `Set them in "${filePath}" or via the env vars.`,
    );
  }

  if (redirectUri !== undefined) {
    let validUrl = false;
    try {
      const parsedUrl = new URL(redirectUri);
      validUrl = parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:";
    } catch {
      validUrl = false;
    }
    if (!validUrl) {
      throw new CredentialsError(
        "invalid_field",
        'Kick app credentials: "redirectUri" must be an http(s) URL.',
      );
    }
  }

  const credentials: KickAppCredentials = { clientId: clientId!, clientSecret: clientSecret! };
  if (redirectUri !== undefined && redirectUri !== "") credentials.redirectUri = redirectUri;
  return credentials;
}
