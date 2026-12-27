/**
 * @file Verifies the identity JWT an auth proxy forwards
 */

import { createRemoteJWKSet, jwtVerify } from "jose";

import { findProxyAuthConfigProblem, type IProxyAuthConfig } from "./config.js";
import { createRateLimitedLog } from "./log.js";

/** Skew allowed between the proxy's clock and this host's, for `nbf` and `exp`. */
const CLOCK_TOLERANCE_SECONDS = 30;

/** Characters outside ASCII. */
const NON_ASCII = /\P{ASCII}/gu;

/** Asymmetric algorithms only. */
const ALLOWED_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384", "EdDSA"];

/** Who a verified proxy JWT identifies. */
export interface IProxyIdentity {
  /** The proxy's stable user ID. */
  sub: string;
  /** Lowercased email claim, if any. */
  email: string | undefined;
}

/** Reads a request header by name, e.g. `(name) => req.get(name)`. */
export type HeaderReader = (name: string) => string | null | undefined;

/** Remote key set fetcher returned by jose. */
type ProxyKeySet = ReturnType<typeof createRemoteJWKSet>;

/** Key sets by URL, so each is fetched and cached once. */
const keySets = new Map<string, ProxyKeySet>();

/** Logs an unusable config; every request hits it while the config is broken. */
const logConfigProblem = createRateLimitedLog((line) => {
  console.error(line);
});

/** Logs a rejected token; anyone who can reach the app can send one. */
const logRejectedToken = createRateLimitedLog((line) => {
  console.error(line);
});

/** Whether the missing-header warning was logged. */
let warnedMissingHeader = false;

/**
 * Warns once per process about a missing JWT header, usually a bypassed path.
 * @param header - the expected header
 */
function warnMissingHeaderOnce(header: string): void {
  if (warnedMissingHeader) return;
  warnedMissingHeader = true;
  console.warn(`[proxy-sso] Request had no ${header} header - is this path bypassed by the proxy?`);
}

/**
 * Normalizes an email claim the way stores keep emails: trimmed and lowercased.
 * @param claim - the token's `email` claim, of any type
 * @returns the email, or undefined when it is absent, empty, or lowercases into different ASCII
 */
function normalizeEmailClaim(claim: unknown): string | undefined {
  if (typeof claim !== "string") return undefined;
  const trimmed = claim.trim();
  const lowered = trimmed.toLowerCase();
  const asciiOnlyLowered = trimmed.replaceAll(/[A-Z]/g, (letter) => letter.toLowerCase());
  // Unicode lowercasing turns a few non-ASCII letters into ASCII ones, e.g. the Kelvin sign into "k".
  if (lowered.replaceAll(NON_ASCII, "") !== asciiOnlyLowered.replaceAll(NON_ASCII, "")) {
    return undefined;
  }
  return lowered === "" ? undefined : lowered;
}

/**
 * Gets the cached key set for a URL.
 * @param jwksUrl - URL of the signing keys
 * @returns the key set
 */
function getKeys(jwksUrl: string): ProxyKeySet {
  let keys = keySets.get(jwksUrl);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(jwksUrl));
    keySets.set(jwksUrl, keys);
  }
  return keys;
}

/**
 * Verifies the request's proxy JWT and returns who it identifies.
 * @param config - SSO config, or undefined when SSO is off
 * @param readHeader - reads a header from the request
 * @returns the identity, or undefined when the JWT is missing or invalid
 */
export async function verifyProxyIdentity(
  config: IProxyAuthConfig | undefined,
  readHeader: HeaderReader,
): Promise<IProxyIdentity | undefined> {
  if (!config) return undefined;
  const problem = findProxyAuthConfigProblem(config);
  if (problem) {
    logConfigProblem(`[proxy-sso] Config ${problem} - SSO refused`);
    return undefined;
  }

  const token = readHeader(config.header);
  if (!token) {
    warnMissingHeaderOnce(config.header);
    return undefined;
  }

  try {
    const { payload } = await jwtVerify(token, getKeys(config.jwksUrl), {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ALLOWED_ALGORITHMS,
      requiredClaims: ["exp"],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
    });
    if (typeof payload.sub !== "string" || !payload.sub) return undefined;
    return { sub: payload.sub, email: normalizeEmailClaim(payload.email) };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    logRejectedToken(`[proxy-sso] JWT verification failed: ${reason}`);
    return undefined;
  }
}
