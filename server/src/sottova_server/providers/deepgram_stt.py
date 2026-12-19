"""STTProvider para Deepgram (streaming via WebSocket).

Parâmetros: nova-3, interim_results, endpointing curto (300 ms),
utterance_end_ms (1000 ms; exige interim_results), smart_format, vad_events,
e language=multi para detectar pt/en automaticamente.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlencode

import websockets

from .base import ProviderError, STTEvent

DEEPGRAM_URL = "wss://api.deepgram.com/v1/listen"


def build_query(model: str, language: str) -> str:
    params: list[tuple[str, str]] = [
        ("model", model),
        ("encoding", "linear16"),
        ("sample_rate", "16000"),
        ("channels", "1"),
        ("interim_results", "true"),
        ("endpointing", "300"),
        ("utterance_end_ms", "1000"),
        ("vad_events", "true"),
        ("smart_format", "true"),
        ("punctuate", "true"),
    ]
    if language in ("auto", "multi", ""):
        params.append(("language", "multi"))
    else:
        params.append(("language", language))
    return urlencode(params)


def parse_message(raw: str | bytes) -> STTEvent | None:
    data: dict[str, Any] = json.loads(raw)
    kind = data.get("type")
    if kind == "Results":
        alts = data.get("channel", {}).get("alternatives", [])
        text = (alts[0].get("transcript") if alts else "") or ""
        start = float(data.get("start", 0.0))
        dur = float(data.get("duration", 0.0))
        langs = alts[0].get("languages") if alts else None
        lang = langs[0] if isinstance(langs, list) and langs else None
        if not text.strip():
            return None
        return STTEvent(
            "final" if data.get("is_final") else "interim",
            text,
            int(start * 1000),
            int((start + dur) * 1000),
            lang,
        )
    if kind == "UtteranceEnd":
        return STTEvent("utterance_end")
    if kind == "SpeechStarted":
        return STTEvent("speech_started")
    return None


class DeepgramStream:
    def __init__(self, ws: Any) -> None:
        self.ws = ws
        self._queue: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self._reader = asyncio.create_task(self._read())
        self._keepalive = asyncio.create_task(self._ping())
        self._last_send = asyncio.get_running_loop().time()

    async def _read(self) -> None:
        try:
            async for raw in self.ws:
                event = parse_message(raw)
                if event:
                    await self._queue.put(event)
        except websockets.ConnectionClosed:
            pass
        except Exception as exc:  # noqa: BLE001 - qualquer falha vira evento de erro
            await self._queue.put(STTEvent("error", type(exc).__name__))
        finally:
            await self._queue.put(None)

    async def _ping(self) -> None:
        # Deepgram fecha a conexão após ~10 s sem dados; KeepAlive durante silêncio/pausa.
        loop = asyncio.get_running_loop()
        while True:
            await asyncio.sleep(4)
            if loop.time() - self._last_send > 4:
                with contextlib.suppress(Exception):
                    await self.ws.send(json.dumps({"type": "KeepAlive"}))

    async def send(self, pcm16_mono_16k: bytes) -> None:
        self._last_send = asyncio.get_running_loop().time()
        await self.ws.send(pcm16_mono_16k)

    async def close(self) -> None:
        self._keepalive.cancel()
        with contextlib.suppress(Exception):
            await self.ws.send(json.dumps({"type": "CloseStream"}))
        with contextlib.suppress(Exception):
            await asyncio.wait_for(self._reader, 3)
        with contextlib.suppress(Exception):
            await self.ws.close()

    async def events(self) -> AsyncIterator[STTEvent]:
        while True:
            event = await self._queue.get()
            if event is None:
                return
            yield event


class DeepgramSTT:
    def __init__(self, api_key: str, model: str = "nova-3") -> None:
        self.api_key = api_key
        self.model = model
        self.name = f"deepgram:{model}"

    async def open(self, language: str) -> DeepgramStream:
        url = f"{DEEPGRAM_URL}?{build_query(self.model, language)}"
        try:
            ws = await websockets.connect(
                url, additional_headers={"Authorization": f"Token {self.api_key}"}, max_size=2**22
            )
        except Exception as exc:
            from ..diagnostics import describe_error

            raise ProviderError(f"deepgram: não conectou: {describe_error(exc)}") from exc
        return DeepgramStream(ws)
