//! The fonts installed on this computer, for the text font picker: family and style
//! names as OpenSCAD (fontconfig) knows them ("Liberation Sans", "Bold").

use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct FontFamily {
    family: String,
    styles: Vec<String>,
}

fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    if cfg!(windows) {
        let windir = std::env::var_os("WINDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Windows"));
        dirs.push(windir.join("Fonts"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("Microsoft").join("Windows").join("Fonts"));
        }
    } else if cfg!(target_os = "macos") {
        dirs.push(PathBuf::from("/System/Library/Fonts"));
        dirs.push(PathBuf::from("/Library/Fonts"));
        if let Some(h) = &home { dirs.push(h.join("Library/Fonts")); }
    } else {
        dirs.push(PathBuf::from("/usr/share/fonts"));
        dirs.push(PathBuf::from("/usr/local/share/fonts"));
        if let Some(h) = &home {
            dirs.push(h.join(".fonts"));
            dirs.push(h.join(".local/share/fonts"));
        }
    }
    dirs
}

fn collect(dir: &Path, out: &mut Vec<PathBuf>, depth: u32) {
    if depth > 6 { return; }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out, depth + 1);
        } else if let Some(ext) = p.extension().and_then(|x| x.to_str()) {
            if matches!(ext.to_ascii_lowercase().as_str(), "ttf" | "otf" | "ttc" | "otc") { out.push(p); }
        }
    }
}

fn name_of(face: &ttf_parser::Face, id: u16) -> Option<String> {
    let mut fallback = None;
    for n in face.names() {
        if n.name_id != id { continue; }
        if let Some(s) = n.to_string() {
            // prefer English names
            if n.language_id == 0x0409 || n.language_id == 0 { return Some(s); }
            fallback.get_or_insert(s);
        }
    }
    fallback
}

#[tauri::command]
pub fn list_fonts() -> Vec<FontFamily> {
    let mut files = Vec::new();
    for d in font_dirs() { collect(&d, &mut files, 0); }
    let mut fams: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for f in files {
        let Ok(data) = std::fs::read(&f) else { continue };
        let count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
        for i in 0..count {
            let Ok(face) = ttf_parser::Face::parse(&data, i) else { continue };
            let Some(family) = name_of(&face, 1) else { continue };
            let style = name_of(&face, 2).unwrap_or_else(|| "Regular".into());
            let styles = fams.entry(family).or_default();
            if !styles.contains(&style) { styles.push(style); }
        }
    }
    fams.into_iter()
        .filter(|(f, _)| !f.starts_with('.'))
        .map(|(family, mut styles)| {
            styles.sort_by_key(|s| (s != "Regular", s.clone()));
            FontFamily { family, styles }
        })
        .collect()
}
