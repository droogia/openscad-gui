// The slicers an STL can be sent to: UltiMaker Cura and Bambu Studio.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// "UltiMaker Cura 5.10.1" → [5, 10, 1], to take the newest of several.
fn version(name: &str) -> Vec<u32> {
    name.split(|c: char| !c.is_ascii_digit())
        .filter_map(|p| p.parse().ok())
        .collect()
}

/// The program in the newest of the folders of `root` whose name contains `word`.
fn newest(root: &Path, word: &str, exes: &[&str]) -> Option<PathBuf> {
    let mut found: Vec<(Vec<u32>, PathBuf)> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            if !name.contains(word) {
                return None;
            }
            let exe = exes.iter().map(|x| e.path().join(x)).find(|p| p.is_file())?;
            Some((version(&name), exe))
        })
        .collect();
    found.sort();
    found.pop().map(|(_, p)| p)
}

fn roots() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Ok(p) = std::env::var(var) {
            out.push(p.into());
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        out.push(PathBuf::from(local).join("Programs"));
    }
    out.dedup();
    out
}

/// Where a slicer ("cura" or "bambu") is in the usual places.
#[tauri::command]
pub fn find_slicer(which: String) -> Option<String> {
    let (word, exes, mac, names): (&str, &[&str], &[&str], &[&str]) = match which.as_str() {
        "cura" => (
            "cura",
            &["UltiMaker-Cura.exe", "Ultimaker-Cura.exe", "Cura.exe"],
            &[
                "/Applications/UltiMaker Cura.app/Contents/MacOS/UltiMaker-Cura",
                "/Applications/Ultimaker Cura.app/Contents/MacOS/Ultimaker-Cura",
            ],
            &["cura"],
        ),
        "bambu" => (
            "bambu studio",
            &["bambu-studio.exe"],
            &["/Applications/BambuStudio.app/Contents/MacOS/BambuStudio"],
            &["bambu-studio"],
        ),
        _ => return None,
    };
    let found = if cfg!(windows) {
        roots().iter().find_map(|r| newest(r, word, exes))
    } else {
        let path = std::env::var("PATH").unwrap_or_default();
        mac.iter().map(PathBuf::from).chain(
            std::env::split_paths(&path).flat_map(|d| names.iter().map(move |n| d.join(n))),
        )
        .find(|p| p.is_file())
    };
    found.map(|p| p.to_string_lossy().into_owned())
}

/// Start a program that goes on by itself (also after this one is closed).
#[tauri::command]
pub fn launch_program(exe: String, args: Vec<String>) -> Result<(), String> {
    let mut c = Command::new(&exe);
    if let Some(dir) = Path::new(&exe).parent().filter(|d| d.is_dir()) {
        c.current_dir(dir);
    }
    c.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("cannot start {exe}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_newest_version_wins() {
        let root = std::env::temp_dir().join(format!("slicers-{}", std::process::id()));
        for d in ["Ultimaker Cura 5.9.0", "UltiMaker Cura 5.10.1", "UltiMaker Cura 5.11.0", "Other"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
        }
        for d in ["Ultimaker Cura 5.9.0", "UltiMaker Cura 5.10.1", "Other"] {
            std::fs::write(root.join(d).join("UltiMaker-Cura.exe"), b"").unwrap();
        }
        let got = newest(&root, "cura", &["UltiMaker-Cura.exe"]).unwrap(); // (5.11.0 has no program)
        let _ = std::fs::remove_dir_all(&root);
        assert!(got.to_string_lossy().contains("5.10.1"));
    }
}
