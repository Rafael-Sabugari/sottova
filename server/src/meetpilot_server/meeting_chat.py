"""Chat sobre uma reunião, com citação de tempo [mm:ss], usando o prompt original."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from .prompts.builder import LANGUAGE_NAMES
from .prompts.originais import data
from .providers.base import LLMProvider, LLMRequest

MAX_TRANSCRIPT_CHARS = 120_000


def stamp(ms: int) -> str:
    total = max(0, ms // 1000)
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    return f"[{h:02d}:{m:02d}:{s:02d}]" if h else f"[{m:02d}:{s:02d}]"


def transcript_lines(segments: list[dict[str, Any]], limit: int = MAX_TRANSCRIPT_CHARS) -> str:
    lines = [f"{stamp(int(s['start_ms']))} {s['speaker']}: {s['text']}" for s in segments]
    text = "\n".join(lines)
    if len(text) <= limit:
        return text
    # mantém o começo e o fim; "…" marca as linhas omitidas (como o prompt original espera)
    head: list[str] = []
    tail: list[str] = []
    size = 0
    for line in reversed(lines):
        if size + len(line) > limit * 0.7:
            break
        tail.insert(0, line)
        size += len(line) + 1
    for line in lines:
        if size + len(line) > limit:
            break
        head.append(line)
        size += len(line) + 1
    return "\n".join([*head, "…", *tail])


def system_prompt(language: str) -> str:
    prompt: str = data()["meeting_chat"]["system_prompt"]
    return prompt.replace("{LANGUAGE}", LANGUAGE_NAMES.get(language, "the language of the transcript"))


def user_message(transcript: str, question: str, summary: str | None = None, documents: str | None = None) -> str:
    parts = []
    if summary:
        parts.append(f"MEETING SUMMARY:\n{summary}")
    if documents:
        parts.append(f"MEETING DOCUMENTS:\n{documents}")
    parts.append(f"MEETING TRANSCRIPT:\n{transcript}")
    parts.append(f"QUESTION:\n{question}")
    return "\n\n".join(parts)


def history(messages: list[dict[str, str]]) -> list[dict[str, str]]:
    mc = data()["meeting_chat"]
    keep, cap = int(mc["history_messages"]), int(mc["history_message_chars"])
    out = []
    for m in messages[-keep:]:
        if m.get("role") not in ("user", "assistant"):
            continue
        content = str(m.get("content", ""))
        out.append({"role": m["role"], "content": content[:cap] + "…" if len(content) > cap else content})
    # a API exige que a conversa comece pelo usuário
    while out and out[0]["role"] != "user":
        out.pop(0)
    while out and out[-1]["role"] != "assistant":  # a pergunta nova é o próximo turno do usuário
        out.pop()
    return out


async def ask(
    llm: LLMProvider,
    meeting: dict[str, Any],
    segments: list[dict[str, Any]],
    question: str,
    past: list[dict[str, str]],
) -> AsyncIterator[str]:
    messages = [
        *history(past),
        {
            "role": "user",
            "content": user_message(
                transcript_lines(segments) or "(no transcript yet)",
                question,
                meeting.get("summary"),
                meeting.get("documents"),
            ),
        },
    ]
    req = LLMRequest(system=system_prompt(meeting.get("language", "pt")), messages=messages, max_tokens=2000)
    async for ev in llm.stream(req):
        if ev.kind == "text":
            yield ev.data
