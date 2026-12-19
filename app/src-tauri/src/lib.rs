//! Processo principal do MeetPilot (Tauri 2).

mod capture;
mod server;

use std::sync::Arc;

use capture::{CaptureManager, CaptureStatus};
use serde::Serialize;
use server::{ServerInfo, ServerState};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tokio::sync::Mutex;

struct AppState {
    server: Arc<ServerState>,
    capture: Mutex<CaptureManager>,
}

const TRAY_ID: &str = "meetpilot-tray";

fn update_tray(app: &AppHandle, status: &CaptureStatus) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let text = match (status.capturing, status.paused) {
            (true, false) => "Sottova — OUVINDO",
            (true, true) => "Sottova — pausado",
            _ => "Sottova",
        };
        let _ = tray.set_tooltip(Some(text));
        #[cfg(target_os = "macos")]
        let _ = tray.set_title(Some(if status.capturing && !status.paused {
            "● REC"
        } else {
            ""
        }));
    }
    let _ = app.emit("capture:status", status);
}

#[tauri::command]
fn server_info(state: State<'_, AppState>) -> ServerInfo {
    state.server.snapshot()
}

#[tauri::command]
async fn start_capture(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: String,
) -> Result<CaptureStatus, String> {
    let info = state.server.snapshot();
    let mut cap = state.capture.lock().await;
    let status = cap
        .start(&meeting_id, info.port, &info.token)
        .await
        .map_err(|e| e.to_string())?;
    update_tray(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn pause_capture(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CaptureStatus, String> {
    let status = state.capture.lock().await.set_paused(true);
    update_tray(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn resume_capture(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CaptureStatus, String> {
    let status = state.capture.lock().await.set_paused(false);
    update_tray(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn stop_capture(app: AppHandle, state: State<'_, AppState>) -> Result<CaptureStatus, String> {
    let status = state.capture.lock().await.stop();
    update_tray(&app, &status);
    Ok(status)
}

#[tauri::command]
async fn capture_status(state: State<'_, AppState>) -> Result<CaptureStatus, String> {
    Ok(state.capture.lock().await.status())
}

fn show(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn show_overlay(app: AppHandle) {
    show(&app, "overlay");
}

#[tauri::command]
fn hide_overlay(app: AppHandle) {
    if let Some(w) = app.get_webview_window("overlay") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn show_main(app: AppHandle) {
    show(&app, "main");
}

#[derive(Serialize)]
struct ProtectionInfo {
    supported: bool,
    note: String,
}

/// O limite da proteção de conteúdo, dito com honestidade para o usuário.
#[tauri::command]
fn content_protection_info() -> ProtectionInfo {
    let (supported, note) = if cfg!(target_os = "macos") {
        (true, "O overlay usa a proteção de conteúdo do macOS (a janela pede para ficar fora de capturas). Funciona com a maioria dos apps que usam as APIs de captura do sistema, mas não é garantido: alguns apps, gravações por hardware e versões novas do macOS (ScreenCaptureKit em apps que optam por capturar tudo) podem mostrar a janela. Antes de compartilhar a tela numa reunião importante, teste com o app que você vai usar.")
    } else if cfg!(windows) {
        (true, "O overlay usa a proteção de conteúdo do Windows (WDA_EXCLUDEFROMCAPTURE). Em geral some de compartilhamentos e gravações feitos com as APIs do Windows, mas não é garantido em todo app nem em captura por placa de vídeo ou câmera apontada para a tela. Teste antes com o app que você vai usar.")
    } else {
        (false, "Neste sistema não há proteção de conteúdo: o overlay aparece em compartilhamentos de tela. Compartilhe só uma janela específica, não a tela inteira.")
    };
    ProtectionInfo {
        supported,
        note: note.into(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let server = Arc::new(ServerState::new());
    let assistant_shortcut = Shortcut::new(Some(Modifiers::SUPER | Modifiers::SHIFT), Code::Space);
    let assistant_shortcut_win =
        Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
    let shortcut = if cfg!(target_os = "macos") {
        assistant_shortcut
    } else {
        assistant_shortcut_win
    };

    let app = tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, event| {
                    if sc == &shortcut && event.state() == ShortcutState::Pressed {
                        show(app, "overlay");
                        let _ = app.emit_to("overlay", "assistant:open", ());
                    }
                })
                .build(),
        )
        .manage(AppState {
            server: server.clone(),
            capture: Mutex::new(CaptureManager::default()),
        })
        .setup(move |app| {
            app.global_shortcut().register(shortcut)?;

            let show_item = MenuItem::with_id(app, "show", "Mostrar Sottova", true, None::<&str>)?;
            let assistant_item =
                MenuItem::with_id(app, "assistant", "Abrir assistente", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &assistant_item, &quit_item])?;
            let mut tray = TrayIconBuilder::with_id(TRAY_ID)
                .tooltip("Sottova")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show(app, "main"),
                    "assistant" => {
                        show(app, "overlay");
                        let _ = app.emit_to("overlay", "assistant:open", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            tauri::async_runtime::spawn(server::supervise(app.handle().clone(), server.clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            server_info,
            start_capture,
            pause_capture,
            resume_capture,
            stop_capture,
            capture_status,
            show_overlay,
            hide_overlay,
            show_main,
            content_protection_info
        ])
        .build(tauri::generate_context!())
        .expect("erro ao montar o app");

    app.run(move |handle, event| {
        if let RunEvent::Exit = event {
            let state = handle.state::<AppState>();
            tauri::async_runtime::block_on(async {
                state.capture.lock().await.stop();
                state.server.shutdown().await;
            });
        }
    });
}
