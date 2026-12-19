//! Conversão do áudio do sistema para o formato do servidor: PCM s16le, mono, 16 kHz.

pub const TARGET_RATE: u32 = 16_000;
/// 20 ms a 16 kHz.
pub const FRAME_SAMPLES: usize = 320;

/// Mistura para mono, filtra (média móvel) e reamostra por interpolação linear.
/// Guarda estado entre blocos para não gerar estalos nas emendas.
pub struct Resampler {
    channels: usize,
    step: f64,
    pos: f64,
    prev: f32,
    window: Vec<f32>,
    win_idx: usize,
    win_sum: f32,
    out: Vec<i16>,
}

impl Resampler {
    pub fn new(in_rate: u32, channels: usize) -> Self {
        let win = ((in_rate as f32 / TARGET_RATE as f32).ceil() as usize).max(1);
        Self {
            channels: channels.max(1),
            step: in_rate as f64 / TARGET_RATE as f64,
            pos: 0.0,
            prev: 0.0,
            window: vec![0.0; win],
            win_idx: 0,
            win_sum: 0.0,
            out: Vec::new(),
        }
    }

    fn lowpass(&mut self, x: f32) -> f32 {
        if self.window.len() == 1 {
            return x;
        }
        self.win_sum += x - self.window[self.win_idx];
        self.window[self.win_idx] = x;
        self.win_idx = (self.win_idx + 1) % self.window.len();
        self.win_sum / self.window.len() as f32
    }

    /// Recebe amostras intercaladas em f32 (-1..1) e devolve quadros prontos de 20 ms.
    pub fn push(&mut self, interleaved: &[f32]) -> Vec<Vec<u8>> {
        for frame in interleaved.chunks(self.channels) {
            let mono = frame.iter().sum::<f32>() / frame.len() as f32;
            let cur = self.lowpass(mono);
            // gera as amostras de saída que caem entre prev (t=0) e cur (t=1)
            while self.pos < 1.0 {
                let v = self.prev + (cur - self.prev) * self.pos as f32;
                self.out.push((v.clamp(-1.0, 1.0) * i16::MAX as f32) as i16);
                self.pos += self.step;
            }
            self.pos -= 1.0;
            self.prev = cur;
        }
        let mut frames = Vec::new();
        while self.out.len() >= FRAME_SAMPLES {
            let chunk: Vec<i16> = self.out.drain(..FRAME_SAMPLES).collect();
            frames.push(chunk.iter().flat_map(|s| s.to_le_bytes()).collect());
        }
        frames
    }
}

/// Mensagem binária para o servidor: [canal][PCM].
pub fn tag(channel: u8, pcm: &[u8]) -> Vec<u8> {
    let mut v = Vec::with_capacity(pcm.len() + 1);
    v.push(channel);
    v.extend_from_slice(pcm);
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_second_48k_stereo_gives_one_second_16k() {
        let mut r = Resampler::new(48_000, 2);
        let input: Vec<f32> = (0..48_000 * 2)
            .map(|i| ((i / 2) as f32 * 0.01).sin() * 0.5)
            .collect();
        let frames = r.push(&input);
        let samples: usize = frames.iter().map(|f| f.len() / 2).sum();
        assert!((15_680..=16_000).contains(&samples), "{samples}");
        assert!(frames.iter().all(|f| f.len() == FRAME_SAMPLES * 2));
    }

    #[test]
    fn chunked_input_matches_count() {
        let mut a = Resampler::new(44_100, 1);
        let mut b = Resampler::new(44_100, 1);
        let input: Vec<f32> = (0..44_100).map(|i| (i as f32 * 0.02).sin()).collect();
        let whole: usize = a.push(&input).len();
        let parts: usize = input.chunks(441).map(|c| b.push(c).len()).sum();
        assert_eq!(whole, parts);
    }

    #[test]
    fn dc_level_is_preserved_and_clipped() {
        let mut r = Resampler::new(16_000, 1);
        let frames = r.push(&vec![0.5; 640]);
        let first = i16::from_le_bytes([frames[1][0], frames[1][1]]);
        assert!((first - 16_383).abs() < 3, "{first}");
        let mut c = Resampler::new(16_000, 1);
        let loud = c.push(&vec![3.0; 640]);
        assert_eq!(i16::from_le_bytes([loud[1][0], loud[1][1]]), i16::MAX);
    }

    #[test]
    fn tag_prefixes_channel() {
        assert_eq!(tag(1, &[9, 8]), vec![1, 9, 8]);
    }
}
