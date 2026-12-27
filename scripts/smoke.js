/**
 * @file Checks the security rules of a built package; the Release workflow runs it on the installed tag
 */

import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * An account row in the in-memory store.
 * @typedef {object} ISmokeAccount
 * @property {number} id - primary key
 * @property {string} email - lowercased account email
 * @property {string | null} proxySub - linked proxy subject, or null
 * @property {boolean} isDeactivated - whether the account is deactivated
 */

/**
 * Imports one of the package's built entry points.
 * @param {string} packageDir - path of the installed package
 * @param {string} entry - path of the entry file inside the package
 * @returns the entry's exports
 */
async function importEntry(packageDir, entry) {
  return import(pathToFileURL(resolve(packageDir, entry)).href);
}

/**
 * Encodes a JWT part.
 * @param {object} part - header or payload
 * @returns the base64url JSON
 */
function encodePart(part) {
  return Buffer.from(JSON.stringify(part)).toString("base64url");
}

/**
 * Builds an in-memory account store.
 * @param {ISmokeAccount[]} accounts - rows to serve
 * @returns a store over those rows
 */
function createStore(accounts) {
  return {
    findBySub: (/** @type {string} */ sub) => accounts.find((account) => account.proxySub === sub),
    findByEmail: (/** @type {string} */ email) =>
      accounts.find((account) => account.email === email),
    linkSubIfUnlinked: (/** @type {number} */ id, /** @type {string} */ sub) => {
      const account = accounts.find((row) => row.id === id);
      if (!account || account.proxySub !== null) return false;
      account.proxySub = sub;
      return true;
    },
    unlinkSub: () => false,
  };
}

const [, , packageDir] = process.argv;
if (!packageDir) throw new Error("Usage: node smoke.js <path to the installed package>");
const server = await importEntry(packageDir, "dist/server/index.js");
const web = await importEntry(packageDir, "dist/web/index.js");

// The package logs each refusal; that noise would bury a failed assertion.
console.error = () => {};
console.warn = () => {};
console.info = () => {};

const config = server.cloudflareAccess({ team: "team", audience: "aud-tag" });
assert.equal(config.issuer, "https://team.cloudflareaccess.com");
assert.equal(config.jwksUrl, "https://team.cloudflareaccess.com/cdn-cgi/access/certs");
assert.throws(() => server.cloudflareAccess({ team: undefined, audience: "aud-tag" }));
assert.throws(() => server.pomerium({ host: undefined }));

const token = "a-token";
/** @type {string[]} */
const headerNamesRead = [];
const readToken = (/** @type {string} */ name) => {
  headerNamesRead.push(name);
  return token;
};
assert.equal(await server.verifyProxyIdentity(undefined, readToken), undefined);
assert.equal(await server.verifyProxyIdentity({ ...config, issuer: "" }, readToken), undefined);
assert.equal(
  await server.verifyProxyIdentity(
    { ...config, jwksUrl: "http://proxy.internal/certs" },
    readToken,
  ),
  undefined,
);
assert.deepEqual(headerNamesRead, [], "an unusable config must not read the request");

assert.equal(await server.verifyProxyIdentity(config, () => undefined), undefined);
assert.equal(await server.verifyProxyIdentity(config, readToken), undefined);
assert.deepEqual(headerNamesRead, [config.header], "only the configured header may be read");

const claims = { sub: "sub-mallory", iss: config.issuer, aud: config.audience, exp: 4_102_444_800 };
const unsigned = `${encodePart({ alg: "none" })}.${encodePart(claims)}.`;
assert.equal(await server.verifyProxyIdentity(config, () => unsigned), undefined);

const alice = { id: 1, email: "alice@example.com", proxySub: "sub-alice", isDeactivated: false };
const bob = { id: 2, email: "bob@example.com", proxySub: null, isDeactivated: false };
const former = { id: 3, email: "former@example.com", proxySub: null, isDeactivated: true };
const store = createStore([alice, bob, former]);

const mallory = { sub: "sub-mallory", email: "alice@example.com" };
assert.equal(await server.findProxyAccount(store, mallory), undefined, "a linked account is taken");
assert.equal(await server.linkProxyAccount(store, bob.id, mallory), false, "email is another's");
assert.equal(
  await server.linkProxyAccount(store, bob.id, { sub: "sub-alice", email: undefined }),
  false,
  "a linked subject must not move",
);
assert.equal(bob.proxySub, null);
assert.equal(
  await server.findProxyAccount(store, { sub: "sub-former", email: "former@example.com" }),
  undefined,
  "a deactivated account must not sign in",
);
assert.equal((await server.findProxyAccount(store, { sub: "sub-alice", email: undefined }))?.id, 1);
assert.equal((await server.findProxyAccount(store, { sub: "s", email: "bob@example.com" }))?.id, 2);

assert.equal(web.isProxyRedirect({ type: "opaqueredirect", redirected: false }), true);
assert.equal(web.isProxyRedirect({ type: "basic", redirected: false }), false);
assert.deepEqual(web.PROXY_AWARE_FETCH_INIT, { redirect: "manual" });
const isDenied = (/** @type {string} */ path) =>
  web.PROXY_NAVIGATE_FALLBACK_DENYLIST.some((/** @type {RegExp} */ re) => re.test(path));
assert.equal(isDenied("/cdn-cgi/access/logout"), true);
assert.equal(isDenied("/.pomerium/sign_out"), true);
assert.equal(isDenied("/recipes"), false);

process.stdout.write("Smoke checks passed\n");
