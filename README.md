# proxy-sso

A few self-hosted apps each needed the same thing: when they sit behind Cloudflare Access or Pomerium, sign the user in from the proxy's login instead of asking again. The code kept getting copied between them, so it lives here now and a fix only happens once.

It covers three pieces; each app keeps its own routes, sessions, migration, and UI.

- **Verification** - checks the proxy's identity JWT. Plain identity headers are never trusted.
- **Account rules** - match an identity to an account, and link one on password login when the emails differ.
- **Browser recovery** - notice the proxy redirecting an API call to its login page, and reload past the service worker.

## Install

```sh
bun add github:Metronomed/proxy-sso#<tag>
```

Use the latest tag from [Releases](https://github.com/Metronomed/proxy-sso/releases); only the latest gets fixes. Commit the lockfile so installs stay on the commit it records.

## Server

Build a config with a preset from your app's own env vars. `undefined` turns SSO off.

```ts
import { cloudflareAccess } from "@metronomed/proxy-sso/server";

const team = process.env.CF_ACCESS_TEAM;
export const proxyConfig = team
  ? cloudflareAccess({ team, audience: process.env.CF_ACCESS_AUD ?? "" })
  : undefined;
```

Presets throw on a missing or malformed value, so a half-set env fails at startup.

| Preset                                 | Fills in                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------- |
| `cloudflareAccess({ team, audience })` | header, `https://<team>.cloudflareaccess.com` issuer and keys, logout URL |
| `pomerium({ host })`                   | header, the route's bare host as issuer and audience, keys, sign-out URL  |

Spread a preset to override a field, e.g. `{ ...pomerium({ host }), issuer: "https://app.example.com/" }` for Pomerium's `uri` issuer format. Other proxies that forward an asymmetrically signed JWT take a literal config:

```ts
import type { IProxyAuthConfig } from "@metronomed/proxy-sso/server";

const otherProxyConfig: IProxyAuthConfig = {
  header: "x-example-jwt-assertion",
  issuer: "https://auth.example.com",
  audience: "my-app",
  jwksUrl: "https://auth.example.com/.well-known/jwks.json",
  logoutUrl: null,
};
```

`jwksUrl` must be `https`; plain `http` is accepted for `localhost` only. Anything else is refused like a missing value.

Add a unique, nullable `proxy_sub` column to the users table and implement the store. This example uses Drizzle with a synchronous SQLite driver; with an async one, `await` each query.

```ts
import type { IProxyAccount, IProxyAccountStore } from "@metronomed/proxy-sso/server";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "./db.js";
import { users } from "./schema.js";

type UserRow = typeof users.$inferSelect;
type UserAccount = UserRow & IProxyAccount;

const toAccount = (row: UserRow | undefined): UserAccount | undefined =>
  row && { ...row, isDeactivated: row.deletedAt !== null };

export const proxyAccounts: IProxyAccountStore<UserAccount> = {
  findBySub: (sub) => toAccount(db.select().from(users).where(eq(users.proxySub, sub)).get()),
  findByEmail: (email) => toAccount(db.select().from(users).where(eq(users.email, email)).get()),
  linkSubIfUnlinked: (id, sub) =>
    db
      .update(users)
      .set({ proxySub: sub })
      .where(and(eq(users.id, id), isNull(users.proxySub)))
      .returning({ id: users.id })
      .get() !== undefined,
  unlinkSub: (id) =>
    db
      .update(users)
      .set({ proxySub: null })
      .where(and(eq(users.id, id), isNotNull(users.proxySub)))
      .returning({ id: users.id })
      .get() !== undefined,
};
```

The store must:

- include deactivated accounts in lookups;
- store emails lowercased and unique across all accounts. An account's email claims the proxy identity with that email, so don't let users set one they haven't proven is theirs;
- keep `proxy_sub` unique. Two concurrent links of one identity hit that constraint, so `linkProxyAccount` can reject;
- link active accounts only. `linkProxyAccount` doesn't load the account, so refuse a deactivated account's login before calling it, or add the check to `linkSubIfUnlinked`'s `where`.

Then wire up the auth routes:

| Route                    | What to do                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| "Who am I" (on app load) | Without a session, `verifyProxyIdentity` then `findProxyAccount`; on a match, start a session. Skip during first-run setup. |
| Password login           | After the password checks out, `verifyProxyIdentity` then `linkProxyAccount`.                                               |
| Logout                   | Don't require a session. Respond with `{ redirectTo: getProxyLogoutUrl(proxyConfig) }`.                                     |
| Deactivate user          | Also call `unlinkProxyAccount`.                                                                                             |
| Unlink (optional, admin) | `unlinkProxyAccount`; the next password login links again.                                                                  |
| Startup                  | `logProxyAuthStatus(proxyConfig, console)`.                                                                                 |

`getSessionUser` and `startSession` below stand in for the app's session code. `toPublicUser` stands in for picking the fields the browser may see: `account` is the whole users row, password hash included.

Express:

```ts
app.get("/auth/me", async (req, res) => {
  const user = await getSessionUser(req);
  if (user) return res.json({ user });

  const identity = await verifyProxyIdentity(proxyConfig, (name) => req.get(name));
  const account = identity && (await findProxyAccount(proxyAccounts, identity));
  if (!account) return res.status(401).json({ error: "Not signed in" });

  startSession(res, account.id);
  return res.json({ user: toPublicUser(account) });
});
```

Hono:

```ts
app.get("/auth/me", async (c) => {
  const user = await getSessionUser(c);
  if (user) return c.json({ user });

  const identity = await verifyProxyIdentity(proxyConfig, (name) => c.req.header(name));
  const account = identity && (await findProxyAccount(proxyAccounts, identity));
  if (!account) return c.json({ error: "Not signed in" }, 401);

  startSession(c, account.id);
  return c.json({ user: toPublicUser(account) });
});
```

Password login, once the password checks out and the account is known to be active. A link that fails must not fail the login:

```ts
const identity = await verifyProxyIdentity(proxyConfig, (name) => c.req.header(name));
if (identity) {
  try {
    await linkProxyAccount(proxyAccounts, account.id, identity);
  } catch (err) {
    console.warn("Couldn't link the proxy identity", err);
  }
}
```

## How it decides who you are

- **The proxy policy is the gate.** Anyone it lets through who matches an account signs in without a password.
- **The proxy gates sign-in, not the session.** After sign-in the app's own session decides, and it outlives removal from the proxy policy. To cut someone off, deactivate the account and end its sessions.
- **Only the signed JWT counts.** Signature, issuer, audience, and expiry are checked; plain headers are ignored because anything reaching the app directly can set them. Apps sharing one Access application share an audience.
- **Link first, then email.** A linked identity signs in as its account; otherwise the account with the same email, unless it's linked to someone else. Deactivated accounts never match, and nothing creates accounts.
- **Linking needs a password login,** never takes an identity another account has, and never replaces a link.
- **The first link trusts whoever is signed in to the proxy.** If Bob enters his password while Alice is signed in to the proxy, and her email matches no account, Alice gets linked to Bob's account. `unlinkProxyAccount` undoes it, and also resets a link after the proxy changes someone's ID. Each link is logged with the account ID; show the link in the account's settings, or unlink on a password change, so its owner can undo one they didn't mean.
- **A link is only the proxy's user ID.** The issuer isn't stored with it, so clear every account's `proxy_sub` when you change the proxy, its team or host, or the identity provider behind it.

## Web

```ts
import {
  isProxyRedirect,
  PROXY_AWARE_FETCH_INIT,
  recoverFromProxyRedirect,
} from "@metronomed/proxy-sso/web";

const res = await fetch(path, { ...init, ...PROXY_AWARE_FETCH_INIT });
if (isProxyRedirect(res)) {
  return recoverFromProxyRedirect({
    createGiveUpError: () => new ApiError(401, "Sign-in required"),
  });
}
```

Spread `PROXY_AWARE_FETCH_INIT` last so a caller can't switch redirects back to `follow`. `clearServiceWorkerAndReload` is exported for other reloads, such as a new app version, but has no cooldown of its own, so guard those calls against a loop.

Use this only for endpoints that never redirect by themselves: any redirect counts as the proxy asking for a login, and recovery unregisters the service worker and deletes every cache before reloading.

On logout with a `redirectTo`: show the loading screen, clear local and offline state, then `window.location.assign(redirectTo)`.

Keep proxy paths out of the PWA's cached app shell in `vite.config.ts`:

```ts
import { PROXY_NAVIGATE_FALLBACK_DENYLIST } from "@metronomed/proxy-sso/web";

workbox: {
  navigateFallbackDenylist: [/^\/api/, /^\/auth/, ...PROXY_NAVIGATE_FALLBACK_DENYLIST],
},
```

## Proxy setup

- Allow only the people who may sign in: the proxy policy is the gate.
- Matching by email trusts the email the proxy reports. That is safe when the policy lists each person's email and the identity providers only release verified addresses; a group or domain policy over an IdP where users can edit their email lets one user sign in as another.
- Don't bypass or make public the path the app signs in on (e.g. `/auth`); those requests carry no JWT. Bypassing `/api` and `/health` is fine as long as every API route checks the app's own session, since nothing on a bypassed path is checked by the proxy.
- Cloudflare Access: use the AUD tag of the Allow application.
- Pomerium: set `pass_identity_headers: true` on the route.
- The startup log should say `Auth proxy SSO enabled`; `SSO refused` there means the config is incomplete or its `jwksUrl` isn't `https`. `[proxy-sso]` warnings mean a missing header (bypassed path), a rejected JWT (issuer or audience mismatch), or no matching account (link with a password login).

## Development

```sh
bun install
bun run validate   # lint, format check, typecheck, build, test
```

To release, add `## [Unreleased]` changelog entries on `main`, then run the Release workflow:

```sh
gh workflow run release.yml -f bump=minor
```

It validates, commits the version bump to `main`, and tags a commit holding only `dist/`, `package.json`, `LICENSE`, and `README.md` (Bun doesn't build git dependencies). It installs that tag like an app would before pushing it and publishing the GitHub Release.

## License

[MIT](LICENSE)
