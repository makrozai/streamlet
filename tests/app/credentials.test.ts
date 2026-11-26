import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CredentialsError,
  loadKickCredentials,
} from "../../src/app/credentials.js";

const SECRET = "SECRET-FILE-FFFF-never-echoed";
const ENV_SECRET = "SECRET-ENV-EEEE-never-echoed";

describe("loadKickCredentials", () => {
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "swc-creds-"));
    filePath = join(dir, "kick-app.local.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function write(content: string): void {
    writeFileSync(filePath, content, "utf8");
  }

  function load(env: NodeJS.ProcessEnv = {}): ReturnType<typeof loadKickCredentials> {
    return loadKickCredentials({ filePath, env });
  }

  it("loads clientId, clientSecret and the optional redirectUri from the file", () => {
    write(
      JSON.stringify({
        clientId: "client-id-1",
        clientSecret: SECRET,
        redirectUri: "http://localhost:8710/oauth/callback",
      }),
    );
    expect(load()).toEqual({
      clientId: "client-id-1",
      clientSecret: SECRET,
      redirectUri: "http://localhost:8710/oauth/callback",
    });
  });

  it("lets env vars override file values per field", () => {
    write(
      JSON.stringify({
        clientId: "file-id",
        clientSecret: SECRET,
        redirectUri: "http://localhost:8710/oauth/callback",
      }),
    );
    expect(
      load({
        KICK_CLIENT_ID: "env-id",
        KICK_CLIENT_SECRET: ENV_SECRET,
      }),
    ).toEqual({
      clientId: "env-id",
      clientSecret: ENV_SECRET,
      redirectUri: "http://localhost:8710/oauth/callback",
    });
  });

  it("raises a typed error with a human message when the file is missing", () => {
    const failure = (() => {
      try {
        load();
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const error = failure as CredentialsError;
    expect(error.code).toBe("missing_file");
    expect(error.message).toContain("kick-app.local.json");
    expect(error.message).toContain("KICK_CLIENT_ID");
  });

  it("raises a typed error on invalid JSON without echoing its content", () => {
    write(`"${SECRET}" is not valid json {{{`);
    const failure = (() => {
      try {
        load();
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const error = failure as CredentialsError;
    expect(error.code).toBe("invalid_json");
    expect(error.message).not.toContain(SECRET);
  });

  it("raises a typed error on a malformed shape without echoing secret values", () => {
    write(JSON.stringify({ clientId: 5, clientSecret: SECRET }));
    const failure = (() => {
      try {
        load();
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const error = failure as CredentialsError;
    expect(error.code).toBe("invalid_shape");
    expect(error.message).not.toContain(SECRET);
  });

  it("names the missing field without ever showing values", () => {
    write(JSON.stringify({ clientId: "client-id-1" }));
    const failure = (() => {
      try {
        load();
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const error = failure as CredentialsError;
    expect(error.code).toBe("missing_field");
    expect(error.message).toContain("clientSecret");
    expect(error.message).not.toContain("client-id-1");
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(ENV_SECRET);
  });

  it("rejects a non-http(s) redirectUri with a typed error", () => {
    write(
      JSON.stringify({
        clientId: "client-id-1",
        clientSecret: SECRET,
        redirectUri: "file:///etc/passwd",
      }),
    );
    const failure = (() => {
      try {
        load();
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const error = failure as CredentialsError;
    expect(error.code).toBe("invalid_field");
    expect(error.message).toContain("redirectUri");
    expect(error.message).not.toContain(SECRET);
  });

  it("never leaks the env secret into error text either", () => {
    const failure = (() => {
      try {
        load({ KICK_CLIENT_SECRET: ENV_SECRET }); // file missing; clientId missing too
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();
    expect(failure).toBeInstanceOf(CredentialsError);
    const dump = `${(failure as Error).message}${String(failure)}${JSON.stringify(failure)}`;
    expect(dump).not.toContain(ENV_SECRET);
    expect(dump).not.toContain(SECRET);
  });
});
