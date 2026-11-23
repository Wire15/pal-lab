//! Local (Steam-style) save-folder scanner: resolves an ambiguous path — a
//! world folder, a file inside one (e.g. `Level.sav`), or an ancestor folder
//! like `.../SaveGames/<steamid>/` — to the loadable world(s) beneath it.
//!
//! Palworld's local save tree nests several GUID-named folders per Steam id,
//! and a world that was "deleted" in-game often leaves a husk folder behind
//! (a `backup/` subdir and/or `LocalData.sav`/`WorldOption.sav`, but no
//! `Level.sav`). The OS folder picker shows only GUIDs, so neither a human nor
//! a blind path guess can tell a loadable world from a husk — this scan does.
//! Read-only, like the rest of this crate.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::characters::parse_world_name;
use crate::compress::decompress_sav;
use crate::SaveError;

/// How many levels below the start dir to search when it is not itself a
/// world. Covers the deepest real layout, `Saved -> SaveGames -> <steamid> ->
/// <world>` (3 levels under `Saved`).
const MAX_DEPTH: u32 = 3;

/// One discovered local world folder, for a save-picker UI.
#[derive(Debug, Clone)]
pub struct LocalWorld {
    /// The world's folder (contains `Level.sav`).
    pub dir: PathBuf,
    /// World name from `LevelMeta.sav`, or `None` when absent/unparseable.
    pub world_name: Option<String>,
    /// `Level.sav`'s last-modified time, unix milliseconds (0 if unreadable).
    pub mtime_ms: u64,
}

/// Resolve `path` to every loadable world beneath it, newest first.
///
/// - A file path (e.g. pointed straight at `Level.sav`) starts from its
///   parent directory.
/// - If the start directory itself holds `Level.sav`, it IS the world: return
///   exactly that one, without scanning siblings.
/// - Otherwise walk descendants up to [`MAX_DEPTH`] levels deep, collecting
///   every directory that holds `Level.sav`. A directory named `backup`
///   (case-insensitive) is never descended into, and a directory that is
///   itself a world is never descended into either (so a world's own
///   `backup/` subtree — old `Level.sav` snapshots — never surfaces as a
///   separate pick).
/// - A nonexistent start path is an error whose `Display` starts with `Save
///   not found:`; an existing directory with zero worlds returns `Ok(vec![])`.
pub fn scan_local_worlds(path: &Path) -> Result<Vec<LocalWorld>, SaveError> {
    let start = if path.is_file() {
        path.parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| path.to_path_buf())
    } else {
        path.to_path_buf()
    };

    match std::fs::metadata(&start) {
        Ok(m) if m.is_dir() => {}
        _ => return Err(SaveError::NotFound(path.display().to_string())),
    }

    if start.join("Level.sav").is_file() {
        return Ok(vec![load_world(&start)]);
    }

    let mut out = Vec::new();
    walk(&start, MAX_DEPTH, &mut out);
    out.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
    Ok(out)
}

/// Recurse into `dir`'s child directories looking for worlds, `depth_left`
/// levels at most (inclusive of `dir`'s direct children). Unreadable
/// directories are skipped rather than failing the whole scan — a permission
/// hiccup on one sibling shouldn't hide the others.
fn walk(dir: &Path, depth_left: u32, out: &mut Vec<LocalWorld>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.eq_ignore_ascii_case("backup") {
            continue;
        }
        if p.join("Level.sav").is_file() {
            out.push(load_world(&p));
            continue;
        }
        if depth_left > 1 {
            walk(&p, depth_left - 1, out);
        }
    }
}

/// Build a [`LocalWorld`] for a directory already confirmed to hold
/// `Level.sav`. Best-effort: a missing/corrupt `LevelMeta.sav` yields
/// `world_name: None` rather than failing the whole scan, and an unreadable
/// `Level.sav` mtime defaults to 0 (sorts last) for the same reason.
fn load_world(dir: &Path) -> LocalWorld {
    let mtime_ms = std::fs::metadata(dir.join("Level.sav"))
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let world_name = std::fs::read(dir.join("LevelMeta.sav"))
        .ok()
        .and_then(|bytes| decompress_sav(&bytes).ok())
        .and_then(|blob| parse_world_name(&blob).ok().flatten());
    LocalWorld {
        dir: dir.to_path_buf(),
        world_name,
        mtime_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// One isolated scratch dir per test, cleaned up on drop so a failed test
    /// never leaks state into the next run.
    struct TmpDir(PathBuf);

    impl TmpDir {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "pal-save-local-worlds-{label}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir_all(&dir).expect("create tmp dir");
            TmpDir(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TmpDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// Write a minimal world dir at `dir`: a `Level.sav` (content irrelevant —
    /// `load_world` never parses it) and no `LevelMeta.sav`, so `world_name`
    /// is `None`. Sleeps briefly first so sequential worlds in one test get
    /// distinct mtimes (ordering tests rely on this).
    fn make_world(dir: &Path) {
        std::thread::sleep(Duration::from_millis(30));
        std::fs::create_dir_all(dir).expect("create world dir");
        std::fs::write(dir.join("Level.sav"), b"stub").expect("write Level.sav");
    }

    /// A husk: the game deleted the world but left `backup/` + `LocalData.sav`
    /// behind, with no `Level.sav` at the top level.
    fn make_husk(dir: &Path) {
        std::fs::create_dir_all(dir.join("backup")).expect("create husk backup dir");
        std::fs::write(dir.join("backup").join("Level.sav"), b"old")
            .expect("write backup Level.sav");
        std::fs::write(dir.join("LocalData.sav"), b"stub").expect("write LocalData.sav");
    }

    #[test]
    fn file_path_resolves_to_parent() {
        let tmp = TmpDir::new("file-path");
        make_world(tmp.path());
        let worlds =
            scan_local_worlds(&tmp.path().join("Level.sav")).expect("scan");
        assert_eq!(worlds.len(), 1);
        assert_eq!(worlds[0].dir, tmp.path());
    }

    #[test]
    fn direct_world_dir_returns_itself() {
        let tmp = TmpDir::new("direct-world");
        make_world(tmp.path());
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        assert_eq!(worlds.len(), 1);
        assert_eq!(worlds[0].dir, tmp.path());
    }

    #[test]
    fn steamid_parent_returns_only_real_worlds_and_skips_husks() {
        let tmp = TmpDir::new("steamid-parent");
        make_world(&tmp.path().join("WORLD-AAAA"));
        make_husk(&tmp.path().join("WORLD-BBBB-husk"));
        make_world(&tmp.path().join("WORLD-CCCC"));
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        let dirs: Vec<_> = worlds.iter().map(|w| w.dir.clone()).collect();
        assert_eq!(dirs.len(), 2, "husk must not be reported as a world");
        assert!(dirs.contains(&tmp.path().join("WORLD-AAAA")));
        assert!(dirs.contains(&tmp.path().join("WORLD-CCCC")));
    }

    #[test]
    fn backup_subtree_with_a_level_sav_is_ignored() {
        let tmp = TmpDir::new("backup-subtree");
        make_husk(tmp.path());
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        assert!(
            worlds.is_empty(),
            "a Level.sav living only under backup/ must not count as a world"
        );
    }

    #[test]
    fn depth_four_world_is_not_found() {
        let tmp = TmpDir::new("depth-four");
        // Saved -> SaveGames -> <steamid> -> <extra> -> <world>: 4 levels
        // below `Saved`, one past MAX_DEPTH.
        make_world(
            &tmp.path()
                .join("SaveGames")
                .join("steamid")
                .join("extra")
                .join("world"),
        );
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        assert!(worlds.is_empty(), "a world 4 levels deep must not be found");
    }

    #[test]
    fn nonexistent_path_errors_with_save_not_found_prefix() {
        let tmp = TmpDir::new("nonexistent");
        let missing = tmp.path().join("does-not-exist");
        let err = scan_local_worlds(&missing).expect_err("must error");
        let msg = err.to_string();
        assert!(
            msg.starts_with("Save not found:"),
            "unexpected message: {msg}"
        );
        assert!(msg.contains(&missing.display().to_string()));
    }

    #[test]
    fn existing_dir_with_zero_worlds_returns_empty_ok() {
        let tmp = TmpDir::new("empty-dir");
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        assert!(worlds.is_empty());
    }

    #[test]
    fn ordering_newest_first() {
        let tmp = TmpDir::new("ordering");
        make_world(&tmp.path().join("WORLD-OLD"));
        make_world(&tmp.path().join("WORLD-NEW"));
        let worlds = scan_local_worlds(tmp.path()).expect("scan");
        assert_eq!(worlds.len(), 2);
        assert_eq!(worlds[0].dir, tmp.path().join("WORLD-NEW"));
        assert_eq!(worlds[1].dir, tmp.path().join("WORLD-OLD"));
    }
}
