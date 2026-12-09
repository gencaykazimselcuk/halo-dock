//! HTTP transport for the AI client: one shared reqwest client (system proxy, 20 s connect timeout),
//! unary JSON calls with a 120 s total timeout, and chunked streaming with a 60 s idle timeout and a
//! cooperative cancel flag. No secrets are logged: `HttpCall` headers never leave this module.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use once_cell::sync::Lazy;
use reqwest::{Client, RequestBuilder, Response};
use serde_json::Value;

use super::AiResponse;
use super::wire::{self, HttpCall, LineBuffer, Provider, StreamAcc};

pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
pub const TOTAL_TIMEOUT: Duration = Duration::from_secs(120);
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// Cap on a body kept for the "server ignored stream" fallback.
const RAW_CAP: usize = 4 * 1024 * 1024;

pub const CANCELLED: &str = "ai.cancelled: stream cancelled";

/// No total timeout here (streams can legitimately run long); unary calls set one per request.
/// System proxy settings apply through reqwest's `system-proxy` feature, as for `api_poller::CLIENT`.
static CLIENT: Lazy<Client> = Lazy::new(|| {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .user_agent(concat!("Halo/", env!("CARGO_PKG_VERSION"), " (Windows)"))
        .build()
        .expect("build AI HTTP client")
});

fn request(call: &HttpCall) -> RequestBuilder {
    let mut rb = match &call.body {
        Some(body) => CLIENT.post(&call.url).json(body),
        None => CLIENT.get(&call.url),
    };
    for (k, v) in &call.headers {
        rb = rb.header(k.as_str(), v.as_str());
    }
    rb
}

/// reqwest errors can embed the URL; strip it so nothing request-specific leaks into messages.
fn network_error(p: Provider, e: reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "timed out"
    } else if e.is_connect() {
        "could not connect"
    } else {
        "request failed"
    };
    let detail = e.without_url().to_string();
    format!("ai.network: {} {kind}: {}", p.id(), detail.chars().take(wire::ERROR_SNIPPET).collect::<String>())
}

async fn send(p: Provider, rb: RequestBuilder) -> Result<Response, String> {
    let resp = rb.send().await.map_err(|e| network_error(p, e))?;
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    let body = resp.text().await.unwrap_or_default();
    Err(wire::http_error(p, status.as_u16(), &body))
}

/// A unary call returning parsed JSON (120 s total).
pub async fn get_json(p: Provider, call: &HttpCall) -> Result<Value, String> {
    let resp = send(p, request(call).timeout(TOTAL_TIMEOUT)).await?;
    let text = resp.text().await.map_err(|e| network_error(p, e))?;
    serde_json::from_str(&text).map_err(|e| format!("ai.parse: {} sent invalid JSON ({e})", p.id()))
}

/// A non-streamed completion.
pub async fn complete(p: Provider, call: &HttpCall, model: &str) -> Result<AiResponse, String> {
    let v = get_json(p, call).await?;
    wire::parse_response(p, &v, model)
}

/// A streamed completion: `on_delta` gets each text delta; `cancel` is checked between chunks.
pub async fn stream(
    p: Provider,
    call: &HttpCall,
    model: &str,
    cancel: Arc<AtomicBool>,
    mut on_delta: impl FnMut(&str),
) -> Result<AiResponse, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err(CANCELLED.into());
    }
    // Headers must arrive within the total timeout; after that only the idle timeout applies.
    let mut resp = match tokio::time::timeout(TOTAL_TIMEOUT, send(p, request(call))).await {
        Ok(r) => r?,
        Err(_) => return Err(format!("ai.network: {} timed out waiting for a response", p.id())),
    };
    let mut lines = LineBuffer::default();
    let mut acc = StreamAcc::new(p);
    let mut raw = String::new();
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        let chunk = match tokio::time::timeout(IDLE_TIMEOUT, resp.chunk()).await {
            Err(_) => return Err(format!("ai.network: {} stream stalled for {} s", p.id(), IDLE_TIMEOUT.as_secs())),
            Ok(Err(e)) => return Err(network_error(p, e)),
            Ok(Ok(None)) => break,
            Ok(Ok(Some(bytes))) => bytes,
        };
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED.into());
        }
        if acc.events == 0 && raw.len() < RAW_CAP {
            raw.push_str(&String::from_utf8_lossy(&chunk));
        }
        for line in lines.push(&chunk) {
            feed(&mut acc, &line, &mut on_delta)?;
        }
        if acc.done {
            break;
        }
    }
    if let Some(line) = lines.finish() {
        feed(&mut acc, &line, &mut on_delta)?;
    }
    if acc.events == 0 {
        // The server ignored `stream` and answered with one JSON document.
        if let Ok(v) = serde_json::from_str::<Value>(raw.trim()) {
            let r = wire::parse_response(p, &v, model)?;
            if !r.content.is_empty() {
                on_delta(&r.content);
            }
            return Ok(r);
        }
        return Err(format!("ai.parse: {} stream ended without data", p.id()));
    }
    Ok(acc.finish(model))
}

fn feed(acc: &mut StreamAcc, line: &str, on_delta: &mut impl FnMut(&str)) -> Result<(), String> {
    match acc.feed_line(line) {
        Ok(delta) => {
            if !delta.is_empty() {
                on_delta(&delta);
            }
            Ok(())
        }
        // A non-JSON line before anything parsed may be the start of a plain JSON body: keep going
        // and let the raw fallback decide.
        Err(e) if e.starts_with("ai.parse") && acc.events == 0 => Ok(()),
        Err(e) => Err(e),
    }
}
