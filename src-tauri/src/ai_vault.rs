//! Owner-only local credential vault for BYOAI connections and OAuth sessions.
//!
//! Secrets, access tokens, and refresh tokens stay in Rust (`ai-connections.json`)
//! and are never returned to the React WebView.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

static VAULT_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionLoginKind {
    Plan,
    ApiKey,
    Endpoint,
    Oauth,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionStatus {
    Ready,
    NeedsReauth,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredCredentials {
    pub api_key: Option<String>,
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub id_token: Option<String>,
    pub expires_at: Option<i64>,
    pub client_id: Option<String>,
    pub host_id: Option<String>,
    pub account_id: Option<String>,
    pub scopes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionRecord {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub login_kind: ConnectionLoginKind,
    pub base_url: Option<String>,
    pub default_model: String,
    pub account_label: Option<String>,
    pub status: ConnectionStatus,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub credentials: StoredCredentials,
}

/// Sanitized connection metadata safe to send to React. Never contains secrets or tokens.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConnectionSummary {
    pub id: String,
    pub name: String,
    pub provider: String,
    pub login_kind: ConnectionLoginKind,
    pub base_url: Option<String>,
    pub default_model: String,
    pub account_label: Option<String>,
    pub status: ConnectionStatus,
    pub last_error: Option<String>,
    pub has_secret: bool,
    pub expires_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl From<&AiConnectionRecord> for AiConnectionSummary {
    fn from(rec: &AiConnectionRecord) -> Self {
        let has_secret = rec.credentials.api_key.as_deref().is_some_and(|s| !s.is_empty())
            || rec
                .credentials
                .access_token
                .as_deref()
                .is_some_and(|s| !s.is_empty());
        Self {
            id: rec.id.clone(),
            name: rec.name.clone(),
            provider: rec.provider.clone(),
            login_kind: rec.login_kind.clone(),
            base_url: rec.base_url.clone(),
            default_model: rec.default_model.clone(),
            account_label: rec.account_label.clone(),
            status: rec.status.clone(),
            last_error: rec.last_error.clone(),
            has_secret,
            expires_at: rec.credentials.expires_at,
            created_at: rec.created_at,
            updated_at: rec.updated_at,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct VaultFile {
    version: u32,
    connections: Vec<AiConnectionRecord>,
}

pub fn default_vault_path() -> PathBuf {
    let base = dirs_next::data_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("ProjectFile Pro").join("ai-connections.json")
}

fn read_vault_at(path: &Path) -> Result<VaultFile, String> {
    if !path.exists() {
        return Ok(VaultFile {
            version: 1,
            connections: Vec::new(),
        });
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read AI vault: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(VaultFile {
            version: 1,
            connections: Vec::new(),
        });
    }
    serde_json::from_str(&raw).map_err(|e| format!("Failed to parse AI vault: {e}"))
}

fn write_vault_at(path: &Path, vault: &VaultFile) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create vault dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(vault)
        .map_err(|e| format!("Failed to serialize AI vault: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write AI vault: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        let _ = fs::set_permissions(path, perms);
    }
    Ok(())
}

pub fn list_connections_at(path: &Path) -> Result<Vec<AiConnectionSummary>, String> {
    let _guard = VAULT_LOCK.lock().map_err(|e| e.to_string())?;
    let vault = read_vault_at(path)?;
    Ok(vault.connections.iter().map(AiConnectionSummary::from).collect())
}

pub fn get_record_at(path: &Path, id: &str) -> Result<Option<AiConnectionRecord>, String> {
    let _guard = VAULT_LOCK.lock().map_err(|e| e.to_string())?;
    let vault = read_vault_at(path)?;
    Ok(vault.connections.into_iter().find(|c| c.id == id))
}

pub fn upsert_record_at(path: &Path, record: AiConnectionRecord) -> Result<AiConnectionSummary, String> {
    let _guard = VAULT_LOCK.lock().map_err(|e| e.to_string())?;
    let mut vault = read_vault_at(path)?;
    let summary = AiConnectionSummary::from(&record);
    if let Some(existing) = vault.connections.iter_mut().find(|c| c.id == record.id) {
        *existing = record;
    } else {
        vault.connections.push(record);
    }
    write_vault_at(path, &vault)?;
    Ok(summary)
}

pub fn delete_record_at(path: &Path, id: &str) -> Result<bool, String> {
    let _guard = VAULT_LOCK.lock().map_err(|e| e.to_string())?;
    let mut vault = read_vault_at(path)?;
    let before = vault.connections.len();
    vault.connections.retain(|c| c.id != id);
    let removed = vault.connections.len() != before;
    if removed {
        write_vault_at(path, &vault)?;
    }
    Ok(removed)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveConnectionInput {
    pub id: Option<String>,
    pub name: String,
    pub provider: String,
    pub login_kind: ConnectionLoginKind,
    pub base_url: Option<String>,
    pub default_model: String,
    pub api_key: Option<String>,
    pub account_label: Option<String>,
}

#[tauri::command]
pub fn list_ai_connections() -> Result<Vec<AiConnectionSummary>, String> {
    list_connections_at(&default_vault_path())
}

#[tauri::command]
pub fn save_ai_connection(input: SaveConnectionInput) -> Result<AiConnectionSummary, String> {
    let path = default_vault_path();
    let now = chrono::Utc::now().timestamp();
    let id = input
        .id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("conn-{}", uuid_v4_simple()));

    let existing = get_record_at(&path, &id)?;
    let mut credentials = existing
        .as_ref()
        .map(|e| e.credentials.clone())
        .unwrap_or_default();

    if let Some(key) = input.api_key {
        let trimmed = key.trim().to_string();
        if !trimmed.is_empty() {
            credentials.api_key = Some(trimmed);
        }
    }

    let record = AiConnectionRecord {
        id,
        name: input.name.trim().to_string(),
        provider: input.provider.trim().to_string(),
        login_kind: input.login_kind,
        base_url: input.base_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
        default_model: input.default_model.trim().to_string(),
        account_label: input.account_label.or_else(|| existing.as_ref().and_then(|e| e.account_label.clone())),
        status: ConnectionStatus::Ready,
        last_error: None,
        created_at: existing.as_ref().map(|e| e.created_at).unwrap_or(now),
        updated_at: now,
        credentials,
    };

    upsert_record_at(&path, record)
}

#[tauri::command]
pub fn delete_ai_connection(id: String) -> Result<bool, String> {
    delete_record_at(&default_vault_path(), &id)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyAISettingsInput {
    pub provider: String,
    pub api_key: Option<String>,
    pub model: Option<String>,
    pub ollama_base_url: Option<String>,
    pub ollama_model: Option<String>,
    pub open_router_api_key: Option<String>,
    pub open_router_model: Option<String>,
}

/// One-time migration from legacy `localStorage` `AISettings` into the Rust vault.
#[tauri::command]
pub fn migrate_legacy_ai_settings(legacy: LegacyAISettingsInput) -> Result<Vec<AiConnectionSummary>, String> {
    let path = default_vault_path();
    let existing = list_connections_at(&path)?;
    if !existing.is_empty() {
        return Ok(existing);
    }

    let now = chrono::Utc::now().timestamp();
    if let Some(key) = legacy.api_key.filter(|k| !k.trim().is_empty()) {
        let _ = upsert_record_at(
            &path,
            AiConnectionRecord {
                id: "conn-legacy-anthropic".into(),
                name: "Anthropic (Migrated)".into(),
                provider: "anthropic".into(),
                login_kind: ConnectionLoginKind::ApiKey,
                base_url: None,
                default_model: legacy
                    .model
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| "claude-sonnet-4-20250514".into()),
                account_label: None,
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    api_key: Some(key.trim().to_string()),
                    ..Default::default()
                },
            },
        );
    }

    if let Some(key) = legacy.open_router_api_key.filter(|k| !k.trim().is_empty()) {
        let _ = upsert_record_at(
            &path,
            AiConnectionRecord {
                id: "conn-legacy-openrouter".into(),
                name: "OpenRouter (Migrated)".into(),
                provider: "openrouter".into(),
                login_kind: ConnectionLoginKind::Endpoint,
                base_url: Some("https://openrouter.ai/api/v1".into()),
                default_model: legacy
                    .open_router_model
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| "anthropic/claude-sonnet-4".into()),
                account_label: None,
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    api_key: Some(key.trim().to_string()),
                    ..Default::default()
                },
            },
        );
    }

    if legacy.provider == "ollama" || legacy.ollama_model.is_some() {
        let _ = upsert_record_at(
            &path,
            AiConnectionRecord {
                id: "conn-legacy-ollama".into(),
                name: "Ollama (Local)".into(),
                provider: "ollama".into(),
                login_kind: ConnectionLoginKind::Endpoint,
                base_url: Some(
                    legacy
                        .ollama_base_url
                        .filter(|u| !u.is_empty())
                        .unwrap_or_else(|| "http://localhost:11434".into()),
                ),
                default_model: legacy
                    .ollama_model
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| "llama3.2:3b".into()),
                account_label: Some("localhost".into()),
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials::default(),
            },
        );
    }

    list_connections_at(&path)
}

pub fn uuid_v4_simple() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:012x}",
        u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
        u16::from_be_bytes([bytes[4], bytes[5]]),
        u16::from_be_bytes([bytes[6], bytes[7]]),
        u16::from_be_bytes([bytes[8], bytes[9]]),
        ((bytes[10] as u64) << 40)
            | ((bytes[11] as u64) << 32)
            | ((bytes[12] as u64) << 24)
            | ((bytes[13] as u64) << 16)
            | ((bytes[14] as u64) << 8)
            | (bytes[15] as u64)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_never_exposes_secrets() {
        let dir = std::env::temp_dir().join(format!("pfile-vault-test-{}", uuid_v4_simple()));
        let path = dir.join("ai-connections.json");
        let rec = AiConnectionRecord {
            id: "c1".into(),
            name: "Claude Plan".into(),
            provider: "anthropic".into(),
            login_kind: ConnectionLoginKind::Plan,
            base_url: None,
            default_model: "claude-sonnet-4-20250514".into(),
            account_label: Some("user@example.com".into()),
            status: ConnectionStatus::Ready,
            last_error: None,
            created_at: 1,
            updated_at: 1,
            credentials: StoredCredentials {
                api_key: Some("sk-secret-key".into()),
                access_token: Some("sk-ant-oat01-secret".into()),
                refresh_token: Some("rt-secret".into()),
                ..Default::default()
            },
        };
        let summary = upsert_record_at(&path, rec).expect("upsert should succeed");
        let serialized = serde_json::to_string(&summary).expect("serialize summary");
        assert!(!serialized.contains("sk-secret-key"));
        assert!(!serialized.contains("sk-ant-oat01-secret"));
        assert!(!serialized.contains("rt-secret"));
        assert!(summary.has_secret);
        let _ = fs::remove_dir_all(&dir);
    }
}
