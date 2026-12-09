//! Namespaced smart settings: each feature keeps its preferences in the db `kv` table under `smart.<ns>`
//! rather than growing the `Settings` struct. `smart_set` emits `smart:changed` so every window reloads
//! that namespace.

use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

use crate::AppState;

/// `[a-z0-9_.-]{1,40}`.
fn valid_ns(ns: &str) -> bool {
    !ns.is_empty()
        && ns.len() <= 40
        && ns.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'.' || b == b'-')
}

fn key(ns: &str) -> String {
    format!("smart.{ns}")
}

#[tauri::command]
pub fn smart_get(state: State<AppState>, ns: String) -> Option<Value> {
    if !valid_ns(&ns) {
        return None;
    }
    state
        .db
        .kv_get(&key(&ns))
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

#[tauri::command]
pub fn smart_set(app: AppHandle, state: State<AppState>, ns: String, value: Value) -> Result<(), String> {
    if !valid_ns(&ns) {
        return Err(format!("smart.badNs: {ns:?} is not [a-z0-9_.-]{{1,40}}"));
    }
    state.db.kv_set(&key(&ns), &value.to_string()).map_err(|e| e.to_string())?;
    let _ = app.emit("smart:changed", serde_json::json!({ "ns": ns }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{key, valid_ns};
    use crate::storage::db::Db;

    #[test]
    fn a_smart_value_round_trips_through_the_kv_table() {
        let root = std::env::temp_dir().join(format!("halo-smart-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("halo.db");
        let db = Db::open_file(&path).unwrap();
        assert!(db.kv_get(&key("ai")).is_none());
        db.kv_set(&key("ai"), "{\"model\":\"gpt-4o-mini\"}").unwrap();
        let stored: serde_json::Value = serde_json::from_str(&db.kv_get(&key("ai")).unwrap()).unwrap();
        assert_eq!(stored["model"], "gpt-4o-mini");
        drop(db);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn namespaces_are_validated() {
        for ok in ["ai", "rules", "rules.log", "my-ns_1"] {
            assert!(valid_ns(ok), "{ok}");
        }
        for bad in ["", "AI", "has space", "slash/x", &"x".repeat(41)] {
            assert!(!valid_ns(bad), "{bad}");
        }
        assert_eq!(key("ai"), "smart.ai");
    }
}
