//! MusicLibrary.pde, simplified: every audio file under the music folder.
//! Folder: $MV_MUSIC_DIR, else ~/Music (what run.sh plays from).

use std::path::{Path, PathBuf};

pub const AUDIO_EXTENSIONS: &[&str] = &["mp3", "flac", "ogg", "oga", "wav", "m4a", "aac", "mp4"];

pub fn is_audio(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn collect(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect(&p, out, depth + 1);
        } else if is_audio(&p) {
            out.push(p);
        }
    }
}

pub fn find_songs() -> Vec<PathBuf> {
    let dir = std::env::var("MV_MUSIC_DIR")
        .map(PathBuf::from)
        .ok()
        .or_else(|| {
            std::env::var("HOME")
                .ok()
                .map(|h| PathBuf::from(h).join("Music"))
        });
    let mut out = Vec::new();
    if let Some(d) = dir {
        collect(&d, &mut out, 0);
    }
    out.sort();
    out
}

/// Files and folders from the command line, expanded to songs.
pub fn expand(args: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for a in args {
        if a.is_dir() {
            collect(a, &mut out, 0);
        } else {
            out.push(a.clone());
        }
    }
    out
}
