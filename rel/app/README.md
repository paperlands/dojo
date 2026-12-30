# Dojo desktop shell

The Tauri v2 shell that turns the `:local` release into an installer. It exists
because the release needs an owner for things a Phoenix app cannot do for
itself: a tray icon, single-instance, native dialogs, signing, and the browser
tab.

## Shape

There is no webview window (`"windows": []`). Dojo's UI is the Phoenix app in
the user's browser, so the shell is a supervisor + tray + installer:

```
PaperLand Dojo.app / PaperLandDojo-setup.exe
└── rel/                      <- `mix release` output, bundled as a Tauri resource
    ├── bin/dojo[.bat]        <- spawned by the shell, `start`
    ├── erts-*/               <- the host's ERTS; no download, no extraction
    └── lib/, releases/
```

The two halves talk over [ElixirKit](https://github.com/livebook-dev/elixirkit):
the shell listens on `tcp://127.0.0.1:0` and passes the URL as
`ELIXIRKIT_PUBSUB`; the BEAM publishes `{"event":"ready", "local_url":…,
"lan_url":…}` from `lib/dojo/desktop.ex` once Phoenix binds. When the shell
exits the socket closes, `on_exit` runs `System.stop/0`, and
`Dojo.Application.prep_stop/1` sends the mDNS TTL=0 goodbye — quitting is never
a `taskkill`.

## Browser and LAN addresses

On first launch the shell saves a free port (4000–4031) in `http-port` under
the user's app-local data directory. Development uses `dev-port`. Later launches
reuse it even if 4000 becomes free. If it is occupied, close the conflicting
app and retry. A different port or hostname means a different browser journal;
older random fallback origins cannot be migrated automatically.

The boot page and app use explicit HTTP loopback URLs. The app opens directly
once ready if the boot page is unavailable. For HTTPS-only browsers, allow HTTP
for the local site rather than disabling HTTPS protection globally. LAN HTTP
is unencrypted: use a trusted classroom network. WebSocket origins must match
the request scheme, host and port.

The tray follows the first eligible IPv4 address on each network poll. A
`network` event updates Copy LAN Address without reopening the browser or
checking for updates. Offline, the item is disabled. Share the new link
after a network change; old links cannot follow a different IP automatically.

## Build

```sh
rel/app/tauri.sh build            # release + installer for this host
rel/app/tauri.sh dev              # mix phx.server + shell, no installer
rel/app/tauri.sh build --bundles dmg
```

In CI a full fleet is five runners; `DESKTOP_TARGETS` (repository variable, or
the `targets` dispatch input) narrows it to a comma-separated list, e.g.
`windows-x86`, which is how a single broken platform gets fixed without paying
for the other four. Building a subset skips the publish step by design.

## Knobs that are load-bearing

| Knob | Value | Why |
|---|---|---|
| `bundle.windows.nsis.installMode` | `perMachine` | HKLM, `Program Files`, and `netsh advfirewall` all need elevation. Tauri's default is `currentUser`. |
| `bundle.windows.webviewInstallMode` | `skip` | No window is ever created, so a WebView2 bootstrapper is ~130 MB of nothing. Verify on a WebView2-less VM. |
| `bundle.resources` | `target/rel` → `rel` | The resource dir is what `run_beam` spawns from. |
| `include_executables_for` (mix.exs) | `[:unix, :windows]` | Mix's default is `[:unix]`; without `:windows` there is no `bin/dojo.bat` to spawn. |
| `MIX_ENV` | `local` | `:local` is what sets `server: true`, `start_permanent`, and `~/.dojo/keep.db` in `config/runtime.exs`. |
| `ElixirKit.Release.codesign/1` | `:local` releases only | Signs every Mach-O in the release; a server release must not be signed with a desktop identity. |
| `&remove_cookie/1` | `:local` releases only | Otherwise every install ships the same Erlang cookie and any two Dojos on a LAN share one. |

## Platform config

`tauri.conf.json` stays platform-neutral: it references only `target/rel`, so a
macOS or Linux bundle never misses a Windows-only resource.
`tauri.windows.conf.json` adds `windows/vcredist/*.exe` (staged by the Windows
CI cells) and repeats `target/rel`, so it is correct whether Tauri merges the
file key-wise or replaces `resources` wholesale.

## Not here yet

- **Upgrades park, then delete**: `PREINSTALL` renames `rel` to `rel.prev`
  (instant on the same volume, and it sweeps every stale `erts-*`/`lib/*` tree
  in one move), `POSTINSTALL` deletes the parked copy once the new tree is
  complete. A failed extraction therefore leaves a working release on disk
  rather than a half-written one; the cost is ~120 MB of transient extra space.
- **Firewall**: the installer writes all eighteen commands to one script and
  runs a single `netsh -f`, because eighteen `netsh` spawns cost seconds on a
  slow laptop. `netsh -f` reports one exit code for the batch, so the smoke gate
  asserting all nine rules is the real check.
- **Windows network scope**: installer rules apply only to Domain and Private
  profiles. Inbound access is restricted to LocalSubnet. The release smoke
  test checks all nine rules. Use a trusted school network; Public profiles
  do not receive a Dojo exception. A managed firewall can still block traffic.
- **Signing**: everything is ad-hoc today. `APPLE_SIGNING_IDENTITY` unset or
  `-` takes the local signing path in `mix.exs` (`codesign --sign -`, no
  `--timestamp` — that flag needs a Developer ID); set it to a real identity and
  the release goes through `ElixirKit.Release.codesign/1` instead, after which
  Tauri notarizes and staples on its own. Windows signing plugs in through
  `bundle.windows.signCommand` (`trusted-signing-cli`).
- **Updater**: implemented, and gated on the release signing key. The shell
  checks quietly after the tab opens (never before), turns the tray item into
  "Update to X…" when something is waiting, and only installs when the user
  clicks or when `DOJO_UPDATER=auto`. Quitting mid-install cannot show a crash
  dialog (`quitting` is set), and the NSIS `PREINSTALL` hook is what actually
  stops the VM before files are replaced.

  Policy knob: `DOJO_UPDATER=off` (a lab that patches with Intune) ·
  `notify` (default) · `auto` (unattended). `DOJO_UPDATER_ENDPOINT` overrides
  the feed, for mirrors and for the e2e job.

  Deployment: the public key is committed in `tauri.conf.json`; the private key
  and its passphrase belong in the repo secrets as
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (the key
  is passphrase-protected — an empty password will not decrypt it). When it is absent, CI builds ordinary
  installers and skips `latest.json` — nothing fails, the build is just not
  updatable. Losing the private key means no future updates for everyone who
  installed a signed build, so keep it in the password manager, not only in
  GitHub.

  `.deb` cannot self-update (the format has no hook for it); AppImage, DMG and
  the NSIS installer can.
- **Binary name**: the shell executable is `paperland-dojo` (the Cargo package
  name), not `PaperLand Dojo`. `mainBinaryName` would rename it, but the CI
  smoke gate discovers the exe instead, so the cosmetic difference is deferred.
