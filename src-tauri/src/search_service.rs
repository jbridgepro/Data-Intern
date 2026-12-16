// File: src-tauri/src/search_service.rs
//
// High-performance, safe filesystem Search & Replace service.
// Features:
// - Combined include + exclude OverrideBuilder (always excludes .git)
// - Real backend cancellation via SearchManager + cancel_search
// - Error event streaming (search-error-{id}) so UI never hangs on invalid regex
// - Binary sniffing (8KB NUL check), file-size cap (10MB), and match cap
// - Atomic, CRLF-preserving, UTF-8-boundary-safe replace_in_files with regex
//   capture expansion, case-preserving replace, and one-click session Undo.

use ignore::WalkBuilder;
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

const DEFAULT_MAX_FILE_SIZE: u64 = 10 * 1024 * 1024; // 10 MB
const DEFAULT_MAX_MATCHES: usize = 5000;
const BINARY_SNIFF_BYTES: usize = 8192;

pub struct SearchManager {
    active: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl SearchManager {
    pub fn new() -> Self {
        Self {
            active: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl Default for SearchManager {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SearchOptions {
    pub match_case: bool,
    pub use_regex: bool,
    pub whole_word: bool,
    pub include_pattern: Option<String>,
    pub exclude_pattern: Option<String>,
    pub target: Option<String>, // "content", "filename", "folder", "all"
    #[serde(default = "default_true")]
    pub respect_gitignore: bool,
    #[serde(default)]
    pub include_hidden: bool,
    #[serde(default)]
    pub max_file_size: Option<u64>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line: usize,
    pub content: String,
    pub match_index: usize,
    pub length: usize,
    pub match_index_utf16: usize,
    pub length_utf16: usize,
    pub source: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileResult {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchProgress {
    scanned: usize,
    found: usize,
    truncated: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchDonePayload {
    cancelled: bool,
    truncated: bool,
    scanned: usize,
    found: usize,
}

#[derive(Debug, Deserialize)]
pub struct FileReplacement {
    pub path: String,
    pub replacements: Vec<ReplacementItem>,
}

#[derive(Debug, Deserialize)]
pub struct ReplacementItem {
    pub line: usize,
    pub match_index: usize,
    pub old_text: String,
    pub new_text: String,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceOptions {
    #[serde(default)]
    pub use_regex: bool,
    #[serde(default)]
    pub match_case: bool,
    #[serde(default)]
    pub whole_word: bool,
    #[serde(default)]
    pub search_query: Option<String>,
    #[serde(default)]
    pub preserve_case: bool,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceReport {
    pub files_modified: usize,
    pub matches_replaced: usize,
    pub matches_skipped: usize,
    pub errors: Vec<String>,
    pub backup_session_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct UndoEntry {
    original_path: String,
    backup_file: String,
}

#[tauri::command]
pub fn cancel_search(state: State<'_, SearchManager>, search_id: String) -> Result<(), String> {
    let map = state.active.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = map.get(&search_id) {
        flag.store(true, Ordering::SeqCst);
    }
    Ok(())
}

#[tauri::command]
pub async fn search_filesystem(
    app: AppHandle,
    state: State<'_, SearchManager>,
    root_path: String,
    query: String,
    options: SearchOptions,
    search_id: String,
) -> Result<(), String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    {
        let mut map = state.active.lock().map_err(|e| e.to_string())?;
        map.insert(search_id.clone(), Arc::clone(&cancel_flag));
    }

    let active_map = Arc::clone(&state.active);
    let search_id_clone = search_id.clone();

    tauri::async_runtime::spawn_blocking(move || {
        if let Err(e) = run_search(
            &app,
            &root_path,
            &query,
            &options,
            &search_id_clone,
            &cancel_flag,
        ) {
            let _ = app.emit(&format!("search-error-{}", search_id_clone), e);
            let _ = app.emit(
                &format!("search-done-{}", search_id_clone),
                SearchDonePayload {
                    cancelled: false,
                    truncated: false,
                    scanned: 0,
                    found: 0,
                },
            );
        }
        if let Ok(mut map) = active_map.lock() {
            map.remove(&search_id_clone);
        }
    });

    Ok(())
}

fn build_combined_overrides(
    root_path: &str,
    include_pattern: Option<&str>,
    exclude_pattern: Option<&str>,
) -> Result<ignore::overrides::Override, String> {
    let mut overrides = ignore::overrides::OverrideBuilder::new(root_path);

    // Add include (whitelist) rules first so exclude rules added after take precedence
    if let Some(include) = include_pattern {
        for pat in include.split(',') {
            let pat = pat.trim();
            if !pat.is_empty() {
                overrides
                    .add(pat)
                    .map_err(|e| format!("Invalid include pattern '{}': {}", pat, e))?;
            }
        }
    }

    // Add exclude (ignore) rules after includes so exclusions always win
    if let Some(exclude) = exclude_pattern {
        for pat in exclude.split(',') {
            let pat = pat.trim();
            if !pat.is_empty() {
                let rule = if pat.starts_with('!') {
                    pat.to_string()
                } else {
                    format!("!{}", pat)
                };
                overrides
                    .add(&rule)
                    .map_err(|e| format!("Invalid exclude pattern '{}': {}", pat, e))?;
            }
        }
    }

    // Always skip .git internals last so it can never be accidentally whitelisted
    let _ = overrides.add("!.git/");
    let _ = overrides.add("!.git/**");

    overrides
        .build()
        .map_err(|e| format!("Failed to build file filter overrides: {}", e))
}

fn is_likely_binary(path: &Path) -> bool {
    let mut file = match fs::File::open(path) {
        Ok(f) => f,
        Err(_) => return true,
    };
    let mut buf = [0u8; BINARY_SNIFF_BYTES];
    match file.read(&mut buf) {
        Ok(n) => buf[..n].contains(&0),
        Err(_) => true,
    }
}

fn build_regex(query: &str, options: &SearchOptions) -> Result<regex::Regex, String> {
    let pattern = if options.use_regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    let final_pattern = if options.whole_word {
        format!(r"\b{}\b", pattern)
    } else {
        pattern
    };
    RegexBuilder::new(&final_pattern)
        .case_insensitive(!options.match_case)
        .build()
        .map_err(|e| format!("Invalid regular expression: {}", e))
}

fn run_search(
    app: &AppHandle,
    root_path: &str,
    query: &str,
    options: &SearchOptions,
    search_id: &str,
    cancel_flag: &AtomicBool,
) -> Result<(), String> {
    let root = Path::new(root_path);
    if !root.exists() {
        return Err(format!("Folder does not exist: {}", root_path));
    }

    let target = options.target.as_deref().unwrap_or("content");
    let re = build_regex(query, options)?;
    let max_file_size = options.max_file_size.unwrap_or(DEFAULT_MAX_FILE_SIZE);

    let mut builder = WalkBuilder::new(root);
    builder.hidden(!options.include_hidden);
    builder.git_ignore(options.respect_gitignore);
    builder.git_global(options.respect_gitignore);
    builder.git_exclude(options.respect_gitignore);

    let ov = build_combined_overrides(
        root_path,
        options.include_pattern.as_deref(),
        options.exclude_pattern.as_deref(),
    )?;
    builder.overrides(ov);

    let walker = builder.build();

    let mut scanned_count = 0usize;
    let mut match_count = 0usize;
    let mut truncated = false;
    let mut cancelled = false;
    let batch_size = 50usize;
    let mut batch: Vec<FileResult> = Vec::new();

    for result in walker {
        if cancel_flag.load(Ordering::Relaxed) {
            cancelled = true;
            break;
        }
        if match_count >= DEFAULT_MAX_MATCHES {
            truncated = true;
            break;
        }

        let entry = match result {
            Ok(e) => e,
            Err(_) => continue,
        };

        let is_file = entry.file_type().map(|ft| ft.is_file()).unwrap_or(false);
        let is_dir = entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        let path = entry.path();
        let path_str = path.to_string_lossy().to_string();

        if is_dir {
            if (target == "folder" || target == "all") && path_str != root_path {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    let mut dir_matches = Vec::new();
                    for mat in re.find_iter(name) {
                        let pre_match = &name[..mat.start()];
                        let match_str = &name[mat.start()..mat.end()];
                        dir_matches.push(SearchMatch {
                            line: 0,
                            content: name.to_string(),
                            match_index: mat.start(),
                            length: mat.end() - mat.start(),
                            match_index_utf16: pre_match.encode_utf16().count(),
                            length_utf16: match_str.encode_utf16().count(),
                            source: "folder".to_string(),
                        });
                    }
                    if !dir_matches.is_empty() {
                        match_count += dir_matches.len();
                        batch.push(FileResult {
                            path: path_str,
                            matches: dir_matches,
                        });
                    }
                }
            }
            continue;
        }

        if !is_file {
            continue;
        }

        let mut file_matches = Vec::new();

        if target == "filename" || target == "all" {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                for mat in re.find_iter(name) {
                    let pre_match = &name[..mat.start()];
                    let match_str = &name[mat.start()..mat.end()];
                    file_matches.push(SearchMatch {
                        line: 0,
                        content: name.to_string(),
                        match_index: mat.start(),
                        length: mat.end() - mat.start(),
                        match_index_utf16: pre_match.encode_utf16().count(),
                        length_utf16: match_str.encode_utf16().count(),
                        source: "filename".to_string(),
                    });
                }
            }
        }

        if target == "content" || target == "all" {
            let file_size = entry.metadata().map(|m| m.len()).unwrap_or(u64::MAX);
            if file_size <= max_file_size && !is_likely_binary(path) {
                if let Ok(content) = fs::read_to_string(path) {
                    for (i, line) in content.lines().enumerate() {
                        if cancel_flag.load(Ordering::Relaxed) {
                            cancelled = true;
                            break;
                        }
                        for mat in re.find_iter(line) {
                            let pre_match = &line[..mat.start()];
                            let match_str = &line[mat.start()..mat.end()];
                            file_matches.push(SearchMatch {
                                line: i + 1,
                                content: line.to_string(),
                                match_index: mat.start(),
                                length: mat.end() - mat.start(),
                                match_index_utf16: pre_match.encode_utf16().count(),
                                length_utf16: match_str.encode_utf16().count(),
                                source: "content".to_string(),
                            });
                            if match_count + file_matches.len() >= DEFAULT_MAX_MATCHES {
                                truncated = true;
                                break;
                            }
                        }
                        if truncated {
                            break;
                        }
                    }
                }
            }
        }

        if !file_matches.is_empty() {
            match_count += file_matches.len();
            batch.push(FileResult {
                path: path_str,
                matches: file_matches,
            });
        }

        scanned_count += 1;

        if batch.len() >= batch_size {
            let _ = app.emit(&format!("search-results-{}", search_id), &batch);
            batch.clear();
            let _ = app.emit(
                &format!("search-progress-{}", search_id),
                SearchProgress {
                    scanned: scanned_count,
                    found: match_count,
                    truncated,
                },
            );
        } else if scanned_count % 100 == 0 {
            let _ = app.emit(
                &format!("search-progress-{}", search_id),
                SearchProgress {
                    scanned: scanned_count,
                    found: match_count,
                    truncated,
                },
            );
        }
    }

    if !batch.is_empty() {
        let _ = app.emit(&format!("search-results-{}", search_id), &batch);
    }

    let _ = app.emit(
        &format!("search-progress-{}", search_id),
        SearchProgress {
            scanned: scanned_count,
            found: match_count,
            truncated,
        },
    );

    let _ = app.emit(
        &format!("search-done-{}", search_id),
        SearchDonePayload {
            cancelled,
            truncated,
            scanned: scanned_count,
            found: match_count,
        },
    );

    Ok(())
}

fn apply_preserve_case(original: &str, replacement: &str) -> String {
    if original.is_empty() || replacement.is_empty() {
        return replacement.to_string();
    }
    let has_alpha = original.chars().any(|c| c.is_alphabetic());
    if !has_alpha {
        return replacement.to_string();
    }
    if original
        .chars()
        .filter(|c| c.is_alphabetic())
        .all(|c| c.is_uppercase())
    {
        return replacement.to_uppercase();
    }
    if original
        .chars()
        .filter(|c| c.is_alphabetic())
        .all(|c| c.is_lowercase())
    {
        return replacement.to_lowercase();
    }
    let mut orig_chars = original.chars();
    if let Some(first) = orig_chars.next() {
        if first.is_uppercase()
            && orig_chars
                .filter(|c| c.is_alphabetic())
                .all(|c| c.is_lowercase())
        {
            let mut rep_chars = replacement.chars();
            if let Some(rf) = rep_chars.next() {
                return format!(
                    "{}{}",
                    rf.to_uppercase(),
                    rep_chars.as_str().to_lowercase()
                );
            }
        }
    }
    replacement.to_string()
}

fn undo_session_dir(session_id: &str) -> PathBuf {
    let safe_id: String = session_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    std::env::temp_dir().join(format!("filepro_fr_undo_{}", safe_id))
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid target file path".to_string())?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(
        ".{}.filepro_tmp_{}",
        file_name,
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)
    ));
    fs::write(&tmp_path, content).map_err(|e| format!("Failed to write temp file: {}", e))?;
    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to replace target file atomically: {}", e)
    })
}

fn replace_in_content_preserving_endings(
    content: &str,
    replacements: &[ReplacementItem],
    re: Option<&regex::Regex>,
    preserve_case: bool,
) -> (String, usize, usize) {
    let mut replacements_by_line: HashMap<usize, Vec<&ReplacementItem>> = HashMap::new();
    let mut skipped = 0usize;

    for r in replacements {
        // Ignore filename/folder matches (line == 0) in content replacement
        if r.line == 0 || matches!(r.source.as_deref(), Some("filename") | Some("folder")) {
            skipped += 1;
            continue;
        }
        replacements_by_line.entry(r.line).or_default().push(r);
    }

    let mut out = String::with_capacity(content.len());
    let mut replaced_count = 0usize;

    for (idx, segment) in content.split_inclusive('\n').enumerate() {
        let line_num = idx + 1;
        let (line_body, ending) = if let Some(stripped) = segment.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = segment.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (segment, "")
        };

        if let Some(repls) = replacements_by_line.get(&line_num) {
            let mut sorted_repls = repls.clone();
            sorted_repls.sort_by(|a, b| b.match_index.cmp(&a.match_index));

            let mut new_line = line_body.to_string();
            for r in sorted_repls {
                let start = r.match_index;
                let end = start.saturating_add(r.old_text.len());
                if end <= new_line.len()
                    && new_line.is_char_boundary(start)
                    && new_line.is_char_boundary(end)
                    && &new_line[start..end] == r.old_text
                {
                    let mut final_new = if let Some(regex) = re {
                        if let Some(caps) = regex.captures(&r.old_text) {
                            let mut expanded = String::new();
                            caps.expand(&r.new_text, &mut expanded);
                            expanded
                        } else {
                            r.new_text.clone()
                        }
                    } else {
                        r.new_text.clone()
                    };

                    if preserve_case {
                        final_new = apply_preserve_case(&r.old_text, &final_new);
                    }

                    new_line.replace_range(start..end, &final_new);
                    replaced_count += 1;
                } else {
                    skipped += 1;
                }
            }
            out.push_str(&new_line);
            out.push_str(ending);
        } else {
            out.push_str(segment);
        }
    }

    (out, replaced_count, skipped)
}

#[tauri::command]
pub async fn replace_in_files(
    files: Vec<FileReplacement>,
    create_backup: bool,
    replace_options: Option<ReplaceOptions>,
) -> Result<ReplaceReport, String> {
    tokio::task::spawn_blocking(move || {
        let opts = replace_options.unwrap_or_default();
        let compiled_re = if opts.use_regex {
            if let Some(ref q) = opts.search_query {
                let pat = if opts.whole_word {
                    format!(r"\b{}\b", q)
                } else {
                    q.clone()
                };
                RegexBuilder::new(&pat)
                    .case_insensitive(!opts.match_case)
                    .build()
                    .ok()
            } else {
                None
            }
        } else {
            None
        };

        let session_id = if create_backup {
            let id = format!(
                "{}_{}",
                chrono::Utc::now().timestamp_millis(),
                std::process::id()
            );
            let dir = undo_session_dir(&id);
            let _ = fs::create_dir_all(&dir);
            Some(id)
        } else {
            None
        };

        let mut undo_entries: Vec<UndoEntry> = Vec::new();
        let mut files_modified = 0usize;
        let mut matches_replaced = 0usize;
        let mut matches_skipped = 0usize;
        let mut errors: Vec<String> = Vec::new();

        for (file_idx, file_req) in files.iter().enumerate() {
            let path = Path::new(&file_req.path);
            if !path.is_file() {
                matches_skipped += file_req.replacements.len();
                continue;
            }

            let content = match fs::read_to_string(path) {
                Ok(c) => c,
                Err(e) => {
                    errors.push(format!("Failed to read {}: {}", file_req.path, e));
                    matches_skipped += file_req.replacements.len();
                    continue;
                }
            };

            let (new_content, replaced, skipped) = replace_in_content_preserving_endings(
                &content,
                &file_req.replacements,
                compiled_re.as_ref(),
                opts.preserve_case,
            );
            matches_skipped += skipped;

            if replaced == 0 {
                continue;
            }

            if let Some(ref sid) = session_id {
                let dir = undo_session_dir(sid);
                let backup_name = format!("backup_{}.dat", file_idx);
                let backup_path = dir.join(&backup_name);
                if let Err(e) = fs::write(&backup_path, &content) {
                    errors.push(format!("Backup failed for {}: {}", file_req.path, e));
                    continue;
                }
                undo_entries.push(UndoEntry {
                    original_path: file_req.path.clone(),
                    backup_file: backup_name,
                });
            }

            match atomic_write(path, &new_content) {
                Ok(()) => {
                    files_modified += 1;
                    matches_replaced += replaced;
                }
                Err(e) => {
                    errors.push(format!("{}: {}", file_req.path, e));
                }
            }
        }

        let final_session_id = if let Some(sid) = session_id {
            if !undo_entries.is_empty() {
                let manifest_path = undo_session_dir(&sid).join("manifest.json");
                if let Ok(json) = serde_json::to_string_pretty(&undo_entries) {
                    let _ = fs::write(manifest_path, json);
                }
                Some(sid)
            } else {
                let _ = fs::remove_dir_all(undo_session_dir(&sid));
                None
            }
        } else {
            None
        };

        Ok(ReplaceReport {
            files_modified,
            matches_replaced,
            matches_skipped,
            errors,
            backup_session_id: final_session_id,
        })
    })
    .await
    .map_err(|e| format!("Replace task failed: {}", e))?
}

#[tauri::command]
pub async fn undo_replace_session(session_id: String) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || {
        let dir = undo_session_dir(&session_id);
        let manifest_path = dir.join("manifest.json");
        let raw = fs::read_to_string(&manifest_path)
            .map_err(|_| "Undo backup session not found or already restored.".to_string())?;
        let entries: Vec<UndoEntry> = serde_json::from_str(&raw)
            .map_err(|e| format!("Corrupted undo manifest: {}", e))?;

        let mut restored = 0usize;
        for entry in entries {
            let backup_path = dir.join(&entry.backup_file);
            if let Ok(original_content) = fs::read_to_string(&backup_path) {
                atomic_write(Path::new(&entry.original_path), &original_content)?;
                restored += 1;
            }
        }

        let _ = fs::remove_dir_all(&dir);
        Ok(restored)
    })
    .await
    .map_err(|e| format!("Undo task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_crlf_and_trailing_newline() {
        let input = "hello world\r\nfoo bar\r\n";
        let repls = vec![ReplacementItem {
            line: 2,
            match_index: 0,
            old_text: "foo".to_string(),
            new_text: "baz".to_string(),
            source: Some("content".to_string()),
        }];
        let (out, replaced, skipped) =
            replace_in_content_preserving_endings(input, &repls, None, false);
        assert_eq!(out, "hello world\r\nbaz bar\r\n");
        assert_eq!(replaced, 1);
        assert_eq!(skipped, 0);
    }

    #[test]
    fn skips_invalid_utf8_boundary_without_panicking() {
        let input = "café latte\n";
        let repls = vec![ReplacementItem {
            line: 1,
            match_index: 4, // inside multi-byte 'é'
            old_text: "é".to_string(),
            new_text: "e".to_string(),
            source: Some("content".to_string()),
        }];
        let (out, replaced, skipped) =
            replace_in_content_preserving_endings(input, &repls, None, false);
        assert_eq!(out, input);
        assert_eq!(replaced, 0);
        assert_eq!(skipped, 1);
    }

    #[test]
    fn expands_regex_capture_groups_and_preserves_case() {
        let input = "User_123\n";
        let re = RegexBuilder::new(r"([a-z]+)_(\d+)")
            .case_insensitive(true)
            .build()
            .unwrap();
        let repls = vec![ReplacementItem {
            line: 1,
            match_index: 0,
            old_text: "User_123".to_string(),
            new_text: "$2-$1".to_string(),
            source: Some("content".to_string()),
        }];
        let (out, replaced, skipped) =
            replace_in_content_preserving_endings(input, &repls, Some(&re), false);
        assert_eq!(out, "123-User\n");
        assert_eq!(replaced, 1);
        assert_eq!(skipped, 0);

        assert_eq!(apply_preserve_case("FOO", "bar"), "BAR");
        assert_eq!(apply_preserve_case("Foo", "bar"), "Bar");
        assert_eq!(apply_preserve_case("foo", "BAR"), "bar");
    }

    #[test]
    fn combines_include_and_exclude_overrides() {
        let ov = build_combined_overrides(".", Some("*.ts"), Some("*.test.ts")).unwrap();
        assert!(ov.matched("src/app.ts", false).is_whitelist());
        assert!(ov.matched("src/app.test.ts", false).is_ignore());
        assert!(ov.matched(".git/config", false).is_ignore());
    }
}
