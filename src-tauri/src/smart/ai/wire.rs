//! Pure, network-free provider wire formats: request builders, response parsers, SSE/NDJSON line
//! handling and tool-call mapping in both directions. Everything here is deterministic and unit-tested;
//! the transport (`super::transport`) only moves bytes.

use std::collections::HashMap;

use serde_json::{Map, Value, json};

use super::{AiMessage, AiRequest, AiResponse, AiToolCall, AiToolDef, AiUsage};

/// Provider-side message snippets are cut to this many characters in `ai.http` errors.
pub const ERROR_SNIPPET: usize = 300;
/// Anthropic requires `max_tokens`; used when the request leaves it unset.
pub const ANTHROPIC_DEFAULT_MAX_TOKENS: u32 = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provider {
    OpenAi,
    Anthropic,
    Gemini,
    Ollama,
    OpenRouter,
    Groq,
    Custom,
}

impl Provider {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s.trim().to_ascii_lowercase().as_str() {
            "openai" => Self::OpenAi,
            "anthropic" => Self::Anthropic,
            "gemini" => Self::Gemini,
            "ollama" => Self::Ollama,
            "openrouter" => Self::OpenRouter,
            "groq" => Self::Groq,
            "custom" => Self::Custom,
            _ => return None,
        })
    }

    pub fn id(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::Anthropic => "anthropic",
            Self::Gemini => "gemini",
            Self::Ollama => "ollama",
            Self::OpenRouter => "openrouter",
            Self::Groq => "groq",
            Self::Custom => "custom",
        }
    }

    /// Default API root (no trailing slash). `custom` has none: its baseUrl is required.
    pub fn default_base(self) -> &'static str {
        match self {
            Self::OpenAi => "https://api.openai.com/v1",
            Self::Anthropic => "https://api.anthropic.com/v1",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta",
            Self::Ollama => "http://localhost:11434",
            Self::OpenRouter => "https://openrouter.ai/api/v1",
            Self::Groq => "https://api.groq.com/openai/v1",
            Self::Custom => "",
        }
    }

    pub fn needs_key(self) -> bool {
        !matches!(self, Self::Ollama)
    }

    pub fn openai_compatible(self) -> bool {
        matches!(self, Self::OpenAi | Self::OpenRouter | Self::Groq | Self::Custom)
    }

    /// Ollama streams NDJSON; everyone else streams SSE.
    pub fn ndjson_stream(self) -> bool {
        matches!(self, Self::Ollama)
    }

    /// The secrets-table name holding this provider's API key.
    pub fn secret_name(self) -> String {
        format!("ai.{}", self.id())
    }
}

/// The base URL to use: the user's override when non-empty, else the provider default.
pub fn base_url(p: Provider, override_url: &str) -> Result<String, String> {
    let chosen = if override_url.trim().is_empty() { p.default_base() } else { override_url.trim() };
    let chosen = chosen.trim_end_matches('/');
    if chosen.is_empty() {
        return Err(format!("ai.notConfigured: {} needs a base URL", p.id()));
    }
    if !(chosen.starts_with("http://") || chosen.starts_with("https://")) {
        return Err(format!("ai.notConfigured: base URL must start with http:// or https:// ({chosen})"));
    }
    Ok(chosen.to_string())
}

/// One HTTP call, fully described (headers may carry the key: never log a `HttpCall`).
#[derive(Clone)]
pub struct HttpCall {
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Value>,
}

fn auth_headers(p: Provider, key: Option<&str>) -> Vec<(String, String)> {
    let mut h = Vec::new();
    let key = key.map(str::trim).filter(|k| !k.is_empty());
    match p {
        Provider::Anthropic => {
            if let Some(k) = key {
                h.push(("x-api-key".into(), k.into()));
            }
            h.push(("anthropic-version".into(), "2023-06-01".into()));
        }
        Provider::Gemini => {
            if let Some(k) = key {
                h.push(("x-goog-api-key".into(), k.into()));
            }
        }
        _ => {
            if let Some(k) = key {
                h.push(("Authorization".into(), format!("Bearer {k}")));
            }
        }
    }
    if p == Provider::OpenRouter {
        h.push(("HTTP-Referer".into(), "https://github.com/gencaykazimselcuk/halo-dock".into()));
        h.push(("X-Title".into(), "Halo".into()));
    }
    h
}

fn gemini_model(model: &str) -> &str {
    model.trim().trim_start_matches("models/")
}

/// The chat / completion call for `p`.
pub fn build_chat(p: Provider, base: &str, key: Option<&str>, model: &str, req: &AiRequest, stream: bool) -> HttpCall {
    let headers = auth_headers(p, key);
    let (url, body) = match p {
        Provider::Anthropic => (format!("{base}/messages"), anthropic_body(model, req, stream)),
        Provider::Gemini => {
            let m = gemini_model(model);
            let url = if stream {
                format!("{base}/models/{m}:streamGenerateContent?alt=sse")
            } else {
                format!("{base}/models/{m}:generateContent")
            };
            (url, gemini_body(req))
        }
        Provider::Ollama => (format!("{base}/api/chat"), ollama_body(model, req, stream)),
        _ => (format!("{base}/chat/completions"), openai_body(p, model, req, stream)),
    };
    HttpCall { url, headers, body: Some(body) }
}

/// The model-list call for `p`.
pub fn build_models(p: Provider, base: &str, key: Option<&str>) -> HttpCall {
    let url = match p {
        Provider::Anthropic => format!("{base}/models?limit=1000"),
        Provider::Gemini => format!("{base}/models?pageSize=1000"),
        Provider::Ollama => format!("{base}/api/tags"),
        _ => format!("{base}/models"),
    };
    HttpCall { url, headers: auth_headers(p, key), body: None }
}

/// Sorted, de-duplicated model names out of a model-list response.
pub fn parse_models(p: Provider, v: &Value) -> Result<Vec<String>, String> {
    let list = match p {
        Provider::Gemini => v.get("models"),
        Provider::Ollama => v.get("models"),
        _ => v.get("data"),
    };
    let Some(list) = list.and_then(Value::as_array) else {
        return Err("ai.parse: model list missing".into());
    };
    let mut out: Vec<String> = list
        .iter()
        .filter_map(|m| match p {
            Provider::Gemini => {
                let gen_ok = m
                    .get("supportedGenerationMethods")
                    .and_then(Value::as_array)
                    .is_none_or(|ms| ms.iter().any(|x| x.as_str() == Some("generateContent")));
                if !gen_ok {
                    return None;
                }
                m.get("name").and_then(Value::as_str).map(|n| gemini_model(n).to_string())
            }
            Provider::Ollama => m.get("name").or_else(|| m.get("model")).and_then(Value::as_str).map(str::to_string),
            _ => m.get("id").and_then(Value::as_str).map(str::to_string),
        })
        .filter(|s| !s.is_empty())
        .collect();
    out.sort();
    out.dedup();
    Ok(out)
}

// ---------------------------------------------------------------- tool-call helpers

/// Arguments arrive as a JSON string; providers that want an object get the parsed value (`{}` on junk).
pub fn args_object(arguments: &str) -> Value {
    match serde_json::from_str::<Value>(arguments) {
        Ok(v @ Value::Object(_)) => v,
        _ => json!({}),
    }
}

/// Tool name for a tool-result message, found through the assistant call that issued `id`.
fn tool_names(messages: &[AiMessage]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for m in messages {
        for c in m.tool_calls.iter().flatten() {
            map.insert(c.id.clone(), c.name.clone());
        }
    }
    map
}

/// Gemini / Ollama have no tool-call ids: synthesize stable ones.
fn synth_id(i: usize) -> String {
    format!("call_{i}")
}

// ---------------------------------------------------------------- OpenAI (and compatibles)

pub fn openai_body(p: Provider, model: &str, req: &AiRequest, stream: bool) -> Value {
    let messages: Vec<Value> = req
        .messages
        .iter()
        .map(|m| match m.role.as_str() {
            "tool" => json!({
                "role": "tool",
                "tool_call_id": m.tool_call_id.clone().unwrap_or_default(),
                "content": m.content,
            }),
            "assistant" if m.tool_calls.as_ref().is_some_and(|c| !c.is_empty()) => {
                let calls: Vec<Value> = m
                    .tool_calls
                    .iter()
                    .flatten()
                    .map(|c| json!({"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}}))
                    .collect();
                let content = if m.content.is_empty() { Value::Null } else { json!(m.content) };
                json!({"role": "assistant", "content": content, "tool_calls": calls})
            }
            role => json!({"role": role, "content": m.content}),
        })
        .collect();
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("messages".into(), Value::Array(messages));
    if let Some(tools) = req.tools.as_ref().filter(|t| !t.is_empty()) {
        let tools: Vec<Value> = tools
            .iter()
            .map(|t| json!({"type": "function", "function": {"name": t.name, "description": t.description, "parameters": params_or_empty(t)}}))
            .collect();
        body.insert("tools".into(), Value::Array(tools));
    }
    if let Some(t) = req.temperature {
        body.insert("temperature".into(), json!(t));
    }
    if let Some(n) = req.max_tokens {
        // OpenAI's reasoning models reject the legacy field; compatibles mostly only know the legacy one.
        let field = if p == Provider::OpenAi { "max_completion_tokens" } else { "max_tokens" };
        body.insert(field.into(), json!(n));
    }
    if stream {
        body.insert("stream".into(), json!(true));
        if p != Provider::Custom {
            body.insert("stream_options".into(), json!({"include_usage": true}));
        }
    }
    Value::Object(body)
}

fn params_or_empty(t: &AiToolDef) -> Value {
    if t.parameters.is_object() { t.parameters.clone() } else { json!({"type": "object", "properties": {}}) }
}

fn openai_tool_calls(v: Option<&Value>) -> Vec<AiToolCall> {
    v.and_then(Value::as_array)
        .map(|calls| {
            calls
                .iter()
                .enumerate()
                .map(|(i, c)| AiToolCall {
                    id: c.get("id").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| synth_id(i)),
                    name: c.pointer("/function/name").and_then(Value::as_str).unwrap_or_default().to_string(),
                    arguments: match c.pointer("/function/arguments") {
                        Some(Value::String(s)) => s.clone(),
                        Some(Value::Null) | None => "{}".into(),
                        Some(other) => other.to_string(),
                    },
                })
                .collect()
        })
        .unwrap_or_default()
}

fn usage_from(v: &Value, input: &str, output: &str) -> Option<AiUsage> {
    let i = v.get(input).and_then(Value::as_u64);
    let o = v.get(output).and_then(Value::as_u64);
    if i.is_none() && o.is_none() {
        return None;
    }
    Some(AiUsage { input_tokens: i.unwrap_or(0), output_tokens: o.unwrap_or(0) })
}

/// Text from a content field that may be a string or an array of `{type:"text", text}` parts.
fn text_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts.iter().filter_map(|p| p.get("text").and_then(Value::as_str)).collect(),
        _ => String::new(),
    }
}

pub fn parse_openai(v: &Value, fallback_model: &str) -> Result<AiResponse, String> {
    let msg = v
        .pointer("/choices/0/message")
        .ok_or_else(|| "ai.parse: response has no choices[0].message".to_string())?;
    Ok(AiResponse {
        content: text_of(msg.get("content")),
        tool_calls: openai_tool_calls(msg.get("tool_calls")),
        model: model_or(v.get("model"), fallback_model),
        usage: v.get("usage").and_then(|u| usage_from(u, "prompt_tokens", "completion_tokens")),
    })
}

fn model_or(v: Option<&Value>, fallback: &str) -> String {
    v.and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or(fallback).to_string()
}

// ---------------------------------------------------------------- Anthropic Messages

/// Appends `blocks` as a `role` turn, merging into the previous turn when the role repeats (Anthropic
/// and Gemini both require alternating turns; consecutive tool results become one user turn).
fn push_turn(out: &mut Vec<(String, Vec<Value>)>, role: &str, blocks: Vec<Value>) {
    if blocks.is_empty() {
        return;
    }
    match out.last_mut() {
        Some((r, b)) if r == role => b.extend(blocks),
        _ => out.push((role.to_string(), blocks)),
    }
}

pub fn anthropic_body(model: &str, req: &AiRequest, stream: bool) -> Value {
    let mut system = Vec::new();
    let mut turns: Vec<(String, Vec<Value>)> = Vec::new();
    for m in &req.messages {
        match m.role.as_str() {
            "system" => {
                if !m.content.trim().is_empty() {
                    system.push(m.content.clone());
                }
            }
            "tool" => push_turn(
                &mut turns,
                "user",
                vec![json!({"type": "tool_result", "tool_use_id": m.tool_call_id.clone().unwrap_or_default(), "content": m.content})],
            ),
            "assistant" => {
                let mut blocks = Vec::new();
                if !m.content.is_empty() {
                    blocks.push(json!({"type": "text", "text": m.content}));
                }
                for c in m.tool_calls.iter().flatten() {
                    blocks.push(json!({"type": "tool_use", "id": c.id, "name": c.name, "input": args_object(&c.arguments)}));
                }
                push_turn(&mut turns, "assistant", blocks);
            }
            _ => {
                if !m.content.is_empty() {
                    push_turn(&mut turns, "user", vec![json!({"type": "text", "text": m.content})]);
                }
            }
        }
    }
    let messages: Vec<Value> = turns.into_iter().map(|(role, content)| json!({"role": role, "content": content})).collect();
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("max_tokens".into(), json!(req.max_tokens.unwrap_or(ANTHROPIC_DEFAULT_MAX_TOKENS)));
    if !system.is_empty() {
        body.insert("system".into(), json!(system.join("\n\n")));
    }
    body.insert("messages".into(), Value::Array(messages));
    if let Some(tools) = req.tools.as_ref().filter(|t| !t.is_empty()) {
        let tools: Vec<Value> = tools
            .iter()
            .map(|t| json!({"name": t.name, "description": t.description, "input_schema": params_or_empty(t)}))
            .collect();
        body.insert("tools".into(), Value::Array(tools));
    }
    if let Some(t) = req.temperature {
        body.insert("temperature".into(), json!(t));
    }
    if stream {
        body.insert("stream".into(), json!(true));
    }
    Value::Object(body)
}

pub fn parse_anthropic(v: &Value, fallback_model: &str) -> Result<AiResponse, String> {
    let blocks = v
        .get("content")
        .and_then(Value::as_array)
        .ok_or_else(|| "ai.parse: response has no content".to_string())?;
    let mut content = String::new();
    let mut tool_calls = Vec::new();
    for b in blocks {
        match b.get("type").and_then(Value::as_str) {
            Some("text") => content.push_str(b.get("text").and_then(Value::as_str).unwrap_or_default()),
            Some("tool_use") => tool_calls.push(AiToolCall {
                id: b.get("id").and_then(Value::as_str).unwrap_or_default().to_string(),
                name: b.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
                arguments: b.get("input").map(Value::to_string).unwrap_or_else(|| "{}".into()),
            }),
            _ => {}
        }
    }
    Ok(AiResponse {
        content,
        tool_calls,
        model: model_or(v.get("model"), fallback_model),
        usage: v.get("usage").and_then(|u| usage_from(u, "input_tokens", "output_tokens")),
    })
}

// ---------------------------------------------------------------- Gemini generateContent

/// Gemini's function schemas are an OpenAPI subset: drop keys it rejects.
pub fn gemini_schema(v: &Value) -> Value {
    match v {
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(k, _)| !matches!(k.as_str(), "$schema" | "additionalProperties" | "$id" | "$ref" | "definitions" | "$defs"))
                .map(|(k, val)| (k.clone(), gemini_schema(val)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(gemini_schema).collect()),
        other => other.clone(),
    }
}

pub fn gemini_body(req: &AiRequest) -> Value {
    let names = tool_names(&req.messages);
    let mut system = Vec::new();
    let mut turns: Vec<(String, Vec<Value>)> = Vec::new();
    for m in &req.messages {
        match m.role.as_str() {
            "system" => {
                if !m.content.trim().is_empty() {
                    system.push(m.content.clone());
                }
            }
            "tool" => {
                let id = m.tool_call_id.clone().unwrap_or_default();
                let name = names.get(&id).cloned().unwrap_or(id);
                let response = match serde_json::from_str::<Value>(&m.content) {
                    Ok(v @ Value::Object(_)) => v,
                    Ok(v) => json!({"content": v}),
                    Err(_) => json!({"content": m.content}),
                };
                push_turn(&mut turns, "user", vec![json!({"functionResponse": {"name": name, "response": response}})]);
            }
            "assistant" => {
                let mut parts = Vec::new();
                if !m.content.is_empty() {
                    parts.push(json!({"text": m.content}));
                }
                for c in m.tool_calls.iter().flatten() {
                    parts.push(json!({"functionCall": {"name": c.name, "args": args_object(&c.arguments)}}));
                }
                push_turn(&mut turns, "model", parts);
            }
            _ => {
                if !m.content.is_empty() {
                    push_turn(&mut turns, "user", vec![json!({"text": m.content})]);
                }
            }
        }
    }
    let contents: Vec<Value> = turns.into_iter().map(|(role, parts)| json!({"role": role, "parts": parts})).collect();
    let mut body = Map::new();
    body.insert("contents".into(), Value::Array(contents));
    if !system.is_empty() {
        body.insert("systemInstruction".into(), json!({"parts": [{"text": system.join("\n\n")}]}));
    }
    if let Some(tools) = req.tools.as_ref().filter(|t| !t.is_empty()) {
        let decls: Vec<Value> = tools
            .iter()
            .map(|t| {
                let mut d = Map::new();
                d.insert("name".into(), json!(t.name));
                d.insert("description".into(), json!(t.description));
                // Gemini rejects an OBJECT schema without properties: omit parameters entirely then.
                let has_props = t.parameters.get("properties").and_then(Value::as_object).is_some_and(|p| !p.is_empty());
                if has_props {
                    d.insert("parameters".into(), gemini_schema(&t.parameters));
                }
                Value::Object(d)
            })
            .collect();
        body.insert("tools".into(), json!([{"functionDeclarations": decls}]));
    }
    let mut gen_cfg = Map::new();
    if let Some(t) = req.temperature {
        gen_cfg.insert("temperature".into(), json!(t));
    }
    if let Some(n) = req.max_tokens {
        gen_cfg.insert("maxOutputTokens".into(), json!(n));
    }
    if !gen_cfg.is_empty() {
        body.insert("generationConfig".into(), Value::Object(gen_cfg));
    }
    Value::Object(body)
}

/// Text (thought parts skipped) and function calls of one Gemini response or stream chunk.
fn gemini_parts(v: &Value) -> (String, Vec<(String, String)>) {
    let mut text = String::new();
    let mut calls = Vec::new();
    if let Some(parts) = v.pointer("/candidates/0/content/parts").and_then(Value::as_array) {
        for p in parts {
            if p.get("thought").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            if let Some(t) = p.get("text").and_then(Value::as_str) {
                text.push_str(t);
            }
            if let Some(fc) = p.get("functionCall") {
                let name = fc.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                let args = fc.get("args").map(Value::to_string).unwrap_or_else(|| "{}".into());
                calls.push((name, args));
            }
        }
    }
    (text, calls)
}

pub fn parse_gemini(v: &Value, fallback_model: &str) -> Result<AiResponse, String> {
    if v.get("candidates").and_then(Value::as_array).is_none_or(|c| c.is_empty()) {
        let reason = v.pointer("/promptFeedback/blockReason").and_then(Value::as_str).unwrap_or("no candidates");
        return Err(format!("ai.parse: gemini returned no candidates ({reason})"));
    }
    let (content, calls) = gemini_parts(v);
    Ok(AiResponse {
        content,
        tool_calls: calls.into_iter().enumerate().map(|(i, (name, arguments))| AiToolCall { id: synth_id(i), name, arguments }).collect(),
        model: model_or(v.get("modelVersion"), fallback_model),
        usage: v.get("usageMetadata").and_then(|u| usage_from(u, "promptTokenCount", "candidatesTokenCount")),
    })
}

// ---------------------------------------------------------------- Ollama /api/chat

pub fn ollama_body(model: &str, req: &AiRequest, stream: bool) -> Value {
    let names = tool_names(&req.messages);
    let messages: Vec<Value> = req
        .messages
        .iter()
        .map(|m| match m.role.as_str() {
            "tool" => {
                let id = m.tool_call_id.clone().unwrap_or_default();
                let mut msg = json!({"role": "tool", "content": m.content});
                if let Some(name) = names.get(&id) {
                    msg["tool_name"] = json!(name);
                }
                msg
            }
            "assistant" if m.tool_calls.as_ref().is_some_and(|c| !c.is_empty()) => {
                let calls: Vec<Value> = m
                    .tool_calls
                    .iter()
                    .flatten()
                    .map(|c| json!({"function": {"name": c.name, "arguments": args_object(&c.arguments)}}))
                    .collect();
                json!({"role": "assistant", "content": m.content, "tool_calls": calls})
            }
            role => json!({"role": role, "content": m.content}),
        })
        .collect();
    let mut body = Map::new();
    body.insert("model".into(), json!(model));
    body.insert("messages".into(), Value::Array(messages));
    body.insert("stream".into(), json!(stream));
    if let Some(tools) = req.tools.as_ref().filter(|t| !t.is_empty()) {
        let tools: Vec<Value> = tools
            .iter()
            .map(|t| json!({"type": "function", "function": {"name": t.name, "description": t.description, "parameters": params_or_empty(t)}}))
            .collect();
        body.insert("tools".into(), Value::Array(tools));
    }
    let mut options = Map::new();
    if let Some(t) = req.temperature {
        options.insert("temperature".into(), json!(t));
    }
    if let Some(n) = req.max_tokens {
        options.insert("num_predict".into(), json!(n));
    }
    if !options.is_empty() {
        body.insert("options".into(), Value::Object(options));
    }
    Value::Object(body)
}

fn ollama_calls(msg: &Value) -> Vec<(String, String)> {
    msg.get("tool_calls")
        .and_then(Value::as_array)
        .map(|calls| {
            calls
                .iter()
                .map(|c| {
                    let name = c.pointer("/function/name").and_then(Value::as_str).unwrap_or_default().to_string();
                    let args = match c.pointer("/function/arguments") {
                        Some(Value::String(s)) => s.clone(),
                        Some(v) => v.to_string(),
                        None => "{}".into(),
                    };
                    (name, args)
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_ollama(v: &Value, fallback_model: &str) -> Result<AiResponse, String> {
    let msg = v.get("message").ok_or_else(|| "ai.parse: response has no message".to_string())?;
    Ok(AiResponse {
        content: msg.get("content").and_then(Value::as_str).unwrap_or_default().to_string(),
        tool_calls: ollama_calls(msg).into_iter().enumerate().map(|(i, (name, arguments))| AiToolCall { id: synth_id(i), name, arguments }).collect(),
        model: model_or(v.get("model"), fallback_model),
        usage: usage_from(v, "prompt_eval_count", "eval_count"),
    })
}

/// Parses a non-streamed chat response for `p`.
pub fn parse_response(p: Provider, v: &Value, fallback_model: &str) -> Result<AiResponse, String> {
    match p {
        Provider::Anthropic => parse_anthropic(v, fallback_model),
        Provider::Gemini => parse_gemini(v, fallback_model),
        Provider::Ollama => parse_ollama(v, fallback_model),
        _ => parse_openai(v, fallback_model),
    }
}

// ---------------------------------------------------------------- errors

fn truncate_chars(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max).collect();
    out.push('…');
    out
}

/// The provider's own error message out of an error body (JSON or plain text).
pub fn provider_message(body: &str) -> String {
    if let Ok(v) = serde_json::from_str::<Value>(body) {
        let v = match &v {
            Value::Array(items) => items.first().cloned().unwrap_or(Value::Null),
            _ => v,
        };
        let msg = v
            .pointer("/error/message")
            .or_else(|| v.get("error").filter(|e| e.is_string()))
            .or_else(|| v.get("message"))
            .or_else(|| v.get("detail"))
            .and_then(Value::as_str);
        if let Some(m) = msg {
            return m.to_string();
        }
    }
    body.to_string()
}

pub fn http_error(p: Provider, status: u16, body: &str) -> String {
    let msg = truncate_chars(&provider_message(body), ERROR_SNIPPET);
    if msg.is_empty() {
        format!("ai.http: {} returned HTTP {status}", p.id())
    } else {
        format!("ai.http: {} returned HTTP {status}: {msg}", p.id())
    }
}

// ---------------------------------------------------------------- streaming

/// Splits a byte stream into complete lines; bytes are kept raw until a newline so multi-byte UTF-8
/// split across chunks survives.
#[derive(Default)]
pub struct LineBuffer {
    buf: Vec<u8>,
}

impl LineBuffer {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.buf.extend_from_slice(bytes);
        let mut lines = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=pos).collect();
            lines.push(clean_line(&line[..line.len() - 1]));
        }
        lines
    }

    /// Whatever is left after the stream ends (a final line without a newline).
    pub fn finish(&mut self) -> Option<String> {
        if self.buf.is_empty() {
            return None;
        }
        let rest = std::mem::take(&mut self.buf);
        Some(clean_line(&rest))
    }
}

fn clean_line(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    s.strip_suffix('\r').unwrap_or(&s).to_string()
}

/// The payload of an SSE `data:` line; `None` for comments, `event:`/`id:` lines and blanks.
pub fn sse_data(line: &str) -> Option<&str> {
    let rest = line.strip_prefix("data:")?;
    Some(rest.strip_prefix(' ').unwrap_or(rest))
}

#[derive(Default)]
struct PartialCall {
    id: String,
    name: String,
    arguments: String,
}

/// Accumulates a streamed response, provider by provider.
pub struct StreamAcc {
    provider: Provider,
    content: String,
    /// Keyed by the provider's index (OpenAI `index`, Anthropic block `index`) in arrival order.
    calls: Vec<(i64, PartialCall)>,
    model: String,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    /// Number of payloads understood: 0 at the end means the server ignored `stream` (see `raw`).
    pub events: usize,
    pub done: bool,
}

impl StreamAcc {
    pub fn new(provider: Provider) -> Self {
        Self {
            provider,
            content: String::new(),
            calls: Vec::new(),
            model: String::new(),
            input_tokens: None,
            output_tokens: None,
            events: 0,
            done: false,
        }
    }

    fn call(&mut self, index: i64) -> &mut PartialCall {
        if let Some(pos) = self.calls.iter().position(|(i, _)| *i == index) {
            return &mut self.calls[pos].1;
        }
        self.calls.push((index, PartialCall::default()));
        &mut self.calls.last_mut().expect("just pushed").1
    }

    /// Feeds one line of the response body. Returns the text delta to emit (possibly empty), or an
    /// error when the provider reported one mid-stream.
    pub fn feed_line(&mut self, line: &str) -> Result<String, String> {
        if self.done {
            return Ok(String::new());
        }
        let payload = if self.provider.ndjson_stream() {
            line.trim()
        } else {
            match sse_data(line) {
                Some(d) => d.trim(),
                None => return Ok(String::new()),
            }
        };
        if payload.is_empty() {
            return Ok(String::new());
        }
        if payload == "[DONE]" {
            self.events += 1;
            self.done = true;
            return Ok(String::new());
        }
        let v: Value = serde_json::from_str(payload).map_err(|e| format!("ai.parse: bad stream chunk ({e})"))?;
        self.events += 1;
        if let Some(err) = stream_error(&v) {
            return Err(format!("ai.http: {} stream error: {}", self.provider.id(), truncate_chars(&err, ERROR_SNIPPET)));
        }
        Ok(match self.provider {
            Provider::Anthropic => self.feed_anthropic(&v),
            Provider::Gemini => self.feed_gemini(&v),
            Provider::Ollama => self.feed_ollama(&v),
            _ => self.feed_openai(&v),
        })
    }

    fn feed_openai(&mut self, v: &Value) -> String {
        if let Some(m) = v.get("model").and_then(Value::as_str) {
            self.model = m.to_string();
        }
        if let Some(u) = v.get("usage").filter(|u| u.is_object()) {
            self.input_tokens = u.get("prompt_tokens").and_then(Value::as_u64).or(self.input_tokens);
            self.output_tokens = u.get("completion_tokens").and_then(Value::as_u64).or(self.output_tokens);
        }
        let Some(delta) = v.pointer("/choices/0/delta") else {
            return String::new();
        };
        if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
            for (pos, c) in calls.iter().enumerate() {
                let index = c.get("index").and_then(Value::as_i64).unwrap_or(pos as i64);
                let slot = self.call(index);
                if let Some(id) = c.get("id").and_then(Value::as_str) {
                    slot.id = id.to_string();
                }
                if let Some(n) = c.pointer("/function/name").and_then(Value::as_str) {
                    slot.name.push_str(n);
                }
                if let Some(a) = c.pointer("/function/arguments").and_then(Value::as_str) {
                    slot.arguments.push_str(a);
                }
            }
        }
        let text = text_of(delta.get("content"));
        self.content.push_str(&text);
        text
    }

    fn feed_anthropic(&mut self, v: &Value) -> String {
        match v.get("type").and_then(Value::as_str) {
            Some("message_start") => {
                if let Some(m) = v.pointer("/message/model").and_then(Value::as_str) {
                    self.model = m.to_string();
                }
                if let Some(u) = v.pointer("/message/usage") {
                    self.input_tokens = u.get("input_tokens").and_then(Value::as_u64).or(self.input_tokens);
                    self.output_tokens = u.get("output_tokens").and_then(Value::as_u64).or(self.output_tokens);
                }
                String::new()
            }
            Some("content_block_start") => {
                let index = v.get("index").and_then(Value::as_i64).unwrap_or(0);
                let block = v.get("content_block").cloned().unwrap_or(Value::Null);
                match block.get("type").and_then(Value::as_str) {
                    Some("tool_use") => {
                        let slot = self.call(index);
                        slot.id = block.get("id").and_then(Value::as_str).unwrap_or_default().to_string();
                        slot.name = block.get("name").and_then(Value::as_str).unwrap_or_default().to_string();
                        String::new()
                    }
                    Some("text") => {
                        let t = block.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
                        self.content.push_str(&t);
                        t
                    }
                    _ => String::new(),
                }
            }
            Some("content_block_delta") => {
                let index = v.get("index").and_then(Value::as_i64).unwrap_or(0);
                let delta = v.get("delta").cloned().unwrap_or(Value::Null);
                match delta.get("type").and_then(Value::as_str) {
                    Some("text_delta") => {
                        let t = delta.get("text").and_then(Value::as_str).unwrap_or_default().to_string();
                        self.content.push_str(&t);
                        t
                    }
                    Some("input_json_delta") => {
                        let part = delta.get("partial_json").and_then(Value::as_str).unwrap_or_default().to_string();
                        self.call(index).arguments.push_str(&part);
                        String::new()
                    }
                    _ => String::new(),
                }
            }
            Some("message_delta") => {
                if let Some(o) = v.pointer("/usage/output_tokens").and_then(Value::as_u64) {
                    self.output_tokens = Some(o);
                }
                String::new()
            }
            Some("message_stop") => {
                self.done = true;
                String::new()
            }
            _ => String::new(),
        }
    }

    fn feed_gemini(&mut self, v: &Value) -> String {
        if let Some(m) = v.get("modelVersion").and_then(Value::as_str) {
            self.model = m.to_string();
        }
        if let Some(u) = v.get("usageMetadata") {
            self.input_tokens = u.get("promptTokenCount").and_then(Value::as_u64).or(self.input_tokens);
            self.output_tokens = u.get("candidatesTokenCount").and_then(Value::as_u64).or(self.output_tokens);
        }
        let (text, calls) = gemini_parts(v);
        for (name, arguments) in calls {
            let index = self.calls.len() as i64;
            let id = synth_id(index as usize);
            *self.call(index) = PartialCall { id, name, arguments };
        }
        self.content.push_str(&text);
        text
    }

    fn feed_ollama(&mut self, v: &Value) -> String {
        if let Some(m) = v.get("model").and_then(Value::as_str) {
            self.model = m.to_string();
        }
        let mut text = String::new();
        if let Some(msg) = v.get("message") {
            text = msg.get("content").and_then(Value::as_str).unwrap_or_default().to_string();
            for (name, arguments) in ollama_calls(msg) {
                let index = self.calls.len() as i64;
                let id = synth_id(index as usize);
                *self.call(index) = PartialCall { id, name, arguments };
            }
        }
        if v.get("done").and_then(Value::as_bool) == Some(true) {
            self.input_tokens = v.get("prompt_eval_count").and_then(Value::as_u64).or(self.input_tokens);
            self.output_tokens = v.get("eval_count").and_then(Value::as_u64).or(self.output_tokens);
            self.done = true;
        }
        self.content.push_str(&text);
        text
    }

    pub fn finish(self, fallback_model: &str) -> AiResponse {
        let usage = if self.input_tokens.is_some() || self.output_tokens.is_some() {
            Some(AiUsage { input_tokens: self.input_tokens.unwrap_or(0), output_tokens: self.output_tokens.unwrap_or(0) })
        } else {
            None
        };
        let model = if self.model.is_empty() { fallback_model.to_string() } else { self.model };
        AiResponse {
            content: self.content,
            tool_calls: self
                .calls
                .into_iter()
                .enumerate()
                .map(|(i, (_, c))| AiToolCall {
                    id: if c.id.is_empty() { synth_id(i) } else { c.id },
                    name: c.name,
                    arguments: if c.arguments.trim().is_empty() { "{}".into() } else { c.arguments },
                })
                .collect(),
            model,
            usage,
        }
    }
}

/// An error object carried inside a stream payload, if any.
fn stream_error(v: &Value) -> Option<String> {
    let err = v.get("error")?;
    if err.is_null() {
        return None;
    }
    Some(match err {
        Value::String(s) => s.clone(),
        other => other.get("message").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| other.to_string()),
    })
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: &str, content: &str) -> AiMessage {
        AiMessage { role: role.into(), content: content.into(), tool_call_id: None, tool_calls: None }
    }

    fn tool_req() -> AiRequest {
        let mut assistant = msg("assistant", "");
        assistant.tool_calls = Some(vec![AiToolCall { id: "t1".into(), name: "open_app".into(), arguments: "{\"name\":\"Notepad\"}".into() }]);
        let mut result = msg("tool", "{\"ok\":true}");
        result.tool_call_id = Some("t1".into());
        AiRequest {
            messages: vec![msg("system", "Be brief."), msg("user", "open notepad"), assistant, result],
            tools: Some(vec![AiToolDef {
                name: "open_app".into(),
                description: "Opens an app".into(),
                parameters: json!({"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"], "additionalProperties": false}),
            }]),
            temperature: Some(0.2),
            max_tokens: Some(200),
            purpose: Some("assistant".into()),
        }
    }

    #[test]
    fn providers_round_trip_and_bases_resolve() {
        for id in ["openai", "anthropic", "gemini", "ollama", "openrouter", "groq", "custom"] {
            assert_eq!(Provider::parse(id).unwrap().id(), id);
        }
        assert!(Provider::parse("nope").is_none());
        assert_eq!(base_url(Provider::Groq, "").unwrap(), "https://api.groq.com/openai/v1");
        assert_eq!(base_url(Provider::OpenAi, " https://proxy.local/v1/ ").unwrap(), "https://proxy.local/v1");
        assert!(base_url(Provider::Custom, "").unwrap_err().starts_with("ai.notConfigured"));
        assert!(base_url(Provider::Custom, "ftp://x").is_err());
        assert_eq!(Provider::Anthropic.secret_name(), "ai.anthropic");
        assert!(!Provider::Ollama.needs_key() && Provider::Custom.needs_key());
    }

    #[test]
    fn openai_body_maps_tools_both_ways() {
        let req = tool_req();
        let call = build_chat(Provider::OpenAi, "https://api.openai.com/v1", Some("sk-x"), "gpt-4o-mini", &req, true);
        assert_eq!(call.url, "https://api.openai.com/v1/chat/completions");
        assert!(call.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer sk-x"));
        let b = call.body.unwrap();
        assert_eq!(b["model"], "gpt-4o-mini");
        assert_eq!(b["stream"], true);
        assert_eq!(b["stream_options"]["include_usage"], true);
        assert_eq!(b["max_completion_tokens"], 200);
        assert_eq!(b["messages"][0]["role"], "system");
        assert_eq!(b["messages"][2]["content"], Value::Null);
        assert_eq!(b["messages"][2]["tool_calls"][0]["function"]["name"], "open_app");
        assert_eq!(b["messages"][2]["tool_calls"][0]["function"]["arguments"], "{\"name\":\"Notepad\"}");
        assert_eq!(b["messages"][3]["tool_call_id"], "t1");
        assert_eq!(b["tools"][0]["type"], "function");
        assert_eq!(b["tools"][0]["function"]["parameters"]["required"][0], "name");

        let groq = openai_body(Provider::Groq, "llama", &req, false);
        assert_eq!(groq["max_tokens"], 200);
        assert!(groq.get("stream").is_none());
        let custom = openai_body(Provider::Custom, "m", &req, true);
        assert!(custom.get("stream_options").is_none());
        let or = build_chat(Provider::OpenRouter, "https://openrouter.ai/api/v1", Some("k"), "m", &req, false);
        assert!(or.headers.iter().any(|(k, v)| k == "X-Title" && v == "Halo"));
        let keyless = build_chat(Provider::Custom, "http://localhost:1234/v1", None, "m", &req, false);
        assert!(keyless.headers.iter().all(|(k, _)| k != "Authorization"));
    }

    #[test]
    fn openai_response_parses() {
        let v = json!({
            "model": "gpt-4o-mini-2024",
            "choices": [{"message": {"role": "assistant", "content": null, "tool_calls": [
                {"id": "call_a", "type": "function", "function": {"name": "open_app", "arguments": "{\"name\":\"x\"}"}}
            ]}}],
            "usage": {"prompt_tokens": 12, "completion_tokens": 3}
        });
        let r = parse_openai(&v, "fallback").unwrap();
        assert_eq!(r.content, "");
        assert_eq!(r.model, "gpt-4o-mini-2024");
        assert_eq!(r.tool_calls[0].id, "call_a");
        assert_eq!(r.tool_calls[0].arguments, "{\"name\":\"x\"}");
        let u = r.usage.unwrap();
        assert_eq!((u.input_tokens, u.output_tokens), (12, 3));
        assert!(parse_openai(&json!({}), "m").unwrap_err().starts_with("ai.parse"));
        let plain = parse_openai(&json!({"choices": [{"message": {"content": "OK"}}]}), "fb").unwrap();
        assert_eq!((plain.content.as_str(), plain.model.as_str()), ("OK", "fb"));
        assert!(plain.usage.is_none());
    }

    #[test]
    fn anthropic_body_separates_system_and_merges_tool_results() {
        let mut req = tool_req();
        let mut second = msg("tool", "done");
        second.tool_call_id = Some("t2".into());
        req.messages.push(second);
        let call = build_chat(Provider::Anthropic, "https://api.anthropic.com/v1", Some("ak"), "claude-3-5-haiku-latest", &req, false);
        assert_eq!(call.url, "https://api.anthropic.com/v1/messages");
        assert!(call.headers.iter().any(|(k, v)| k == "x-api-key" && v == "ak"));
        assert!(call.headers.iter().any(|(k, v)| k == "anthropic-version" && v == "2023-06-01"));
        let b = call.body.unwrap();
        assert_eq!(b["system"], "Be brief.");
        assert_eq!(b["max_tokens"], 200);
        let msgs = b["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 3, "{msgs:?}");
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[1]["content"][0]["type"], "tool_use");
        assert_eq!(msgs[1]["content"][0]["input"]["name"], "Notepad");
        assert_eq!(msgs[2]["role"], "user");
        assert_eq!(msgs[2]["content"].as_array().unwrap().len(), 2);
        assert_eq!(msgs[2]["content"][0]["tool_use_id"], "t1");
        assert_eq!(b["tools"][0]["input_schema"]["type"], "object");
        let no_max = anthropic_body("m", &AiRequest { max_tokens: None, ..tool_req() }, true);
        assert_eq!(no_max["max_tokens"], ANTHROPIC_DEFAULT_MAX_TOKENS);
        assert_eq!(no_max["stream"], true);
    }

    #[test]
    fn anthropic_response_parses() {
        let v = json!({
            "model": "claude-x",
            "content": [{"type": "text", "text": "Opening."}, {"type": "tool_use", "id": "tu_1", "name": "open_app", "input": {"name": "x"}}],
            "usage": {"input_tokens": 5, "output_tokens": 7}
        });
        let r = parse_anthropic(&v, "m").unwrap();
        assert_eq!(r.content, "Opening.");
        assert_eq!(r.tool_calls[0].id, "tu_1");
        assert_eq!(serde_json::from_str::<Value>(&r.tool_calls[0].arguments).unwrap()["name"], "x");
        assert_eq!(r.usage.unwrap().output_tokens, 7);
    }

    #[test]
    fn gemini_body_uses_function_declarations() {
        let req = tool_req();
        let call = build_chat(Provider::Gemini, "https://generativelanguage.googleapis.com/v1beta", Some("gk"), "models/gemini-2.0-flash", &req, true);
        assert_eq!(call.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse");
        assert!(call.headers.iter().any(|(k, v)| k == "x-goog-api-key" && v == "gk"));
        let b = call.body.unwrap();
        assert_eq!(b["systemInstruction"]["parts"][0]["text"], "Be brief.");
        let contents = b["contents"].as_array().unwrap();
        assert_eq!(contents[0]["role"], "user");
        assert_eq!(contents[1]["role"], "model");
        assert_eq!(contents[1]["parts"][0]["functionCall"]["args"]["name"], "Notepad");
        assert_eq!(contents[2]["parts"][0]["functionResponse"]["name"], "open_app");
        assert_eq!(contents[2]["parts"][0]["functionResponse"]["response"]["ok"], true);
        let decl = &b["tools"][0]["functionDeclarations"][0];
        assert_eq!(decl["name"], "open_app");
        assert!(decl["parameters"].get("additionalProperties").is_none());
        assert_eq!(b["generationConfig"]["maxOutputTokens"], 200);
        let unary = build_chat(Provider::Gemini, "https://g/v1beta", Some("gk"), "gemini-2.0-flash", &req, false);
        assert_eq!(unary.url, "https://g/v1beta/models/gemini-2.0-flash:generateContent");

        let empty = AiRequest {
            tools: Some(vec![AiToolDef { name: "now".into(), description: "time".into(), parameters: json!({"type": "object", "properties": {}}) }]),
            ..tool_req()
        };
        assert!(gemini_body(&empty)["tools"][0]["functionDeclarations"][0].get("parameters").is_none());
    }

    #[test]
    fn gemini_response_parses() {
        let v = json!({
            "candidates": [{"content": {"role": "model", "parts": [
                {"text": "thinking", "thought": true}, {"text": "Hi"}, {"functionCall": {"name": "open_app", "args": {"name": "x"}}}
            ]}}],
            "usageMetadata": {"promptTokenCount": 4, "candidatesTokenCount": 2},
            "modelVersion": "gemini-2.0-flash"
        });
        let r = parse_gemini(&v, "m").unwrap();
        assert_eq!(r.content, "Hi");
        assert_eq!(r.tool_calls[0].id, "call_0");
        assert_eq!(r.tool_calls[0].name, "open_app");
        assert_eq!(r.model, "gemini-2.0-flash");
        let blocked = parse_gemini(&json!({"promptFeedback": {"blockReason": "SAFETY"}}), "m").unwrap_err();
        assert!(blocked.contains("SAFETY"));
    }

    #[test]
    fn ollama_body_and_response() {
        let req = tool_req();
        let call = build_chat(Provider::Ollama, "http://localhost:11434", None, "llama3.2", &req, false);
        assert_eq!(call.url, "http://localhost:11434/api/chat");
        assert!(call.headers.is_empty());
        let b = call.body.unwrap();
        assert_eq!(b["stream"], false);
        assert_eq!(b["options"]["num_predict"], 200);
        assert_eq!(b["messages"][2]["tool_calls"][0]["function"]["arguments"]["name"], "Notepad");
        assert_eq!(b["messages"][3]["tool_name"], "open_app");
        let v = json!({"model": "llama3.2", "message": {"role": "assistant", "content": "", "tool_calls": [
            {"function": {"name": "open_app", "arguments": {"name": "x"}}}
        ]}, "done": true, "prompt_eval_count": 9, "eval_count": 1});
        let r = parse_response(Provider::Ollama, &v, "m").unwrap();
        assert_eq!(r.tool_calls[0].id, "call_0");
        assert_eq!(r.tool_calls[0].arguments, "{\"name\":\"x\"}");
        assert_eq!(r.usage.unwrap().input_tokens, 9);
    }

    #[test]
    fn model_lists_parse_sorted() {
        let oa = json!({"data": [{"id": "gpt-4o"}, {"id": "gpt-4o-mini"}, {"id": "dall-e-3"}]});
        assert_eq!(parse_models(Provider::OpenAi, &oa).unwrap(), vec!["dall-e-3", "gpt-4o", "gpt-4o-mini"]);
        let an = json!({"data": [{"id": "claude-b"}, {"id": "claude-a"}]});
        assert_eq!(parse_models(Provider::Anthropic, &an).unwrap(), vec!["claude-a", "claude-b"]);
        let ge = json!({"models": [
            {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]}
        ]});
        assert_eq!(parse_models(Provider::Gemini, &ge).unwrap(), vec!["gemini-2.0-flash"]);
        let ol = json!({"models": [{"name": "qwen2.5:7b"}, {"name": "llama3.2:latest"}]});
        assert_eq!(parse_models(Provider::Ollama, &ol).unwrap(), vec!["llama3.2:latest", "qwen2.5:7b"]);
        assert!(parse_models(Provider::OpenAi, &json!({"oops": 1})).is_err());
        assert_eq!(build_models(Provider::Ollama, "http://h:1", None).url, "http://h:1/api/tags");
        assert_eq!(build_models(Provider::Groq, "https://api.groq.com/openai/v1", Some("k")).url, "https://api.groq.com/openai/v1/models");
    }

    #[test]
    fn http_errors_carry_status_and_truncated_message() {
        let e = http_error(Provider::OpenAi, 401, r#"{"error":{"message":"Incorrect API key provided"}}"#);
        assert_eq!(e, "ai.http: openai returned HTTP 401: Incorrect API key provided");
        let e = http_error(Provider::Gemini, 400, r#"[{"error":{"code":400,"message":"API key not valid"}}]"#);
        assert!(e.ends_with("API key not valid"));
        let e = http_error(Provider::Ollama, 404, r#"{"error":"model 'x' not found"}"#);
        assert!(e.ends_with("model 'x' not found"));
        let long = "é".repeat(1000);
        let e = http_error(Provider::Groq, 500, &long);
        assert_eq!(e.chars().filter(|c| *c == 'é').count(), ERROR_SNIPPET);
        assert_eq!(http_error(Provider::Groq, 502, ""), "ai.http: groq returned HTTP 502");
    }

    #[test]
    fn line_buffer_handles_split_lines_and_utf8() {
        let mut lb = LineBuffer::default();
        let bytes = "data: héllo\r\ndata: wor".as_bytes();
        // Split inside the two-byte 'é'.
        let (a, b) = bytes.split_at(8);
        assert!(lb.push(a).is_empty());
        assert_eq!(lb.push(b), vec!["data: héllo".to_string()]);
        assert_eq!(lb.push(b"ld\n\n"), vec!["data: world".to_string(), String::new()]);
        assert!(lb.finish().is_none());
        lb.push(b"{\"tail\":1}");
        assert_eq!(lb.finish().as_deref(), Some("{\"tail\":1}"));
        assert_eq!(sse_data("data: x"), Some("x"));
        assert_eq!(sse_data("data:x"), Some("x"));
        assert_eq!(sse_data("event: ping"), None);
        assert_eq!(sse_data(": keepalive"), None);
    }

    #[test]
    fn openai_stream_accumulates_text_and_tool_calls() {
        let mut acc = StreamAcc::new(Provider::OpenAi);
        let lines = [
            r#"data: {"model":"gpt-4o-mini","choices":[{"delta":{"role":"assistant","content":"Hel"}}]}"#,
            "",
            r#"data: {"choices":[{"delta":{"content":"lo"}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"open_app","arguments":""}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"name\":"}}]}}]}"#,
            r#"data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"x\"}"}}]}}]}"#,
            r#"data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":4}}"#,
            "data: [DONE]",
        ];
        let deltas: Vec<String> = lines.iter().map(|l| acc.feed_line(l).unwrap()).collect();
        assert_eq!(deltas.concat(), "Hello");
        assert!(acc.done);
        let r = acc.finish("fb");
        assert_eq!(r.content, "Hello");
        assert_eq!(r.model, "gpt-4o-mini");
        assert_eq!(r.tool_calls.len(), 1);
        assert_eq!(r.tool_calls[0].id, "call_1");
        assert_eq!(r.tool_calls[0].arguments, "{\"name\":\"x\"}");
        assert_eq!(r.usage.unwrap().output_tokens, 4);
    }

    #[test]
    fn anthropic_stream_accumulates_blocks() {
        let mut acc = StreamAcc::new(Provider::Anthropic);
        let lines = [
            "event: message_start",
            r#"data: {"type":"message_start","message":{"model":"claude-x","usage":{"input_tokens":11,"output_tokens":1}}}"#,
            r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}"#,
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Sure"}}"#,
            r#"data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_9","name":"open_app","input":{}}}"#,
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"name\""}}"#,
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":":\"x\"}"}}"#,
            r#"data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}"#,
            r#"data: {"type":"message_stop"}"#,
        ];
        let text: String = lines.iter().map(|l| acc.feed_line(l).unwrap()).collect();
        assert_eq!(text, "Sure");
        assert!(acc.done);
        let r = acc.finish("fb");
        assert_eq!(r.model, "claude-x");
        assert_eq!(r.tool_calls[0].id, "tu_9");
        assert_eq!(r.tool_calls[0].arguments, "{\"name\":\"x\"}");
        let u = r.usage.unwrap();
        assert_eq!((u.input_tokens, u.output_tokens), (11, 20));

        let mut err = StreamAcc::new(Provider::Anthropic);
        let e = err.feed_line(r#"data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#).unwrap_err();
        assert!(e.starts_with("ai.http") && e.ends_with("Overloaded"));
    }

    #[test]
    fn gemini_and_ollama_streams_accumulate() {
        let mut g = StreamAcc::new(Provider::Gemini);
        g.feed_line(r#"data: {"candidates":[{"content":{"parts":[{"text":"Hi "}]}}],"modelVersion":"gemini-2.0-flash"}"#).unwrap();
        g.feed_line(r#"data: {"candidates":[{"content":{"parts":[{"text":"there"},{"functionCall":{"name":"f","args":{"a":1}}}]}}],"usageMetadata":{"promptTokenCount":3,"candidatesTokenCount":2}}"#).unwrap();
        let r = g.finish("fb");
        assert_eq!(r.content, "Hi there");
        assert_eq!(r.tool_calls[0].name, "f");
        assert_eq!(r.tool_calls[0].arguments, "{\"a\":1}");
        assert_eq!(r.usage.unwrap().input_tokens, 3);

        let mut o = StreamAcc::new(Provider::Ollama);
        assert_eq!(o.feed_line(r#"{"model":"llama3.2","message":{"role":"assistant","content":"He"},"done":false}"#).unwrap(), "He");
        assert_eq!(o.feed_line(r#"{"model":"llama3.2","message":{"role":"assistant","content":"y"},"done":false}"#).unwrap(), "y");
        o.feed_line(r#"{"model":"llama3.2","message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":5,"eval_count":2}"#).unwrap();
        assert!(o.done);
        let r = o.finish("fb");
        assert_eq!(r.content, "Hey");
        assert_eq!(r.usage.unwrap().output_tokens, 2);

        let mut bad = StreamAcc::new(Provider::Ollama);
        assert!(bad.feed_line(r#"{"error":"model not found"}"#).unwrap_err().contains("model not found"));
        assert!(bad.feed_line("not json").unwrap_err().starts_with("ai.parse"));
    }
}
