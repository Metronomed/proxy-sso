# Changelog

All notable changes to this package are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0] - 2026-12-27

### Added

- `linkProxyAccount` logs each link it writes with the account ID, so a link made on a shared device leaves a trace. The subject and email are not logged.

### Changed

- A `jwksUrl` must be `https`. Plain `http` is still accepted for `localhost`, `127.0.0.1`, and `[::1]`; any other URL is refused like an incomplete config. The presets always build `https` URLs, so this only affects hand-written or overridden configs.

### Fixed

- The README "who am I" examples no longer send the whole users row, password hash included, to the browser.
- The README password-login example catches a failed link, so a database error while linking no longer fails a login whose password was correct.
- The README says that app sessions outlive removal from the proxy policy, that a bypassed `/api` relies on the app's own session checks, and that only active accounts may be linked.
- The README install command no longer pins the first release, and "Proxy setup" says when matching by email is safe.
- `logProxyAuthStatus` warns that SSO is refused, instead of logging "Auth proxy SSO enabled", for a config that verification would reject on every request.
- `cloudflareAccess()` and `pomerium()` now throw on an `undefined`, `null`, or other non-string option. An unset env var used to build a config for a team or host named "undefined".

## [1.0.3] - 2026-12-22

### Changed

- `dist/` holds one bundled file each for `./server` and `./web`, built by Bun, instead of one per source file. Exports and types are unchanged.

## [1.0.2] - 2026-12-19

### Changed

- `jose` is now at least 6.3.1.

## [1.0.1] - 2026-11-24

### Changed

- Release tags hold only `dist/`, `package.json`, `LICENSE`, and `README.md`, so apps no longer install the sources and tests.

## [1.0.0] - 2026-11-24

### Added

- Proxy JWT verification that checks signature, issuer, audience, and expiry, and refuses an incomplete config.
- `cloudflareAccess()` and `pomerium()` config presets.
- Account matching, linking on password login, and unlinking.
- Web helpers to detect a proxy login redirect, reload past the service worker, and keep proxy paths out of the PWA fallback.
