// src/server/accounts.ts
async function findProxyAccount(store, identity) {
  const account = await matchAccount(store, identity);
  if (!account) {
    console.warn("[proxy-sso] Verified proxy identity matches no active account - a password login links it");
  }
  return account;
}
async function matchAccount(store, identity) {
  const linked = await store.findBySub(identity.sub);
  if (linked)
    return linked.isDeactivated ? undefined : linked;
  if (!identity.email)
    return;
  const byEmail = await store.findByEmail(identity.email);
  if (!byEmail || byEmail.isDeactivated || byEmail.proxySub)
    return;
  return byEmail;
}
async function linkProxyAccount(store, accountId, identity) {
  if (await store.findBySub(identity.sub))
    return false;
  if (identity.email) {
    const byEmail = await store.findByEmail(identity.email);
    if (byEmail && byEmail.id !== accountId)
      return false;
  }
  return store.linkSubIfUnlinked(accountId, identity.sub);
}
async function unlinkProxyAccount(store, accountId) {
  return store.unlinkSub(accountId);
}
// src/server/config.ts
function getProxyLogoutUrl(config) {
  return config?.logoutUrl ?? null;
}
function logProxyAuthStatus(config, logger) {
  if (!config)
    return;
  logger.info("Auth proxy SSO enabled");
  if (!config.logoutUrl) {
    logger.warn("No proxy logout URL is set - signing out lasts only until the next page load");
  }
}
// src/server/presets.ts
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const HOSTNAME = /^[a-z0-9.-]+(?::\d+)?$/i;
function cloudflareAccess(options) {
  if (!DNS_LABEL.test(options.team)) {
    throw new Error(`cloudflareAccess: team must be the bare team name, got "${options.team}"`);
  }
  if (!options.audience)
    throw new Error("cloudflareAccess: audience is required");
  const teamDomain = `https://${options.team}.cloudflareaccess.com`;
  return {
    header: "cf-access-jwt-assertion",
    issuer: teamDomain,
    audience: options.audience,
    jwksUrl: `${teamDomain}/cdn-cgi/access/certs`,
    logoutUrl: "/cdn-cgi/access/logout"
  };
}
function pomerium(options) {
  if (!HOSTNAME.test(options.host)) {
    throw new Error(`pomerium: host must be a bare hostname, got "${options.host}"`);
  }
  return {
    header: "x-pomerium-jwt-assertion",
    issuer: options.host,
    audience: options.host,
    jwksUrl: `https://${options.host}/.well-known/pomerium/jwks.json`,
    logoutUrl: "/.pomerium/sign_out"
  };
}
// src/server/verify.ts
import { createRemoteJWKSet, jwtVerify } from "jose";
const ALLOWED_ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384", "EdDSA"];
const keySets = new Map;
var warnedMissingHeader = false;
function warnMissingHeaderOnce(header) {
  if (warnedMissingHeader)
    return;
  warnedMissingHeader = true;
  console.warn(`[proxy-sso] Request had no ${header} header - is this path bypassed by the proxy?`);
}
function isCompleteConfig(config) {
  const required = [config.header, config.issuer, config.audience, config.jwksUrl];
  return required.every((value) => typeof value === "string" && value !== "");
}
function getKeys(jwksUrl) {
  let keys = keySets.get(jwksUrl);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(jwksUrl));
    keySets.set(jwksUrl, keys);
  }
  return keys;
}
async function verifyProxyIdentity(config, readHeader) {
  if (!config)
    return;
  if (!isCompleteConfig(config)) {
    console.error("[proxy-sso] Config is missing header, issuer, audience, or jwksUrl - SSO refused");
    return;
  }
  const token = readHeader(config.header);
  if (!token) {
    warnMissingHeaderOnce(config.header);
    return;
  }
  try {
    const { payload } = await jwtVerify(token, getKeys(config.jwksUrl), {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ALLOWED_ALGORITHMS,
      requiredClaims: ["exp"]
    });
    if (typeof payload.sub !== "string" || !payload.sub)
      return;
    const email = typeof payload.email === "string" && payload.email ? payload.email.toLowerCase().trim() : undefined;
    return { sub: payload.sub, email };
  } catch (err) {
    console.error("[proxy-sso] JWT verification failed:", err instanceof Error ? err.message : err);
    return;
  }
}
export {
  cloudflareAccess,
  findProxyAccount,
  getProxyLogoutUrl,
  linkProxyAccount,
  logProxyAuthStatus,
  pomerium,
  unlinkProxyAccount,
  verifyProxyIdentity
};

//# debugId=3FBF13327290BCBB64756E2164756E21
//# sourceMappingURL=index.js.map
