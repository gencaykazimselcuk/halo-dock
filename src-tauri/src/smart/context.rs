//! The ambient context contract (see `src/smart/context.ts`): what the user is doing right now.
//!
//! One background thread (`start`, from `setup`) keeps a snapshot in `STATE` and emits
//! `context:changed` (the full `ContextState`) only when something meaningful changed:
//!
//! * Foreground app: `GetForegroundWindow` sampled every 250 ms (a pointer read, no new hook — the
//!   sentinel's EVENT_SYSTEM_FOREGROUND hook already drives the dock), debounced 300 ms so Alt+Tab
//!   flapping does not emit. Halo's own windows (same process id, as `screen_time` filters them)
//!   never count: the previous app stays reported. Exe = lowercase file name (`code.exe`).
//! * Fullscreen: the dock's own rule (`window_manager::should_hide_for`) on the foreground's monitor.
//! * Idle (`GetLastInputInfo`), battery (`GetSystemPowerStatus`), mic in use (`microphone::state`,
//!   the privacy-indicator registry): every 2 s (5 s in eco mode). Idle only emits when crossing
//!   60/300/900/1800 s or returning to active.
//! * Network name (Wi-Fi SSID, else the connection profile name): every 15 s (30 s in eco mode).

use std::time::{Duration, Instant};

use once_cell::sync::Lazy;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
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

pub const EVENT: &str = "context:changed";

static STATE: Lazy<RwLock<ContextState>> = Lazy::new(|| RwLock::new(ContextState::default()));

const TICK: Duration = Duration::from_millis(250);
const TICK_ECO: Duration = Duration::from_millis(500);
const FOREGROUND_DEBOUNCE: Duration = Duration::from_millis(300);
/// Title / fullscreen of the committed foreground window are re-read at this cadence.
const FOREGROUND_REFRESH: Duration = Duration::from_secs(1);
const CHEAP_POLL: Duration = Duration::from_secs(2);
const CHEAP_POLL_ECO: Duration = Duration::from_secs(5);
const NETWORK_POLL: Duration = Duration::from_secs(15);
const NETWORK_POLL_ECO: Duration = Duration::from_secs(30);
/// Idle thresholds (seconds) that emit when crossed.
const IDLE_THRESHOLDS: [u64; 4] = [60, 300, 900, 1800];

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------------------------

/// `C:\Program Files\Microsoft VS Code\Code.exe` -> `code.exe`. `None` for an empty path.
pub fn normalize_exe(path: &str) -> Option<String> {
    let name = path.trim().rsplit(['\\', '/']).next().unwrap_or("").trim();
    if name.is_empty() { None } else { Some(name.to_lowercase()) }
}

/// 0 = active (< 60 s), then one bucket per crossed threshold (4 = 30 min or more).
pub fn idle_bucket(idle_seconds: u64) -> usize {
    IDLE_THRESHOLDS.iter().filter(|&&t| idle_seconds >= t).count()
}

/// Is `next` worth a `context:changed` over the last emitted `prev`? `updated_at` never counts and
/// `idle_seconds` only by bucket (crossing a threshold, or returning to active).
pub fn should_emit(prev: &ContextState, next: &ContextState) -> bool {
    prev.foreground_exe != next.foreground_exe
        || prev.foreground_title != next.foreground_title
        || prev.is_fullscreen != next.is_fullscreen
        || prev.on_battery != next.on_battery
        || prev.battery_percent != next.battery_percent
        || prev.network_name != next.network_name
        || prev.mic_in_use != next.mic_in_use
        || idle_bucket(prev.idle_seconds) != idle_bucket(next.idle_seconds)
}

/// Commits a value only once it stayed the same for `delay` (foreground flapping filter).
#[derive(Debug)]
pub struct Debouncer<T> {
    delay: Duration,
    committed: Option<T>,
    pending: Option<(T, Instant)>,
}

impl<T: PartialEq + Clone> Debouncer<T> {
    pub fn new(delay: Duration) -> Self {
        Self { delay, committed: None, pending: None }
    }

    /// Feed a sample; returns the value when it becomes the newly committed one.
    pub fn observe(&mut self, value: T, now: Instant) -> Option<T> {
        if self.committed.as_ref() == Some(&value) {
            self.pending = None;
            return None;
        }
        match &self.pending {
            Some((p, since)) if *p == value => {
                if now.duration_since(*since) >= self.delay {
                    self.pending = None;
                    self.committed = Some(value.clone());
                    return Some(value);
                }
                None
            }
            _ => {
                self.pending = Some((value, now));
                None
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Signals (Windows)
// ---------------------------------------------------------------------------------------------

fn idle_seconds() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    let ms = unsafe { if GetLastInputInfo(&mut info).as_bool() { GetTickCount().wrapping_sub(info.dwTime) } else { 0 } };
    u64::from(ms) / 1000
}

/// (on battery, percent). A desktop without a battery is never "on battery".
fn battery() -> (bool, Option<u8>) {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
        return (false, None);
    }
    // BatteryFlag 128 = no system battery, 255 = unknown (as in telemetry.rs).
    let has_battery = status.BatteryFlag != 128 && status.BatteryFlag != 255;
    let percent = if has_battery && status.BatteryLifePercent <= 100 { Some(status.BatteryLifePercent) } else { None };
    (has_battery && status.ACLineStatus == 0, percent)
}

fn mic_in_use() -> bool {
    !crate::win32::microphone::state().in_use.is_empty()
}

/// Wi-Fi SSID of the internet connection, else its profile name ("Ethernet 2", "Network").
fn network_name() -> Option<String> {
    use windows::Networking::Connectivity::NetworkInformation;
    let profile = NetworkInformation::GetInternetConnectionProfile().ok()?;
    if profile.IsWlanConnectionProfile().unwrap_or(false) {
        if let Some(ssid) = profile
            .WlanConnectionProfileDetails()
            .and_then(|d| d.GetConnectedSsid())
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
        {
            return Some(ssid);
        }
    }
    profile.ProfileName().ok().map(|s| s.to_string()).filter(|s| !s.is_empty())
}

fn d3d_fullscreen() -> bool {
    use windows::Win32::UI::Shell::{
        QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN, SHQueryUserNotificationState,
    };
    match unsafe { SHQueryUserNotificationState() } {
        Ok(state) => state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE || state == QUNS_BUSY,
        Err(_) => false,
    }
}

fn hwnd_of(raw: isize) -> windows::Win32::Foundation::HWND {
    windows::Win32::Foundation::HWND(raw as *mut core::ffi::c_void)
}

/// The foreground window when it is a real, non-Halo window (`None` keeps the previous app).
fn external_foreground() -> Option<(isize, u32)> {
    use crate::win32::apps_enum::window_pid;
    let fg = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    if fg.is_invalid() {
        return None;
    }
    let pid = window_pid(fg);
    if pid == 0 || pid == std::process::id() {
        return None;
    }
    Some((fg.0 as isize, pid))
}

fn foreground_title(raw: isize) -> Option<String> {
    let title = crate::win32::apps_enum::window_title(hwnd_of(raw));
    let title = title.trim();
    if title.is_empty() { None } else { Some(title.to_string()) }
}

fn foreground_fullscreen(raw: isize) -> bool {
    use crate::win32::window_manager::{foreground_info, should_hide_for};
    match foreground_info(hwnd_of(raw)) {
        // The dock's rule, judged on the app's own monitor; D3D state is only asked when needed.
        Some(info) => should_hide_for(Some(&info), info.monitor, false) || should_hide_for(Some(&info), info.monitor, d3d_fullscreen()),
        None => false,
    }
}

// ---------------------------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------------------------

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// Spawn the context thread (once, from `setup`).
pub fn start(app: AppHandle) {
    let spawned = std::thread::Builder::new().name("halo-context".into()).spawn(move || {
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
        }
        let mut fg_debounce: Debouncer<(isize, u32)> = Debouncer::new(FOREGROUND_DEBOUNCE);
        let mut fg_window: Option<isize> = None;
        let mut current = ContextState::default();
        let mut emitted = ContextState::default();
        let mut first = true;
        let long_ago = Instant::now() - Duration::from_secs(3600);
        let (mut last_cheap, mut last_network, mut last_refresh) = (long_ago, long_ago, long_ago);

        loop {
            let eco = crate::win32::os::eco();
            let now = Instant::now();

            // Foreground: debounced; Halo's own windows (None) keep the previous app.
            if let Some(sample) = external_foreground() {
                // Commit at once on the first sample so the initial snapshot is filled.
                let committed = if fg_window.is_none() {
                    fg_debounce.observe(sample, now);
                    fg_debounce.observe(sample, now + FOREGROUND_DEBOUNCE)
                } else {
                    fg_debounce.observe(sample, now)
                };
                if let Some((hwnd, pid)) = committed {
                    fg_window = Some(hwnd);
                    current.foreground_exe =
                        crate::win32::apps_enum::process_image_path(pid).and_then(|p| normalize_exe(&p));
                    current.foreground_title = foreground_title(hwnd);
                    current.is_fullscreen = foreground_fullscreen(hwnd);
                    last_refresh = now;
                }
            }
            if let Some(hwnd) = fg_window {
                if now.duration_since(last_refresh) >= FOREGROUND_REFRESH {
                    last_refresh = now;
                    // A closed window keeps the last known title rather than going blank.
                    if let Some(title) = foreground_title(hwnd) {
                        current.foreground_title = Some(title);
                    }
                    current.is_fullscreen = foreground_fullscreen(hwnd);
                }
            }

            if now.duration_since(last_cheap) >= if eco { CHEAP_POLL_ECO } else { CHEAP_POLL } {
                last_cheap = now;
                current.idle_seconds = idle_seconds();
                let (on_battery, percent) = battery();
                current.on_battery = on_battery;
                current.battery_percent = percent;
                current.mic_in_use = mic_in_use();
            }
            if now.duration_since(last_network) >= if eco { NETWORK_POLL_ECO } else { NETWORK_POLL } {
                last_network = now;
                current.network_name = network_name();
            }

            current.updated_at = now_ms();
            *STATE.write() = current.clone();
            if first || should_emit(&emitted, &current) {
                first = false;
                emitted = current.clone();
                let _ = app.emit(EVENT, &current);
            }

            std::thread::sleep(if eco { TICK_ECO } else { TICK });
        }
    });
    if let Err(err) = spawned {
        eprintln!("[halo] context thread failed to start: {err}");
    }
}

/// The current snapshot (idle time read live, so it is exact between polls).
#[tauri::command]
pub fn get_context() -> ContextState {
    let mut state = STATE.read().clone();
    state.idle_seconds = idle_seconds();
    state.updated_at = now_ms();
    state
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> ContextState {
        ContextState {
            foreground_exe: Some("code.exe".into()),
            foreground_title: Some("main.rs - halo".into()),
            battery_percent: Some(80),
            network_name: Some("Home".into()),
            updated_at: 1,
            ..Default::default()
        }
    }

    #[test]
    fn exe_names_are_lowercase_file_names() {
        assert_eq!(normalize_exe(r"C:\Program Files\Microsoft VS Code\Code.exe").as_deref(), Some("code.exe"));
        assert_eq!(normalize_exe("C:/Tools/NOTEPAD.EXE").as_deref(), Some("notepad.exe"));
        assert_eq!(normalize_exe("Spotify.exe").as_deref(), Some("spotify.exe"));
        assert_eq!(normalize_exe(""), None);
        assert_eq!(normalize_exe(r"C:\dir\"), None);
    }

    #[test]
    fn idle_buckets_follow_thresholds() {
        assert_eq!(idle_bucket(0), 0);
        assert_eq!(idle_bucket(59), 0);
        assert_eq!(idle_bucket(60), 1);
        assert_eq!(idle_bucket(299), 1);
        assert_eq!(idle_bucket(300), 2);
        assert_eq!(idle_bucket(900), 3);
        assert_eq!(idle_bucket(1799), 3);
        assert_eq!(idle_bucket(1800), 4);
        assert_eq!(idle_bucket(100_000), 4);
    }

    #[test]
    fn idle_ticks_alone_do_not_emit() {
        let a = base();
        let b = ContextState { idle_seconds: 42, updated_at: 999, ..base() };
        assert!(!should_emit(&a, &b));
        let c = ContextState { idle_seconds: 61, ..base() };
        assert!(should_emit(&b, &c), "crossing 60 s emits");
        let d = ContextState { idle_seconds: 120, ..base() };
        assert!(!should_emit(&c, &d));
        let back = ContextState { idle_seconds: 0, ..base() };
        assert!(should_emit(&d, &back), "returning to active emits");
    }

    #[test]
    fn meaningful_fields_emit() {
        let a = base();
        assert!(should_emit(&a, &ContextState { foreground_exe: Some("chrome.exe".into()), ..base() }));
        assert!(should_emit(&a, &ContextState { foreground_title: None, ..base() }));
        assert!(should_emit(&a, &ContextState { is_fullscreen: true, ..base() }));
        assert!(should_emit(&a, &ContextState { on_battery: true, ..base() }));
        assert!(should_emit(&a, &ContextState { battery_percent: Some(79), ..base() }));
        assert!(should_emit(&a, &ContextState { network_name: None, ..base() }));
        assert!(should_emit(&a, &ContextState { mic_in_use: true, ..base() }));
        assert!(!should_emit(&a, &base()));
    }

    #[test]
    fn debouncer_ignores_flapping() {
        let t0 = Instant::now();
        let ms = Duration::from_millis;
        let mut d = Debouncer::new(ms(300));
        assert_eq!(d.observe(1, t0), None);
        assert_eq!(d.observe(1, t0 + ms(300)), Some(1));
        // Alt+Tab flapping 2 -> 3 -> 1 within the window: nothing new commits.
        assert_eq!(d.observe(2, t0 + ms(400)), None);
        assert_eq!(d.observe(3, t0 + ms(500)), None);
        assert_eq!(d.observe(1, t0 + ms(600)), None);
        assert_eq!(d.observe(1, t0 + ms(1000)), None);
        // A stable change commits after the delay.
        assert_eq!(d.observe(2, t0 + ms(1100)), None);
        assert_eq!(d.observe(2, t0 + ms(1300)), None);
        assert_eq!(d.observe(2, t0 + ms(1400)), Some(2));
        assert_eq!(d.observe(2, t0 + ms(2000)), None);
    }

    #[test]
    fn serializes_camel_case() {
        let json = serde_json::to_value(base()).unwrap();
        for key in [
            "foregroundExe",
            "foregroundTitle",
            "isFullscreen",
            "idleSeconds",
            "onBattery",
            "batteryPercent",
            "networkName",
            "micInUse",
            "updatedAt",
        ] {
            assert!(json.get(key).is_some(), "missing {key}");
        }
    }
}
