//! Unified Rust model proxy for BYOAI connections.
//!
//! Reads credentials from `ai_vault`, refreshes OAuth tokens when needed,
//! and normalizes Anthropic Messages API and OpenAI-compatible Chat Completions
//! responses (including tool calls and thinking effort).

use serde::{Deserialize, Serialize};

use crate::ai_vault::{default_vault_path, get_record_at, AiConnectionRecord, ConnectionLoginKind};
use crate::provider_oauth::ensure_fresh_token;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyMessage {
    pub role: String,
    pub content: serde_json::Value,
    pub tool_call_id: Option<String>,
    pub tool_calls: Option<Vec<ProxyToolCall>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyToolDef {
    pub name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyToolCall {
    pub id: String,
    pub name: String,
    pub input: serde_json::Value,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompleteRequest {
    pub connection_id: String,
    pub model: Option<String>,
    pub thinking_effort: Option<String>,
    pub system_prompt: Option<String>,
    pub messages: Vec<ProxyMessage>,
    pub tools: Option<Vec<ProxyToolDef>>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCompleteResponse {
    pub content: String,
    pub thinking: Option<String>,
    pub tool_calls: Vec<ProxyToolCall>,
    pub stop_reason: String,
    pub model: String,
    pub usage: Option<AiUsage>,
}

#[tauri::command]
pub async fn ai_complete(req: AiCompleteRequest) -> Result<AiCompleteResponse, String> {
    let path = default_vault_path();
    let mut record = get_record_at(&path, &req.connection_id)?
        .ok_or_else(|| format!("AI connection '{}' not found.", req.connection_id))?;

    ensure_fresh_token(&mut record).await?;

    let model = req
        .model
        .as_deref()
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(&record.default_model);

    if record.provider == "anthropic" {
        call_anthropic(&record, model, &req).await
    } else {
        call_openai_compatible(&record, model, &req).await
    }
}

#[tauri::command]
pub async fn test_ai_connection(connection_id: String) -> Result<String, String> {
    let resp = ai_complete(AiCompleteRequest {
        connection_id,
        model: None,
        thinking_effort: Some("low".into()),
        system_prompt: Some("Reply with OK.".into()),
        messages: vec![ProxyMessage {
            role: "user".into(),
            content: serde_json::json!("Reply with OK."),
            tool_call_id: None,
            tool_calls: None,
        }],
        tools: None,
        temperature: Some(0.0),
        max_tokens: Some(16),
    })
    .await?;

    Ok(format!("Connected ({})", resp.model))
}

#[tauri::command]
pub async fn list_connection_models(connection_id: String) -> Result<Vec<String>, String> {
    let record = get_record_at(&default_vault_path(), &connection_id)?
        .ok_or_else(|| format!("AI connection '{}' not found.", connection_id))?;

    if record.provider == "ollama" {
        let base = record
            .base_url
            .as_deref()
            .unwrap_or("http://localhost:11434")
            .trim_end_matches('/');
        let resp = reqwest::Client::new()
            .get(format!("{base}/api/tags"))
            .send()
            .await
            .map_err(|e| format!("Ollama unreachable: {e}"))?;
        let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        let models = json["models"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| m["name"].as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        return Ok(models);
    }

    let defaults: Vec<String> = match record.provider.as_str() {
        "anthropic" => vec![
            "claude-sonnet-4-20250514".into(),
            "claude-opus-4-20250514".into(),
            "claude-3-5-haiku-20241022".into(),
        ],
        "openai" => vec!["gpt-4.1".into(), "gpt-4.1-mini".into(), "o4-mini".into()],
        "google" => vec!["gemini-2.5-pro".into(), "gemini-2.5-flash".into()],
        "xai" => vec!["grok-3".into(), "grok-3-mini".into()],
        _ => vec![record.default_model.clone()],
    };
    Ok(defaults)
}

async fn call_anthropic(
    record: &AiConnectionRecord,
    model: &str,
    req: &AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let secret = if record.login_kind == ConnectionLoginKind::Plan {
        record
            .credentials
            .access_token
            .as_deref()
            .ok_or("Claude plan session missing token. Please sign in again.")?
    } else {
        record
            .credentials
            .api_key
            .as_deref()
            .ok_or("Anthropic API key is missing.")?
    };

    let messages: Vec<serde_json::Value> = req
        .messages
        .iter()
        .map(|m| {
            serde_json::json!({
                "role": if m.role == "tool" { "user" } else { m.role.as_str() },
                "content": m.content,
            })
        })
        .collect();

    let mut body = serde_json::json!({
        "model": model,
        "max_tokens": req.max_tokens.unwrap_or(4096),
        "messages": messages,
    });

    if let Some(sys) = &req.system_prompt {
        if !sys.trim().is_empty() {
            body["system"] = serde_json::json!(sys);
        }
    }

    if let Some(tools) = &req.tools {
        if !tools.is_empty() {
            body["tools"] = serde_json::json!(tools
                .iter()
                .map(|t| serde_json::json!({
                    "name": t.name,
                    "description": t.description,
                    "input_schema": t.input_schema,
                }))
                .collect::<Vec<_>>());
        }
    }

    if let Some(effort) = req.thinking_effort.as_deref() {
        let budget = match effort {
            "high" => Some(8192),
            "medium" => Some(2048),
            _ => None,
        };
        if let Some(b) = budget {
            body["thinking"] = serde_json::json!({ "type": "enabled", "budget_tokens": b });
        }
    } else if let Some(temp) = req.temperature {
        body["temperature"] = serde_json::json!(temp);
    }

    let base = record
        .base_url
        .as_deref()
        .unwrap_or("https://api.anthropic.com")
        .trim_end_matches('/');

    let mut builder = reqwest::Client::new()
        .post(format!("{base}/v1/messages"))
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json");

    if record.login_kind == ConnectionLoginKind::Plan {
        builder = builder
            .bearer_auth(secret)
            .header("anthropic-beta", "oauth-2025-04-20");
    } else {
        builder = builder.header("x-api-key", secret);
    }

    let resp = builder
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Anthropic request failed: {e}"))?;

    let status = resp.status();
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Unreadable Anthropic response: {e}"))?;

    if !status.is_success() {
        let msg = json["error"]["message"]
            .as_str()
            .unwrap_or("Anthropic request failed");
        return Err(format!("Anthropic error ({status}): {msg}"));
    }

    let mut text = String::new();
    let mut thinking = String::new();
    let mut tool_calls = Vec::new();

    if let Some(blocks) = json["content"].as_array() {
        for block in blocks {
            match block["type"].as_str() {
                Some("text") => {
                    if let Some(t) = block["text"].as_str() {
                        text.push_str(t);
                    }
                }
                Some("thinking") => {
                    if let Some(t) = block["thinking"].as_str() {
                        thinking.push_str(t);
                    }
                }
                Some("tool_use") => {
                    tool_calls.push(ProxyToolCall {
                        id: block["id"].as_str().unwrap_or_default().to_string(),
                        name: block["name"].as_str().unwrap_or_default().to_string(),
                        input: block["input"].clone(),
                    });
                }
                _ => {}
            }
        }
    }

    let usage = json["usage"].as_object().map(|u| AiUsage {
        input_tokens: u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
        output_tokens: u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
    });

    Ok(AiCompleteResponse {
        content: text,
        thinking: if thinking.is_empty() {
            None
        } else {
            Some(thinking)
        },
        tool_calls,
        stop_reason: json["stop_reason"]
            .as_str()
            .unwrap_or("end_turn")
            .to_string(),
        model: json["model"].as_str().unwrap_or(model).to_string(),
        usage,
    })
}

async fn call_openai_compatible(
    record: &AiConnectionRecord,
    model: &str,
    req: &AiCompleteRequest,
) -> Result<AiCompleteResponse, String> {
    let default_base = match record.provider.as_str() {
        "google" => "https://generativelanguage.googleapis.com/v1beta/openai",
        "xai" => "https://api.x.ai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        "trustedrouter" => "https://api.trustedrouter.com/v1",
        "privatemode" => "https://proxyless-api.privatemode.ai/v1",
        "ollama" => "http://localhost:11434/v1",
        _ => "https://api.openai.com/v1",
    };

    let raw_base = record.base_url.as_deref().unwrap_or(default_base);
    let base = raw_base.trim_end_matches('/');
    let url = if record.provider == "ollama" && !base.ends_with("/v1") {
        format!("{base}/v1/chat/completions")
    } else {
        format!("{base}/chat/completions")
    };

    let mut messages: Vec<serde_json::Value> = Vec::new();
    if let Some(sys) = &req.system_prompt {
        if !sys.trim().is_empty() {
            messages.push(serde_json::json!({ "role": "system", "content": sys }));
        }
    }

    for m in &req.messages {
        let mut msg = serde_json::json!({
            "role": m.role,
            "content": m.content,
        });
        if let Some(tc_id) = &m.tool_call_id {
            msg["tool_call_id"] = serde_json::json!(tc_id);
        }
        if let Some(tcs) = &m.tool_calls {
            msg["tool_calls"] = serde_json::json!(tcs
                .iter()
                .map(|tc| serde_json::json!({
                    "id": tc.id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": tc.input.to_string(),
                    }
                }))
                .collect::<Vec<_>>());
        }
        messages.push(msg);
    }

    let mut body = serde_json::json!({
        "model": model,
        "messages": messages,
    });

    if let Some(max_t) = req.max_tokens {
        body["max_tokens"] = serde_json::json!(max_t);
    }
    if let Some(temp) = req.temperature {
        body["temperature"] = serde_json::json!(temp);
    }
    if let Some(effort) = &req.thinking_effort {
        if matches!(effort.as_str(), "low" | "medium" | "high") {
            body["reasoning_effort"] = serde_json::json!(effort);
        }
    }
    if let Some(tools) = &req.tools {
        if !tools.is_empty() {
            body["tools"] = serde_json::json!(tools
                .iter()
                .map(|t| serde_json::json!({
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.input_schema,
                    }
                }))
                .collect::<Vec<_>>());
        }
    }

    let token = record
        .credentials
        .access_token
        .as_deref()
        .or(record.credentials.api_key.as_deref());

    let mut builder = reqwest::Client::new()
        .post(&url)
        .header("content-type", "application/json");

    if record.provider == "cloudflare" {
        if let Some(t) = token {
            builder = builder.header("cf-aig-authorization", format!("Bearer {t}"));
        }
    } else if let Some(t) = token {
        builder = builder.bearer_auth(t);
    } else if record.provider != "ollama" {
        return Err(format!("Credentials missing for {}.", record.name));
    }

    let resp = builder
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Model request failed: {e}"))?;

    let status = resp.status();
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Unreadable model response: {e}"))?;

    if !status.is_success() {
        let msg = json["error"]["message"]
            .as_str()
            .or_else(|| json["message"].as_str())
            .unwrap_or("Provider returned an error");
        return Err(format!("Provider error ({status}): {msg}"));
    }

    let choice = &json["choices"][0];
    let message = &choice["message"];
    let content = message["content"].as_str().unwrap_or_default().to_string();

    let tool_calls = message["tool_calls"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|tc| {
                    let raw_args = tc["function"]["arguments"].as_str().unwrap_or("{}");
                    let input = serde_json::from_str(raw_args)
                        .unwrap_or_else(|_| serde_json::json!({}));
                    ProxyToolCall {
                        id: tc["id"].as_str().unwrap_or_default().to_string(),
                        name: tc["function"]["name"]
                            .as_str()
                            .unwrap_or_default()
                            .to_string(),
                        input,
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    let usage = json["usage"].as_object().map(|u| AiUsage {
        input_tokens: u.get("prompt_tokens").and_then(|v| v.as_u64()).unwrap_or(0),
        output_tokens: u
            .get("completion_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0),
    });

    Ok(AiCompleteResponse {
        content,
        thinking: None,
        tool_calls,
        stop_reason: choice["finish_reason"]
            .as_str()
            .unwrap_or("stop")
            .to_string(),
        model: json["model"].as_str().unwrap_or(model).to_string(),
        usage,
    })
}
