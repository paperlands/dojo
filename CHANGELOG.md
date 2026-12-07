# Changelog

All notable changes to **PaperLand Dojo** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

<!--
  Contributors: add user-facing entries under [Unreleased] using the standard
  Keep a Changelog categories: Added, Changed, Deprecated, Removed, Fixed, Security.
  Write for teachers, students, and learners — describe what changed for them,
  not internal refactors.

  Helpers:
    node scripts/release/changelog.mjs draft                  # summarize commits since last tag
    node scripts/release/changelog.mjs check                  # validate format & version lockstep
    node scripts/release/changelog.mjs stamp X.Y.Z --sync-versions  # prepare a release
-->

## [Unreleased]

### Added

- Declarative laws, deductive relations, and live constraint solving in PaperLang, including `let` / `as` declarations, trajectory validation, observer-driven followers, and settlement-gated reveal timing (#36, #37).
- Embeddable `@paperland/paperlang` host runtime package (`assets/js/host.js`) with standalone build and release verification tooling.
- Native desktop shell built with Tauri v2 and ElixirKit featuring system tray controls, single-instance protection, and native file and browser opening across Windows, macOS, and Linux.
- Automated 32-bit Windows WOW64 end-to-end installer smoke testing in CI.

### Changed

- Replaced Burrito self-extracting executables with native per-OS OTP releases bundled inside Tauri installers for faster startup, no repeated extraction on launch, and cleaner Windows firewall rule management and uninstall.
- Upgraded runtime toolchain to Erlang/OTP 29.1.2 and Elixir 1.20.5 (with native 32-bit Windows releases compiled on OTP 28.5.0.8) and updated core dependencies.
- Overhauled Keep journal snapshots, numeric tower edge-case handling (`NaN`, `Infinity`, vector equality), and Partisan local-network clustering reliability.

### Removed

- Removed Burrito packaging pipeline and unused legacy book renderer dependencies.

## [0.5.0] - 2026-09-28

### Added

- Keep journals with hash-chained snapshots, background worker persistence, and session replay support (#35).
- River shell view, literate code fences, weaving engine, peer attention indicators, and runtime diagnostics (#35).

### Changed

- Improved Helios canvas rendering and editor responsiveness (#35).

## [0.4.2] - 2026-06-22

### Added

- Malay (`ms`) localization alongside updated Arabic, English, Spanish, Korean, and Chinese translations (#32).

### Changed

- Improved logical ordering of time across collaborative sessions (#31).

### Fixed

- Patched 32-bit Windows installer builds and pinned OTP 28 for x86 targets (#30).

### Security

- Upgraded Erlang/OTP to 29.0.2 for 64-bit builds.

## [0.4.1] - 2026-06-14

### Fixed

- Bundled missing web favicons in release assets.

## [0.4.0] - 2026-06-14

### Added

- 32-bit Windows installer builds (OTP 28 target alongside OTP 29 for 64-bit Windows).
- PaperLan local-network discovery and classroom collaboration (#26).
- Concurrency and inertial frames engine (#27).

## [0.3.5] - 2026-04-20

### Added

- Local hotspot mode, network diagnostics health reports, and mDNS peer discovery (#22, #24).
- Startup splash wait screen and Windows installer prerequisites.

### Changed

- Reworked notification-based peer pull mechanism and Partisan pubsub connection lifecycle management.

## [0.2.1] - 2025-12-09

### Added

- Initial tagged release of PaperLand Dojo.

[unreleased]: https://github.com/paperlands/dojo/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/paperlands/dojo/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/paperlands/dojo/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/paperlands/dojo/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/paperlands/dojo/compare/v0.3.5...v0.4.0
[0.3.5]: https://github.com/paperlands/dojo/compare/v0.2.1...v0.3.5
[0.2.1]: https://github.com/paperlands/dojo/releases/tag/v0.2.1
