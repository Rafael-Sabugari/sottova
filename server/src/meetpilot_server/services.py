"""Monta os serviços (banco, memória, provedores) a partir da configuração."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path

from .brain.memory import Embedder, MemoryStore, try_load_embedder
from .config import Settings
from .db import Database
from .fast_tasks import LLMTranslator
from .prompts.builder import load_style
from .providers.base import LLMProvider, ProviderError, STTProvider, Translator
from .providers.fake import ManualSTT
from .providers.resilient import ResilientLLM

log = logging.getLogger("meetpilot")


class MissingKeyLLM:
    """Usado quando não há chave: falha com mensagem clara em vez de quebrar o servidor."""

    name = "sem-chave"

    async def complete(self, req):  # type: ignore[no-untyped-def]
        raise ProviderError("Chave ANTHROPIC_API_KEY não configurada em chaves.env", retryable=False)

    async def stream(self, req):  # type: ignore[no-untyped-def]
        raise ProviderError("Chave ANTHROPIC_API_KEY não configurada em chaves.env", retryable=False)
        yield  # pragma: no cover


@dataclass
class Services:
    settings: Settings
    db: Database
    memory: MemoryStore
    llm_answer: LLMProvider
    llm_fast: LLMProvider
    stt: STTProvider
    translator: Translator
    extra: dict[str, object] = field(default_factory=dict)

    @property
    def profile_path(self) -> Path:
        return self.settings.data_dir / "perfil.md"

    def read_profile(self) -> str:
        p = self.profile_path
        return p.read_text(encoding="utf-8") if p.is_file() else ""

    def write_profile(self, text: str) -> None:
        self.profile_path.parent.mkdir(parents=True, exist_ok=True)
        self.profile_path.write_text(text, encoding="utf-8")

    def style(self) -> str:
        return load_style(self.settings.style_path)


def build_services(settings: Settings, embedder: Embedder | None | bool = True) -> Services:
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    db = Database(settings.db_path)
    emb = try_load_embedder() if embedder is True else (embedder or None)
    memory = MemoryStore(db, emb)

    answer: LLMProvider
    fast: LLMProvider
    if settings.anthropic_api_key:
        from .providers.anthropic_llm import AnthropicLLM

        strong = AnthropicLLM(settings.anthropic_api_key, settings.model_answer)
        cheap = AnthropicLLM(settings.anthropic_api_key, settings.model_fast)
        answer = ResilientLLM(strong, cheap, fallback_model=settings.model_answer_fallback, timeout_s=45)
        fast = ResilientLLM(cheap, None, attempts=2, timeout_s=20)
    else:
        log.warning("ANTHROPIC_API_KEY ausente: respostas ficam indisponíveis")
        answer = fast = MissingKeyLLM()

    stt: STTProvider
    if settings.stt_provider == "deepgram" and settings.deepgram_api_key:
        from .providers.deepgram_stt import DeepgramSTT

        stt = DeepgramSTT(settings.deepgram_api_key, settings.deepgram_model)
    elif settings.stt_provider == "whisper":
        from .providers.whisper_stt import WhisperLocalSTT

        stt = WhisperLocalSTT()
    else:
        log.warning("Sem STT configurado: só transcrição injetada (modo demonstração)")
        stt = ManualSTT()

    return Services(settings, db, memory, answer, fast, stt, LLMTranslator(fast))
