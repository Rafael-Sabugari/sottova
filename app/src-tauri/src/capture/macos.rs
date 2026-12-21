//! macOS: lê o helper Swift `sottova-audio` (ver native/macos).
//!
//! Protocolo na saída padrão do helper, repetido:
//!   [canal: u8][tamanho: u32 little-endian][PCM s16le mono 16 kHz]
//! Mensagens de diagnóstico vão para a saída de erro.

use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::thread::JoinHandle;

use super::helper_protocol::pump;
use super::{CaptureBackend, FrameSender, Sources};

/// Versão do macOS (maior, menor) lida do sistema.
fn macos_version() -> Option<(u32, u32)> {
    let out = Command::new("/usr/sbin/sysctl")
        .args(["-n", "kern.osproductversion"])
        .output()
        .ok()?;
    parse_version(&String::from_utf8_lossy(&out.stdout))
}

pub(crate) fn parse_version(v: &str) -> Option<(u32, u32)> {
    let mut it = v.trim().split('.');
    let major = it.next()?.parse().ok()?;
    let minor = it.next().unwrap_or("0").parse().ok()?;
    Some((major, minor))
}

/// Usa o process tap no macOS 14.6+. SOTTOVA_MACOS_AUDIO=sck força o helper antigo, =tap força o tap.
pub fn use_process_tap() -> bool {
    match std::env::var("SOTTOVA_MACOS_AUDIO").as_deref() {
        Ok("sck") => return false,
        Ok("tap") => return true,
        _ => {}
    }
    macos_version().is_some_and(|v| v >= (14, 6))
}

#[derive(Default)]
pub struct SwiftHelper {
    child: Option<Child>,
    reader: Option<JoinHandle<()>>,
}

fn helper_path() -> anyhow::Result<PathBuf> {
    if let Ok(p) = std::env::var("SOTTOVA_AUDIO_HELPER") {
        return Ok(PathBuf::from(p));
    }
    // sidecar do Tauri: fica ao lado do executável dentro do .app
    let exe = std::env::current_exe()?;
    let dir = exe
        .parent()
        .ok_or_else(|| anyhow::anyhow!("sem pasta do executável"))?;
    let candidate = dir.join("sottova-audio");
    if candidate.is_file() {
        return Ok(candidate);
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../native/macos/.build/release/sottova-audio");
    anyhow::ensure!(
        dev.is_file(),
        "helper de áudio não encontrado; rode native/macos/build.sh"
    );
    Ok(dev)
}

impl CaptureBackend for SwiftHelper {
    fn name(&self) -> &'static str {
        "screencapturekit"
    }

    fn start(&mut self, tx: FrameSender) -> anyhow::Result<Sources> {
        let mut child = Command::new(helper_path()?)
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .stdin(Stdio::null())
            .spawn()?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow::anyhow!("sem saída do helper"))?;
        self.reader = Some(std::thread::spawn(move || pump(stdout, &tx)));
        self.child = Some(child);
        Ok(Sources {
            system_audio: true,
            microphone: true,
        })
    }

    fn stop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        if let Some(r) = self.reader.take() {
            let _ = r.join();
        }
    }
}
