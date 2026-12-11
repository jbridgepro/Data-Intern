//! Native OAuth flows for consumer AI subscriptions and provider sign-ins.
//!
//! Models OpenBot's `chatgpt_sign_in.rs`, `claude_sign_in.rs`, and `provider_oauth.rs`:
//! - OpenAI ChatGPT Plus/Pro/Team/Enterprise (`plan`)
//! - Anthropic Claude Pro/Max/Team/Enterprise (`plan`, with manual `code#state` fallback)
//! - xAI Grok (`oauth` device flow)
//! - Cloudflare AI Gateway (`oauth` PKCE)

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::ai_vault::{
    default_vault_path, upsert_record_at, uuid_v4_simple, AiConnectionRecord, AiConnectionSummary,
    ConnectionLoginKind, ConnectionStatus, StoredCredentials,
};
use crate::loopback_redirect::{render_result_page, LoopbackListener, RedirectOutcome};

// --- ChatGPT Plan Constants ---
const CHATGPT_AUTHORIZE_URL: &str = "https://auth.openai.com/api/accounts/authorize";
const CHATGPT_TOKEN_URL: &str = "https://auth.openai.com/api/accounts/oauth/token";
const CHATGPT_JWKS_URL: &str = "https://auth.openai.com/.well-known/jwks.json";
const CHATGPT_RESOURCE: &str = "https://api.openai.com/v1";
const CHATGPT_SCOPE: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const CHATGPT_PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const CHATGPT_DYNAMIC_CLIENT: &str = "dynamic_agent_client";

// --- Claude Plan Constants ---
const CLAUDE_CLIENT_ID: &str = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CLAUDE_AUTHORIZE_URL: &str = "https://claude.com/cai/oauth/authorize";
const CLAUDE_TOKEN_URL: &str = "https://platform.claude.com/v1/oauth/token";
const CLAUDE_MANUAL_REDIRECT: &str = "https://platform.claude.com/oauth/code/callback";
const CLAUDE_SCOPE: &str = "user:inference";
const CLAUDE_TOKEN_LIFETIME_S: u64 = 31_536_000;

// --- xAI Constants ---
const XAI_DEFAULT_CLIENT_ID: &str = "opencode";
const XAI_DISCOVERY_URL: &str = "https://auth.x.ai/.well-known/openid-configuration";

// --- Cloudflare Constants ---
const CLOUDFLARE_CLIENT_ID: &str = "54d11594-84e4-41aa-b438-e81b8fa78ee7";
const CLOUDFLARE_AUTHORIZE_URL: &str = "https://dash.cloudflare.com/oauth2/auth";
const CLOUDFLARE_TOKEN_URL: &str = "https://dash.cloudflare.com/oauth2/token";
const CLOUDFLARE_SCOPE: &str = "offline_access aig.run account-settings.read";

static SESSIONS: Mutex<Option<HashMap<String, Arc<SignInSession>>>> = Mutex::new(None);

fn sessions_map() -> std::sync::MutexGuard<'static, Option<HashMap<String, Arc<SignInSession>>>> {
    SESSIONS.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BeginSignInResponse {
    pub session_id: String,
    pub provider: String,
    pub authorize_url: String,
    pub manual_url: Option<String>,
    pub user_code: Option<String>,
    pub verification_uri: Option<String>,
    pub supports_manual_code: bool,
}

struct SignInSession {
    provider: String,
    verifier: String,
    state: String,
    nonce: String,
    redirect_uri: String,
    callback_path: String,
    host_id: Option<String>,
    client_id: String,
    device_code: Option<String>,
    token_endpoint: String,
    listener: Mutex<Option<LoopbackListener>>,
    cancelled: Arc<AtomicBool>,
}

fn random_urlsafe(bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

fn build_url(base: &str, params: &[(&str, &str)]) -> Result<String, String> {
    let mut parsed = url::Url::parse(base).map_err(|e| format!("Invalid URL {base}: {e}"))?;
    {
        let mut pairs = parsed.query_pairs_mut();
        for (k, v) in params {
            pairs.append_pair(k, v);
        }
    }
    Ok(parsed.to_string())
}

#[tauri::command]
pub async fn begin_provider_sign_in(provider: String) -> Result<BeginSignInResponse, String> {
    let session_id = format!("oauth-{}", uuid_v4_simple());
    let verifier = random_urlsafe(32);
    let challenge = pkce_challenge(&verifier);
    let state = random_urlsafe(24);
    let nonce = random_urlsafe(24);

    let (session, response) = match provider.as_str() {
        "openai" => {
            let listener = LoopbackListener::bind(Some(1455), true)?;
            let redirect_uri = format!("http://127.0.0.1:{}/auth/callback", listener.port);
            let host_id = format!("urn:uuid:{}", uuid_v4_simple());
            let authorize_url = build_url(
                CHATGPT_AUTHORIZE_URL,
                &[
                    ("response_type", "code"),
                    ("client_id", CHATGPT_DYNAMIC_CLIENT),
                    ("agent_name_hint", "ProjectFile Pro"),
                    ("redirect_uri", &redirect_uri),
                    ("scope", CHATGPT_SCOPE),
                    ("state", &state),
                    ("nonce", &nonce),
                    ("code_challenge", &challenge),
                    ("code_challenge_method", "S256"),
                    ("resource", CHATGPT_RESOURCE),
                    ("host_id", &host_id),
                ],
            )?;
            let sess = Arc::new(SignInSession {
                provider: "openai".into(),
                verifier,
                state,
                nonce,
                redirect_uri,
                callback_path: "/auth/callback".into(),
                host_id: Some(host_id),
                client_id: CHATGPT_DYNAMIC_CLIENT.into(),
                device_code: None,
                token_endpoint: CHATGPT_TOKEN_URL.into(),
                listener: Mutex::new(Some(listener)),
                cancelled: Arc::new(AtomicBool::new(false)),
            });
            let resp = BeginSignInResponse {
                session_id: session_id.clone(),
                provider: "openai".into(),
                authorize_url,
                manual_url: None,
                user_code: None,
                verification_uri: None,
                supports_manual_code: false,
            };
            (sess, resp)
        }
        "anthropic" => {
            let listener = LoopbackListener::bind(None, true)?;
            let redirect_uri = format!("http://127.0.0.1:{}/callback", listener.port);
            let authorize_url = build_url(
                CLAUDE_AUTHORIZE_URL,
                &[
                    ("code", "true"),
                    ("client_id", CLAUDE_CLIENT_ID),
                    ("response_type", "code"),
                    ("redirect_uri", &redirect_uri),
                    ("scope", CLAUDE_SCOPE),
                    ("code_challenge", &challenge),
                    ("code_challenge_method", "S256"),
                    ("state", &state),
                ],
            )?;
            let manual_url = build_url(
                CLAUDE_AUTHORIZE_URL,
                &[
                    ("code", "true"),
                    ("client_id", CLAUDE_CLIENT_ID),
                    ("response_type", "code"),
                    ("redirect_uri", CLAUDE_MANUAL_REDIRECT),
                    ("scope", CLAUDE_SCOPE),
                    ("code_challenge", &challenge),
                    ("code_challenge_method", "S256"),
                    ("state", &state),
                ],
            )?;
            let sess = Arc::new(SignInSession {
                provider: "anthropic".into(),
                verifier,
                state,
                nonce,
                redirect_uri,
                callback_path: "/callback".into(),
                host_id: None,
                client_id: CLAUDE_CLIENT_ID.into(),
                device_code: None,
                token_endpoint: CLAUDE_TOKEN_URL.into(),
                listener: Mutex::new(Some(listener)),
                cancelled: Arc::new(AtomicBool::new(false)),
            });
            let resp = BeginSignInResponse {
                session_id: session_id.clone(),
                provider: "anthropic".into(),
                authorize_url,
                manual_url: Some(manual_url),
                user_code: None,
                verification_uri: None,
                supports_manual_code: true,
            };
            (sess, resp)
        }
        "cloudflare" => {
            let listener = LoopbackListener::bind(None, true)?;
            let redirect_uri = format!("http://127.0.0.1:{}/callback", listener.port);
            let client_id = std::env::var("OPENBOT_CLOUDFLARE_MODEL_OAUTH_CLIENT_ID")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| CLOUDFLARE_CLIENT_ID.into());
            let authorize_url = build_url(
                CLOUDFLARE_AUTHORIZE_URL,
                &[
                    ("response_type", "code"),
                    ("client_id", &client_id),
                    ("redirect_uri", &redirect_uri),
                    ("scope", CLOUDFLARE_SCOPE),
                    ("state", &state),
                    ("code_challenge", &challenge),
                    ("code_challenge_method", "S256"),
                ],
            )?;
            let sess = Arc::new(SignInSession {
                provider: "cloudflare".into(),
                verifier,
                state,
                nonce,
                redirect_uri,
                callback_path: "/callback".into(),
                host_id: None,
                client_id,
                device_code: None,
                token_endpoint: CLOUDFLARE_TOKEN_URL.into(),
                listener: Mutex::new(Some(listener)),
                cancelled: Arc::new(AtomicBool::new(false)),
            });
            let resp = BeginSignInResponse {
                session_id: session_id.clone(),
                provider: "cloudflare".into(),
                authorize_url,
                manual_url: None,
                user_code: None,
                verification_uri: None,
                supports_manual_code: false,
            };
            (sess, resp)
        }
        "xai" => {
            let client_id = std::env::var("OPENBOT_XAI_MODEL_OAUTH_CLIENT_ID")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| XAI_DEFAULT_CLIENT_ID.into());
            let client = reqwest::Client::new();
            let disco: serde_json::Value = client
                .get(XAI_DISCOVERY_URL)
                .send()
                .await
                .map_err(|e| format!("Failed to reach xAI OAuth discovery: {e}"))?
                .json()
                .await
                .map_err(|e| format!("Failed to parse xAI OAuth discovery: {e}"))?;

            let device_ep = disco["device_authorization_endpoint"]
                .as_str()
                .ok_or("xAI discovery missing device_authorization_endpoint")?
                .to_string();
            let token_ep = disco["token_endpoint"]
                .as_str()
                .ok_or("xAI discovery missing token_endpoint")?
                .to_string();

            let dev_resp: serde_json::Value = client
                .post(&device_ep)
                .form(&[("client_id", client_id.as_str()), ("scope", "openid offline_access")])
                .send()
                .await
                .map_err(|e| format!("Failed to start xAI device auth: {e}"))?
                .json()
                .await
                .map_err(|e| format!("Failed to parse xAI device auth response: {e}"))?;

            let device_code = dev_resp["device_code"]
                .as_str()
                .ok_or("xAI missing device_code")?
                .to_string();
            let user_code = dev_resp["user_code"].as_str().map(String::from);
            let verification_uri = dev_resp["verification_uri_complete"]
                .as_str()
                .or_else(|| dev_resp["verification_uri"].as_str())
                .ok_or("xAI missing verification_uri")?
                .to_string();

            let sess = Arc::new(SignInSession {
                provider: "xai".into(),
                verifier,
                state,
                nonce,
                redirect_uri: String::new(),
                callback_path: String::new(),
                host_id: None,
                client_id,
                device_code: Some(device_code),
                token_endpoint: token_ep,
                listener: Mutex::new(None),
                cancelled: Arc::new(AtomicBool::new(false)),
            });
            let resp = BeginSignInResponse {
                session_id: session_id.clone(),
                provider: "xai".into(),
                authorize_url: verification_uri.clone(),
                manual_url: None,
                user_code,
                verification_uri: Some(verification_uri),
                supports_manual_code: false,
            };
            (sess, resp)
        }
        other => return Err(format!("Provider '{other}' does not support OAuth sign-in.")),
    };

    let mut guard = sessions_map();
    let map = guard.get_or_insert_with(HashMap::new);
    map.insert(session_id, session);
    Ok(response)
}

#[tauri::command]
pub async fn finish_provider_sign_in(session_id: String) -> Result<AiConnectionSummary, String> {
    let session = {
        let guard = sessions_map();
        guard
            .as_ref()
            .and_then(|m| m.get(&session_id).cloned())
            .ok_or_else(|| "Sign-in session is no longer running. Start it again.".to_string())?
    };

    if session.provider == "xai" {
        return finish_xai_device_flow(&session_id, &session).await;
    }

    let listener = {
        let mut l = session.listener.lock().map_err(|e| e.to_string())?;
        l.take()
            .ok_or_else(|| "Sign-in listener already consumed.".to_string())?
    };

    let done_html = render_result_page(
        "Signed in to ProjectFile Pro",
        &["You can close this browser tab and return to ProjectFile Pro."],
        false,
    );
    let err_html = render_result_page(
        "Sign-in didn't finish",
        &["Return to ProjectFile Pro and try signing in again."],
        true,
    );

    let cancelled = session.cancelled.clone();
    let expected_path = session.callback_path.clone();

    let outcome = tokio::task::spawn_blocking(move || {
        listener.wait_for_callback(
            &expected_path,
            Duration::from_secs(600),
            &cancelled,
            &done_html,
            &err_html,
        )
    })
    .await
    .map_err(|e| format!("Loopback task failed: {e}"))?;

    remove_session(&session_id);

    let params = match outcome {
        RedirectOutcome::Received(p) => p,
        RedirectOutcome::Cancelled => return Err("Sign-in cancelled.".into()),
        RedirectOutcome::TimedOut => {
            return Err("Sign-in timed out. Start it again and approve in your browser.".into())
        }
        RedirectOutcome::Failed(e) => return Err(e),
    };

    if let Some(err) = params.query.get("error") {
        let desc = params
            .query
            .get("error_description")
            .cloned()
            .unwrap_or_else(|| err.clone());
        return Err(format!("Provider refused sign-in: {desc}"));
    }

    let returned_state = params.query.get("state").map(String::as_str).unwrap_or("");
    if returned_state != session.state {
        return Err("Sign-in state mismatch. Please start again.".into());
    }

    let code = params
        .query
        .get("code")
        .cloned()
        .ok_or("Missing authorization code in callback.")?;

    let issued_client_id = params.query.get("client_id").cloned();

    exchange_code_for_connection(&session, &code, &session.redirect_uri, issued_client_id).await
}

#[tauri::command]
pub async fn complete_manual_sign_in(
    session_id: String,
    pasted_code: String,
) -> Result<AiConnectionSummary, String> {
    let session = {
        let guard = sessions_map();
        guard
            .as_ref()
            .and_then(|m| m.get(&session_id).cloned())
            .ok_or_else(|| "Sign-in session is no longer running.".to_string())?
    };

    if session.provider != "anthropic" {
        return Err("Manual code entry is only supported for Claude sign-in.".into());
    }

    let (code, state) = parse_claude_manual_code(&pasted_code)?;
    if state != session.state {
        return Err(
            "That code is from another sign-in. Paste the code from the newest Claude page."
                .into(),
        );
    }

    session.cancelled.store(true, Ordering::SeqCst);
    remove_session(&session_id);

    exchange_code_for_connection(&session, &code, CLAUDE_MANUAL_REDIRECT, None).await
}

#[tauri::command]
pub fn cancel_provider_sign_in(session_id: String) -> bool {
    let guard = sessions_map();
    if let Some(sess) = guard.as_ref().and_then(|m| m.get(&session_id)) {
        sess.cancelled.store(true, Ordering::SeqCst);
        return true;
    }
    false
}

fn remove_session(session_id: &str) {
    let mut guard = sessions_map();
    if let Some(map) = guard.as_mut() {
        map.remove(session_id);
    }
}

pub fn parse_claude_manual_code(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim();
    let (code, state) = trimmed
        .split_once('#')
        .ok_or("Paste the full code including `#state` from the Claude page.")?;
    if code.trim().is_empty() || state.trim().is_empty() {
        return Err("Invalid code format. Expected `code#state`.".into());
    }
    Ok((code.trim().to_string(), state.trim().to_string()))
}

async fn exchange_code_for_connection(
    session: &SignInSession,
    code: &str,
    redirect_uri: &str,
    issued_client_id: Option<String>,
) -> Result<AiConnectionSummary, String> {
    let client = reqwest::Client::new();
    let now = chrono::Utc::now().timestamp();

    match session.provider.as_str() {
        "openai" => {
            let client_id = issued_client_id
                .filter(|s| !s.is_empty() && s != CHATGPT_DYNAMIC_CLIENT)
                .ok_or("ChatGPT didn't finish registering this app. Sign in again.")?;
            let resp = client
                .post(&session.token_endpoint)
                .form(&[
                    ("grant_type", "authorization_code"),
                    ("code", code),
                    ("redirect_uri", redirect_uri),
                    ("client_id", &client_id),
                    ("code_verifier", &session.verifier),
                    ("resource", CHATGPT_RESOURCE),
                ])
                .send()
                .await
                .map_err(|e| format!("Could not reach ChatGPT: {e}"))?;

            let status = resp.status();
            let body: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("Unreadable ChatGPT token response: {e}"))?;
            if !status.is_success() {
                let msg = body["error_description"]
                    .as_str()
                    .or_else(|| body["error"].as_str())
                    .unwrap_or("ChatGPT rejected the sign-in.");
                return Err(msg.to_string());
            }

            let scope_str = body["scope"].as_str().unwrap_or("");
            let scopes: Vec<String> = scope_str.split_whitespace().map(String::from).collect();
            if !scopes.iter().any(|s| s == CHATGPT_PLAN_SCOPE) {
                return Err(
                    "ChatGPT didn't allow ProjectFile Pro to use your plan. Sign in again and allow plan access."
                        .into(),
                );
            }

            let access_token = body["access_token"]
                .as_str()
                .ok_or("ChatGPT response missing access_token")?
                .to_string();
            let refresh_token = body["refresh_token"].as_str().map(String::from);
            let id_token = body["id_token"].as_str().map(String::from);
            let expires_in = body["expires_in"].as_i64().unwrap_or(3600);
            let email = id_token
                .as_deref()
                .and_then(|t| extract_jwt_email(t, &client_id, &session.nonce));

            let record = AiConnectionRecord {
                id: format!("conn-openai-plan-{}", uuid_v4_simple()),
                name: "ChatGPT Plan".into(),
                provider: "openai".into(),
                login_kind: ConnectionLoginKind::Plan,
                base_url: Some(CHATGPT_RESOURCE.into()),
                default_model: "gpt-4.1".into(),
                account_label: email.or_else(|| Some("ChatGPT Plan".into())),
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    access_token: Some(access_token),
                    refresh_token,
                    id_token,
                    expires_at: Some(now + expires_in),
                    client_id: Some(client_id),
                    host_id: session.host_id.clone(),
                    scopes,
                    ..Default::default()
                },
            };
            upsert_record_at(&default_vault_path(), record)
        }
        "anthropic" => {
            let resp = client
                .post(&session.token_endpoint)
                .json(&serde_json::json!({
                    "grant_type": "authorization_code",
                    "client_id": CLAUDE_CLIENT_ID,
                    "code": code,
                    "state": session.state,
                    "redirect_uri": redirect_uri,
                    "code_verifier": session.verifier,
                    "expires_in": CLAUDE_TOKEN_LIFETIME_S,
                }))
                .send()
                .await
                .map_err(|e| format!("Could not reach Claude: {e}"))?;

            let status = resp.status();
            let body: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("Unreadable Claude token response: {e}"))?;
            if !status.is_success() {
                let msg = body["error_description"]
                    .as_str()
                    .or_else(|| body["error"]["message"].as_str())
                    .unwrap_or("Claude didn't accept the sign-in.");
                return Err(msg.to_string());
            }

            let access_token = body["access_token"]
                .as_str()
                .ok_or("Claude response missing access_token")?
                .to_string();
            let refresh_token = body["refresh_token"].as_str().map(String::from);
            let expires_in = body["expires_in"]
                .as_i64()
                .unwrap_or(CLAUDE_TOKEN_LIFETIME_S as i64);

            let record = AiConnectionRecord {
                id: format!("conn-claude-plan-{}", uuid_v4_simple()),
                name: "Claude Plan".into(),
                provider: "anthropic".into(),
                login_kind: ConnectionLoginKind::Plan,
                base_url: None,
                default_model: "claude-sonnet-4-20250514".into(),
                account_label: Some("Claude Pro/Max".into()),
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    access_token: Some(access_token),
                    refresh_token,
                    expires_at: Some(now + expires_in),
                    client_id: Some(CLAUDE_CLIENT_ID.into()),
                    scopes: vec![CLAUDE_SCOPE.into()],
                    ..Default::default()
                },
            };
            upsert_record_at(&default_vault_path(), record)
        }
        "cloudflare" => {
            let resp = client
                .post(&session.token_endpoint)
                .form(&[
                    ("grant_type", "authorization_code"),
                    ("code", code),
                    ("redirect_uri", redirect_uri),
                    ("client_id", &session.client_id),
                    ("code_verifier", &session.verifier),
                ])
                .send()
                .await
                .map_err(|e| format!("Could not reach Cloudflare: {e}"))?;

            let status = resp.status();
            let body: serde_json::Value = resp
                .json()
                .await
                .map_err(|e| format!("Unreadable Cloudflare token response: {e}"))?;
            if !status.is_success() {
                return Err(body["error_description"]
                    .as_str()
                    .unwrap_or("Cloudflare sign-in failed.")
                    .to_string());
            }

            let access_token = body["access_token"]
                .as_str()
                .ok_or("Cloudflare missing access_token")?
                .to_string();
            let refresh_token = body["refresh_token"].as_str().map(String::from);
            let expires_in = body["expires_in"].as_i64().unwrap_or(3600);

            // Resolve the single Cloudflare account ID authorized.
            let accts: serde_json::Value = client
                .get("https://api.cloudflare.com/client/v4/accounts")
                .bearer_auth(&access_token)
                .send()
                .await
                .map_err(|e| format!("Failed to read Cloudflare account: {e}"))?
                .json()
                .await
                .map_err(|e| format!("Failed to parse Cloudflare account: {e}"))?;
            let list = accts["result"]
                .as_array()
                .ok_or("Cloudflare returned no accounts.")?;
            if list.len() != 1 {
                return Err("Choose exactly one Cloudflare account on the consent screen.".into());
            }
            let account_id = list[0]["id"]
                .as_str()
                .ok_or("Cloudflare account missing id")?
                .to_string();
            let account_name = list[0]["name"].as_str().map(String::from);

            let record = AiConnectionRecord {
                id: format!("conn-cloudflare-{}", uuid_v4_simple()),
                name: "Cloudflare AI Gateway".into(),
                provider: "cloudflare".into(),
                login_kind: ConnectionLoginKind::Oauth,
                base_url: Some(format!(
                    "https://gateway.ai.cloudflare.com/v1/{account_id}/default/compat"
                )),
                default_model: "openai/gpt-4.1".into(),
                account_label: account_name.or(Some(account_id.clone())),
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    access_token: Some(access_token),
                    refresh_token,
                    expires_at: Some(now + expires_in),
                    client_id: Some(session.client_id.clone()),
                    account_id: Some(account_id),
                    scopes: vec!["offline_access".into(), "aig.run".into()],
                    ..Default::default()
                },
            };
            upsert_record_at(&default_vault_path(), record)
        }
        other => Err(format!("Unsupported OAuth provider: {other}")),
    }
}

async fn finish_xai_device_flow(
    session_id: &str,
    session: &SignInSession,
) -> Result<AiConnectionSummary, String> {
    let device_code = session
        .device_code
        .as_deref()
        .ok_or("Missing xAI device code.")?;
    let client = reqwest::Client::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(300);

    loop {
        if session.cancelled.load(Ordering::SeqCst) {
            remove_session(session_id);
            return Err("xAI sign-in cancelled.".into());
        }
        if tokio::time::Instant::now() >= deadline {
            remove_session(session_id);
            return Err("xAI sign-in timed out.".into());
        }

        let resp = client
            .post(&session.token_endpoint)
            .form(&[
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ("device_code", device_code),
                ("client_id", &session.client_id),
            ])
            .send()
            .await
            .map_err(|e| format!("xAI token poll failed: {e}"))?;

        let body: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("Unreadable xAI token response: {e}"))?;

        if let Some(err) = body["error"].as_str() {
            if err == "authorization_pending" || err == "slow_down" {
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
            remove_session(session_id);
            return Err(body["error_description"]
                .as_str()
                .unwrap_or(err)
                .to_string());
        }

        if let Some(access_token) = body["access_token"].as_str() {
            remove_session(session_id);
            let now = chrono::Utc::now().timestamp();
            let expires_in = body["expires_in"].as_i64().unwrap_or(3600);
            let record = AiConnectionRecord {
                id: format!("conn-xai-oauth-{}", uuid_v4_simple()),
                name: "xAI (Grok)".into(),
                provider: "xai".into(),
                login_kind: ConnectionLoginKind::Oauth,
                base_url: Some("https://api.x.ai/v1".into()),
                default_model: "grok-3".into(),
                account_label: Some("xAI Account".into()),
                status: ConnectionStatus::Ready,
                last_error: None,
                created_at: now,
                updated_at: now,
                credentials: StoredCredentials {
                    access_token: Some(access_token.to_string()),
                    refresh_token: body["refresh_token"].as_str().map(String::from),
                    expires_at: Some(now + expires_in),
                    client_id: Some(session.client_id.clone()),
                    ..Default::default()
                },
            };
            return upsert_record_at(&default_vault_path(), record);
        }

        tokio::time::sleep(Duration::from_secs(3)).await;
    }
}

/// Refresh an OAuth connection's access token if it expires within 5 minutes.
pub async fn ensure_fresh_token(record: &mut AiConnectionRecord) -> Result<(), String> {
    let now = chrono::Utc::now().timestamp();
    let Some(expires_at) = record.credentials.expires_at else {
        return Ok(());
    };
    if expires_at - now > 300 {
        return Ok(());
    }
    let Some(refresh_token) = record.credentials.refresh_token.clone() else {
        return Ok(());
    };

    let token_url = match record.provider.as_str() {
        "openai" => CHATGPT_TOKEN_URL,
        "anthropic" => CLAUDE_TOKEN_URL,
        "cloudflare" => CLOUDFLARE_TOKEN_URL,
        _ => return Ok(()),
    };

    let client = reqwest::Client::new();
    let mut form = vec![
        ("grant_type", "refresh_token".to_string()),
        ("refresh_token", refresh_token),
    ];
    if let Some(cid) = record.credentials.client_id.clone() {
        form.push(("client_id", cid));
    }

    let resp = client
        .post(token_url)
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Token refresh failed: {e}"))?;

    if !resp.status().is_success() {
        record.status = ConnectionStatus::NeedsReauth;
        record.last_error = Some("Session expired; please sign in again.".into());
        let _ = upsert_record_at(&default_vault_path(), record.clone());
        return Err("Session expired; please sign in again.".into());
    }

    let body: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Unreadable refresh response: {e}"))?;
    if let Some(at) = body["access_token"].as_str() {
        record.credentials.access_token = Some(at.to_string());
    }
    if let Some(rt) = body["refresh_token"].as_str() {
        record.credentials.refresh_token = Some(rt.to_string());
    }
    let expires_in = body["expires_in"].as_i64().unwrap_or(3600);
    record.credentials.expires_at = Some(now + expires_in);
    record.status = ConnectionStatus::Ready;
    record.last_error = None;
    record.updated_at = now;
    let _ = upsert_record_at(&default_vault_path(), record.clone());
    Ok(())
}

fn extract_jwt_email(id_token: &str, expected_aud: &str, expected_nonce: &str) -> Option<String> {
    let parts: Vec<&str> = id_token.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let payload_bytes = URL_SAFE_NO_PAD.decode(parts[1]).ok()?;
    let claims: serde_json::Value = serde_json::from_slice(&payload_bytes).ok()?;
    if let Some(aud) = claims["aud"].as_str() {
        if aud != expected_aud {
            return None;
        }
    }
    if let Some(nonce) = claims["nonce"].as_str() {
        if nonce != expected_nonce {
            return None;
        }
    }
    claims["email"]
        .as_str()
        .or_else(|| claims["sub"].as_str())
        .map(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_is_url_safe_base64() {
        let ch = pkce_challenge("test-verifier");
        assert!(!ch.contains('='));
        assert!(!ch.contains('+'));
        assert!(!ch.contains('/'));
        assert!(!ch.is_empty());
    }

    #[test]
    fn parses_claude_manual_code_and_state() {
        let (code, state) = parse_claude_manual_code("  abc123#state456  ").unwrap();
        assert_eq!(code, "abc123");
        assert_eq!(state, "state456");
    }
}
