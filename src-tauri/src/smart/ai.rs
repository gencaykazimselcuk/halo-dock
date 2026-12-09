//! The AI client contract (see `src/smart/ai.ts`). H-01 implements the providers; every command here is a
//! stub returning `ai.notConfigured` so the frontend can already integrate against the real surface.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

pub const NOT_CONFIGURED: &str = "ai.notConfigured: AI provider not implemented yet";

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

#[tauri::command]
pub async fn ai_complete(request: AiRequest) -> Result<AiResponse, String> {
    let _ = request;
    Err(NOT_CONFIGURED.into())
}

/// Nothing streams yet: the frontend gets a terminal `ai:done` carrying the error, then the invoke
/// rejects with the same code.
#[tauri::command]
pub async fn ai_stream(app: AppHandle, request: AiRequest, stream_id: String) -> Result<(), String> {
    let _ = request;
    let _ = app.emit(
        "ai:done",
        serde_json::json!({ "streamId": stream_id, "error": NOT_CONFIGURED }),
    );
    Err(NOT_CONFIGURED.into())
}

#[tauri::command]
pub async fn ai_cancel(stream_id: String) -> Result<(), String> {
    let _ = stream_id;
    Ok(())
}

#[tauri::command]
pub async fn ai_status() -> Result<AiStatus, String> {
    Ok(AiStatus {
        configured: false,
        provider: None,
        model: None,
    })
}

#[tauri::command]
pub async fn ai_set_key(provider: String, key: Option<String>) -> Result<(), String> {
    let _ = (provider, key);
    Err(NOT_CONFIGURED.into())
}

#[tauri::command]
pub async fn ai_list_models(provider: String) -> Result<Vec<String>, String> {
    let _ = provider;
    Ok(Vec::new())
}

#[tauri::command]
pub async fn ai_test() -> Result<String, String> {
    Err(NOT_CONFIGURED.into())
}
