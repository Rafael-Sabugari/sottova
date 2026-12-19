//! Inicia e monitora o servidor Python local.
//!
//! - porta livre em 127.0.0.1 e um token aleatório por execução (o servidor
//!   recusa pedidos sem ele, então outros apps/páginas não usam a API);
//! - reinicia com espera crescente se o processo cair;
//! - mata o processo quando o app fecha.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rand::Rng;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, Command};

#[derive(Clone, Serialize, Debug)]
pub struct ServerInfo {
    pub port: u16,
    pub token: String,
    pub running: bool,
    /// "iniciando", "pronto", "caiu: …" — mostrado na tela quando algo falha.
    pub status: String,
    /// Arquivo com a saída do servidor (para diagnóstico).
    pub log_path: Option<String>,
}

pub struct ServerState {
    pub info: Mutex<ServerInfo>,
    shutting_down: AtomicBool,
    child: tokio::sync::Mutex<Option<Child>>,
}

impl ServerState {
    pub fn new() -> Self {
        Self {
            info: Mutex::new(ServerInfo {
                port: free_port().unwrap_or(8765),
                token: new_token(),
                running: false,
                status: "iniciando".into(),
                log_path: None,
            }),
            shutting_down: AtomicBool::new(false),
            child: tokio::sync::Mutex::new(None),
        }
    }

    pub fn snapshot(&self) -> ServerInfo {
        self.info.lock().expect("lock").clone()
    }

    fn set_running(&self, running: bool) {
        self.info.lock().expect("lock").running = running;
    }

    fn set_status(&self, status: impl Into<String>) {
        self.info.lock().expect("lock").status = status.into();
    }

    pub async fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.kill().await;
        }
    }
}

pub fn new_token() -> String {
    let bytes: [u8; 24] = rand::rng().random();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn free_port() -> Option<u16> {
    std::net::TcpListener::bind("127.0.0.1:0")
        .ok()?
        .local_addr()
        .ok()
        .map(|a| a.port())
}

/// A mesma porta se ainda estiver livre (a tela pode ter guardado ela); senão, outra.
fn keep_or_new_port(current: u16) -> u16 {
    if std::net::TcpListener::bind(("127.0.0.1", current)).is_ok() {
        current
    } else {
        free_port().unwrap_or(current)
    }
}

/// Saída do servidor vai para ~/Documents/Sottova/servidor.log (zerado a cada abertura do app).
fn open_log(truncate: bool) -> Option<(PathBuf, std::fs::File)> {
    let home = std::env::var_os("MEETPILOT_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .or_else(|| std::env::var_os("USERPROFILE"))
                .map(|h| PathBuf::from(h).join("Documents").join("Sottova"))
        })?;
    std::fs::create_dir_all(&home).ok()?;
    let path = home.join("servidor.log");
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(!truncate)
        .write(true)
        .truncate(truncate)
        .open(&path)
        .ok()?;
    Some((path, file))
}

/// Últimas linhas não vazias do log, para mostrar o motivo da queda.
fn log_tail(path: &Path, lines: usize) -> String {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let mut tail: Vec<&str> = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .rev()
        .take(lines)
        .collect();
    tail.reverse();
    tail.join(" | ")
}

/// Espera crescente entre reinícios: 1, 2, 4, 8, 16, 30, 30… segundos.
pub fn backoff(attempt: u32) -> Duration {
    Duration::from_secs(2u64.saturating_pow(attempt.min(5)).min(30))
}

fn find_uv() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MEETPILOT_UV") {
        return Some(PathBuf::from(p));
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    let exe = if cfg!(windows) { "uv.exe" } else { "uv" };
    let mut candidates: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).map(|d| d.join(exe)).collect())
        .unwrap_or_default();
    if let Some(h) = home {
        candidates.push(h.join(".local/bin").join(exe));
        candidates.push(h.join(".cargo/bin").join(exe));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/uv"));
    candidates.into_iter().find(|p| p.is_file())
}

/// Servidor embutido (sidecar gerado por server/build_sidecar.sh): fica ao lado do executável.
fn sidecar() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MEETPILOT_SERVER_BIN") {
        return Some(PathBuf::from(p));
    }
    let exe = std::env::current_exe().ok()?;
    let name = if cfg!(windows) {
        "meetpilot-server.exe"
    } else {
        "meetpilot-server"
    };
    let path = exe.parent()?.join(name);
    path.is_file().then_some(path)
}

fn server_dir(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MEETPILOT_SERVER_DIR") {
        return Some(PathBuf::from(p));
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../server");
    if dev.join("pyproject.toml").is_file() {
        return Some(dev);
    }
    let res = app.path().resource_dir().ok()?.join("server");
    res.join("pyproject.toml").is_file().then_some(res)
}

async fn healthy(port: u16) -> bool {
    let Ok(Ok(mut s)) = tokio::time::timeout(
        Duration::from_millis(500),
        tokio::net::TcpStream::connect(("127.0.0.1", port)),
    )
    .await
    else {
        return false;
    };
    let req = "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    if s.write_all(req.as_bytes()).await.is_err() {
        return false;
    }
    let mut buf = vec![0u8; 256];
    matches!(tokio::time::timeout(Duration::from_secs(1), s.read(&mut buf)).await, Ok(Ok(n)) if n > 12 && buf[..n].starts_with(b"HTTP/1.1 200"))
}

/// Laço de supervisão: roda em segundo plano durante toda a vida do app.
pub async fn supervise(app: AppHandle, state: Arc<ServerState>) {
    let mut attempt = 0u32;
    let mut first = true;
    loop {
        if state.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        let info = state.snapshot();
        // 1º o servidor embutido; sem ele (desenvolvimento), `uv run` no código do servidor.
        let mut cmd = if let Some(bin) = sidecar() {
            Command::new(bin)
        } else if let (Some(uv), Some(dir)) = (find_uv(), server_dir(&app)) {
            let mut c = Command::new(uv);
            c.args(["run", "--project"])
                .arg(&dir)
                .arg("meetpilot-server");
            if let Ok(v) = app.path().app_data_dir().map(|d| d.join("server-venv")) {
                // a pasta de recursos do app é só leitura; o ambiente Python fica nos dados do app
                c.env("UV_PROJECT_ENVIRONMENT", v);
            }
            c
        } else {
            let _ = app.emit(
                "server:status",
                "Servidor não encontrado no app (nem o 'uv'). Veja o README.",
            );
            tokio::time::sleep(backoff(attempt)).await;
            attempt += 1;
            continue;
        };
        cmd.env("MEETPILOT_PORT", info.port.to_string())
            .env("MEETPILOT_TOKEN", &info.token)
            // o servidor se desliga sozinho se este processo morrer (nem todo kill chega ao filho)
            .env("MEETPILOT_PARENT_PID", std::process::id().to_string())
            .kill_on_drop(true);
        let log = open_log(first);
        first = false;
        if let Some((path, file)) = &log {
            state.info.lock().expect("lock").log_path = Some(path.display().to_string());
            if let (Ok(out), Ok(err)) = (file.try_clone(), file.try_clone()) {
                cmd.stdout(std::process::Stdio::from(out))
                    .stderr(std::process::Stdio::from(err));
            }
        }
        state.set_status("iniciando");
        match cmd.spawn() {
            Ok(child) => {
                *state.child.lock().await = Some(child);
                let _ = app.emit("server:status", "iniciando");
                for _ in 0..240 {
                    if healthy(info.port).await {
                        state.set_running(true);
                        state.set_status("pronto");
                        attempt = 0;
                        let _ = app.emit("server:status", "pronto");
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(250)).await;
                }
                if !state.snapshot().running {
                    state.set_status("o servidor não respondeu em 60 s");
                }
                // espera o processo terminar
                loop {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    let mut guard = state.child.lock().await;
                    match guard.as_mut().map(|c| c.try_wait()) {
                        Some(Ok(None)) => continue,
                        _ => {
                            guard.take();
                            break;
                        }
                    }
                }
                state.set_running(false);
                let why = log
                    .as_ref()
                    .map(|(p, _)| log_tail(p, 3))
                    .unwrap_or_default();
                state.set_status(format!("caiu; reiniciando. {why}"));
                let _ = app.emit("server:status", "caiu; reiniciando");
            }
            Err(e) => {
                log::error!("não iniciou o servidor: {e}");
                state.set_status(format!("não iniciou: {e}"));
                let _ = app.emit("server:status", "falha ao iniciar o servidor");
            }
        }
        if state.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        // mantém a porta (a tela já conhece); só troca se ela ficou presa
        {
            let mut info = state.info.lock().expect("lock");
            info.port = keep_or_new_port(info.port);
        }
        tokio::time::sleep(backoff(attempt)).await;
        attempt += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_is_random_hex() {
        let a = new_token();
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, new_token());
    }

    #[test]
    fn backoff_grows_and_caps() {
        assert_eq!(backoff(0), Duration::from_secs(1));
        assert_eq!(backoff(3), Duration::from_secs(8));
        assert_eq!(backoff(10), Duration::from_secs(30));
    }

    #[test]
    fn keeps_port_when_free() {
        let p = free_port().unwrap();
        assert_eq!(keep_or_new_port(p), p);
        let busy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let bp = busy.local_addr().unwrap().port();
        assert_ne!(keep_or_new_port(bp), bp);
    }

    #[test]
    fn finds_free_port() {
        assert!(free_port().unwrap() > 0);
    }
}
