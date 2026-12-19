"""Interfaces dos provedores de IA. Trocar de modelo/serviço não mexe no resto."""

from __future__ import annotations

from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol


class ProviderError(Exception):
    """Falha de provedor que pode ser tentada de novo ou cair no fallback."""

    def __init__(self, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]


@dataclass(frozen=True)
class LLMRequest:
    system: str
    messages: list[dict[str, Any]]
    max_tokens: int = 1500
    temperature: float | None = None
    tool: ToolSpec | None = None
    effort: Literal["low", "medium", "high"] | None = "low"
    model: str | None = None  # None = modelo padrão do provedor


@dataclass(frozen=True)
class LLMEvent:
    kind: Literal["text", "tool_json", "done"]
    data: str = ""


@dataclass
class LLMResult:
    text: str = ""
    tool_input: dict[str, Any] | None = None
    model: str = ""
    usage: dict[str, int] = field(default_factory=dict)


class LLMProvider(Protocol):
    name: str

    def stream(self, req: LLMRequest) -> AsyncIterator[LLMEvent]: ...

    async def complete(self, req: LLMRequest) -> LLMResult: ...


# ---- transcrição ------------------------------------------------------------------------
@dataclass(frozen=True)
class STTEvent:
    kind: Literal["interim", "final", "utterance_end", "speech_started", "error"]
    text: str = ""
    start_ms: int = 0
    end_ms: int = 0
    language: str | None = None


class STTStream(Protocol):
    async def send(self, pcm16_mono_16k: bytes) -> None: ...

    async def close(self) -> None: ...

    def events(self) -> AsyncIterator[STTEvent]: ...


class STTProvider(Protocol):
    name: str

    async def open(self, language: str) -> STTStream: ...


class Translator(Protocol):
    async def translate(self, text: str, target_language: str) -> str: ...
