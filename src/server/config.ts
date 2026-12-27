/**
 * @file SSO config shape, logout URL, and startup logging
 */

/** What to verify proxy JWTs against. Undefined means SSO is off. */
export interface IProxyAuthConfig {
  /** Header carrying the JWT. */
  header: string;
  /** Expected `iss` claim. */
  issuer: string;
  /** Expected `aud` claim. */
  audience: string;
  /** URL of the proxy's signing keys. */
  jwksUrl: string;
  /** Where logout sends the browser to end the proxy session, or null. */
  logoutUrl: string | null;
}

/** Minimal logger; `console` fits. */
export interface IProxyAuthLogger {
  /** Logs an informational message. */
  info: (message: string) => void;
  /** Logs a warning. */
  warn: (message: string) => void;
}

/** Hosts that may serve signing keys over plain http, for a sidecar or tests. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether signing keys at a URL can be trusted in transit: https, or http on this machine.
 * @param jwksUrl - URL of the signing keys
 * @returns false for an invalid URL or plain http to another host
 */
function isTrustedKeyUrl(jwksUrl: string): boolean {
  if (!URL.canParse(jwksUrl)) return false;
  const url = new URL(jwksUrl);
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Finds what stops a config from being used; jose would skip an undefined issuer or audience check.
 * @param config - SSO config to check
 * @returns the problem as a clause for a log line, or undefined when the config is usable
 */
export function findProxyAuthConfigProblem(config: IProxyAuthConfig): string | undefined {
  const required = [config.header, config.issuer, config.audience, config.jwksUrl];
  if (!required.every((value) => typeof value === "string" && value !== "")) {
    return "is missing header, issuer, audience, or jwksUrl";
  }
  if (!isTrustedKeyUrl(config.jwksUrl)) {
    return "has a jwksUrl that is not an https URL (http works for localhost only)";
  }
  return undefined;
}

/**
 * Gets the proxy logout URL.
 * @param config - SSO config, or undefined when SSO is off
 * @returns the logout URL, or null when SSO is off or no URL is set
 */
export function getProxyLogoutUrl(config: IProxyAuthConfig | undefined): string | null {
  return config?.logoutUrl ?? null;
}

/**
 * Logs at startup whether SSO is on, and warns about an unusable config or a missing logout URL.
 * @param config - SSO config, or undefined when SSO is off
 * @param logger - where to write the messages
 */
export function logProxyAuthStatus(
  config: IProxyAuthConfig | undefined,
  logger: IProxyAuthLogger,
): void {
  if (!config) return;
  const problem = findProxyAuthConfigProblem(config);
  if (problem) {
    logger.warn(`Auth proxy SSO config ${problem} - SSO refused`);
    return;
  }
  logger.info("Auth proxy SSO enabled");
  if (!config.logoutUrl) {
    logger.warn("No proxy logout URL is set - signing out lasts only until the next page load");
  }
}
