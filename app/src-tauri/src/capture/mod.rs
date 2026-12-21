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

use futures_util::SinkExt;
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
        let (mut ws, _) = tokio_tungstenite::connect_async(url).await?;
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
        let paused = Arc::new(AtomicBool::new(false));
        let paused_fwd = paused.clone();
        let forward = tokio::spawn(async move {
            while let Some(frame) = rx.recv().await {
                if paused_fwd.load(Ordering::SeqCst) {
                    continue; // pausado: o áudio é descartado aqui mesmo
                }
                if ws.send(Message::Binary(frame.into())).await.is_err() {
                    break;
                }
            }
            let _ = ws.close(None).await;
        });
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
