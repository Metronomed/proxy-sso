/**
 * @file Tests for JWT verification with real signed tokens
 */

import type { CryptoKey, JWK, JWTVerifyGetKey } from "jose";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

import type { IProxyAuthConfig } from "./config.js";
import { cloudflareAccess, pomerium } from "./presets.js";
import { startFreshLogInterval } from "./test-clock.js";
import { verifyProxyIdentity, type HeaderReader } from "./verify.js";

/** Local keys the mocked remote key set uses. */
let localKeys: JWTVerifyGetKey | null = null;
const createRemoteJWKSetMock = vi.fn();

// oxlint-disable-next-line typescript/no-floating-promises -- hoisted; Bun awaits it before the tests
vi.mock("jose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jose")>();
  return {
    ...actual,
    createRemoteJWKSet: (...args: unknown[]) => {
      createRemoteJWKSetMock(...args);
      return (...keyArgs: Parameters<JWTVerifyGetKey>) => localKeys!(...keyArgs);
    },
  };
});

const HEADER = "cf-access-jwt-assertion";
const ISSUER = "https://team.cloudflareaccess.com";
const AUDIENCE = "aud-tag-123";
const JWKS_URL = `${ISSUER}/cdn-cgi/access/certs`;

/** Config for the test proxy; mixed-case header on purpose. */
const config: IProxyAuthConfig = {
  header: "Cf-Access-Jwt-Assertion",
  issuer: ISSUER,
  audience: AUDIENCE,
  jwksUrl: JWKS_URL,
  logoutUrl: null,
};

/** Fields a test may override when minting a token. */
interface ITokenOptions {
  /** Private key to sign with. */
  key?: CryptoKey;
  /** `iss` claim. */
  issuer?: string;
  /** `aud` claim; Cloudflare Access sends an array. */
  audience?: string | string[];
  /** Extra claims merged into the payload. */
  claims?: Record<string, unknown>;
  /** `sub` claim; null omits it. */
  subject?: string | null;
  /** `exp` claim, as accepted by jose's setExpirationTime; null omits it. */
  expiresAt?: string | number | null;
}

let signingKey: CryptoKey;
let foreignKey: CryptoKey;
/** ES256 key standing in for Pomerium's signing key. */
let pomeriumKey: CryptoKey;
/** Key in the JWKS whose algorithm is outside the allowlist. */
let es512Key: CryptoKey;
/** Public half of the RS256 signing key, as an attacker would fetch it. */
let publicJwk: JWK;

/**
 * Signs a JWT, valid for the test config by default.
 * @param options - claims or key to override
 * @returns the compact serialized JWT
 */
async function mintToken(options: ITokenOptions = {}): Promise<string> {
  const jwt = new SignJWT({ email: "Alice@Example.com", ...options.claims })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(options.issuer ?? ISSUER)
    .setAudience(options.audience ?? AUDIENCE);
  if (options.subject !== null) jwt.setSubject(options.subject ?? "user-sub");
  if (options.expiresAt !== null) jwt.setExpirationTime(options.expiresAt ?? "5m");
  return jwt.setIssuedAt().sign(options.key ?? signingKey);
}

/**
 * Builds a case-insensitive reader that only knows one header.
 * @param token - JWT to return
 * @param header - lowercased header name
 * @returns the header reader
 */
function headersWith(token: string, header = HEADER): HeaderReader {
  return (name) => (name.toLowerCase() === header ? token : undefined);
}

/**
 * Signs a Pomerium-shaped token (ES256, host as audience).
 * @param issuer - `iss` claim
 * @param host - route host, used as `aud`
 * @returns the compact serialized JWT
 */
async function mintPomeriumToken(issuer: string, host: string): Promise<string> {
  return new SignJWT({ email: "alice@example.com" })
    .setProtectedHeader({ alg: "ES256", kid: "pomerium-key" })
    .setIssuer(issuer)
    .setAudience(host)
    .setSubject("pomerium-user")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(pomeriumKey);
}

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  signingKey = pair.privateKey;
  foreignKey = (await generateKeyPair("RS256")).privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "test-key", alg: "RS256" };
  const pomeriumPair = await generateKeyPair("ES256");
  pomeriumKey = pomeriumPair.privateKey;
  const pomeriumJwk: JWK = {
    ...(await exportJWK(pomeriumPair.publicKey)),
    kid: "pomerium-key",
    alg: "ES256",
  };
  const es512Pair = await generateKeyPair("ES512");
  es512Key = es512Pair.privateKey;
  const es512Jwk: JWK = {
    ...(await exportJWK(es512Pair.publicKey)),
    kid: "es512-key",
    alg: "ES512",
  };
  localKeys = createLocalJWKSet({ keys: [publicJwk, pomeriumJwk, es512Jwk] });
});

beforeEach(() => {
  startFreshLogInterval();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("verifyProxyIdentity", () => {
  it("returns the subject and lowercased email for a valid token", async () => {
    expect(await verifyProxyIdentity(config, headersWith(await mintToken()))).toEqual({
      sub: "user-sub",
      email: "alice@example.com",
    });
    expect(createRemoteJWKSetMock).toHaveBeenCalledWith(new URL(JWKS_URL));
  });

  it("rejects a token for a different audience", async () => {
    const token = await mintToken({ audience: "another-app" });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a token from a different issuer", async () => {
    const token = await mintToken({ issuer: "https://evil.cloudflareaccess.com" });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects an expired token", async () => {
    const token = await mintToken({ expiresAt: Math.floor(Date.now() / 1000) - 600 });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a token without an expiry", async () => {
    const token = await mintToken({ expiresAt: null });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a token signed by a key outside the JWKS", async () => {
    const token = await mintToken({ key: foreignKey });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects an unsigned token", async () => {
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const header = encode({ alg: "none", kid: "test-key" });
    const payload = encode({ sub: "user-sub", iss: ISSUER, aud: AUDIENCE });
    expect(await verifyProxyIdentity(config, headersWith(`${header}.${payload}.`))).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("alg"));
  });

  it("rejects a valid token whose algorithm is outside the allowlist", async () => {
    const token = await new SignJWT({ email: "alice@example.com" })
      .setProtectedHeader({ alg: "ES512", kid: "es512-key" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("user-sub")
      .setExpirationTime("5m")
      .sign(es512Key);
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("not allowed"));
  });

  it("rejects a token HMAC-signed with the public key", async () => {
    const secret = new TextEncoder().encode(JSON.stringify(publicJwk));
    const token = await new SignJWT({ email: "alice@example.com" })
      .setProtectedHeader({ alg: "HS256", kid: "test-key" })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject("user-sub")
      .setExpirationTime("5m")
      .sign(secret);
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("allows a few seconds of clock skew on nbf and exp", async () => {
    const now = Math.floor(Date.now() / 1000);
    const early = await mintToken({ claims: { nbf: now + 10 } });
    expect((await verifyProxyIdentity(config, headersWith(early)))?.sub).toBe("user-sub");
    const late = await mintToken({ expiresAt: now - 10 });
    expect((await verifyProxyIdentity(config, headersWith(late)))?.sub).toBe("user-sub");
  });

  it("rejects a token that expired more than the clock skew ago", async () => {
    const token = await mintToken({ expiresAt: Math.floor(Date.now() / 1000) - 90 });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it.each([
    `${ISSUER}/`,
    `${ISSUER}.evil.example`,
    "https://TEAM.cloudflareaccess.com",
    "team.cloudflareaccess.com",
  ])("rejects the near-miss issuer %s", async (issuer) => {
    const token = await mintToken({ issuer });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a subject that is not a string", async () => {
    const token = await mintToken({ subject: null, claims: { sub: 42 } });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a token that is not valid yet", async () => {
    const token = await mintToken({ claims: { nbf: Math.floor(Date.now() / 1000) + 600 } });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("accepts an audience array that includes the configured audience", async () => {
    const token = await mintToken({ audience: [AUDIENCE] });
    expect((await verifyProxyIdentity(config, headersWith(token)))?.sub).toBe("user-sub");
  });

  it("rejects an audience array without the configured audience", async () => {
    const token = await mintToken({ audience: ["another-app", "third-app"] });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects the empty subject of a Cloudflare service token", async () => {
    const token = await mintToken({ subject: "" });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("rejects a header value that is not a JWT, without logging it", async () => {
    const junk = "alice@example.com, not-a-token";
    expect(await verifyProxyIdentity(config, headersWith(junk))).toBeUndefined();
    const logged = vi.mocked(console.error).mock.calls.flat().join("\n");
    expect(logged).not.toContain(junk);
  });

  it("returns undefined when the signing keys can't be fetched", async () => {
    const workingKeys = localKeys;
    localKeys = () => Promise.reject(new Error("fetch failed"));
    try {
      expect(await verifyProxyIdentity(config, headersWith(await mintToken()))).toBeUndefined();
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("fetch failed"));
    } finally {
      localKeys = workingKeys;
    }
  });

  it("returns the subject without an email when the claim is missing", async () => {
    const token = await mintToken({ claims: { email: undefined } });
    expect(await verifyProxyIdentity(config, headersWith(token))).toEqual({
      sub: "user-sub",
      email: undefined,
    });
  });

  it("trims the email before lowercasing it", async () => {
    const token = await mintToken({ claims: { email: "  Alice@Example.com " } });
    expect((await verifyProxyIdentity(config, headersWith(token)))?.email).toBe(
      "alice@example.com",
    );
  });

  it("treats a whitespace-only email as missing", async () => {
    const token = await mintToken({ claims: { email: "   " } });
    expect(await verifyProxyIdentity(config, headersWith(token))).toEqual({
      sub: "user-sub",
      email: undefined,
    });
  });

  it("lowercases non-ASCII letters that stay non-ASCII", async () => {
    const token = await mintToken({ claims: { email: "\u00C9lodie@Example.com" } });
    expect((await verifyProxyIdentity(config, headersWith(token)))?.email).toBe(
      "\u00E9lodie@example.com",
    );
  });

  it.each([
    ["the Kelvin sign", "mi\u212Ae@example.com"],
    ["a dotted capital I", "al\u0130ce@example.com"],
  ])("drops an email where %s would lowercase into ASCII", async (_name, email) => {
    const token = await mintToken({ claims: { email } });
    expect(await verifyProxyIdentity(config, headersWith(token))).toEqual({
      sub: "user-sub",
      email: undefined,
    });
  });

  it("drops a non-string email claim", async () => {
    const token = await mintToken({ claims: { email: ["alice@example.com"] } });
    expect((await verifyProxyIdentity(config, headersWith(token)))?.email).toBeUndefined();
  });

  it("rejects a token without a subject", async () => {
    const token = await mintToken({ subject: null });
    expect(await verifyProxyIdentity(config, headersWith(token))).toBeUndefined();
  });

  it("returns undefined and warns once when the header is missing", async () => {
    const warnSpy = vi.mocked(console.warn);
    expect(await verifyProxyIdentity(config, () => undefined)).toBeUndefined();
    expect(await verifyProxyIdentity(config, () => null)).toBeUndefined();
    expect(warnSpy).toHaveBeenCalledOnce();
  });

  it("reads only the configured header, never a plain identity header", async () => {
    const plainHeaders = new Set([
      "x-forwarded-email",
      "x-forwarded-user",
      "remote-user",
      "cf-access-authenticated-user-email",
      "x-auth-request-email",
      "x-pomerium-claim-email",
    ]);
    const readHeader = vi.fn((name: string) =>
      plainHeaders.has(name.toLowerCase()) ? "alice@example.com" : undefined,
    );
    expect(await verifyProxyIdentity(config, readHeader)).toBeUndefined();
    expect(readHeader.mock.calls).toEqual([[config.header]]);
  });

  it("refuses every token when a config value is missing at runtime", async () => {
    const env: Record<string, string | undefined> = {};
    const incomplete: IProxyAuthConfig = { ...config, audience: env.UNSET_AUDIENCE! };
    expect(await verifyProxyIdentity(incomplete, headersWith(await mintToken()))).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("SSO refused"));
  });

  it.each(["header", "issuer", "audience", "jwksUrl"] as const)(
    "refuses every token when %s is undefined or empty",
    async (field) => {
      for (const value of [undefined, ""]) {
        const incomplete: IProxyAuthConfig = { ...config, [field]: value as never };
        const readHeader = vi.fn(headersWith(await mintToken()));
        expect(await verifyProxyIdentity(incomplete, readHeader)).toBeUndefined();
        expect(readHeader).not.toHaveBeenCalled();
      }
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("is missing"));
    },
  );

  it.each(["http://proxy.internal/certs", "http://10.0.0.5/certs", "ftp://team.example/certs"])(
    "refuses signing keys from %s",
    async (jwksUrl) => {
      const readHeader = vi.fn(headersWith(await mintToken()));
      expect(await verifyProxyIdentity({ ...config, jwksUrl }, readHeader)).toBeUndefined();
      expect(readHeader).not.toHaveBeenCalled();
      expect(createRemoteJWKSetMock).not.toHaveBeenCalledWith(new URL(jwksUrl));
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("not an https URL"));
    },
  );

  it.each(["http://127.0.0.1:8080/certs", "http://localhost/certs", "http://[::1]:8080/certs"])(
    "accepts signing keys over plain http from %s",
    async (jwksUrl) => {
      const identity = await verifyProxyIdentity(
        { ...config, jwksUrl },
        headersWith(await mintToken()),
      );
      expect(identity?.sub).toBe("user-sub");
    },
  );

  it("refuses a jwksUrl that is not a URL without throwing", async () => {
    const broken = { ...config, jwksUrl: "not a url" };
    expect(await verifyProxyIdentity(broken, headersWith(await mintToken()))).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("SSO refused"));
  });

  it("logs a flood of rejected tokens once, then counts the rest", async () => {
    const junk = headersWith("not-a-token");
    await verifyProxyIdentity(config, junk);
    await verifyProxyIdentity(config, junk);
    await verifyProxyIdentity(config, junk);
    expect(console.error).toHaveBeenCalledOnce();
    startFreshLogInterval();
    await verifyProxyIdentity(config, junk);
    expect(console.error).toHaveBeenLastCalledWith(
      expect.stringContaining("2 similar lines dropped"),
    );
  });

  it("logs an unusable config once however many requests arrive", async () => {
    const broken = { ...config, issuer: "" };
    await verifyProxyIdentity(broken, () => undefined);
    await verifyProxyIdentity(broken, () => undefined);
    expect(console.error).toHaveBeenCalledOnce();
  });

  it("ignores the header entirely when SSO is off", async () => {
    const readHeader = vi.fn(headersWith(await mintToken()));
    expect(await verifyProxyIdentity(undefined, readHeader)).toBeUndefined();
    expect(readHeader).not.toHaveBeenCalled();
  });
});

describe("presets with proxy-shaped tokens", () => {
  it("verifies a Cloudflare Access token through cloudflareAccess()", async () => {
    const preset = cloudflareAccess({ team: "team", audience: AUDIENCE });
    expect((await verifyProxyIdentity(preset, headersWith(await mintToken())))?.sub).toBe(
      "user-sub",
    );
  });

  it("verifies a Pomerium token whose issuer is the bare route host", async () => {
    const preset = pomerium({ host: "app.example.com" });
    const token = await mintPomeriumToken("app.example.com", "app.example.com");
    expect(await verifyProxyIdentity(preset, headersWith(token, preset.header))).toEqual({
      sub: "pomerium-user",
      email: "alice@example.com",
    });
  });

  it("rejects a Pomerium token for another route", async () => {
    const preset = pomerium({ host: "app.example.com" });
    const token = await mintPomeriumToken("other.example.com", "other.example.com");
    expect(await verifyProxyIdentity(preset, headersWith(token, preset.header))).toBeUndefined();
  });

  it("needs an issuer override when Pomerium uses the uri issuer format", async () => {
    const preset = pomerium({ host: "app.example.com" });
    const token = await mintPomeriumToken("https://app.example.com/", "app.example.com");
    const read = headersWith(token, preset.header);
    expect(await verifyProxyIdentity(preset, read)).toBeUndefined();
    const overridden = { ...preset, issuer: "https://app.example.com/" };
    expect((await verifyProxyIdentity(overridden, read))?.sub).toBe("pomerium-user");
  });
});
