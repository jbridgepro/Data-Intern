use tauri::{AppHandle, Emitter};
use serde::{Serialize, Deserialize};
use walkdir::WalkDir;
use std::fs;
use std::path::{Path, PathBuf};
use std::collections::HashMap;
use std::io::{BufReader, Read};

// ── Public event payload types ────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedFile {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub extension: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub modified_ms: u64,
    pub simple_hash: String,
    pub is_duplicate: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub scanned: usize,
    pub total: usize,
    pub current_file: String,
    pub percent: u8,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub run_id: String,
    pub dir_path: String,
    pub mode: String,
    pub service_type: String,
    pub files: Vec<ScannedFile>,
    pub total: usize,
    pub duplicate_count: usize,
    pub error_count: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CurationCheckpoint {
    pub run_id: String,
    pub dir_path: String,
    pub mode: String,
    pub service_type: String,
    pub files: Vec<ScannedFile>,
    pub last_processed_index: usize,
    pub processed_asset_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostPreview {
    pub file_count: usize,
    pub image_count: usize,
    pub estimated_ai_calls: usize,
    pub estimated_cost_cents: u32,
}

// ── Tauri commands ────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn start_curation_scan(
    app: AppHandle,
    run_id: String,
    dir_path: String,
    mode: String,
    service_type: String,
) -> Result<(), String> {
    let run_id_clone = run_id.clone();
    let dir_path_clone = dir_path.clone();
    let mode_clone = mode.clone();
    let service_type_clone = service_type.clone();

    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = run_scan(app, run_id_clone, dir_path_clone, mode_clone, service_type_clone) {
            eprintln!("[curator] Scan failed: {}", e);
        }
    });

    Ok(())
}

#[tauri::command]
pub async fn resume_curation_scan(
    app: AppHandle,
    run_id: String,
) -> Result<(), String> {
    let checkpoint_path = get_checkpoint_path(&run_id)?;
    let data = fs::read_to_string(&checkpoint_path)
        .map_err(|e| format!("Cannot read checkpoint: {}", e))?;
    let checkpoint: CurationCheckpoint = serde_json::from_str(&data)
        .map_err(|e| format!("Invalid checkpoint JSON: {}", e))?;

    let run_id_clone = run_id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        // Re-emit the already-scanned file list so the frontend can resume from last index
        let _ = app.emit(
            &format!("curator-scan-done-{}", run_id_clone),
            &ScanResult {
                run_id: checkpoint.run_id,
                dir_path: checkpoint.dir_path,
                mode: checkpoint.mode,
                service_type: checkpoint.service_type,
                total: checkpoint.files.len(),
                duplicate_count: checkpoint.files.iter().filter(|f| f.is_duplicate).count(),
                error_count: 0,
                files: checkpoint.files,
            },
        );
    });

    Ok(())
}

#[tauri::command]
pub async fn cancel_curation_scan(run_id: String) -> Result<(), String> {
    // Write a sentinel file; scan loop checks for it
    let dir = get_checkpoint_dir()?;
    let cancel_path = dir.join(format!("{}.cancel", run_id));
    fs::write(&cancel_path, "").map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn update_curation_checkpoint(
    run_id: String,
    last_processed_index: usize,
    processed_asset_ids: Vec<String>,
) -> Result<(), String> {
    let checkpoint_path = get_checkpoint_path(&run_id)?;
    let data = fs::read_to_string(&checkpoint_path)
        .map_err(|e| format!("Cannot read checkpoint: {}", e))?;
    let mut checkpoint: CurationCheckpoint = serde_json::from_str(&data)
        .map_err(|e| format!("Invalid checkpoint: {}", e))?;

    checkpoint.last_processed_index = last_processed_index;
    checkpoint.processed_asset_ids = processed_asset_ids;
    checkpoint.updated_at = chrono_now();

    let json = serde_json::to_string(&checkpoint).map_err(|e| e.to_string())?;
    fs::write(&checkpoint_path, json).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn get_curation_checkpoint(
    run_id: String,
) -> Result<Option<CurationCheckpoint>, String> {
    let checkpoint_path = match get_checkpoint_path(&run_id) {
        Ok(p) => p,
        Err(_) => return Ok(None),
    };
    if !checkpoint_path.exists() {
        return Ok(None);
    }
    let data = fs::read_to_string(&checkpoint_path).map_err(|e| e.to_string())?;
    let checkpoint: CurationCheckpoint = serde_json::from_str(&data).map_err(|e| e.to_string())?;
    Ok(Some(checkpoint))
}

#[tauri::command]
pub async fn estimate_curation_cost(
    dir_path: String,
    mode: String,
) -> Result<CostPreview, String> {
    let (file_count, image_count) = count_files_fast(&dir_path)?;
    let estimated_ai_calls = match mode.as_str() {
        "fast_sort" => 0,
        "smart_sort" => (image_count as f64 * 0.4).ceil() as usize,
        _ => image_count, // deep_ai_review
    };
    let cost_per_call_cents: u32 = match mode.as_str() {
        "smart_sort" => 1,
        "deep_ai_review" => 2,
        _ => 0,
    };
    Ok(CostPreview {
        file_count,
        image_count,
        estimated_ai_calls,
        estimated_cost_cents: (estimated_ai_calls as u32) * cost_per_call_cents,
    })
}

// ── Core scan logic ───────────────────────────────────────────────────────────

fn run_scan(
    app: AppHandle,
    run_id: String,
    dir_path: String,
    mode: String,
    service_type: String,
) -> Result<(), String> {
    let cancel_path = {
        let dir = get_checkpoint_dir()?;
        dir.join(format!("{}.cancel", run_id))
    };

    // Stage: scanning
    let _ = app.emit(&format!("curator-stage-{}", run_id), "scanning");

    // Collect files first to get a total count for progress
    let all_entries: Vec<PathBuf> = WalkDir::new(&dir_path)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter(|e| is_supported_media(e.path()))
        .map(|e| e.path().to_path_buf())
        .collect();

    let total = all_entries.len();
    let mut files: Vec<ScannedFile> = Vec::with_capacity(total);
    let mut hash_counts: HashMap<String, usize> = HashMap::new();
    let mut error_count = 0usize;

    // Stage: extracting_metadata
    let _ = app.emit(&format!("curator-stage-{}", run_id), "extracting_metadata");

    for (i, path) in all_entries.iter().enumerate() {
        // Check for cancellation
        if cancel_path.exists() {
            let _ = fs::remove_file(&cancel_path);
            let _ = app.emit(&format!("curator-stage-{}", run_id), "cancelled");
            return Ok(());
        }

        let file_name = path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();

        let extension = path.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();

        let meta = match fs::metadata(path) {
            Ok(m) => m,
            Err(_) => { error_count += 1; continue; }
        };

        let size = meta.len();
        let modified_ms = meta.modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let mime_type = extension_to_mime(&extension);
        let (width, height) = read_image_dimensions(path).unwrap_or((0, 0));

        let simple_hash = format!("{}-{}", file_name, size);
        let count = hash_counts.entry(simple_hash.clone()).or_insert(0);
        *count += 1;

        let percent = ((i + 1) as f64 / total as f64 * 100.0) as u8;
        let _ = app.emit(
            &format!("curator-progress-{}", run_id),
            &ScanProgress {
                scanned: i + 1,
                total,
                current_file: file_name.clone(),
                percent,
                stage: "extracting_metadata".to_string(),
            },
        );

        files.push(ScannedFile {
            path: path.to_string_lossy().to_string(),
            name: file_name,
            size,
            extension,
            mime_type,
            width,
            height,
            modified_ms,
            simple_hash,
            is_duplicate: false, // filled in next pass
        });
    }

    // Stage: detecting_duplicates — mark duplicates
    let _ = app.emit(&format!("curator-stage-{}", run_id), "detecting_duplicates");
    let mut duplicate_count = 0usize;
    for file in files.iter_mut() {
        if hash_counts.get(&file.simple_hash).copied().unwrap_or(0) > 1 {
            file.is_duplicate = true;
            duplicate_count += 1;
        }
    }

    // Write checkpoint
    if let Ok(checkpoint_path) = get_checkpoint_path(&run_id) {
        let checkpoint = CurationCheckpoint {
            run_id: run_id.clone(),
            dir_path: dir_path.clone(),
            mode: mode.clone(),
            service_type: service_type.clone(),
            files: files.clone(),
            last_processed_index: 0,
            processed_asset_ids: vec![],
            created_at: chrono_now(),
            updated_at: chrono_now(),
        };
        if let Ok(json) = serde_json::to_string(&checkpoint) {
            let _ = fs::write(&checkpoint_path, json);
        }
    }

    // Emit final result for frontend to start AI processing
    let _ = app.emit(
        &format!("curator-scan-done-{}", run_id),
        &ScanResult {
            run_id,
            dir_path,
            mode,
            service_type,
            files,
            total,
            duplicate_count,
            error_count,
        },
    );

    Ok(())
}

// ── Helper functions ──────────────────────────────────────────────────────────

fn get_checkpoint_dir() -> Result<PathBuf, String> {
    let home = dirs_next::home_dir()
        .ok_or_else(|| "Cannot locate home directory".to_string())?;
    let dir = home.join(".projectfile-pro").join("curator-runs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn get_checkpoint_path(run_id: &str) -> Result<PathBuf, String> {
    let dir = get_checkpoint_dir()?;
    Ok(dir.join(format!("{}.json", run_id)))
}

fn is_supported_media(path: &Path) -> bool {
    let ext = path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    matches!(
        ext.as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "tiff" | "tif" | "bmp" |
        "heic" | "heif" | "avif" |
        "cr2" | "cr3" | "nef" | "arw" | "raf" | "orf" | "rw2" | "dng" |
        "mp4" | "mov" | "avi" | "mkv" | "mts" | "m2ts" | "wmv" | "flv" |
        "pdf" | "psd" | "ai" | "svg"
    )
}

fn extension_to_mime(ext: &str) -> String {
    match ext {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "tiff" | "tif" => "image/tiff",
        "bmp" => "image/bmp",
        "heic" | "heif" => "image/heic",
        "avif" => "image/avif",
        "cr2" | "cr3" => "image/x-canon-cr2",
        "nef" => "image/x-nikon-nef",
        "arw" => "image/x-sony-arw",
        "raf" => "image/x-fuji-raf",
        "orf" => "image/x-olympus-orf",
        "rw2" => "image/x-panasonic-rw2",
        "dng" => "image/x-adobe-dng",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mkv" => "video/x-matroska",
        "pdf" => "application/pdf",
        "psd" => "image/vnd.adobe.photoshop",
        _ => "application/octet-stream",
    }.to_string()
}

/// Read image dimensions from the first few bytes without loading the full image.
/// Supports JPEG, PNG, GIF, WebP. Returns (0, 0) for unsupported formats.
fn read_image_dimensions(path: &Path) -> Option<(u32, u32)> {
    let file = fs::File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    let mut header = [0u8; 26];
    let n = reader.read(&mut header).ok()?;
    if n < 8 { return None; }

    // PNG: 8-byte signature + IHDR chunk (width at bytes 16-19, height at 20-23)
    if n >= 24 && &header[0..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([header[16], header[17], header[18], header[19]]);
        let h = u32::from_be_bytes([header[20], header[21], header[22], header[23]]);
        return Some((w, h));
    }

    // GIF: 6-byte header + 2-byte width + 2-byte height (little-endian)
    if n >= 10 && (&header[0..6] == b"GIF87a" || &header[0..6] == b"GIF89a") {
        let w = u16::from_le_bytes([header[6], header[7]]) as u32;
        let h = u16::from_le_bytes([header[8], header[9]]) as u32;
        return Some((w, h));
    }

    // WebP: RIFF....WEBPVP8
    if n >= 16 && &header[0..4] == b"RIFF" && &header[8..12] == b"WEBP" {
        // VP8 (lossy): dimensions at bytes 26-27, 28-29 (14-bit each)
        // VP8L (lossless): different offset — skip for now, return 0,0
        return None; // full parsing needs more bytes; handled in JS
    }

    // JPEG: detect SOF marker by scanning — skip for header-only read
    if n >= 2 && header[0] == 0xFF && header[1] == 0xD8 {
        return None; // JPEG dimensions require scanning SOF markers; done in JS
    }

    None
}

fn count_files_fast(dir_path: &str) -> Result<(usize, usize), String> {
    let mut file_count = 0usize;
    let mut image_count = 0usize;
    for entry in WalkDir::new(dir_path).follow_links(false).into_iter().filter_map(|e| e.ok()) {
        if entry.file_type().is_file() {
            file_count += 1;
            if is_supported_media(entry.path()) {
                let ext = entry.path().extension()
                    .and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
                let is_video = matches!(ext.as_str(), "mp4" | "mov" | "avi" | "mkv" | "mts" | "m2ts" | "wmv" | "flv");
                if !is_video {
                    image_count += 1;
                }
            }
        }
    }
    Ok((file_count, image_count))
}

fn chrono_now() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    // Simple ISO-like timestamp without chrono dep
    format!("{}", ms)
}
