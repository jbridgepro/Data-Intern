// File: src-tauri/src/terminal_service.rs
//
// Real PTY terminal backend using `portable-pty`.
// Supports interactive login shells, streaming ANSI output, Ctrl+C/signals,
// resizing, and clean process teardown per tab.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

fn default_shell_command() -> (String, Vec<String>) {
    #[cfg(target_os = "windows")]
    {
        if std::process::Command::new("powershell.exe")
            .arg("-NoLogo")
            .arg("-Command")
            .arg("exit 0")
            .output()
            .is_ok()
        {
            return ("powershell.exe".to_string(), vec!["-NoLogo".to_string()]);
        }
        return ("cmd.exe".to_string(), vec![]);
    }

    #[cfg(not(target_os = "windows"))]
    {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty() && PathBuf::from(s).exists())
            .unwrap_or_else(|| {
                if PathBuf::from("/bin/zsh").exists() {
                    "/bin/zsh".to_string()
                } else if PathBuf::from("/bin/bash").exists() {
                    "/bin/bash".to_string()
                } else {
                    "/bin/sh".to_string()
                }
            });
        (shell, vec!["-l".to_string()])
    }
}

#[tauri::command]
pub fn terminal_create(
    app: AppHandle,
    state: State<'_, TerminalManager>,
    tab_id: String,
    cwd: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<String, String> {
    // Kill existing session with same tab_id if any
    {
        let mut map = state.sessions.lock().map_err(|e| e.to_string())?;
        if let Some(mut old) = map.remove(&tab_id) {
            let _ = old.child.kill();
        }
    }

    let pty_system = native_pty_system();
    let size = PtySize {
        rows: rows.unwrap_or(24).max(4),
        cols: cols.unwrap_or(80).max(20),
        pixel_width: 0,
        pixel_height: 0,
    };

    let pair = pty_system
        .openpty(size)
        .map_err(|e| format!("Failed to open PTY: {}", e))?;

    let (shell_bin, shell_args) = default_shell_command();
    let mut cmd = CommandBuilder::new(&shell_bin);
    for arg in &shell_args {
        cmd.arg(arg);
    }

    let resolved_cwd = cwd
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs_next::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    cmd.cwd(&resolved_cwd);

    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn shell '{}': {}", shell_bin, e))?;

    // Drop slave handle in parent so EOF fires properly when child exits
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to acquire PTY writer: {}", e))?;

    {
        let mut map = state.sessions.lock().map_err(|e| e.to_string())?;
        map.insert(
            tab_id.clone(),
            PtySession {
                master: pair.master,
                writer,
                child,
            },
        );
    }

    // Stream PTY output to frontend via Tauri events
    let output_event = format!("terminal-output-{}", tab_id);
    let exit_event = format!("terminal-exit-{}", tab_id);
    let sessions_ref = Arc::clone(&state.sessions);
    let tab_id_clone = tab_id.clone();

    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                    let _ = app.emit(&output_event, chunk);
                }
                Err(_) => break,
            }
        }
        let _ = app.emit(&exit_event, true);
        if let Ok(mut map) = sessions_ref.lock() {
            map.remove(&tab_id_clone);
        }
    });

    Ok(resolved_cwd.to_string_lossy().to_string())
}

#[tauri::command]
pub fn terminal_write(
    state: State<'_, TerminalManager>,
    tab_id: String,
    data: String,
) -> Result<(), String> {
    let mut map = state.sessions.lock().map_err(|e| e.to_string())?;
    let session = map
        .get_mut(&tab_id)
        .ok_or_else(|| "Terminal session not found".to_string())?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to PTY: {}", e))?;
    session
        .writer
        .flush()
        .map_err(|e| format!("Failed to flush PTY: {}", e))?;
    Ok(())
}

#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalManager>,
    tab_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let map = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(session) = map.get(&tab_id) {
        session
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to resize PTY: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_kill(
    state: State<'_, TerminalManager>,
    tab_id: String,
) -> Result<(), String> {
    let mut map = state.sessions.lock().map_err(|e| e.to_string())?;
    if let Some(mut session) = map.remove(&tab_id) {
        let _ = session.child.kill();
    }
    Ok(())
}
