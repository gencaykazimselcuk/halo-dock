//! The ambient context contract (see `src/smart/context.ts`). H-06 fills in real values (foreground app,
//! idle time, battery, network, mic); for now `get_context` returns defaults so consumers can integrate.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextState {
    pub foreground_exe: Option<String>,
    pub foreground_title: Option<String>,
    pub is_fullscreen: bool,
    pub idle_seconds: u64,
    pub on_battery: bool,
    pub battery_percent: Option<u8>,
    pub network_name: Option<String>,
    pub mic_in_use: bool,
    /// Unix epoch milliseconds.
    pub updated_at: i64,
}

#[tauri::command]
pub fn get_context() -> ContextState {
    ContextState {
        foreground_exe: None,
        foreground_title: None,
        is_fullscreen: false,
        idle_seconds: 0,
        on_battery: false,
        battery_percent: None,
        network_name: None,
        mic_in_use: false,
        updated_at: chrono::Utc::now().timestamp_millis(),
    }
}
