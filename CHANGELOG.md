# Changelog

All notable changes to this package are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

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
