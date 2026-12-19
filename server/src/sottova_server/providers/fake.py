"""Provedores falsos para testes, demonstração e uso sem chave."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Callable
from typing import Any

from .base import LLMEvent, LLMRequest, LLMResult, ProviderError, STTEvent


class ScriptedLLM:
    """Devolve respostas definidas por uma função (req -> texto ou dict da ferramenta)."""

    def __init__(
        self,
        responder: Callable[[LLMRequest], str | dict[str, Any]],
        *,
        name: str = "fake",
        fail_times: int = 0,
        chunk: int = 12,
    ) -> None:
        self.responder = responder
        self.name = name
        self.fail_times = fail_times
        self.calls: list[LLMRequest] = []
        self.chunk = chunk

    def _maybe_fail(self) -> None:
        if self.fail_times > 0:
            self.fail_times -= 1
            raise ProviderError("falha simulada")

    async def complete(self, req: LLMRequest) -> LLMResult:
        self.calls.append(req)
        self._maybe_fail()
        out = self.responder(req)
        if isinstance(out, dict):
            return LLMResult(tool_input=out, model=self.name)
        return LLMResult(text=out, model=self.name)

    async def stream(self, req: LLMRequest) -> AsyncIterator[LLMEvent]:
        self.calls.append(req)
        self._maybe_fail()
        out = self.responder(req)
        kind = "tool_json" if isinstance(out, dict) else "text"
        payload = json.dumps(out, ensure_ascii=False) if isinstance(out, dict) else out
        for i in range(0, len(payload), self.chunk):
            await asyncio.sleep(0)
            yield LLMEvent(kind, payload[i : i + self.chunk])  # type: ignore[arg-type]
        yield LLMEvent("done")


class ManualSTTStream:
    """Transcrição injetada à mão (testes e modo demonstração sem áudio)."""

    def __init__(self) -> None:
        self.queue: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self.received_bytes = 0

    async def send(self, pcm16_mono_16k: bytes) -> None:
        self.received_bytes += len(pcm16_mono_16k)

    async def push(self, event: STTEvent) -> None:
        await self.queue.put(event)

    async def close(self) -> None:
        await self.queue.put(None)

    async def events(self) -> AsyncIterator[STTEvent]:
        while True:
            e = await self.queue.get()
            if e is None:
                return
            yield e


class ManualSTT:
    name = "manual"

    def __init__(self) -> None:
        self.streams: list[ManualSTTStream] = []

    async def open(self, language: str) -> ManualSTTStream:
        s = ManualSTTStream()
        self.streams.append(s)
        return s
