"""LLMProvider para a API da Anthropic (Claude)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import anthropic

from .base import LLMEvent, LLMRequest, LLMResult, ProviderError


class AnthropicLLM:
    def __init__(self, api_key: str, default_model: str) -> None:
        # max_retries=0: quem decide retentativa é o ResilientLLM.
        self.client = anthropic.AsyncAnthropic(api_key=api_key, max_retries=0)
        self.default_model = default_model
        self.name = f"anthropic:{default_model}"

    def _kwargs(self, req: LLMRequest) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "model": req.model or self.default_model,
            "max_tokens": req.max_tokens,
            "system": req.system,
            "messages": req.messages,
        }
        if req.temperature is not None:
            kwargs["temperature"] = req.temperature
        if req.effort:
            kwargs["output_config"] = {"effort": req.effort}
        if req.tool is not None:
            kwargs["tools"] = [
                {
                    "name": req.tool.name,
                    "description": req.tool.description,
                    "input_schema": req.tool.input_schema,
                }
            ]
            # "auto" e não forçado: os modelos atuais têm raciocínio adaptativo e
            # o app aproveita texto livre se o modelo não chamar a ferramenta.
            kwargs["tool_choice"] = {"type": "auto"}
        return kwargs

    @staticmethod
    def _wrap(exc: Exception) -> ProviderError:
        retryable = isinstance(
            exc,
            anthropic.APIConnectionError
            | anthropic.APITimeoutError
            | anthropic.RateLimitError
            | anthropic.InternalServerError,
        )
        status = getattr(exc, "status_code", None)
        if status in (529, 503, 502, 500, 429):
            retryable = True
        return ProviderError(f"anthropic: {type(exc).__name__} {status or ''}".strip(), retryable)

    async def stream(self, req: LLMRequest) -> AsyncIterator[LLMEvent]:
        try:
            async with self.client.messages.stream(**self._kwargs(req)) as s:
                async for event in s:
                    if event.type == "content_block_delta":
                        delta = event.delta
                        if delta.type == "text_delta":
                            yield LLMEvent("text", delta.text)
                        elif delta.type == "input_json_delta":
                            yield LLMEvent("tool_json", delta.partial_json)
            yield LLMEvent("done")
        except anthropic.APIError as exc:
            raise self._wrap(exc) from exc

    async def complete(self, req: LLMRequest) -> LLMResult:
        try:
            msg = await self.client.messages.create(**self._kwargs(req))
        except anthropic.APIError as exc:
            raise self._wrap(exc) from exc
        result = LLMResult(model=msg.model)
        for block in msg.content:
            if block.type == "text":
                result.text += block.text
            elif block.type == "tool_use":
                result.tool_input = dict(block.input) if isinstance(block.input, dict) else None
        result.usage = {"input": msg.usage.input_tokens, "output": msg.usage.output_tokens}
        return result
