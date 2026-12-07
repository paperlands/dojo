# Changelog

What changed in **PaperLand Dojo**, told plainly.

We follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), and one house rule:
say what happens when someone opens the page, not the name of the gear that turned it.

<!--
  Contributors: add user-facing entries under [Unreleased] using the standard
  categories: Added, Changed, Deprecated, Removed, Fixed, Security.
  Write short, clear sentences for teachers, students, and curious minds.

  Helpers:
    node scripts/release/changelog.mjs draft                        # summarize commits since last tag
    node scripts/release/changelog.mjs check                        # validate format & version lockstep
    node scripts/release/changelog.mjs stamp X.Y.Z --sync-versions  # stamp a release & sync versions
-->

## [Unreleased]

### Added

- **Laws that hold while you play**: state a geometric rule once (`let` / `as`) and pull any point. The figure obeys; impossible paths are refused before the drawing can lie (#36, #37).
- **PaperLang without the Dojo**: embed a live canvas in any web page with `@paperland/paperlang`, no server required.
- **A proper desktop home**: Dojo now lives as a native app on Windows, macOS, and Linux — one icon in your tray, one running copy at a time, and links that open where you expect.

### Changed

- **No more unpacking on the doorstep**: native installers replace the old self-extracting wrapper. Dojo opens faster, asks less of Windows Firewall, and leaves an empty room when uninstalled.
- **Honest arithmetic at the edges**: `Infinity`, `NaN`, and vector equality now follow clear rules instead of surprising you mid-sketch. Even the impossible deserves good manners.
- **Steadier journals and roaming rooms**: saved Keep snapshots survive reloads cleanly, and local classrooms find each other again when a laptop switches networks.
- **Fresh foundations**: upgraded the runtime to Erlang/OTP 29.1.2 and Elixir 1.20.5, keeping OTP 28.5.0.8 on duty for 32-bit Windows.

### Removed

- Retired the Burrito wrapper and a shelf of unused book-renderer code that had outlived its story.

## [0.5.0] - 2026-09-28

### Added

- **Keep journals**: every turn of an exploration is saved as you work, so you can rewind and watch an idea arrive (#35).
- **River & literate pages**: weave plain writing and live PaperLang blocks down one page, see where classmates are looking, and read clearer errors right where the argument broke (#35).

### Changed

- **Swifter canvas and editor**: Helios draws faster and the editor keeps pace with eager hands (#35).

## [0.4.2] - 2026-06-22

### Added

- **Selamat datang**: Dojo now speaks Malay (`ms`), alongside refreshed Arabic, English, Spanish, Korean, and Chinese translations (#32).

### Changed

- **Time in its proper order**: shared sessions now agree on what happened before what — a small luxury, until you lose it (#31).

### Fixed

- Patched 32-bit Windows builds and pinned them to OTP 28 so older school machines stay welcome (#30).

### Security

- Upgraded Erlang/OTP to 29.0.2 on 64-bit builds.

## [0.4.1] - 2026-06-14

### Fixed

- Packed the missing favicons that had stayed behind on the dock.

## [0.4.0] - 2026-06-14

### Added

- **32-bit Windows support**: a dedicated build for older classrooms and stubborn hardware.
- **PaperLan**: classrooms on the same network find each other without a server or a manual (#26).
- **Motion & moving frames**: run animations side by side and watch the world from a frame that is moving too (#27).

## [0.3.5] - 2026-04-20

### Added

- **Hotspot rooms & network diagnostics**: host a session from a laptop hotspot, discover peers over local mDNS, and inspect room health when the Wi-Fi grows moody (#22, #24).
- **Startup splash & Windows prerequisites**: a calm greeting while Dojo wakes, and the runtime pieces Windows needs bundled along.

### Changed

- **Quieter, sturdier rooms**: peers ask for updates when notified and let go of vanished laptops cleanly.

## [0.2.1] - 2025-12-09

### Added

- First tagged release of PaperLand Dojo. The door opens.

[unreleased]: https://github.com/paperlands/dojo/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/paperlands/dojo/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/paperlands/dojo/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/paperlands/dojo/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/paperlands/dojo/compare/v0.3.5...v0.4.0
[0.3.5]: https://github.com/paperlands/dojo/compare/v0.2.1...v0.3.5
[0.2.1]: https://github.com/paperlands/dojo/releases/tag/v0.2.1
