//! The two things the shell needs from Windows itself, and nothing else.
//!
//! Both are deliberately small and failure-tolerant: if either API misbehaves
//! the app must still boot. A missing job object costs an orphan `erl.exe`
//! after a crash; a failed elevation probe costs one confusing update button.
//! Neither is worth refusing to start over.

/// Put the BEAM — and everything it spawns — into a job object that is killed
/// when this process's handle closes, i.e. when the shell dies however it dies.
///
/// This is the crash case, which no other mechanism covers: a `Quit` drains the
/// BEAM through ElixirKit and the installer `taskkill`s as a backstop, but a
/// shell killed from Task Manager would otherwise leave `erl.exe` holding port
/// 4000 and `sqlite3_nif.dll`, which then blocks the next update.
#[cfg(windows)]
pub fn adopt_child(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return false;
        }

        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

        let applied = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );

        if applied == 0 {
            let _ = CloseHandle(job);
            return false;
        }

        let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);

        if process.is_null() {
            let _ = CloseHandle(job);
            return false;
        }

        let assigned = AssignProcessToJobObject(job, process);
        let _ = CloseHandle(process);

        // The job handle is deliberately leaked: closing it is the kill signal,
        // the kernel closes it when this process exits, and that is exactly the
        // behaviour wanted.
        assigned != 0
    }
}

#[cfg(not(windows))]
pub fn adopt_child(_pid: u32) -> bool {
    false
}

/// Whether this process could get an installer past UAC.
///
/// `TokenElevationType` alone is not enough: `Default` is returned both for a
/// standard user and for an administrator on a machine with UAC switched off,
/// which are opposite answers. `TokenElevation` disambiguates them.
#[cfg(windows)]
#[allow(non_upper_case_globals)] // windows-sys names these in camel case
pub fn can_approve_elevation() -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenElevation, TokenElevationType, TokenElevationTypeDefault,
        TokenElevationTypeFull, TokenElevationTypeLimited, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    unsafe {
        let mut token = std::ptr::null_mut();

        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }

        let mut kind = TokenElevationTypeDefault;
        let mut returned = 0u32;

        let ok = GetTokenInformation(
            token,
            TokenElevationType,
            &mut kind as *mut _ as *mut core::ffi::c_void,
            std::mem::size_of_val(&kind) as u32,
            &mut returned,
        );

        if ok == 0 {
            let _ = CloseHandle(token);
            return false;
        }

        let answer = match kind {
            TokenElevationTypeFull | TokenElevationTypeLimited => true,
            _ => {
                let mut elevation: TOKEN_ELEVATION = std::mem::zeroed();

                let ok = GetTokenInformation(
                    token,
                    TokenElevation,
                    &mut elevation as *mut _ as *mut core::ffi::c_void,
                    std::mem::size_of_val(&elevation) as u32,
                    &mut returned,
                );

                ok != 0 && elevation.TokenIsElevated != 0
            }
        };

        let _ = CloseHandle(token);
        answer
    }
}

#[cfg(not(windows))]
pub fn can_approve_elevation() -> bool {
    // No UAC. macOS may still refuse to replace a bundle the user cannot write,
    // which the updater surfaces as an error rather than a prompt.
    true
}
