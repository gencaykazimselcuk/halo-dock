//! The AI client (see `src/smart/ai.ts`): OpenAI-compatible (openai, openrouter, groq, custom),
//! Anthropic Messages, Gemini generateContent and Ollama /api/chat, unary and streamed, with tool calls.
//!
//! - Prefs: smart kv ns `"ai"` (`smart.ai`, JSON `AiPrefs`), defaults = `DEFAULT_AI_PREFS`.
//! - Keys: DPAPI secrets named `ai.<provider>`; they never reach the frontend or any log.
//! - Streams: `ai:delta {streamId, delta}` then exactly one `ai:done {streamId, response | error}`.
//! - Errors: `"<code>: ..."` with codes ai.notConfigured, ai.disabled, ai.http, ai.network, ai.parse,
//!   ai.cancelled.
//!
//! `wire` holds the pure provider formats (unit-tested); `transport` moves the bytes.

mod transport;
pub mod wire;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;
use crate::storage::secrets;
use wire::Provider;

pub const NOT_CONFIGURED: &str = "ai.notConfigured: no AI provider is set up";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolCall {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<AiToolCall>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiToolDef {
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    pub messages: Vec<AiMessage>,
    #[serde(default)]
    pub tools: Option<Vec<AiToolDef>>,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub purpose: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiResponse {
    pub content: String,
    pub tool_calls: Vec<AiToolCall>,
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<AiUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    pub configured: bool,
    pub provider: Option<String>,
    pub model: Option<String>,
}

/// `AiPrefs` as stored under `smart.ai`; every field falls back to `DEFAULT_AI_PREFS`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AiPrefs {
    pub provider: String,
    pub model: String,
    pub base_url: String,
    pub enabled: HashMap<String, bool>,
}

impl Default for AiPrefs {
    fn default() -> Self {
        Self {
            provider: "openai".into(),
            model: "gpt-4o-mini".into(),
            base_url: String::new(),
            enabled: ["assistant", "clipboard", "search", "briefing", "automation"]
                .into_iter()
                .map(|p| (p.to_string(), true))
                .collect(),
        }
    }
}

impl AiPrefs {
    pub fn from_json(raw: Option<&str>) -> Self {
        let mut prefs: Self = raw.and_then(|r| serde_json::from_str(r).ok()).unwrap_or_default();
        if prefs.provider.trim().is_empty() {
            prefs.provider = Self::default().provider;
        }
        prefs
    }

    /// Purposes missing from `enabled` count as enabled.
    pub fn allows(&self, purpose: Option<&str>) -> bool {
        purpose.is_none_or(|p| self.enabled.get(p).copied().unwrap_or(true))
    }
}

const PREFS_KEY: &str = "smart.ai";

fn prefs(app: &AppHandle) -> AiPrefs {
    AiPrefs::from_json(app.state::<AppState>().db.kv_get(PREFS_KEY).as_deref())
}

fn key_for(app: &AppHandle, p: Provider) -> Option<String> {
    secrets::get(&app.state::<AppState>().db, &p.secret_name())
}

fn parse_provider(id: &str) -> Result<Provider, String> {
    Provider::parse(id).ok_or_else(|| format!("ai.notConfigured: unknown provider {id:?}"))
}

/// Everything needed to call the configured provider.
struct Target {
    provider: Provider,
    model: String,
    base: String,
    key: Option<String>,
}

/// Resolves the configured provider from prefs + secrets (no network).
fn target(app: &AppHandle, prefs: &AiPrefs) -> Result<Target, String> {
    let provider = parse_provider(&prefs.provider)?;
    let key = key_for(app, provider);
    if provider.needs_key() && key.is_none() {
        return Err(format!("ai.notConfigured: no API key set for {}", provider.id()));
    }
    let model = prefs.model.trim().to_string();
    if model.is_empty() {
        return Err(format!("ai.notConfigured: no model chosen for {}", provider.id()));
    }
    let base = wire::base_url(provider, &prefs.base_url)?;
    Ok(Target { provider, model, base, key })
}

fn target_for(app: &AppHandle, request: &AiRequest) -> Result<Target, String> {
    let prefs = prefs(app);
    let purpose = request.purpose.as_deref();
    if !prefs.allows(purpose) {
        return Err(format!("ai.disabled: AI is turned off for {}", purpose.unwrap_or("this feature")));
    }
    target(app, &prefs)
}

/// Live stream cancel flags, keyed by streamId. `ai_cancel` may arrive before `ai_stream` registers,
/// so it pre-creates a set flag the stream then picks up.
static STREAMS: Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>> = Lazy::new(|| Mutex::new(HashMap::new()));

#[tauri::command]
pub async fn ai_complete(app: AppHandle, request: AiRequest) -> Result<AiResponse, String> {
    let t = target_for(&app, &request)?;
    let call = wire::build_chat(t.provider, &t.base, t.key.as_deref(), &t.model, &request, false);
    transport::complete(t.provider, &call, &t.model).await
}

/// Streams deltas as `ai:delta`; always ends with exactly one `ai:done` (response or error). The invoke
/// itself resolves once the stream is over (rejecting with the same error).
#[tauri::command]
pub async fn ai_stream(app: AppHandle, request: AiRequest, stream_id: String) -> Result<(), String> {
    let cancel = STREAMS.lock().entry(stream_id.clone()).or_default().clone();
    let result = match target_for(&app, &request) {
        Err(e) => Err(e),
        Ok(t) => {
            let call = wire::build_chat(t.provider, &t.base, t.key.as_deref(), &t.model, &request, true);
            let emitter = app.clone();
            let id = stream_id.clone();
            transport::stream(t.provider, &call, &t.model, cancel.clone(), move |delta| {
                let _ = emitter.emit("ai:delta", serde_json::json!({ "streamId": id, "delta": delta }));
            })
            .await
        }
    };
    // A cancel that raced the final chunk still wins: the caller asked to stop.
    let result = if cancel.load(Ordering::SeqCst) { Err(transport::CANCELLED.to_string()) } else { result };
    STREAMS.lock().remove(&stream_id);
    match result {
        Ok(response) => {
            let _ = app.emit("ai:done", serde_json::json!({ "streamId": stream_id, "response": response }));
            Ok(())
        }
        Err(e) => {
            let _ = app.emit("ai:done", serde_json::json!({ "streamId": stream_id, "error": e }));
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn ai_cancel(stream_id: String) -> Result<(), String> {
    let mut streams = STREAMS.lock();
    // Bound the pre-registered flags a misbehaving caller could leave behind.
    if streams.len() > 256 && !streams.contains_key(&stream_id) {
        streams.retain(|_, flag| !flag.load(Ordering::SeqCst));
    }
    streams.entry(stream_id).or_default().store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn ai_status(app: AppHandle) -> Result<AiStatus, String> {
    let prefs = prefs(&app);
    let Some(provider) = Provider::parse(&prefs.provider) else {
        return Ok(AiStatus { configured: false, provider: None, model: None });
    };
    let has_key = !provider.needs_key() || key_for(&app, provider).is_some();
    let has_base = wire::base_url(provider, &prefs.base_url).is_ok();
    let model = prefs.model.trim().to_string();
    Ok(AiStatus {
        configured: has_key && has_base && !model.is_empty(),
        provider: Some(provider.id().to_string()),
        model: (!model.is_empty()).then_some(model),
    })
}

/// Stores (or with `None` / blank, deletes) the provider's API key, DPAPI-encrypted.
#[tauri::command]
pub async fn ai_set_key(app: AppHandle, provider: String, key: Option<String>) -> Result<(), String> {
    let provider = parse_provider(&provider)?;
    let state = app.state::<AppState>();
    let name = provider.secret_name();
    match key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        None => state.db.delete_secret(&name).map_err(|e| format!("ai.store: {e}")),
        Some(k) => {
            // Written directly rather than through `secrets::set`, whose allow-list is for the
            // settings UI's own names; `secrets::get` reads these back unchanged.
            let encrypted = crate::win32::dpapi::protect(k.as_bytes()).map_err(|e| format!("ai.store: {e}"))?;
            state.db.put_secret_blob(&name, &STANDARD.encode(encrypted)).map_err(|e| format!("ai.store: {e}"))
        }
    }
}

/// Model names for `provider` (sorted). Uses the prefs baseUrl only when `provider` is the configured one.
#[tauri::command]
pub async fn ai_list_models(app: AppHandle, provider: String) -> Result<Vec<String>, String> {
    let p = parse_provider(&provider)?;
    let prefs = prefs(&app);
    let override_url = if Provider::parse(&prefs.provider) == Some(p) { prefs.base_url.as_str() } else { "" };
    let base = wire::base_url(p, override_url)?;
    let key = key_for(&app, p);
    if p.needs_key() && key.is_none() {
        return Err(format!("ai.notConfigured: no API key set for {}", p.id()));
    }
    let call = wire::build_models(p, &base, key.as_deref());
    let v = transport::get_json(p, &call).await?;
    wire::parse_models(p, &v)
}

/// One tiny completion against the configured provider: `"<provider> · <model> · <ms> ms"`.
#[tauri::command]
pub async fn ai_test(app: AppHandle) -> Result<String, String> {
    let t = target(&app, &prefs(&app))?;
    let request = AiRequest {
        messages: vec![AiMessage {
            role: "user".into(),
            content: "Reply with the single word OK".into(),
            tool_call_id: None,
            tool_calls: None,
        }],
        tools: None,
        temperature: None,
        max_tokens: None,
        purpose: None,
    };
    let call = wire::build_chat(t.provider, &t.base, t.key.as_deref(), &t.model, &request, false);
    let started = Instant::now();
    transport::complete(t.provider, &call, &t.model).await?;
    Ok(format!("{} · {} · {} ms", t.provider.id(), t.model, started.elapsed().as_millis()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefs_default_and_tolerate_partial_json() {
        let d = AiPrefs::from_json(None);
        assert_eq!((d.provider.as_str(), d.model.as_str(), d.base_url.as_str()), ("openai", "gpt-4o-mini", ""));
        assert!(d.allows(Some("clipboard")) && d.allows(None));
        let p = AiPrefs::from_json(Some(r#"{"provider":"anthropic","baseUrl":"https://x","enabled":{"clipboard":false}}"#));
        assert_eq!(p.provider, "anthropic");
        assert_eq!(p.model, "gpt-4o-mini");
        assert_eq!(p.base_url, "https://x");
        assert!(!p.allows(Some("clipboard")));
        assert!(p.allows(Some("search")), "missing purposes stay enabled");
        assert_eq!(AiPrefs::from_json(Some("not json")).provider, "openai");
        assert_eq!(AiPrefs::from_json(Some(r#"{"provider":""}"#)).provider, "openai");
    }

    #[test]
    fn contract_types_are_camel_case() {
        let r = AiResponse {
            content: "x".into(),
            tool_calls: vec![AiToolCall { id: "1".into(), name: "n".into(), arguments: "{}".into() }],
            model: "m".into(),
            usage: Some(AiUsage { input_tokens: 1, output_tokens: 2 }),
        };
        let v = serde_json::to_value(&r).unwrap();
        assert!(v.get("toolCalls").is_some());
        assert_eq!(v["usage"]["inputTokens"], 1);
        let req: AiRequest = serde_json::from_str(
            r#"{"messages":[{"role":"tool","content":"r","toolCallId":"1"}],"maxTokens":5,"purpose":"search"}"#,
        )
        .unwrap();
        assert_eq!(req.max_tokens, Some(5));
        assert_eq!(req.messages[0].tool_call_id.as_deref(), Some("1"));
    }
}
