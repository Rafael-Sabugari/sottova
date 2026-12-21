//! Captura via cpal: macOS 14.6+, Windows e Linux.
//!
//! Abrir um fluxo de ENTRADA no dispositivo de SAÍDA padrão faz o cpal gravar o que
//! sai nos alto-falantes: no Windows com WASAPI loopback e no macOS 14.6+ com um
//! "process tap" do CoreAudio. É assim que se ouve o áudio da chamada. No macOS isso
//! só pede a permissão "Gravação de Áudio do Sistema" (uma vez), e não a de gravar a tela.
//! No Linux procura um dispositivo "monitor" (PulseAudio/PipeWire); se não houver,
//! fica só com o microfone.

use std::sync::mpsc as std_mpsc;
use std::thread::JoinHandle;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream};

use super::resample::{tag, Resampler};
use super::{CaptureBackend, FrameSender, Sources, CH_MIC, CH_SYSTEM};

#[derive(Default)]
pub struct CpalBackend {
    stop_tx: Option<std_mpsc::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

fn build_stream(device: &cpal::Device, channel: u8, tx: FrameSender) -> anyhow::Result<Stream> {
    let config = device
        .default_input_config()
        .or_else(|_| device.default_output_config())?;
    let rate = config.sample_rate();
    let channels = config.channels() as usize;
    let mut rs = Resampler::new(rate, channels);
    let err = |e| log::warn!("erro no fluxo de áudio: {e}");
    let stream_cfg: cpal::StreamConfig = config.clone().into();
    let stream = match config.sample_format() {
        SampleFormat::F32 => device.build_input_stream(
            stream_cfg,
            move |data: &[f32], _| {
                for f in rs.push(data) {
                    let _ = tx.send(tag(channel, &f));
                }
            },
            err,
            None,
        )?,
        SampleFormat::I16 => device.build_input_stream(
            stream_cfg,
            move |data: &[i16], _| {
                let floats: Vec<f32> = data.iter().map(|s| *s as f32 / i16::MAX as f32).collect();
                for f in rs.push(&floats) {
                    let _ = tx.send(tag(channel, &f));
                }
            },
            err,
            None,
        )?,
        other => anyhow::bail!("formato de áudio não suportado: {other:?}"),
    };
    stream.play()?;
    Ok(stream)
}

fn system_device(host: &cpal::Host) -> Option<cpal::Device> {
    if cfg!(any(windows, target_os = "macos")) {
        return host.default_output_device();
    }
    host.input_devices().ok()?.find(|d| {
        d.description()
            .map(|n| n.name().to_lowercase().contains("monitor"))
            .unwrap_or(false)
    })
}

impl CaptureBackend for CpalBackend {
    fn name(&self) -> &'static str {
        if cfg!(windows) {
            "wasapi"
        } else if cfg!(target_os = "macos") {
            "coreaudio-tap"
        } else {
            "cpal"
        }
    }

    fn start(&mut self, tx: FrameSender) -> anyhow::Result<Sources> {
        let (stop_tx, stop_rx) = std_mpsc::channel::<()>();
        let (ready_tx, ready_rx) = std_mpsc::channel::<anyhow::Result<Sources>>();
        // Os fluxos do cpal não podem trocar de thread: ficam vivos nesta thread até o stop.
        let thread = std::thread::spawn(move || {
            let host = cpal::default_host();
            let mut streams = Vec::new();
            let mut sources = Sources::default();
            if let Some(dev) = system_device(&host) {
                match build_stream(&dev, CH_SYSTEM, tx.clone()) {
                    Ok(s) => {
                        streams.push(s);
                        sources.system_audio = true;
                    }
                    Err(e) => log::warn!("sem áudio do sistema: {e}"),
                }
            }
            if let Some(dev) = host.default_input_device() {
                match build_stream(&dev, CH_MIC, tx.clone()) {
                    Ok(s) => {
                        streams.push(s);
                        sources.microphone = true;
                    }
                    Err(e) => log::warn!("sem microfone: {e}"),
                }
            }
            drop(tx);
            if streams.is_empty() {
                let _ = ready_tx.send(Err(anyhow::anyhow!(
                    "nenhum dispositivo de áudio disponível"
                )));
                return;
            }
            let _ = ready_tx.send(Ok(sources));
            let _ = stop_rx.recv();
            drop(streams);
        });
        let result = ready_rx
            .recv()
            .map_err(|_| anyhow::anyhow!("captura terminou sem responder"))?;
        self.stop_tx = Some(stop_tx);
        self.thread = Some(thread);
        result
    }

    fn stop(&mut self) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(());
        }
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}
