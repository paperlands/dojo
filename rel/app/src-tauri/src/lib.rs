//! The PaperLand Dojo desktop shell.
//!
//! Dojo's UI is a Phoenix app, so this shell deliberately has no webview window
//! (`"windows": []` in tauri.conf.json). It is:
//!
//!   * a process supervisor — it starts the release and exits with it,
//!   * a tray icon — status, Open, Copy LAN Address, View Logs, Quit,
//!   * a single-instance guard — a second launch reopens the browser tab,
//!   * the owner of the browser tab — the BEAM never opens it itself.
//!
//! The BEAM and this process talk over ElixirKit: one `tcp://127.0.0.1:<port>`
//! channel whose port is handed to the release as `ELIXIRKIT_PUBSUB`. The BEAM
//! publishes `{"event":"ready","local_url":…,"lan_url":…}` once Phoenix binds;
//! `lib/dojo/desktop.ex` is the other half. When this process exits the socket
//! closes, which triggers `on_exit: fn -> System.stop() end` in the supervision
//! tree, so quitting still runs `Dojo.Application.prep_stop/1` (mDNS goodbye).
//!
//! At launch the shell opens its own loopback page rather than the app URL: the
//! BEAM is not listening yet, and a browser that shows `ERR_CONNECTION_REFUSED`
//! for four seconds is the worst first impression this app can make. See
//! `boot.rs` — that page redirects the moment ElixirKit reports ready, and
//! doubles as the beacon an open tab polls while an update is swapped in.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

mod boot;
mod windows_ext;

use boot::BootServer;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};

const TRAY_ID: &str = "dojo-tray";
const TOPIC: &str = "dojo";
/// `CREATE_NO_WINDOW`. `windows_subsystem = "windows"` hides this process's
/// console, but `dojo.bat` runs through cmd.exe and would still flash one.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct Shell {
    local_url: Mutex<Option<String>>,
    lan_url: Mutex<Option<String>>,
    menu: MenuState,
    quitting: AtomicBool,
    /// An update the last check found, if any. Held so the tray item can turn
    /// into "Update to X…" without re-checking the network.
    pending: Mutex<Option<Update>>,
    /// The loopback page the browser gets at launch; `None` if it could not
    /// bind, in which case we fall back to opening the app URL directly.
    boot: Option<BootServer>,
    /// Kept so the shell can ask the BEAM to leave on its own terms before an
    /// update replaces the tree it is running from.
    pubsub: elixirkit::PubSub,
    /// Set by the supervisor thread when the BEAM exits.
    child_exited: Arc<AtomicBool>,
    /// True while an update is draining/installing. The supervisor must not
    /// take the BEAM's exit as a reason to quit the shell: the installer is
    /// about to run, and it needs a parent process that is still alive.
    updating: AtomicBool,
    /// Crashes since the last successful boot. Reset by `landed`, so a machine
    /// that runs for a week gets a fresh budget after each good start.
    restarts: AtomicUsize,
    /// True once the boot page has been opened, so `landed` does not open a
    /// second tab.
    loader_opened: AtomicBool,
}

/// The tray's live state: what the user sees before Phoenix is up, and the two
/// items that are meaningless until it is.
struct MenuState {
    status: MenuItem<Wry>,
    open: MenuItem<Wry>,
    copy_lan: MenuItem<Wry>,
    check: MenuItem<Wry>,
}

pub fn run() {
    let pubsub =
        elixirkit::PubSub::listen("tcp://127.0.0.1:0").expect("bind the ElixirKit channel");
    let pubsub_url = pubsub.url().to_string();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // A second launch means "show me Dojo", never "start a second BEAM".
            open_dojo(app);
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let handle = app.handle().clone();
            let menu = setup_tray(&handle)?;
            let boot = BootServer::start().ok();
            let child_exited = Arc::new(AtomicBool::new(false));

            app.manage(Shell {
                local_url: Mutex::new(None),
                lan_url: Mutex::new(None),
                menu,
                quitting: AtomicBool::new(false),
                pending: Mutex::new(None),
                boot,
                pubsub: pubsub.clone(),
                child_exited: child_exited.clone(),
                updating: AtomicBool::new(false),
                restarts: AtomicUsize::new(0),
                loader_opened: AtomicBool::new(false),
            });

            let landing = handle.clone();
            pubsub.subscribe(TOPIC, move |message| {
                if let Some((local, lan)) = parse_ready(message) {
                    landed(&landing, local, lan);
                }
            });

            spawn_beam(handle.clone(), Some(pubsub_url));

            // The click deserves an answer before the VM exists.
            open_boot_page(&handle);

            Ok(())
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("build the PaperLand Dojo shell");

    app.run(|app_handle, event| {
        // Dock click on macOS while already running: same as a second launch.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            open_dojo(app_handle);
        }

        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}

// ── the BEAM ────────────────────────────────────────────────────────────────

fn run_beam(app: &AppHandle, pubsub_url: &str) -> i32 {
    let mut command = if cfg!(debug_assertions) {
        // `cargo tauri dev`: run from source, as the elixirkit guide does.
        let mut command = elixirkit::mix("phx.server", &[]);
        command.current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../.."));
        command
    } else {
        let Ok(resources) = app.path().resource_dir() else {
            return 1;
        };

        let release_dir = resources.join("rel");
        let mut command = elixirkit::release(&release_dir, "dojo");

        // Mix's generated launcher (bin/dojo and bin/dojo.bat) works these out
        // itself, but the batch version does it through
        //     if not defined RELEASE_VSN (for /f ... ('type "!RELEASE_ROOT!\
        //     releases\start_erl.data"') ...)
        // and a `)` inside a quoted path closes that block: on a path like
        // `C:\Program Files (x86)\...` cmd aborts with
        //     \PaperLand was unexpected at this time.
        // Handing it the two values skips the block entirely.
        if let Some((erts_vsn, release_vsn)) = start_erl_data(&release_dir) {
            command.env("ERTS_VSN", erts_vsn);
            command.env("RELEASE_VSN", release_vsn);
        }

        // Desktop releases ship without releases/COOKIE, so every install gets
        // its own instead of sharing one build-time value (see mix.exs). The
        // launcher reads that file when RELEASE_COOKIE is unset, so it is
        // handed the cookie directly — and persisted when the install tree is
        // writable (Program Files is not, for a standard user).
        if let Some(cookie) = install_cookie(&release_dir) {
            command.env("RELEASE_COOKIE", cookie);
        }

        // The launcher copies sys.config into RELEASE_TMP on every boot (that
        // is how runtime config is applied) and defaults it to the install
        // tree, which a standard user cannot write to under Program Files.
        if let Ok(data_dir) = app.path().app_local_data_dir() {
            let tmp = data_dir.join("tmp");

            if std::fs::create_dir_all(&tmp).is_ok() {
                if let Some(tmp) = tmp.to_str() {
                    command.env("RELEASE_TMP", tmp);
                }
            }
        }

        command
    };

    command.env("ELIXIRKIT_PUBSUB", pubsub_url);
    // config/runtime.exs already honours PORT; the BEAM reports the URL back
    // once it is actually bound, so this never has to be guessed twice.
    command.env("PORT", pick_port().to_string());
    // Nothing in the release reads stdin, and an inherited console handle is a
    // way for a parent shell to hold the VM open.
    command.stdin(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    if let Some(log) = open_log(app) {
        if let Ok(copy) = log.try_clone() {
            command.stdout(Stdio::from(copy)).stderr(Stdio::from(log));
        }
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(_) => return 1,
    };

    // Before anything else: whatever this child spawns must die with the shell.
    windows_ext::adopt_child(child.id());

    match child.wait() {
        Ok(status) => status.code().unwrap_or(1),
        Err(_) => 1,
    }
}

/// Prefer 4000, because the browser origin is `host:port`: cookies,
/// localStorage and any bookmark a teacher wrote on the board survive a
/// restart only if the port is stable. An OS-assigned port is the fallback for
/// a machine where 4000 is already taken.
fn pick_port() -> u16 {
    if std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 4000)).is_ok() {
        4000
    } else {
        std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .and_then(|listener| listener.local_addr())
            .map(|address| address.port())
            .unwrap_or(4000)
    }
}

/// `releases/start_erl.data` is `"<erts vsn> <release vsn>"`.
fn start_erl_data(release_dir: &Path) -> Option<(String, String)> {
    let data = std::fs::read_to_string(release_dir.join("releases").join("start_erl.data")).ok()?;
    let mut parts = data.split_whitespace();

    Some((parts.next()?.to_string(), parts.next()?.to_string()))
}

/// The distribution cookie for this install.
///
/// Desktop releases ship without `releases/COOKIE` so that no two Dojos on a
/// LAN share one (see `remove_cookie/1` in mix.exs). Each install therefore
/// generates its own on first launch: persisted next to the release when that
/// tree is writable, otherwise used for this launch only — a fresh node per
/// boot, which is what a desktop peer wants anyway.
fn install_cookie(release_dir: &Path) -> Option<String> {
    let path = release_dir.join("releases").join("COOKIE");

    if let Ok(existing) = std::fs::read_to_string(&path) {
        let cookie = existing.trim();

        if !cookie.is_empty() {
            return Some(cookie.to_string());
        }
    }

    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).ok()?;

    let cookie: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let _ = std::fs::write(&path, format!("{cookie}\n"));

    Some(cookie)
}

fn log_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_log_dir().ok()?;
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("dojo.log"))
}

fn open_log(app: &AppHandle) -> Option<File> {
    File::create(log_path(app)?).ok()
}

// ── tray ────────────────────────────────────────────────────────────────────

fn setup_tray(app: &AppHandle) -> tauri::Result<MenuState> {
    // Disabled until there is a URL to show: the tray is the only feedback a
    // user gets between double-click and the browser tab, and "Starting…" is
    // better than an icon that appears to do nothing for three seconds.
    let status = MenuItem::with_id(app, "status", "Starting PaperLand Dojo…", false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Open PaperLand Dojo", false, None::<&str>)?;
    let copy_lan = MenuItem::with_id(app, "copy-lan", "Copy LAN Address", false, None::<&str>)?;
    let view_logs = MenuItem::with_id(app, "view-logs", "View Logs", true, None::<&str>)?;
    let check = MenuItem::with_id(app, "check-updates", "Check for Updates…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[&status, &separator, &open, &copy_lan, &view_logs, &check, &separator, &quit],
    )?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("PaperLand Dojo")
        .menu(&menu)
        // Windows and Linux: a left click means "take me to the app", the menu
        // is the adult surface behind a right click. macOS keeps the menu-bar
        // convention, where a click on the icon *is* the menu.
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                open_dojo(tray.app_handle());
            }

            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        })
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => open_dojo(app),
            "copy-lan" => copy_lan_url(app),
            "view-logs" => reveal_log(app),
            "check-updates" => handle_update_click(app),
            "quit" => {
                app.state::<Shell>().quitting.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }

    tray.build(app)?;

    Ok(MenuState { status, open, copy_lan, check })
}

/// Start (or restart) the BEAM and supervise it.
///
/// The shell's rule is "the BEAM is the app: when it stops, the shell stops" —
/// except while an update is in flight, where the BEAM *must* stop and the
/// shell *must* stay alive to launch the installer. That distinction is the
/// whole reason this is a function.
fn spawn_beam(app: AppHandle, pubsub_url: Option<String>) {
    let pubsub_url = pubsub_url.unwrap_or_else(|| app.state::<Shell>().pubsub.url());
    let exited = app.state::<Shell>().child_exited.clone();
    exited.store(false, Ordering::SeqCst);

    tauri::async_runtime::spawn_blocking(move || {
        let status = run_beam(&app, &pubsub_url);
        exited.store(true, Ordering::SeqCst);

        let state = app.state::<Shell>();
        let updating = state.updating.load(Ordering::SeqCst);
        let quitting = state.quitting.load(Ordering::SeqCst);

        if updating {
            // The installer takes over from here; this process is its parent.
            return;
        }

        if status != 0 && !quitting {
            // A BEAM that dies once is usually a transient (port race, a slow
            // disk); a BEAM that dies three times is a broken release. Restart
            // quietly while it is still plausible, and only then say something.
            let crashes = state.restarts.fetch_add(1, Ordering::SeqCst) + 1;

            if crashes <= 2 {
                std::thread::sleep(Duration::from_millis(400 * crashes as u64));
                spawn_beam(app.clone(), None);
                return;
            }

            show_exit_dialog(&app, status);
        }

        app.exit(status);
    });
}

/// First paint: the loopback page, which redirects once the BEAM is up.
fn open_boot_page(app: &AppHandle) {
    let state = app.state::<Shell>();

    let Some(boot) = state.boot.as_ref() else {
        // No listener: the best we can do is the app URL, and accept the
        // connection-refused window on a cold start.
        open_dojo(app);
        return;
    };

    state.loader_opened.store(true, Ordering::SeqCst);
    let _ = app.opener().open_url(boot.url(), None::<&str>);
}

/// "Bring me back": the live app if it is up, otherwise the page that is
/// waiting for it. Never a dead icon.
fn open_dojo(app: &AppHandle) {
    let state = app.state::<Shell>();
    let url = state.local_url.lock().unwrap().clone();

    match url {
        Some(url) => {
            let _ = app.opener().open_url(url, None::<&str>);
        }
        None => open_boot_page(app),
    }
}

fn copy_lan_url(app: &AppHandle) {
    let url = app.state::<Shell>().lan_url.lock().unwrap().clone();

    if let Some(url) = url {
        let _ = app.clipboard().write_text(url);
    }
}

fn reveal_log(app: &AppHandle) {
    if let Some(path) = log_path(app) {
        let shown = path.display().to_string();

        // open_path takes impl Into<String>; a PathBuf is not one.
        if app.opener().open_path(shown.clone(), None::<&str>).is_err() {
            app.dialog().message(shown).title("Dojo logs").show(|_| {});
        }
    }
}

// ── messages from the BEAM ──────────────────────────────────────────────────

/// `{"event":"ready","local_url":"http://127.0.0.1:4000/welcome","lan_url":null}`
fn parse_ready(message: &[u8]) -> Option<(String, Option<String>)> {
    let value: serde_json::Value = serde_json::from_slice(message).ok()?;

    if value.get("event")?.as_str()? != "ready" {
        return None;
    }

    let local = value.get("local_url")?.as_str()?.to_string();
    let lan = value
        .get("lan_url")
        .and_then(|value| value.as_str())
        .map(|url| url.to_string());

    Some((local, lan))
}

/// Phoenix is bound. Fill the tray in, then open the tab — including when the
/// click that started all this happened before this moment.
fn landed(app: &AppHandle, local_url: String, lan_url: Option<String>) {
    let state = app.state::<Shell>();
    let loader_opened = state.loader_opened.load(Ordering::SeqCst);

    if let Some(boot) = state.boot.as_ref() {
        // Any boot page, or an overlay waiting out an update, follows this.
        boot.set_ready(&local_url);
    }

    {
        *state.local_url.lock().unwrap() = Some(local_url);
        *state.lan_url.lock().unwrap() = lan_url.clone();
    }

    let _ = state.menu.open.set_enabled(true);
    let _ = state.menu.copy_lan.set_enabled(lan_url.is_some());

    let label = match &lan_url {
        Some(url) => format!("Running · {url}"),
        None => "Running · local only".to_string(),
    };

    state.restarts.store(0, Ordering::SeqCst);
    let _ = state.menu.status.set_text(label);

    // If the boot page is open it is about to redirect itself; opening the app
    // URL here as well would leave the child with two tabs.
    if !loader_opened {
        open_dojo(app);
    }

    // After the tab, never before it: an update check must not delay the thing
    // the user clicked for.
    check_for_update(app.clone(), false);
}

// ── updater ─────────────────────────────────────────────────────────────────
//
// The shell owns updates, not the BEAM: the installer replaces the release tree
// the VM is running from, so this process is the one that has to survive the
// swap. DOJO_UPDATER is the policy knob — `off` for a lab that patches through
// Intune, `auto` for unattended machines, anything else (the default) means
// "check quietly, install when the user asks".

/// Test and enterprise override: point the updater somewhere else.
fn update_endpoint() -> Option<tauri::Url> {
    std::env::var("DOJO_UPDATER_ENDPOINT").ok()?.parse().ok()
}

fn update_policy() -> String {
    std::env::var("DOJO_UPDATER").unwrap_or_else(|_| "notify".to_string())
}

fn build_updater(app: &AppHandle) -> Option<tauri_plugin_updater::Updater> {
    let mut builder = app.updater_builder();

    if let Some(endpoint) = update_endpoint() {
        builder = builder.endpoints(vec![endpoint]).ok()?;
    }

    builder.build().ok()
}

/// Runs off the main thread. `interactive` is the tray ("Check for Updates…"),
/// which is the only path allowed to produce a dialog when nothing is found.
fn check_for_update(app: AppHandle, interactive: bool) {
    if !interactive && update_policy() == "off" {
        return;
    }

    tauri::async_runtime::spawn(async move {
        let Some(updater) = build_updater(&app) else {
            if interactive {
                show_message(&app, "Updates", "This build has no update key configured.");
            }

            return;
        };

        match updater.check().await {
            Ok(Some(update)) => offer_update(&app, update, interactive),
            Ok(None) => {
                if interactive {
                    show_message(
                        &app,
                        "Updates",
                        &format!("You're running the latest version ({}).", app.package_info().version),
                    );
                }
            }
            Err(error) => {
                if interactive {
                    show_message(&app, "Update check failed", &error.to_string());
                }
            }
        }
    });
}

fn offer_update(app: &AppHandle, update: Update, interactive: bool) {
    if app.state::<Shell>().updating.load(Ordering::SeqCst) {
        return;
    }

    // Whether *this account* could finish an install. False does not disable
    // the update — a teacher can still type credentials at the UAC prompt — it
    // only changes the wording and rules out installing unattended.
    let can_elevate = windows_ext::can_approve_elevation();

    let version = update.version.clone();
    let notes = update.body.clone().unwrap_or_default();
    let policy = update_policy();

    // The tray is the invitation; a dialog is only ever the answer to a click.
    if let Some(state) = app.try_state::<Shell>() {
        let label = if can_elevate {
            format!("Update to {version}…")
        } else {
            format!("Update to {version}… (ask a grown-up)")
        };

        let _ = state.menu.check.set_text(label);
    }

    // Unattended means unattended *and* possible: on an account where nobody is
    // there to answer UAC, installing would fail every time.
    let auto = policy == "auto" && can_elevate;
    {
        let state = app.state::<Shell>();
        *state.pending.lock().unwrap() = Some(update);
    }

    if !auto {
        if interactive {
            confirm_install(app.clone(), version, notes);
        }

        return;
    }

    // Unattended: no question, no window.
    install_pending(app.clone());
}

fn confirm_install(app: AppHandle, version: String, notes: String) {
    let mut message = format!("PaperLand Dojo {version} is available.");

    if !notes.trim().is_empty() {
        message.push_str("\n\n");
        message.push_str(notes.trim());
    }

    message.push_str("\n\nDojo will close, update, and reopen. Your journal is untouched.");

    app.dialog()
        .message(message)
        .title("Update available")
        .buttons(tauri_plugin_dialog::MessageDialogButtons::OkCancel)
        .show(move |confirmed| {
            if confirmed {
                install_pending(app.clone());
            }
        });
}

/// Called by the tray item when an update is already known, or after a dialog
/// confirmation. Downloads first, then tells the installer to take over.
fn install_pending(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let update = {
            let state = app.state::<Shell>();
            let taken = state.pending.lock().unwrap().take();
            taken
        };

        let Some(update) = update else {
            check_for_update(app, true);
            return;
        };

        let version = update.version.clone();
        let tray = app.state::<Shell>().menu.check.clone();
        let _ = tray.set_text(format!("Downloading {version}…"));

        let tick = tray.clone();
        let progress = move |chunk: usize, total: Option<u64>| {
            if let Some(total) = total.filter(|total| *total > 0) {
                let percent = (chunk as u64 * 100 / total).min(100);
                let _ = tick.set_text(format!("Downloading {version}… {percent}%"));
            }
        };

        // Whatever the download does, an update is not a crash: suppress the
        // exit dialog from here on, and tell any open tab to wait.
        {
            let state = app.state::<Shell>();
            state.quitting.store(true, Ordering::SeqCst);
            state.updating.store(true, Ordering::SeqCst);

            if let Some(boot) = state.boot.as_ref() {
                boot.clear_ready();
            }
        }

        // Ask the BEAM to leave on its own terms before the installer touches
        // its files: `prep_stop/1` sends the mDNS goodbye and checkpoints the
        // SQLite WAL, which the installer's taskkill cannot do. The job of the
        // wait is to make that exit happen *before* NSIS starts; the installer's
        // PREINSTALL sweep stays as the backstop.
        drain_beam(&app);

        match update.download_and_install(progress, || {}).await {
            Ok(()) => {
                // On Windows `install_inner` ends in `std::process::exit(0)`
                // after spawning the installer, so this arm is unreachable
                // there: the NSIS `/R` handoff (restart_after_install, left at
                // its default) is what brings the new build back up.
                #[cfg(not(target_os = "windows"))]
                {
                    let _ = tray.set_text("Restarting…");
                    app.restart();
                }
            }
            Err(error) => {
                // Cancelled UAC, a standard account, a corrupt payload: put the
                // app back exactly as it was and say something calm. Codes 5
                // (access denied) and 1223 (cancelled) are decisions, not bugs.
                let state = app.state::<Shell>();
                state.quitting.store(false, Ordering::SeqCst);
                state.updating.store(false, Ordering::SeqCst);

                if state.child_exited.load(Ordering::SeqCst) {
                    // The drain already took the BEAM down; bring it back.
                    spawn_beam(app.clone(), None);
                }
                let _ = state.menu.check.set_text("Check for Updates…");

                if let Some(boot) = state.boot.as_ref() {
                    let url = state.local_url.lock().unwrap().clone();

                    if let Some(url) = url {
                        boot.set_ready(&url);
                    }
                }

                let message = error.to_string();

                if message.contains("1223") || message.contains("cancelled") {
                    // The child said no at the UAC prompt. Nothing to fix.
                } else {
                    show_message(&app, "Update did not install", &message);
                }
            }
        }
    });
}

/// Ask the BEAM to stop, then wait briefly for it to actually go.
///
/// The broadcast blocks until the BEAM has connected, so it is only sent when a
/// URL has already been reported; a boot-time quit is not this path.
fn drain_beam(app: &AppHandle) {
    let state = app.state::<Shell>();

    if state.local_url.lock().unwrap().is_some() {
        let _ = state.pubsub.broadcast(TOPIC, br#"{"event":"update-drain"}"#);
    } else {
        return;
    }

    let deadline = Instant::now() + Duration::from_secs(4);

    while Instant::now() < deadline {
        if state.child_exited.load(Ordering::SeqCst) {
            return;
        }

        std::thread::sleep(Duration::from_millis(100));
    }
}

fn handle_update_click(app: &AppHandle) {
    let pending = {
        let state = app.state::<Shell>();
        let present = state.pending.lock().unwrap().is_some();
        present
    };

    if pending {
        install_pending(app.clone());
    } else {
        check_for_update(app.clone(), true);
    }
}

fn show_message(app: &AppHandle, title: &str, message: &str) {
    app.dialog().message(message).title(title).show(|_| {});
}

fn show_exit_dialog(app: &AppHandle, code: i32) {
    let location = log_path(app)
        .map(|path| path.display().to_string())
        .unwrap_or_else(|| "the application log".to_string());

    app.dialog()
        .message(format!(
            "PaperLand Dojo stopped (exit code {code}).\n\nLogs: {location}"
        ))
        .title("PaperLand Dojo")
        .show(|_| {});
}
