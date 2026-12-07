// OpenSCAD GUI — desktop shell.
//
// The whole user interface is the web page in ../web. This backend only does what a
// web page cannot: run OpenSCAD and read its output, read and write files at real
// paths, and keep the preferences.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod openscad;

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

/// A private folder for temporary .scad files and renders.
#[tauri::command]
fn temp_dir() -> Result<String, String> {
    let dir = std::env::temp_dir().join("openscad-gui");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

fn prefs_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("preferences.json"))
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
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(openscad::Jobs::default())
        .setup(|app| {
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
            temp_dir,
            load_prefs,
            save_prefs,
            selftest_report,
            openscad::find_openscad,
            openscad::openscad_version,
            openscad::run_openscad,
            openscad::cancel_job,
            openscad::launch_openscad,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenSCAD GUI");
}
