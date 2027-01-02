// OpenSCAD GUI — desktop shell.
//
// The whole user interface is the web page in ../web. This backend only does what a
// web page cannot: run OpenSCAD and read its output, read and write files at real
// paths, and keep the preferences.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod openscad;
mod fonts;
mod slicers;
mod window;

use base64::Engine;
use std::path::PathBuf;
use tauri::Manager;

#[tauri::command]
fn read_text(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn write_text(path: String, text: String) -> Result<(), String> {
    std::fs::write(&path, text).map_err(|e| format!("{path}: {e}"))
}

#[tauri::command]
fn path_exists(path: String) -> bool {
    PathBuf::from(path).exists()
}

#[tauri::command]
fn read_base64(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
fn write_base64(path: String, data: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("{path}: {e}"))
}

/// A private folder for temporary .scad files and renders.
#[tauri::command]
fn temp_dir() -> Result<String, String> {
    let dir = std::env::temp_dir().join("openscad-gui");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

const PREFS_FILE: &str = "openscad-gui-preferences.json";

/// Portable use: the preferences live next to the program (e.g. next to openscad.exe)
/// when that folder can be written; otherwise in the user's configuration folder.
/// Preferences found in the user's folder are copied next to the program the first time.
fn prefs_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let user_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let user_file = user_dir.join("preferences.json");
    if let Some(exe_dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        let local = exe_dir.join(PREFS_FILE);
        if local.is_file() {
            return Ok(local);
        }
        let probe = exe_dir.join(".openscad-gui-write-test");
        if std::fs::write(&probe, b"").is_ok() {
            let _ = std::fs::remove_file(&probe);
            let old = std::fs::read(&user_file).unwrap_or_else(|_| b"{}".to_vec());
            if std::fs::write(&local, old).is_ok() {
                return Ok(local);
            }
        }
    }
    std::fs::create_dir_all(&user_dir).map_err(|e| e.to_string())?;
    Ok(user_file)
}

/// Where the preferences are kept (shown in the Preferences dialog).
#[tauri::command]
fn prefs_location(app: tauri::AppHandle) -> Result<String, String> {
    Ok(prefs_path(&app)?.to_string_lossy().into_owned())
}

/// Windows: the page needs the Microsoft Edge WebView2 Runtime. Without it the window
/// cannot open, so say so in a plain message box, with the way to install it by hand.
#[cfg(windows)]
fn webview2_present() -> bool {
    if tauri::webview_version().is_ok() {
        return true;
    }
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONWARNING, MB_YESNO, SW_SHOWNORMAL};
    const URL: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let text = w(&format!(
        "OpenSCAD GUI needs the Microsoft Edge WebView2 Runtime, which is not installed on this PC \
         (Windows 10 and 11 normally include it).\n\n\
         To install it by hand:\n\
         1. Open {URL}\n\
         2. Under \"Evergreen\", download the \"Evergreen Bootstrapper\" \
         (or the \"Evergreen Standalone Installer\" x64 for a PC without internet).\n\
         3. Run it, then start OpenSCAD GUI again.\n\n\
         Open the download page now?"
    ));
    let title = w("OpenSCAD GUI: WebView2 is missing");
    let answer = unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_YESNO | MB_ICONWARNING) };
    if answer == IDYES {
        let (op, url) = (w("open"), w(URL));
        unsafe { ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), url.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
    }
    false
}

#[cfg(not(windows))]
fn webview2_present() -> bool {
    true
}

#[tauri::command]
fn load_prefs(app: tauri::AppHandle) -> Result<String, String> {
    let path = prefs_path(&app)?;
    Ok(std::fs::read_to_string(path).unwrap_or_default())
}

#[tauri::command]
fn save_prefs(app: tauri::AppHandle, text: String) -> Result<(), String> {
    std::fs::write(prefs_path(&app)?, text).map_err(|e| e.to_string())
}

/// Open a web address in the system's browser (only http and https addresses).
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http and https addresses are opened".into());
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (op, target) = (w("open"), w(&url));
        let r = unsafe { ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) };
        if (r as isize) <= 32 {
            return Err(format!("the browser could not be started (error {})", r as isize));
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(opener).arg(&url).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
}

/// A window of its own, shown again (and brought to the front) when it is already open.
/// Window-creating commands must be `async`: on Windows a synchronous one deadlocks
/// WebView2 (a blank window and a frozen program).
fn show_window(app: &tauri::AppHandle, label: &str, url: tauri::WebviewUrl, title: &str) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    tauri::WebviewWindowBuilder::new(app, label, url)
        .title(title)
        .inner_size(1500.0, 1000.0)
        .min_inner_size(700.0, 500.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The OpenSCAD GUI cheatsheet (web/cheatsheet.html) in a window of its own.
#[tauri::command]
async fn open_cheatsheet(app: tauri::AppHandle) -> Result<(), String> {
    show_window(&app, "cheatsheet", tauri::WebviewUrl::App("cheatsheet.html".into()), "OpenSCAD GUI — cheatsheet")
}

/// The OpenSCAD cheatsheet (a web page, address from the preferences) in a window of its
/// own, reused like a named browser tab. The page gets no access to the program.
#[tauri::command]
async fn open_scad_cheatsheet(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("only http and https addresses are opened".into());
    }
    let parsed: tauri::Url = url.parse().map_err(|_| format!("not a valid address: {url}"))?;
    if let Some(w) = app.get_webview_window("scadsheet") {
        // the address may have changed in the preferences
        if w.url().map(|u| u != parsed).unwrap_or(true) {
            let _ = w.navigate(parsed.clone());
        }
    }
    show_window(&app, "scadsheet", tauri::WebviewUrl::External(parsed), "OpenSCAD cheatsheet")
}

/// Development aid: with OPENSCAD_GUI_SELFTEST=script.js the script runs in the page
/// after start-up and reports through this command, which prints and quits.
#[tauri::command]
fn selftest_report(app: tauri::AppHandle, text: String) {
    if std::env::var_os("OPENSCAD_GUI_SELFTEST").is_some() {
        println!("{text}");
        app.exit(0);
    }
}

fn main() {
    if !webview2_present() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // the main window closed: the program ends (also the cheatsheet window)
        .on_window_event(|window, event| {
            if window.label() == "main" {
                window::on_event(window, event);
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .manage(openscad::Jobs::default())
        .manage(window::State::default())
        .setup(|app| {
            if let Some(w) = app.get_webview_window("main") {
                window::restore(&w);
            }
            if let Ok(path) = std::env::var("OPENSCAD_GUI_SELFTEST") {
                let script = std::fs::read_to_string(&path)?;
                let window = app.get_webview_window("main").expect("main window");
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    let _ = window.eval(&script);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_text,
            write_text,
            path_exists,
            read_base64,
            write_base64,
            temp_dir,
            load_prefs,
            prefs_location,
            save_prefs,
            selftest_report,
            open_url,
            open_cheatsheet,
            open_scad_cheatsheet,
            openscad::find_openscad,
            openscad::openscad_version,
            openscad::run_openscad,
            openscad::cancel_job,
            openscad::launch_openscad,
            fonts::list_fonts,
            slicers::find_slicer,
            slicers::launch_program,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenSCAD GUI");
}
