# Contributing to Dojo

## Requirements

| Tool | Version | Install |
|---|---|---|
| Elixir | ~> 1.20 | [elixir-lang.org](https://elixir-lang.org/install.html) |
| OTP | 29.x  | included with Elixir |
| Node | 22.x (optional) |  only for the zero-npm JS suite |


## Setup

```sh
mix setup        # install deps, compile, build assets
mix ecto.setup   # create and migrate the database
mix test         # confirm everything works
```

## Workflow

1. Fork and create a branch: `feat/<name>`, `fix/<name>`, or `chore/<name>`
2. Write tests for your change — new behavior needs new tests; bug fixes need a test that fails before the fix
3. Run `mix format` and `mix credo --strict` — CI enforces both
4. Open a pull request against `master`

Pull requests are reviewed within a few days. Significant changes benefit from an issue first.

## Code Style

Enforced automatically:

```sh
mix format          # formatting — run before every commit
mix credo --strict  # static analysis
```

The formatter is the authority on whitespace and structure. Credo catches design smells, unsafe patterns, and naming violations. If Credo flags something you disagree with, raise it in the PR rather than suppressing the check.

## Tests

```sh
mix test                         # deterministic suite
mix test path/to/test.exs:42     # single deterministic test
bash scripts/verify/reload_test.sh # destructive reload stressors
bash scripts/verify/lan_test.sh    # Partisan cluster E2E
```

The default suite excludes tests that need a separate VM or network. The LAN E2E
runs only inside its isolated user and network namespace.

## Deploying & releasing

One workflow (`.github/workflows/ci.yml`) on every pull request:

| PR into | After green tests |
|---|---|
| `staging` | Fly deploys `paperland` |
| `release` | Fly deploys `thedojo` (prod) |
| `master` | tests only |

Re-run the **CI** workflow to re-test and re-deploy. There is no separate
deploy workflow to babysit.

**Desktop installers / GitHub Release** cut on push (merge) to `release`:

1. Add user-facing bullets under `## [Unreleased]` in `CHANGELOG.md` as features land (follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)). To draft bullets from commits since the last tag:
   ```sh
   node scripts/release/changelog.mjs draft
   ```
2. Stamp the release date, update comparison links, and sync versions across `mix.exs`, `rel/app/src-tauri/Cargo.toml`, `rel/app/src-tauri/tauri.conf.json`, and the npm manifest `scripts/release/package.json` in one step:
   ```sh
   node scripts/release/changelog.mjs stamp X.Y.Z --sync-versions
   node scripts/release/changelog.mjs check --strict
   ```
3. Open a PR into `release` (CI enforces the strict changelog & version check) and merge.

That path builds Linux (`.deb`, `.AppImage`), Windows (64-bit & 32-bit installers), and macOS (Apple Silicon & Intel `.dmg`) bundles, generates `SHA256SUMS.txt`, and publishes a GitHub Release rendered from `CHANGELOG.md` with a platform Downloads table. It rejects the push if the version tag already exists.

Self-update has its own gate: `.github/workflows/release-tauri.yml` runs on a PR
into `release` that touches `rel/app/**`, `lib/dojo/desktop/**` or the workflow
itself. It builds and installs a real Windows build, bumps a second version signed
with an ephemeral key, serves `latest.json` over loopback, and asserts the
installed app updates itself and then serves. No repository secrets are needed.
Dispatch it for anything else; it never tags or publishes.
