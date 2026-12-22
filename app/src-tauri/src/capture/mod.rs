//! Captura de áudio nativa atrás de uma interface única.
//!
//! - macOS: helper em Swift (ScreenCaptureKit para o áudio do sistema,
//!   AVAudioEngine para o microfone), lido pela saída padrão.
//! - Windows: WASAPI via cpal (loopback do dispositivo de saída + microfone).
//! - Linux (só desenvolvimento): microfone e, se existir, o "monitor" do PulseAudio/PipeWire.
//!
//! Saída sempre igual: quadros de 20 ms, PCM s16le mono 16 kHz, com o canal na
//! frente (0 = "Eles"/sistema, 1 = "Você"/microfone), enviados ao servidor por
//! WebSocket.

// usado pelo backend do macOS; compilado em todo lugar para os testes rodarem no CI
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub mod helper_protocol;
pub mod resample;

mod cpal_backend;
#[cfg(target_os = "macos")]
mod macos;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

pub const CH_SYSTEM: u8 = 0;
pub const CH_MIC: u8 = 1;

pub type FrameSender = mpsc::UnboundedSender<Vec<u8>>;

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Sources {
    pub system_audio: bool,
    pub microphone: bool,
}

pub trait CaptureBackend: Send {
    fn name(&self) -> &'static str;
    /// Começa a capturar e manda quadros já marcados com o canal.
    fn start(&mut self, tx: FrameSender) -> anyhow::Result<Sources>;
    fn stop(&mut self);
}

pub fn default_backend() -> Box<dyn CaptureBackend> {
    #[cfg(target_os = "macos")]
    {
        // macOS 14.6+: process tap do CoreAudio (só a permissão de áudio do sistema).
        // Antes disso: helper Swift com ScreenCaptureKit (permissão de gravar a tela).
        if macos::use_process_tap() {
            return Box::new(cpal_backend::CpalBackend::default());
        }
        Box::new(macos::SwiftHelper::default())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Box::new(cpal_backend::CpalBackend::default())
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct CaptureStatus {
    pub capturing: bool,
    pub paused: bool,
    pub backend: String,
    pub system_audio: bool,
    pub microphone: bool,
    pub error: Option<String>,
}

struct Running {
    backend: Box<dyn CaptureBackend>,
    paused: Arc<AtomicBool>,
    forward: tokio::task::JoinHandle<()>,
    sources: Sources,
}

type AudioSocket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Tentativas seguidas (1 por segundo) antes de desistir de religar o áudio.
const RECONNECT_TRIES: u32 = 15;

/// Leva os quadros ao servidor até a captura soltar o canal.
///
/// Também LÊ a conexão: é a leitura que responde aos pings do servidor. Sem ela o
/// servidor dá a conexão por morta e corta o áudio 40 s depois do início.
/// Se a conexão cair mesmo assim, religa na mesma reunião.
async fn forward_audio(
    url: String,
    mut ws: AudioSocket,
    mut rx: mpsc::UnboundedReceiver<Vec<u8>>,
    paused: Arc<AtomicBool>,
) {
    loop {
        let alive = tokio::select! {
            frame = rx.recv() => match frame {
                None => break,
                Some(_) if paused.load(Ordering::SeqCst) => true, // pausado: descarta aqui mesmo
                Some(f) => ws.send(Message::Binary(f.into())).await.is_ok(),
            },
            msg = ws.next() => matches!(msg, Some(Ok(m)) if !m.is_close()),
        };
        if alive {
            continue;
        }
        log::warn!("a conexão de áudio com o servidor caiu; religando");
        let mut again = None;
        for _ in 0..RECONNECT_TRIES {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if rx.is_closed() {
                return; // a captura foi parada
            }
            if let Ok((w, _)) = tokio_tungstenite::connect_async(&url).await {
                again = Some(w);
                break;
            }
        }
        let Some(w) = again else {
            log::error!("não consegui religar o áudio");
            return;
        };
        ws = w;
        while rx.try_recv().is_ok() {} // o áudio acumulado já está velho
    }
    let _ = ws.close(None).await;
}

#[derive(Default)]
pub struct CaptureManager {
    running: Option<Running>,
    last_error: Option<String>,
}

impl CaptureManager {
    pub fn status(&self) -> CaptureStatus {
        match &self.running {
            Some(r) => CaptureStatus {
                capturing: true,
                paused: r.paused.load(Ordering::SeqCst),
                backend: r.backend.name().into(),
                system_audio: r.sources.system_audio,
                microphone: r.sources.microphone,
                error: self.last_error.clone(),
            },
            None => CaptureStatus {
                error: self.last_error.clone(),
                ..Default::default()
            },
        }
    }

    /// Só é chamado por ação explícita do usuário (botão "Iniciar" na interface).
    pub async fn start(
        &mut self,
        meeting_id: &str,
        port: u16,
        token: &str,
    ) -> anyhow::Result<CaptureStatus> {
        self.stop();
        anyhow::ensure!(
            meeting_id.chars().all(|c| c.is_ascii_alphanumeric()),
            "id de reunião inválido"
        );
        let url = format!("ws://127.0.0.1:{port}/ws/audio/{meeting_id}?token={token}");
        let (ws, _) = tokio_tungstenite::connect_async(&url).await?;
        let (tx, rx) = mpsc::unbounded_channel::<Vec<u8>>();
        let paused = Arc::new(AtomicBool::new(false));
        let forward = tokio::spawn(forward_audio(url, ws, rx, paused.clone()));
        let mut backend = default_backend();
        let sources = match backend.start(tx) {
            Ok(s) => s,
            Err(e) => {
                forward.abort();
                self.last_error = Some(e.to_string());
                return Err(e);
            }
        };
        self.last_error = None;
        self.running = Some(Running {
            backend,
            paused,
            forward,
            sources,
        });
        Ok(self.status())
    }

    pub fn set_paused(&mut self, paused: bool) -> CaptureStatus {
        if let Some(r) = &self.running {
            r.paused.store(paused, Ordering::SeqCst);
        }
        self.status()
    }

    pub fn stop(&mut self) -> CaptureStatus {
        if let Some(mut r) = self.running.take() {
            r.backend.stop();
            // o encaminhador termina sozinho quando o backend solta o canal
            let handle = r.forward;
            tokio::spawn(async move {
                let _ = tokio::time::timeout(std::time::Duration::from_secs(2), handle).await;
            });
        }
        self.status()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;
    use tokio::net::TcpListener;
    use tokio_tungstenite::accept_async;

    async fn start(listener: &TcpListener) -> (mpsc::UnboundedSender<Vec<u8>>, AudioSocketServer) {
        let url = format!("ws://{}", listener.local_addr().unwrap());
        let (client, server) = tokio::join!(tokio_tungstenite::connect_async(&url), async {
            accept_async(listener.accept().await.unwrap().0)
                .await
                .unwrap()
        });
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(forward_audio(url, client.unwrap().0, rx, Arc::default()));
        (tx, server)
    }
    type AudioSocketServer = tokio_tungstenite::WebSocketStream<tokio::net::TcpStream>;

    async fn next(ws: &mut AudioSocketServer) -> Message {
        tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("sem resposta")
            .unwrap()
            .unwrap()
    }

    #[tokio::test]
    async fn answers_server_pings() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (_tx, mut server) = start(&listener).await;
        server.send(Message::Ping(vec![7].into())).await.unwrap();
        assert!(next(&mut server).await.is_pong());
    }

    #[tokio::test]
    async fn reconnects_after_drop() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (tx, server) = start(&listener).await;
        drop(server);
        let mut second = accept_async(listener.accept().await.unwrap().0)
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        tx.send(vec![0, 1, 2]).unwrap();
        assert_eq!(next(&mut second).await.into_data().as_ref(), &[0, 1, 2]);
    }

    /// Contra o servidor de verdade, além dos 40 s em que o áudio morria:
    /// SOTTOVA_E2E_URL=ws://…/ws/audio/… cargo test -- --ignored
    #[tokio::test]
    #[ignore]
    async fn survives_real_server() {
        let url = std::env::var("SOTTOVA_E2E_URL").unwrap();
        let (ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
        let (tx, rx) = mpsc::unbounded_channel();
        let task = tokio::spawn(forward_audio(url, ws, rx, Arc::default()));
        for _ in 0..4000 {
            tx.send(vec![0; 641]).unwrap();
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        drop(tx);
        task.await.unwrap();
    }
}
