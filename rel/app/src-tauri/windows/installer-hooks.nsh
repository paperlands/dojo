; PaperLand Dojo — NSIS hooks for the Tauri v2 installer.
;
; Everything here exists because of one fact: on Windows the sockets belong to
; erl.exe / epmd.exe inside rel\erts-<ver>\bin, not to the shell exe, and the
; ERTS directory is renamed by every OTP bump. Dojo used to handle that with a
; PowerShell script plus a SYSTEM logon task that swept every user profile for
; %LOCALAPPDATA%\.burrito\*; with a fixed $INSTDIR\rel the whole problem is one
; generated define and three netsh calls.
;
; `windows/erts.nsh` is generated after `mix release` (rel/app/tauri.sh, or the
; CI job) and carries the two build-time facts:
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

!define DOJO_FW_ERL  "PaperLand Dojo ERTS - erl.exe"
!define DOJO_FW_EPMD "PaperLand Dojo EPMD - epmd.exe"
!define DOJO_FW_MDNS "PaperLand Dojo mDNS"

!macro NSIS_HOOK_PREINSTALL
  ; cmd.exe cannot run Mix's bin\dojo.bat from a path containing parentheses:
  ; under `C:\Program Files (x86)\...` it dies with
  ;     \PaperLand was unexpected at this time.
  ; and exit 255 before the VM starts. The 32-bit installer therefore lands
  ; beside the 64-bit one instead of in "Program Files (x86)", so both
  ; architectures share one paren-free path under Program Files.
  ${If} ${RunningX64}
    StrCpy $INSTDIR "$PROGRAMFILES64\${PRODUCTNAME}"
    CreateDirectory "$INSTDIR"
    SetOutPath "$INSTDIR"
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
  ; Windows Firewall attributes the sockets to the ERTS binaries, so a rule
  ; scoped to the shell exe does nothing. Inbound is the half that matters
  ; (outbound is allowed by default).
  DetailPrint "Adding firewall rules for the ERTS binaries..."

  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERL}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_ERL}" dir=in action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\erl.exe" protocol=any profile=any description="PaperLand Dojo local server"'

  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_EPMD}" dir=in action=allow program="$INSTDIR\rel\${DOJO_ERTS_DIR}\bin\epmd.exe" protocol=any profile=any description="PaperLand Dojo EPMD"'

  ; mDNS peer discovery. The socket lives in erl.exe (covered above), but
  ; multicast reception also wants the port opened.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS}"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="${DOJO_FW_MDNS}" dir=in action=allow protocol=UDP localport=5454 profile=any description="PaperLand Dojo mDNS peer discovery"'
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /f /im "PaperLand Dojo.exe"'
  nsExec::Exec 'taskkill /f /im "paperland-dojo.exe"'
  nsExec::Exec 'taskkill /f /im erl.exe'
  nsExec::Exec 'taskkill /f /im epmd.exe'

  ; The rules point into $INSTDIR, so they must go before the tree does.
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_ERL}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_EPMD}"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="${DOJO_FW_MDNS}"'

  ; The release tree is ours: the launcher writes releases\COOKIE there, and
  ; that file is not in the installer's file list, so the stock uninstaller
  ; leaves it — and then cannot remove the directory either.
  Sleep 1500
  RMDir /r "$INSTDIR\rel"
!macroend
