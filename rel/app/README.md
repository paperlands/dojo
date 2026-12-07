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

## Build

```sh
rel/app/tauri.sh build            # release + installer for this host
rel/app/tauri.sh dev              # mix phx.server + shell, no installer
rel/app/tauri.sh build --bundles dmg
```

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

## Not here yet

- **NSIS hooks** (`windows/installer-hooks.nsh`): VC++ redist check/install from
  `rel/packaging/resources/VC_redist.*.exe`, `taskkill` of a running Dojo before
  copy, and the static `netsh` rules for `rel\erts-<ver>\bin\{erl.exe,epmd.exe}`.
  NSIS cannot glob a path *component*, so the hook `!include`s a generated
  `windows/erts.nsh` (`!define DOJO_ERTS_BIN "erts-<ver>\bin"`) written after
  `mix release`. This replaces `add_erts_fw_rules.ps1` and the SYSTEM logon task.
- **Signing**: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
  `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` for
  macOS (tauri notarizes and staples on its own); `trusted-signing-cli` for
  Windows.
- **Updater**: `tauri-plugin-updater` + `createUpdaterArtifacts` + a minisign
  keypair and `latest.json`. The Windows uninstaller/updater must kill the BEAM
  first — `erl.exe` holds `rel\erts-*\bin` open.
