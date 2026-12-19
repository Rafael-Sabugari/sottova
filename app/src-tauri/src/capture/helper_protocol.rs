//! Protocolo do helper nativo de áudio (macOS), testável em qualquer sistema.
//!
//! Repetido na saída padrão: [canal: u8][tamanho: u32 little-endian][PCM s16le mono 16 kHz].

use std::io::Read;

use super::resample::tag;
use super::FrameSender;

/// Maior quadro aceito (1 MiB); acima disso o fluxo é considerado corrompido.
pub const MAX_FRAME: usize = 1 << 20;

/// Lê quadros e repassa já marcados com o canal. Para no fim do fluxo ou em erro.
pub fn pump<R: Read>(mut input: R, tx: &FrameSender) {
    let mut header = [0u8; 5];
    while input.read_exact(&mut header).is_ok() {
        let channel = header[0];
        let len = u32::from_le_bytes([header[1], header[2], header[3], header[4]]) as usize;
        if len > MAX_FRAME {
            log::error!("quadro inválido do helper ({len} bytes)");
            return;
        }
        let mut pcm = vec![0u8; len];
        if input.read_exact(&mut pcm).is_err() || tx.send(tag(channel, &pcm)).is_err() {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    fn frame(ch: u8, pcm: &[u8]) -> Vec<u8> {
        let mut v = vec![ch];
        v.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        v.extend_from_slice(pcm);
        v
    }

    #[test]
    fn reads_frames_in_order() {
        let mut data = frame(0, &[1, 2, 3, 4]);
        data.extend(frame(1, &[5, 6]));
        data.extend([0u8, 9]); // cabeçalho cortado no fim: ignorado
        let (tx, mut rx) = mpsc::unbounded_channel();
        pump(&data[..], &tx);
        assert_eq!(rx.try_recv().unwrap(), vec![0, 1, 2, 3, 4]);
        assert_eq!(rx.try_recv().unwrap(), vec![1, 5, 6]);
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn rejects_huge_frame() {
        let mut data = vec![0u8];
        data.extend(((MAX_FRAME + 1) as u32).to_le_bytes());
        let (tx, mut rx) = mpsc::unbounded_channel();
        pump(&data[..], &tx);
        assert!(rx.try_recv().is_err());
    }
}
