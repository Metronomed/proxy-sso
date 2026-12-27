/**
 * @file Config presets for known auth proxies
 */

import type { IProxyAuthConfig } from "./config.js";

/** Options for {@link cloudflareAccess}. */
export interface ICloudflareAccessOptions {
  /** The `<team>` in `<team>.cloudflareaccess.com`. */
  team: string;
  /** AUD tag of the Access application. */
  audience: string;
}

/** Options for {@link pomerium}. */
export interface IPomeriumOptions {
  /** The route's host, e.g. `app.example.com`. */
  host: string;
}

/** A single DNS label. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

/** A bare hostname of dot-separated DNS labels, optionally with a port. */
const HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d+)?$/i;

/**
 * Whether a preset option is a string matching a pattern.
 * @param value - the option as passed, which an unset env var can make non-string
 * @param pattern - the shape the option must have
 * @returns true for a matching string
 */
function isMatchingString(value: unknown, pattern: RegExp): boolean {
  // RegExp.test alone would coerce undefined to "undefined" and match.
  return typeof value === "string" && pattern.test(value);
}

/**
 * Builds the config for Cloudflare Access.
 * @param options - team name and AUD tag
 * @returns the SSO config
 */
export function cloudflareAccess(options: ICloudflareAccessOptions): IProxyAuthConfig {
  if (!isMatchingString(options.team, DNS_LABEL)) {
    throw new Error(`cloudflareAccess: team must be the bare team name, got "${options.team}"`);
  }
  if (typeof options.audience !== "string" || options.audience === "") {
    throw new Error("cloudflareAccess: audience is required");
  }

  const teamDomain = `https://${options.team.toLowerCase()}.cloudflareaccess.com`;
  return {
    header: "cf-access-jwt-assertion",
    issuer: teamDomain,
    audience: options.audience,
    jwksUrl: `${teamDomain}/cdn-cgi/access/certs`,
    logoutUrl: "/cdn-cgi/access/logout",
  };
}

/**
 * Builds the config for a Pomerium route using the default `hostOnly` issuer.
 * @param options - the route's host
 * @returns the SSO config
 */
export function pomerium(options: IPomeriumOptions): IProxyAuthConfig {
  if (!isMatchingString(options.host, HOSTNAME)) {
    throw new Error(`pomerium: host must be a bare hostname, got "${options.host}"`);
  }

  const host = options.host.toLowerCase();
  return {
    header: "x-pomerium-jwt-assertion",
    issuer: host,
    audience: host,
    jwksUrl: `https://${host}/.well-known/pomerium/jwks.json`,
    logoutUrl: "/.pomerium/sign_out",
  };
}
