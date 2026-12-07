; PaperLand Dojo — NSIS hooks for the Tauri v2 installer.
;
; Two jobs, both at install time, so that nothing is left for the user to solve
; later:
;
;   1. install somewhere cmd.exe can run the release from (see PREINSTALL), and
;   2. open Windows Firewall for every socket Dojo will ever own.
;
; Dojo listens on three different things: the Phoenix endpoint (PORT, 4000 by
; default), Partisan (a port in 53528..53627, picked at boot), and mDNS peer
; discovery (UDP 5454). erl.exe owns all of them, epmd.exe owns the EPMD port
; if distribution needs it. That is why the rules below are program-scoped as
; well as port-scoped: the program rule survives the ports changing, and the
; port rules survive a Group Policy that ignores program-scoped rules.
;
; The old Burrito installer could not do this: it extracted ERTS into
; %LOCALAPPDATA%\.burrito\dojo_erts-<ver>_<app>/ per user, so the path did not
; exist at install time and a SYSTEM logon task had to sweep every profile for
; it. With a fixed $INSTDIR\rel this is a handful of netsh calls.
;
; `windows/erts.nsh` is generated after `mix release` (rel/app/tauri.sh, or the
; CI job) and carries the build facts:
;
;     !define DOJO_ERTS_DIR    "erts-17.1"
;     !define DOJO_REDIST_ARCH "x64"      ; "x86" for the 32-bit installer
;
; ${__FILEDIR__} is the directory of *this* file. `${TAURIDIR}` exists in newer
; bundler templates but not in the released one (tauri-cli 2.12.4 includes the
; hooks at installer.nsi:32, before any TAURIDIR define), so it expanded to a
; literal and makensis could not find the file.
!if /FileExists "${__FILEDIR__}\erts.nsh"
  !include "${__FILEDIR__}\erts.nsh"
!else
  !error "windows/erts.nsh is missing — run rel/app/tauri.sh erts after mix release"
!endif

!define DOJO_FW_ERTS  "PaperLand Dojo ERTS"
!define DOJO_FW_EPMD  "PaperLand Dojo EPMD"
!define DOJO_FW_EPMD_PORT "PaperLand Dojo EPMD port"
!define DOJO_FW_MDNS  "PaperLand Dojo mDNS"
!define DOJO_FW_UI    "PaperLand Dojo UI port"
!define DOJO_FW_MESH  "PaperLand Dojo Partisan ports"

!macro NSIS_HOOK_PREINSTALL
  ; cmd.exe cannot run Mix's bin\dojo.bat from a path containing parentheses:
  ; under `C:\Program Files (x86)\...` it dies with
  ;     \PaperLand was unexpected at this time.
  ; and exit 255 before the VM starts. The 32-bit installer therefore lands
  ; beside the 64-bit one, so both architectures share one paren-free path.
  ; Only a per-machine install is rewritten: a per-user one already lives under
  ; %LOCALAPPDATA%\Programs, which has no parentheses.
  ${If} ${RunningX64}
    ${If} $INSTDIR == "$PROGRAMFILES\${PRODUCTNAME}"
      StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
      CreateDirectory "$INSTDIR"
      SetOutPath "$INSTDIR"
    ${EndIf}
  ${EndIf}

  ; A running BEAM holds rel\erts-*\bin open, so an upgrade would half-copy and
  ; leave a VM whose DLLs were swapped underneath it. The shell kills its child
  ; on Quit; a crashed shell leaves one behind, hence the sweep.
  nsExec::Exec 'taskkill /f /im "PaperLand Dojo.exe"'
  nsExec::Exec 'taskkill /f /im "paperland-dojo.exe"'
  nsExec::Exec 'taskkill /f /im erl.exe'
  nsExec::Exec 'taskkill /f /im epmd.exe'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; ── Visual C++ runtime ──────────────────────────────────────────────────
  ; OTP's Windows ERTS links the MSVC runtime. Tauri's `bundleVCRuntime` copies
  ; those DLLs next to the *shell* exe, which is not where erl.exe looks, so the
  ; redist still has to be present on the machine.
  !if "${DOJO_REDIST_ARCH}" == "x64"
    SetRegView 64
  !else
    SetRegView 32
  !endif

  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\${DOJO_REDIST_ARCH}" "Installed"

  ${If} $0 != 1
    ${If} ${FileExists} "$INSTDIR\vcredist\VC_redist.${DOJO_REDIST_ARCH}.exe"
      DetailPrint "Installing the Visual C++ runtime (${DOJO_REDIST_ARCH})..."
      ExecWait '"$INSTDIR\vcredist\VC_redist.${DOJO_REDIST_ARCH}.exe" /install /quiet /norestart' $1

      ${If} $1 == 3010
        SetRebootFlag true
      ${ElseIf} $1 != 0
        DetailPrint "VC++ redist returned $1 — Dojo may fail to start without it"
      ${EndIf}
    ${Else}
      DetailPrint "VC++ redist not staged; assuming the machine already has it"
    ${EndIf}
  ${EndIf}

  SetRegView lastused

  ; ── Firewall ────────────────────────────────────────────────────────────
  ; Everything Dojo will ever listen on is opened here, once, as the
  ; administrator the installer already is. "Delete then add" keeps re-installs
  ; and upgrades idempotent.
  DetailPrint "Opening Windows Firewall for Dojo's sockets..."

  ; 1. The VM itself: Phoenix (4000 or a fallback port), Partisan's control and
  ;    data channels, and the mDNS socket all belong to erl.exe.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERTS}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERTS} Out"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_ERTS}" dir=in action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\erl.exe" protocol=any profile=any description="PaperLand Dojo (Phoenix, Partisan, mDNS)"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_ERTS} Out" dir=out action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\erl.exe" protocol=any profile=any description="PaperLand Dojo outbound"'

  ; 2. EPMD, if distribution ever asks for it (Partisan usually does not, but a
  ;    machine with other Erlang nodes will have it running).
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD} Out"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_EPMD}" dir=in action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\epmd.exe" protocol=any profile=any description="PaperLand Dojo EPMD"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_EPMD} Out" dir=out action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\epmd.exe" protocol=any profile=any description="PaperLand Dojo EPMD outbound"'

  ; 3. Belt and braces for a Group Policy that ignores program-scoped rules:
  ;    the fixed ports, by number.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD_PORT}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_EPMD_PORT}" dir=in action=allow protocol=TCP localport=4369 profile=any description="PaperLand Dojo EPMD port"'

  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_UI}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_UI}" dir=in action=allow protocol=TCP localport=4000 profile=any description="PaperLand Dojo endpoint (default port)"'

  ; Partisan picks a port in 53528..53627 at boot (config/runtime.exs).
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MESH}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_MESH}" dir=in action=allow protocol=TCP localport=53528-53627 profile=any description="PaperLand Dojo Partisan mesh"'

  ; mDNS peer discovery: the socket is erl.exe's (covered above), but multicast
  ; reception wants the port opened as well.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS} Out"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_MDNS}" dir=in action=allow protocol=UDP localport=5454 profile=any description="PaperLand Dojo mDNS peer discovery"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_MDNS} Out" dir=out action=allow protocol=UDP remoteport=5454 profile=any description="PaperLand Dojo mDNS multicast"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /f /im "PaperLand Dojo.exe"'
  nsExec::Exec 'taskkill /f /im "paperland-dojo.exe"'
  nsExec::Exec 'taskkill /f /im erl.exe'
  nsExec::Exec 'taskkill /f /im epmd.exe'

  ; Every rule points into $INSTDIR, so they go before the tree does.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERTS}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERTS} Out"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD} Out"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD_PORT}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_UI}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MESH}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS} Out"'

  ; The release tree is ours: the launcher writes releases\COOKIE there, and
  ; that file is not in the installer's file list, so the stock uninstaller
  ; leaves it — and then cannot remove the directory either.
  Sleep 1500
  RMDir /r "$INSTDIR\rel"
!macroend
