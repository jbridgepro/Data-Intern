// File: src-tauri/src/file_converter_service.rs
//
// Safe, shell-free Tauri commands for File Converter metadata, document previews,
// and LibreOffice / cupsfilter conversions (prevents OS command injection).

use std::path::{Path, PathBuf};
use std::process::Command;

#[tauri::command]
pub fn fc_get_file_size(path: String) -> Result<u64, String> {
    std::fs::metadata(&path)
        .map(|m| m.len())
        .map_err(|e| format!("Failed to read file metadata: {}", e))
}

fn find_soffice() -> Option<PathBuf> {
    let candidates = [
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/usr/bin/soffice",
        "/usr/local/bin/soffice",
        "/opt/homebrew/bin/soffice",
        "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
        "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }
    // Check PATH by probing `soffice --version`
    if Command::new("soffice").arg("--version").output().is_ok() {
        return Some(PathBuf::from("soffice"));
    }
    None
}

#[tauri::command]
pub async fn fc_convert_document_to_pdf(
    input_path: String,
    output_path: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let output = Command::new("cupsfilter")
                .arg(&input_path)
                .output()
                .map_err(|e| format!("Failed to invoke cupsfilter: {}", e))?;
            if output.status.success() {
                std::fs::write(&output_path, &output.stdout)
                    .map_err(|e| format!("Failed to write PDF output: {}", e))?;
                return Ok(());
            }
            // Fall back to LibreOffice if cupsfilter fails
            if let Some(soffice) = find_soffice() {
                return convert_with_libreoffice_sync(&soffice, &input_path, &output_path, "pdf");
            }
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!(
                "cupsfilter failed (code {:?}): {}",
                output.status.code(),
                stderr.trim()
            ));
        }

        #[cfg(not(target_os = "macos"))]
        {
            let soffice = find_soffice().ok_or_else(|| {
                "LibreOffice is required for PDF conversion. Install from libreoffice.org"
                    .to_string()
            })?;
            convert_with_libreoffice_sync(&soffice, &input_path, &output_path, "pdf")
        }
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[tauri::command]
pub async fn fc_convert_spreadsheet_libreoffice(
    input_path: String,
    output_path: String,
    target_format: String,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let soffice = find_soffice().ok_or_else(|| {
            "LibreOffice is required for this spreadsheet format. Install from libreoffice.org"
                .to_string()
        })?;
        let lo_format = if target_format == "tsv" {
            "csv".to_string()
        } else {
            target_format
        };
        convert_with_libreoffice_sync(&soffice, &input_path, &output_path, &lo_format)
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

fn convert_with_libreoffice_sync(
    soffice: &Path,
    input_path: &str,
    output_path: &str,
    lo_format: &str,
) -> Result<(), String> {
    let unique = format!(
        "filepro_convert_{}_{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    );
    let temp_dir = std::env::temp_dir().join(unique);
    std::fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Failed to create temp directory: {}", e))?;

    let status = Command::new(soffice)
        .arg("--headless")
        .arg("--convert-to")
        .arg(lo_format)
        .arg("--outdir")
        .arg(&temp_dir)
        .arg(input_path)
        .output();

    let result = match status {
        Ok(out) if out.status.success() => {
            let expected_ext = lo_format.to_lowercase();
            let produced = std::fs::read_dir(&temp_dir)
                .ok()
                .and_then(|mut entries| {
                    entries.find_map(|entry| {
                        let p = entry.ok()?.path();
                        let ext = p.extension()?.to_string_lossy().to_lowercase();
                        if ext == expected_ext {
                            Some(p)
                        } else {
                            None
                        }
                    })
                });
            match produced {
                Some(src) => std::fs::copy(&src, output_path)
                    .map(|_| ())
                    .map_err(|e| format!("Failed to write converted output: {}", e)),
                None => Err("LibreOffice completed without producing an output file.".to_string()),
            }
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            Err(format!(
                "LibreOffice conversion failed (code {:?}): {}",
                out.status.code(),
                stderr.trim()
            ))
        }
        Err(e) => Err(format!("Failed to launch LibreOffice: {}", e)),
    };

    let _ = std::fs::remove_dir_all(&temp_dir);
    result
}

#[tauri::command]
pub async fn fc_create_doc_preview_pdf(
    input_path: String,
    job_id: String,
) -> Result<String, String> {
    let safe_id: String = job_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let preview_path = std::env::temp_dir().join(format!("filepro_preview_{}.pdf", safe_id));
    let preview_str = preview_path.to_string_lossy().to_string();
    fc_convert_document_to_pdf(input_path, preview_str.clone()).await?;
    Ok(preview_str)
}

#[tauri::command]
pub fn fc_cleanup_preview_files(paths: Vec<String>) -> Result<(), String> {
    let temp_dir = std::env::temp_dir();
    for p in paths {
        let pb = PathBuf::from(&p);
        if pb.starts_with(&temp_dir) {
            let _ = std::fs::remove_file(&pb);
        }
    }
    Ok(())
}
