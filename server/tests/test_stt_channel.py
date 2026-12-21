"""O canal de transcrição reconecta sozinho e não deixa um envio travado segurar o áudio."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import pytest

from sottova_server.live import stt_channel
from sottova_server.live.stt_channel import SpeakerChannel
from sottova_server.providers.base import STTEvent


class Stream:
    def __init__(self, hang: bool = False) -> None:
        self.q: asyncio.Queue[STTEvent | None] = asyncio.Queue()
        self.sent = 0
        self.hang = hang
        self.closed = False

    async def send(self, pcm: bytes) -> None:
        if self.hang:
            await asyncio.sleep(3600)
        self.sent += 1

    async def close(self) -> None:
        self.closed = True
        await self.q.put(None)

    async def events(self) -> AsyncIterator[STTEvent]:
        while (e := await self.q.get()) is not None:
            yield e


class Provider:
    name = "fake"

    def __init__(self, streams: list[Stream]) -> None:
        self.pending = list(streams)
        self.opened: list[Stream] = []

    async def open(self, language: str) -> Stream:
        s = self.pending.pop(0)
        self.opened.append(s)
        return s


async def _channel(provider: Provider) -> tuple[SpeakerChannel, list[STTEvent], list[str]]:
    events: list[STTEvent] = []
    states: list[str] = []

    async def on_event(e: STTEvent) -> None:
        events.append(e)

    async def on_status(state: str, why: str) -> None:
        states.append(state)

    ch = SpeakerChannel("Eles", provider, "multi", on_event, on_status)  # type: ignore[arg-type]
    await ch.open()
    return ch, events, states


async def _until(cond, timeout: float = 2.0) -> None:  # type: ignore[no-untyped-def]
    for _ in range(int(timeout / 0.01)):
        if cond():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("condição não aconteceu")


async def test_reconnects_when_provider_drops() -> None:
    first, second = Stream(), Stream()
    ch, events, states = await _channel(Provider([first, second]))
    await first.q.put(STTEvent("final", "oi"))
    await first.q.put(None)  # o provedor fechou
    await _until(lambda: ch.stream is second)
    assert states == ["reconectando", "ok"]
    await second.q.put(STTEvent("final", "voltou"))
    await _until(lambda: len(events) == 2)
    ch.feed(b"\0\0")
    await _until(lambda: second.sent == 1)
    await ch.close()


async def test_hung_send_reconnects(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(stt_channel, "SEND_TIMEOUT_S", 0.05)
    stuck, fresh = Stream(hang=True), Stream()
    ch, _, states = await _channel(Provider([stuck, fresh]))
    ch.feed(b"\0\0")
    await _until(lambda: ch.stream is fresh)
    assert stuck.closed and states[:2] == ["reconectando", "ok"]
    ch.feed(b"\0\0")
    await _until(lambda: fresh.sent == 1)
    await ch.close()


async def test_full_queue_drops_oldest() -> None:
    ch = SpeakerChannel("Você", Provider([]), "multi", None, None)  # type: ignore[arg-type]
    for i in range(stt_channel.QUEUE_FRAMES + 3):
        ch.feed(bytes([i % 256]))
    assert ch.stats["dropped"] == 3
    assert ch.queue.get_nowait() == bytes([3])


async def test_close_does_not_reconnect() -> None:
    only = Stream()
    provider = Provider([only])
    ch, _, states = await _channel(provider)
    await ch.close()
    await asyncio.sleep(0.05)
    assert states == [] and len(provider.opened) == 1
