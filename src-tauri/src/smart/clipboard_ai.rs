//! Clipboard AI actions (H-05, `src/smart/clipboardAi.ts`): the widget only lists previews, so the
//! full text of an item is read on demand. Password-manager copies never enter the history.

use crate::win32::clipboard;

/// Full text of a clipboard history item; None for images or ids no longer in the history.
#[tauri::command]
pub fn clipboard_full_text(id: u64) -> Option<String> {
    clipboard::full_text(id)
}
