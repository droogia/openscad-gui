// OpenSCAD as an external process (spec §2).

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
pub struct Jobs {
    /// Command-line runs in progress, by job id.
    running: Arc<Mutex<HashMap<String, Child>>>,
    /// The OpenSCAD application started by "Open in OpenSCAD": (file, process).
    gui: Mutex<Vec<(String, Child)>>,
}

#[derive(Serialize)]
pub struct RunResult {
    code: i32,
    stdout: String,
    stderr: String,
    cancelled: bool,
}

/// A command that does not open a console window on Windows.
fn command(exe: &Path) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c
}

/// On Windows openscad.exe is a GUI program; the console wrapper openscad.com next to it
/// is the one whose output can be read. Use it for command-line runs when present.
fn cli_exe(exe: &str) -> PathBuf {
    let p = PathBuf::from(exe);
    if cfg!(windows) {
        let is_exe = p
            .extension()
            .map(|e| e.eq_ignore_ascii_case("exe"))
            .unwrap_or(false);
        if is_exe {
            let com = p.with_extension("com");
            if com.exists() {
                return com;
            }
        }
    }
    p
}

fn candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    // portable use: OpenSCAD in the same folder as this program comes first
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        out.push(dir.join(if cfg!(windows) { "openscad.exe" } else { "openscad" }));
    }
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
            if let Ok(pf) = std::env::var(var) {
                let pf = PathBuf::from(pf);
                out.push(pf.join("OpenSCAD (Nightly)").join("openscad.exe"));
                out.push(pf.join("OpenSCAD").join("openscad.exe"));
            }
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join("Programs").join("OpenSCAD").join("openscad.exe"));
        }
    } else if cfg!(target_os = "macos") {
        out.push("/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD".into());
        out.push("/Applications/OpenSCAD-Nightly.app/Contents/MacOS/OpenSCAD".into());
    }
    if let Ok(path) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path) {
            for name in ["openscad-nightly", "openscad", "openscad.exe"] {
                out.push(dir.join(name));
            }
        }
    }
    out.push("/snap/bin/openscad".into());
    out
}

#[tauri::command]
pub fn find_openscad() -> Option<String> {
    candidates()
        .into_iter()
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

/// Run a child to completion, unless the job is cancelled from cancel_job.
fn run_blocking(
    running: Arc<Mutex<HashMap<String, Child>>>,
    exe: String,
    args: Vec<String>,
    job: String,
) -> Result<RunResult, String> {
    let exe_path = cli_exe(&exe);
    let mut child = command(&exe_path)
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start {}: {e}", exe_path.display()))?;

    let mut out_pipe = child.stdout.take().unwrap();
    let mut err_pipe = child.stderr.take().unwrap();
    let out_t = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = out_pipe.read_to_end(&mut s);
        String::from_utf8_lossy(&s).into_owned()
    });
    let err_t = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = err_pipe.read_to_end(&mut s);
        String::from_utf8_lossy(&s).into_owned()
    });

    running.lock().unwrap().insert(job.clone(), child);
    let (code, cancelled) = loop {
        {
            let mut map = running.lock().unwrap();
            match map.get_mut(&job) {
                None => break (-1, true), // removed and killed by cancel_job
                Some(c) => {
                    if let Ok(Some(status)) = c.try_wait() {
                        map.remove(&job);
                        break (status.code().unwrap_or(-1), false);
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(40));
    };
    let stdout = out_t.join().unwrap_or_default();
    let stderr = err_t.join().unwrap_or_default();
    Ok(RunResult { code, stdout, stderr, cancelled })
}

#[tauri::command]
pub async fn run_openscad(
    state: tauri::State<'_, Jobs>,
    exe: String,
    args: Vec<String>,
    job: String,
) -> Result<RunResult, String> {
    let running = state.running.clone();
    tauri::async_runtime::spawn_blocking(move || run_blocking(running, exe, args, job))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn cancel_job(state: tauri::State<'_, Jobs>, job: String) {
    if let Some(mut child) = state.running.lock().unwrap().remove(&job) {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[tauri::command]
pub async fn openscad_version(state: tauri::State<'_, Jobs>, exe: String) -> Result<String, String> {
    let running = state.running.clone();
    let r = tauri::async_runtime::spawn_blocking(move || {
        run_blocking(running, exe, vec!["--version".into()], "version".into())
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(format!("{}{}", r.stderr, r.stdout))
}

/// Start the OpenSCAD application on a file, unless the one we started is still open.
#[tauri::command]
pub fn launch_openscad(state: tauri::State<'_, Jobs>, exe: String, file: String) -> Result<String, String> {
    let mut gui = state.gui.lock().unwrap();
    gui.retain_mut(|(_, c)| matches!(c.try_wait(), Ok(None)));
    if gui.iter().any(|(f, _)| f == &file) {
        return Ok("running".into());
    }
    let child = Command::new(&exe)
        .arg(&file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("cannot start {exe}: {e}"))?;
    gui.push((file, child));
    Ok("started".into())
}
