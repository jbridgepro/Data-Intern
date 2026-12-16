// File: src-tauri/src/sql_vault.rs
//
// Owner-only local credential vault for SQL Wizard connection passwords.
// Secrets live on disk (chmod 0600 on Unix) and are resolved server-side in
// sql_service.rs so plaintext passwords never persist in WebView localStorage.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

static VAULT_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn vault_lock() -> &'static Mutex<()> {
    VAULT_LOCK.get_or_init(|| Mutex::new(()))
}

fn vault_path() -> Result<PathBuf, String> {
    let base = dirs_next::data_local_dir()
        .or_else(dirs_next::home_dir)
        .ok_or_else(|| "Unable to locate local data directory".to_string())?;
    let dir = base.join("projectfile-pro");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create vault dir: {}", e))?;
    Ok(dir.join("sql_vault.json"))
}

fn read_vault_map() -> Result<HashMap<String, String>, String> {
    let path = vault_path()?;
    if !path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed to read SQL vault: {}", e))?;
    serde_json::from_str(&raw).map_err(|e| format!("Failed to parse SQL vault: {}", e))
}

fn write_vault_map(map: &HashMap<String, String>) -> Result<(), String> {
    let path = vault_path()?;
    let json = serde_json::to_string_pretty(map)
        .map_err(|e| format!("Failed to serialize SQL vault: {}", e))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write SQL vault: {}", e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

pub fn get_password(connection_id: &str) -> Option<String> {
    let _guard = vault_lock().lock().ok()?;
    let map = read_vault_map().ok()?;
    map.get(connection_id).cloned()
}

#[tauri::command]
pub fn sql_vault_save_password(connection_id: String, password: String) -> Result<(), String> {
    let _guard = vault_lock().lock().map_err(|e| e.to_string())?;
    let mut map = read_vault_map()?;
    if password.is_empty() {
        map.remove(&connection_id);
    } else {
        map.insert(connection_id, password);
    }
    write_vault_map(&map)
}

#[tauri::command]
pub fn sql_vault_delete_password(connection_id: String) -> Result<(), String> {
    let _guard = vault_lock().lock().map_err(|e| e.to_string())?;
    let mut map = read_vault_map()?;
    map.remove(&connection_id);
    write_vault_map(&map)
}

#[tauri::command]
pub fn sql_vault_has_password(connection_id: String) -> Result<bool, String> {
    let _guard = vault_lock().lock().map_err(|e| e.to_string())?;
    let map = read_vault_map()?;
    Ok(map.contains_key(&connection_id))
}
