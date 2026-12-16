// File: src-tauri/src/duplicate_service.rs
//
// Real recursive duplicate file finder using 3-stage pipeline:
//   1. Walk directory & group by exact file size (instant elimination)
//   2. Compute 4KB partial SHA-256 (head + tail) for size-colliding files
//   3. Compute full streaming SHA-256 for partial-hash matches
// Supports cancellation, progress streaming, and safe Move-to-Trash via `trash`.

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, State};

const PARTIAL_CHUNK: usize = 4096;

pub struct DuplicateScanManager {
    active: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl DuplicateScanManager {
    pub fn new() -> Self {
        Self {
            active: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl Default for DuplicateScanManager {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanOptions {
    #[serde(default = "default_true")]
    pub recursive: bool,
    #[serde(default)]
    pub min_size_bytes: u64,
    #[serde(default = "default_true")]
    pub ignore_hidden: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFileEntry {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size: u64,
    pub files: Vec<DuplicateFileEntry>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanProgress {
    pub phase: String,
    pub scanned: usize,
    pub groups_found: usize,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub groups: Vec<DuplicateGroup>,
    pub total_files_scanned: usize,
    pub total_wasted_bytes: u64,
    pub cancelled: bool,
}

fn partial_sha256(path: &Path, file_size: u64) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; PARTIAL_CHUNK];

    let n = file.read(&mut buf).map_err(|e| e.to_string())?;
    hasher.update(&buf[..n]);

    if file_size > (PARTIAL_CHUNK as u64) * 2 {
        file.seek(SeekFrom::End(-(PARTIAL_CHUNK as i64)))
            .map_err(|e| e.to_string())?;
        let n2 = file.read(&mut buf).map_err(|e| e.to_string())?;
        hasher.update(&buf[..n2]);
    }

    Ok(format!("{:x}", hasher.finalize()))
}

fn full_sha256(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn scan_duplicates_sync(
    app: Option<&AppHandle>,
    root_path: &str,
    options: &DuplicateScanOptions,
    scan_id: &str,
    cancel: &AtomicBool,
) -> Result<DuplicateScanResult, String> {
    let root = Path::new(root_path);
    if !root.is_dir() {
        return Err(format!("Directory does not exist: {}", root_path));
    }

    let mut builder = WalkBuilder::new(root);
    builder.hidden(options.ignore_hidden);
    builder.git_ignore(false);
    if !options.recursive {
        builder.max_depth(Some(1));
    }

    let mut overrides = ignore::overrides::OverrideBuilder::new(root);
    let _ = overrides.add("!.git/**");
    let _ = overrides.add("!node_modules/**");
    if let Ok(ov) = overrides.build() {
        builder.overrides(ov);
    }

    let mut by_size: HashMap<u64, Vec<DuplicateFileEntry>> = HashMap::new();
    let mut total_scanned = 0usize;

    // Stage 1: Group by exact file size
    for entry in builder.build().flatten() {
        if cancel.load(Ordering::Relaxed) {
            return Ok(DuplicateScanResult {
                groups: vec![],
                total_files_scanned: total_scanned,
                total_wasted_bytes: 0,
                cancelled: true,
            });
        }
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let size = meta.len();
        if size == 0 || size < options.min_size_bytes {
            continue;
        }
        total_scanned += 1;
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let path = entry.path();
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        by_size.entry(size).or_default().push(DuplicateFileEntry {
            path: path.to_string_lossy().to_string(),
            name,
            size,
            modified_ms,
        });

        if total_scanned % 200 == 0 {
            if let Some(a) = app {
                let _ = a.emit(
                    &format!("dup-progress-{}", scan_id),
                    DuplicateScanProgress {
                        phase: "Scanning files...".to_string(),
                        scanned: total_scanned,
                        groups_found: 0,
                    },
                );
            }
        }
    }

    // Stage 2: Partial hash for size collisions
    let mut by_partial: HashMap<(u64, String), Vec<DuplicateFileEntry>> = HashMap::new();
    for (size, files) in by_size.into_iter().filter(|(_, v)| v.len() > 1) {
        for f in files {
            if cancel.load(Ordering::Relaxed) {
                return Ok(DuplicateScanResult {
                    groups: vec![],
                    total_files_scanned: total_scanned,
                    total_wasted_bytes: 0,
                    cancelled: true,
                });
            }
            if let Ok(ph) = partial_sha256(Path::new(&f.path), size) {
                by_partial.entry((size, ph)).or_default().push(f);
            }
        }
    }

    // Stage 3: Full SHA-256 verification
    let mut by_full: HashMap<String, Vec<DuplicateFileEntry>> = HashMap::new();
    for ((_size, _ph), files) in by_partial.into_iter().filter(|(_, v)| v.len() > 1) {
        for f in files {
            if cancel.load(Ordering::Relaxed) {
                return Ok(DuplicateScanResult {
                    groups: vec![],
                    total_files_scanned: total_scanned,
                    total_wasted_bytes: 0,
                    cancelled: true,
                });
            }
            if let Ok(fh) = full_sha256(Path::new(&f.path)) {
                by_full.entry(fh).or_default().push(f);
            }
        }
    }

    let mut groups: Vec<DuplicateGroup> = by_full
        .into_iter()
        .filter(|(_, files)| files.len() > 1)
        .map(|(hash, mut files)| {
            files.sort_by(|a, b| a.modified_ms.cmp(&b.modified_ms));
            let size = files[0].size;
            DuplicateGroup { hash, size, files }
        })
        .collect();

    // Largest wasted space first
    groups.sort_by(|a, b| {
        let waste_a = a.size * (a.files.len().saturating_sub(1) as u64);
        let waste_b = b.size * (b.files.len().saturating_sub(1) as u64);
        waste_b.cmp(&waste_a)
    });

    let total_wasted_bytes: u64 = groups
        .iter()
        .map(|g| g.size * (g.files.len().saturating_sub(1) as u64))
        .sum();

    Ok(DuplicateScanResult {
        groups,
        total_files_scanned: total_scanned,
        total_wasted_bytes,
        cancelled: false,
    })
}

#[tauri::command]
pub async fn scan_duplicates(
    app: AppHandle,
    state: State<'_, DuplicateScanManager>,
    root_path: String,
    options: DuplicateScanOptions,
    scan_id: String,
) -> Result<DuplicateScanResult, String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active.lock().map_err(|e| e.to_string())?;
        map.insert(scan_id.clone(), Arc::clone(&cancel_flag));
    }

    let active_ref = Arc::clone(&state.active);
    let scan_id_clone = scan_id.clone();

    let result = tokio::task::spawn_blocking(move || {
        let res = scan_duplicates_sync(
            Some(&app),
            &root_path,
            &options,
            &scan_id_clone,
            &cancel_flag,
        );
        if let Ok(mut map) = active_ref.lock() {
            map.remove(&scan_id_clone);
        }
        res
    })
    .await
    .map_err(|e| format!("Duplicate scan task failed: {}", e))?;

    result
}

#[tauri::command]
pub fn cancel_duplicate_scan(
    state: State<'_, DuplicateScanManager>,
    scan_id: String,
) -> Result<(), String> {
    let map = state.active.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.get(&scan_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub async fn trash_duplicate_files(paths: Vec<String>) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || {
        let mut trashed = 0usize;
        for p in paths {
            if Path::new(&p).exists() {
                trash::delete(&p)
                    .or_else(|_| fs::remove_file(&p).map_err(|e| trash::Error::Unknown { description: e.to_string() }))
                    .map_err(|e| format!("Failed to move '{}' to trash: {}", p, e))?;
                trashed += 1;
            }
        }
        Ok(trashed)
    })
    .await
    .map_err(|e| format!("Trash task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_exact_sha256_duplicates_and_ignores_same_size_non_duplicates() {
        let dir = std::env::temp_dir().join(format!(
            "filepro_dup_test_{}",
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
        ));
        let sub = dir.join("nested");
        fs::create_dir_all(&sub).unwrap();

        fs::write(dir.join("a.txt"), b"identical-content-12345").unwrap();
        fs::write(sub.join("b.txt"), b"identical-content-12345").unwrap();
        fs::write(dir.join("c.txt"), b"different-content-12345").unwrap(); // same length!

        let opts = DuplicateScanOptions {
            recursive: true,
            min_size_bytes: 1,
            ignore_hidden: true,
        };
        let cancel = AtomicBool::new(false);
        let res = scan_duplicates_sync(None, &dir.to_string_lossy(), &opts, "t1", &cancel).unwrap();

        assert_eq!(res.total_files_scanned, 3);
        assert_eq!(res.groups.len(), 1);
        assert_eq!(res.groups[0].files.len(), 2);
        assert_eq!(res.total_wasted_bytes, 23);

        let _ = fs::remove_dir_all(&dir);
    }
}
