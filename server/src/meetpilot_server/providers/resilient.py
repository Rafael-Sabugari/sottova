"""Retentativas, timeout e fallback em volta de qualquer LLMProvider."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from dataclasses import replace

from .base import LLMEvent, LLMProvider, LLMRequest, LLMResult, ProviderError

log = logging.getLogger("meetpilot.providers")


class ResilientLLM:
    """Tenta o modelo principal com retentativas; se falhar, usa o fallback.

    No streaming, só tenta de novo se nenhum pedaço foi entregue ainda —
    nunca repete texto que o usuário já está lendo.
    """

    def __init__(
        self,
        primary: LLMProvider,
        fallback: LLMProvider | None = None,
        *,
        attempts: int = 2,
        timeout_s: float = 30.0,
        first_token_timeout_s: float = 8.0,
        backoff_s: float = 0.4,
        fallback_model: str | None = None,
    ) -> None:
        self.primary = primary
        self.fallback = fallback
        self.attempts = attempts
        self.timeout_s = timeout_s
        self.first_token_timeout_s = first_token_timeout_s
        self.backoff_s = backoff_s
        self.fallback_model = fallback_model
        self.name = f"resilient({primary.name})"

    def _chain(self, req: LLMRequest) -> list[tuple[LLMProvider, LLMRequest]]:
        chain: list[tuple[LLMProvider, LLMRequest]] = [(self.primary, req)] * self.attempts
        if self.fallback is not None:
            chain.append((self.fallback, replace(req, model=self.fallback_model or req.model)))
        return chain

    async def complete(self, req: LLMRequest) -> LLMResult:
        last: Exception | None = None
        skip_primary = False
        for i, (provider, r) in enumerate(self._chain(req)):
            if skip_primary and provider is self.primary:
                continue
            try:
                return await asyncio.wait_for(provider.complete(r), self.timeout_s)
            except (ProviderError, TimeoutError) as exc:
                last = exc
                if isinstance(exc, ProviderError) and not exc.retryable:
                    skip_primary = True  # erro de configuração: não adianta repetir
                log.warning("LLM falhou (tentativa %s): %s", i + 1, type(exc).__name__)
                if not skip_primary:
                    await asyncio.sleep(self.backoff_s * (i + 1))
        raise ProviderError(f"todos os provedores falharam: {last}", retryable=False)

    async def stream(self, req: LLMRequest) -> AsyncIterator[LLMEvent]:
        last: Exception | None = None
        skip_primary = False
        for i, (provider, r) in enumerate(self._chain(req)):
            if skip_primary and provider is self.primary:
                continue
            delivered = False
            try:
                iterator = provider.stream(r).__aiter__()
                loop = asyncio.get_running_loop()
                deadline = loop.time() + self.timeout_s
                first = True
                while True:
                    wait = self.first_token_timeout_s if first else max(0.1, deadline - loop.time())
                    event = await asyncio.wait_for(iterator.__anext__(), wait)
                    first = False
                    delivered = True
                    yield event
                    if event.kind == "done":
                        return
            except StopAsyncIteration:
                return
            except (ProviderError, TimeoutError) as exc:
                last = exc
                if delivered:
                    raise ProviderError(f"stream interrompido: {exc}") from exc
                if isinstance(exc, ProviderError) and not exc.retryable:
                    skip_primary = True
                log.warning("stream falhou antes do 1º token (tentativa %s): %s", i + 1, type(exc).__name__)
                if not skip_primary:
                    await asyncio.sleep(self.backoff_s * (i + 1))
        raise ProviderError(f"todos os provedores falharam: {last}", retryable=False)
