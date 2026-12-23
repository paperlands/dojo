# AGENTS.md

**Dojo** — Math seen differently. 
This file is a kernel: commands, dispatch, constraints. Knowledge lives in the org constellation and loads on demand.

## Commands

```bash
mix setup                            # deps, compile, ecto.create/migrate, assets
mix test [path:line]                 # deterministic Elixir suite
node --test test/js/*/*_test.mjs     # JS, zero-npm (dir form test/js/ breaks on Node 22+, nodejs#64555)
mix format && mix credo --strict     # before committing
mix release                          # production (Burrito)
bash scripts/verify/nav_verify.sh    # navigation.org vitality
bash scripts/verify/comment_verify.sh # default-to-zero comment budget (lib/ + authored assets/js/)
bash scripts/verify/probe_status.sh    # probe/ lifecycle: status seat + citation rot
bash scripts/verify/specs_sync.sh --status   # dojo↔specs pin alignment (--install once, D029)
bash scripts/verify/reload_test.sh   # destructive code-loading stressors; run alone
bash scripts/verify/lan_test.sh      # Partisan multinode E2E in an isolated LAN
iex --sname dojo --cookie enterthedojo --dbg pry -S mix phx.server
```

## Classify Before Exploring (Cynefin)

Observe deeply and introspect first. 

Complex → establish root causation *before* proposing solutions; check `specs/decisions/` then `specs/tensions/`; the protocol is `specs/_meta/FRAMEWORK.md` (kumite). Chaotic → stabilize, then reflect.

## Navigation Keymap

Look up by intent; don't re-read whole files. **Grep/Read first** — fastest, no cold boot. LSP for symbol-precise work (rename, references, types); scope `workspaceSymbol` with `Dojo.`, retry once on `:noconnection`. The `emacsclient '(dojo/*)'` bridge is for *citing* `[[id:]]` when authoring, not discovery. Partisan internals: grep `/home/putra/Repos/partisan/src/` (custom fork, not LSP-indexed).

Full tree: `navigation.org::nav-tool-decision-tree` · JS perf rig: `test/js/profile/`.

## Hard Constraints

- `specs/` is its own git repo — commit reasoning there. `specs.lock` is the tip pin (D029).
- Constellation docs are org-mode, anchored for the bridge: `:ID:` on major sections, `:MODULE:` on code sections, `:LENS:` on perspectives, `[[id:...]]` links between nodes.
- Comments: default to zero. Only allow a single 1-line comment for an invisible trap that would silently break if changed (optionally citing its spec id); reasoning lives in `specs/`. Voice: Feynman like clarity, thoughtfulness, less noise more signal.


## The Constellation

`navigation.org` — code lookup hotpaths; add yours in the same change · `ARCHITECTURE_NEUE.org` — what Dojo is, module anatomy · `specs/ATLAS.org` — enter the specs map here · `probe/README.org` — instruments and their exit · `codex/play.org` — live-shell play protocol.

Env vars: `PORT` (4000), `PARTISAN_NAME`, `PARTISAN_PORT` (9090).
