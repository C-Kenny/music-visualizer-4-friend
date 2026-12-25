//! UserPaths.pde: where the app keeps the user's files (the live shader,
//! skybox packs, settings), shared with the Java app: MV_USER_DATA_DIR
//! if set (run.sh sets it in dev), else the usual per-OS folder.

use std::path::PathBuf;

pub fn user_data_dir() -> PathBuf {
    let dir = match std::env::var("MV_USER_DATA_DIR") {
        Ok(d) if !d.is_empty() => PathBuf::from(d),
        _ => {
            let home = std::env::var("HOME")
                .or_else(|_| std::env::var("USERPROFILE"))
                .unwrap_or_else(|_| ".".into());
            if cfg!(windows) {
                match std::env::var("APPDATA") {
                    Ok(a) if !a.is_empty() => PathBuf::from(a).join("MusicVisualizer"),
                    _ => PathBuf::from(home).join("AppData/Roaming/MusicVisualizer"),
                }
            } else if cfg!(target_os = "macos") {
                PathBuf::from(home).join("Library/Application Support/MusicVisualizer")
            } else {
                match std::env::var("XDG_CONFIG_HOME") {
                    Ok(x) if !x.is_empty() => PathBuf::from(x).join("music-visualizer"),
                    _ => PathBuf::from(home).join(".config/music-visualizer"),
                }
            }
        }
    };
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn user_data_path(name: &str) -> PathBuf {
    user_data_dir().join(name)
}
