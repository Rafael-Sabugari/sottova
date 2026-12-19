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
        // Só a dica (tooltip). Nada de texto na barra de menus: ela aparece em
        // qualquer compartilhamento da tela inteira.
        let _ = tray.set_tooltip(Some(text));
    }
    // Sem ícone no Dock enquanto a reunião está ativa (o Dock também entra no compartilhamento).
    #[cfg(target_os = "macos")]
    let _ = app.set_dock_visibility(!status.capturing);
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

fn toggle_overlay(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("overlay") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.show();
        }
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
        (true, "As janelas do Sottova pedem ao macOS para ficar fora de capturas, mas no macOS 15.4 ou mais novo o Zoom, o Teams e o Chrome (que usam o ScreenCaptureKit) podem mostrá-las mesmo assim: a Apple não oferece hoje um jeito garantido de esconder uma janela. O que funciona sempre: compartilhe UMA JANELA (o navegador, a apresentação), não a tela inteira. No Zoom, em Compartilhar tela → Avançado, o modo \"Capturar com filtragem de janelas\" também respeita a proteção. Durante a reunião o Sottova sai do Dock, não escreve nada na barra de menus, e ⌃⌘H esconde ou mostra o overlay na hora.")
    } else if cfg!(windows) {
        (true, "As janelas do Sottova usam WDA_EXCLUDEFROMCAPTURE: somem dos compartilhamentos do Zoom, Teams, Meet (Chrome), Discord e OBS. Não vale para captura por placa de vídeo ou câmera apontada para a tela. Ctrl+Alt+H esconde ou mostra o overlay na hora.")
    } else {
        (false, "Neste sistema não há proteção de conteúdo: o overlay aparece em compartilhamentos de tela. Compartilhe só uma janela específica, não a tela inteira.")
    };
    ProtectionInfo {
        supported,
        note: note.into(),
    }
}

const AUTOSTART_ARG: &str = "--ao-entrar";

/// Na primeira execução liga "abrir ao entrar no computador" (o usuário pode desligar em Configuração).
/// Quando o app foi aberto pelo login, a janela principal fica escondida.
fn setup_autostart(app: &AppHandle) {
    use tauri_plugin_autostart::ManagerExt;
    if let Ok(dir) = app.path().app_data_dir() {
        let marker = dir.join("autostart-configurado");
        if !marker.exists() {
            let _ = std::fs::create_dir_all(&dir);
            if app.autolaunch().enable().is_ok() {
                let _ = std::fs::write(&marker, b"1");
            }
        }
    }
    if std::env::args().any(|a| a == AUTOSTART_ARG) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.hide();
        }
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
    // Atalho de pânico: esconde/mostra o overlay na hora (⌃⌘H no Mac, Ctrl+Alt+H no Windows).
    let hide_shortcut = if cfg!(target_os = "macos") {
        Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SUPER), Code::KeyH)
    } else {
        Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyH)
    };

    let app = tauri::Builder::default()
        // Abre sozinho ao entrar no computador (escondido, só o ícone na barra), o que já liga o servidor.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![AUTOSTART_ARG]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if sc == &shortcut {
                        show(app, "overlay");
                        let _ = app.emit_to("overlay", "assistant:open", ());
                    } else if sc == &hide_shortcut {
                        toggle_overlay(app);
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
            app.global_shortcut().register(hide_shortcut)?;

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

            setup_autostart(app.handle());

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
