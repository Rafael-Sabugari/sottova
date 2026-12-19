"""STT local com Whisper (faster-whisper), alternativa sem internet.

Não é streaming de verdade: junta o áudio, corta nas pausas (VAD por energia) e
transcreve cada trecho. Latência maior que a do Deepgram. Instale com
`uv pip install faster-whisper`.
"""

from __future__ import annotations

import asyncio
import contextlib
from array import array
from collections.abc import AsyncIterator

from .base import ProviderError, STTEvent

SAMPLE_RATE = 16000
FRAME = 320  # 20 ms
SILENCE_RMS = 300
END_SILENCE_FRAMES = 35  # ~0,7 s
MAX_CHUNK_S = 12


def rms(frame: bytes) -> float:
    samples = array("h", frame)
    if not samples:
        return 0.0
    return float((sum(s * s for s in samples) / len(samples)) ** 0.5)


class WhisperStream:
    def __init__(self, model: object, language: str) -> None:
        self.model = model
        self.language = None if language in ("auto", "multi") else language
        self.queue: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self.buf = bytearray()
        self.voiced = False
        self.silent_frames = 0
        self.offset_ms = 0
        self.pending = bytearray()

    async def send(self, pcm16_mono_16k: bytes) -> None:
        self.pending.extend(pcm16_mono_16k)
        while len(self.pending) >= FRAME * 2:
            frame = bytes(self.pending[: FRAME * 2])
            del self.pending[: FRAME * 2]
            loud = rms(frame) > SILENCE_RMS
            if loud and not self.voiced:
                self.voiced = True
                await self.queue.put(STTEvent("speech_started"))
            if self.voiced:
                self.buf.extend(frame)
                self.silent_frames = 0 if loud else self.silent_frames + 1
                too_long = len(self.buf) >= MAX_CHUNK_S * SAMPLE_RATE * 2
                if self.silent_frames >= END_SILENCE_FRAMES or too_long:
                    await self._transcribe()
            else:
                self.offset_ms += 20

    async def _transcribe(self) -> None:
        audio = bytes(self.buf)
        self.buf.clear()
        self.voiced = False
        self.silent_frames = 0
        start = self.offset_ms
        self.offset_ms += len(audio) // 32
        text = await asyncio.to_thread(self._run, audio)
        if text:
            await self.queue.put(STTEvent("final", text, start, self.offset_ms))
            await self.queue.put(STTEvent("utterance_end"))

    def _run(self, audio: bytes) -> str:
        import numpy as np

        samples = np.frombuffer(audio, dtype=np.int16).astype(np.float32) / 32768.0
        segments, _ = self.model.transcribe(samples, language=self.language, vad_filter=True)  # type: ignore[attr-defined]
        return " ".join(s.text.strip() for s in segments).strip()

    async def close(self) -> None:
        if self.buf:
            with contextlib.suppress(Exception):
                await self._transcribe()
        await self.queue.put(None)

    async def events(self) -> AsyncIterator[STTEvent]:
        while True:
            e = await self.queue.get()
            if e is None:
                return
            yield e


class WhisperLocalSTT:
    name = "whisper-local"

    def __init__(self, model_size: str = "small") -> None:
        self.model_size = model_size
        self._model: object | None = None

    async def open(self, language: str) -> WhisperStream:
        if self._model is None:
            try:
                from faster_whisper import WhisperModel
            except ImportError as exc:
                raise ProviderError("faster-whisper não instalado", retryable=False) from exc
            self._model = await asyncio.to_thread(WhisperModel, self.model_size, compute_type="int8")
        return WhisperStream(self._model, language)
