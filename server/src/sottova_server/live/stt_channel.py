"""Um canal de transcrição por pessoa ("Eles" / "Você"), que não trava nem morre calado.

- O áudio entra numa fila curta (≈5 s). Se o envio atrasar, os quadros mais velhos
  são descartados: um canal lento nunca segura o outro nem a captura.
- O envio para o provedor tem prazo. Se travar, ou se a conexão cair, o canal
  reconecta sozinho (com espera crescente) e avisa a interface.
- A cada 30 s grava no log quantos quadros chegaram, quantos foram enviados ou
  descartados e quantas falas finais vieram, para diagnosticar sem adivinhar.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Any

from ..providers.base import ProviderError, STTEvent, STTProvider, STTStream

log = logging.getLogger("sottova.stt")

QUEUE_FRAMES = 250  # 250 × 20 ms = 5 s de folga
SEND_TIMEOUT_S = 5.0
STATS_EVERY_S = 30.0
BACKOFF_S = (1.0, 2.0, 4.0, 8.0, 10.0)

OnEvent = Callable[[STTEvent], Awaitable[None]]
OnStatus = Callable[[str, str], Awaitable[None]]  # (estado, detalhe)


class SpeakerChannel:
    def __init__(
        self,
        speaker: str,
        provider: STTProvider,
        language: str,
        on_event: OnEvent,
        on_status: OnStatus,
    ) -> None:
        self.speaker = speaker
        self.provider = provider
        self.language = language
        self.on_event = on_event
        self.on_status = on_status
        self.stream: STTStream | None = None
        self.queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=QUEUE_FRAMES)
        self.closing = False
        self._generation = 0
        self._tasks: list[asyncio.Task[Any]] = []
        self.stats = {"in": 0, "sent": 0, "dropped": 0, "finals": 0, "reconnects": 0}
        self.last_event_at = time.monotonic()

    # ---- ciclo de vida --------------------------------------------------------------------
    async def open(self) -> None:
        """Primeira conexão; o erro sobe para quem chamou (mostrado na hora ao usuário)."""
        self.stream = await self.provider.open(self.language)
        self._start_reader(self.stream)
        self._tasks.append(asyncio.ensure_future(self._sender()))
        self._tasks.append(asyncio.ensure_future(self._stats_loop()))

    async def close(self) -> None:
        self.closing = True
        if self.stream is not None:
            with contextlib.suppress(Exception):
                await self.stream.close()
        # deixa o leitor entregar as últimas falas antes de cancelar
        readers = [t for t in self._tasks if getattr(t, "_sottova_reader", False)]
        if readers:
            await asyncio.wait(readers, timeout=3)
        for t in self._tasks:
            t.cancel()

    # ---- entrada --------------------------------------------------------------------------
    def feed(self, pcm: bytes) -> None:
        self.stats["in"] += 1
        if self.queue.full():
            with contextlib.suppress(asyncio.QueueEmpty):
                self.queue.get_nowait()
            self.stats["dropped"] += 1
        self.queue.put_nowait(pcm)

    # ---- internos -------------------------------------------------------------------------
    def _start_reader(self, stream: STTStream) -> None:
        self._generation += 1
        task = asyncio.ensure_future(self._reader(stream, self._generation))
        task._sottova_reader = True  # type: ignore[attr-defined]
        self._tasks.append(task)

    async def _reader(self, stream: STTStream, generation: int) -> None:
        async for event in stream.events():
            self.last_event_at = time.monotonic()
            if event.kind == "final":
                self.stats["finals"] += 1
            if event.kind == "error":
                log.warning("%s: erro do provedor: %s", self.speaker, event.text)
                continue  # a conexão vai fechar em seguida e o canal reconecta
            try:
                await self.on_event(event)
            except Exception:  # noqa: BLE001 - um evento ruim não derruba o canal
                log.exception("erro tratando evento de transcrição")
        # o provedor fechou a conexão; se não fomos nós e ainda é a conexão atual, reconecta
        if not self.closing and generation == self._generation:
            log.warning("%s: a transcrição caiu; reconectando", self.speaker)
            await self._reconnect("a conexão com a transcrição caiu")

    async def _sender(self) -> None:
        while True:
            frame = await self.queue.get()
            stream = self.stream
            if stream is None:
                continue
            try:
                await asyncio.wait_for(stream.send(frame), SEND_TIMEOUT_S)
                self.stats["sent"] += 1
            except Exception as exc:  # noqa: BLE001 - travou ou caiu: troca a conexão
                if self.closing:
                    return
                log.warning("%s: envio falhou (%s); reconectando", self.speaker, type(exc).__name__)
                await self._reconnect("o envio de áudio travou")

    async def _reconnect(self, why: str) -> None:
        if self.closing:
            return
        old, self.stream = self.stream, None
        self._generation += 1  # o leitor antigo não dispara outra reconexão
        if old is not None:
            with contextlib.suppress(Exception):
                await asyncio.wait_for(old.close(), 3)
        await self.on_status("reconectando", why)
        for attempt in range(1000):
            if self.closing:
                return
            try:
                stream = await self.provider.open(self.language)
            except ProviderError as exc:
                log.warning("%s: reconexão falhou: %s", self.speaker, exc)
                await asyncio.sleep(BACKOFF_S[min(attempt, len(BACKOFF_S) - 1)])
                continue
            self.stats["reconnects"] += 1
            self.stream = stream
            self._start_reader(stream)
            await self.on_status("ok", "")
            log.info("%s: transcrição reconectada", self.speaker)
            return

    async def _stats_loop(self) -> None:
        while True:
            await asyncio.sleep(STATS_EVERY_S)
            s = self.stats
            log.info(
                "%s: quadros recebidos=%d enviados=%d descartados=%d falas=%d reconexões=%d fila=%d "
                "último evento há %.0fs",
                self.speaker,
                s["in"],
                s["sent"],
                s["dropped"],
                s["finals"],
                s["reconnects"],
                self.queue.qsize(),
                time.monotonic() - self.last_event_at,
            )
