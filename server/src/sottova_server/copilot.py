"""Geração da resposta ao vivo.

Os prompts originais pedem a saída em seções com marcadores em inglês:
ANSWER / KEY POINTS / NEEDS YOUR INPUT. O texto de ANSWER é mostrado enquanto
chega; as seções viram os campos `resposta`, `pontos_chave` e `falta_info`.
Se o modelo não usar os marcadores, o texto inteiro vira a resposta.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Literal

from .prompts.builder import OFF_TOPIC_MARKER, PromptInput, answer_budget, build_system, build_user
from .providers.base import LLMProvider, LLMRequest

_PLACEHOLDER = re.compile(r"\[([^\[\]]{2,60})\]")
_PREAMBLE = re.compile(
    r"^\s*(?:(?:ótima|otima|boa|excelente|great|good)\s+(?:pergunta|question)|claro|com certeza|"
    r"certamente|sure|absolutely|of course)[!,.:\s—-]+",
    re.I,
)
_ANSWER_START = re.compile(r"^\s*ANSWER\s*:?\s*\n")
_SECTION_END = re.compile(r"\n[ \t]*(?:KEY POINTS|NEEDS YOUR INPUT)[ \t]*:?[ \t]*(?:\n|$)")
_HOLD = len("\nNEEDS YOUR INPUT") + 2


def strip_preamble(text: str) -> str:
    return _PREAMBLE.sub("", text.lstrip(), count=1)


def clean_answer_text(text: str) -> str:
    return strip_preamble(text).strip()


class SectionStream:
    """Devolve, a cada pedaço, só o texto novo da seção ANSWER."""

    def __init__(self) -> None:
        self.buf = ""
        self.start: int | None = None
        self.emitted = 0
        self.done = False

    def _locate_start(self) -> bool:
        head = self.buf.lstrip()
        if not head:
            return False
        if OFF_TOPIC_MARKER.startswith(head[: len(OFF_TOPIC_MARKER)]) and head.startswith("["):
            return False  # pode ser "[OFF_TOPIC]": espera
        m = _ANSWER_START.match(self.buf)
        if m:
            self.start = m.end()
            return True
        if "ANSWER".startswith(head[:6].rstrip(":\n ")) and "\n" not in head:
            return False  # ainda chegando "ANSW…"
        self.start = len(self.buf) - len(head)  # sem marcador: tudo é resposta
        return True

    def feed(self, chunk: str) -> str:
        self.buf += chunk
        if self.done or (self.start is None and not self._locate_start()):
            return ""
        assert self.start is not None
        body = self.buf[self.start :]
        m = _SECTION_END.search(body)
        if m:
            limit, self.done = m.start(), True
        else:
            limit = max(self.emitted, len(body) - _HOLD)
        new = body[self.emitted : limit]
        self.emitted = limit
        return new

    def flush(self) -> str:
        if self.done or self.start is None:
            if self.start is None and self.buf.strip() and not self.buf.strip().startswith(OFF_TOPIC_MARKER):
                self.start = len(self.buf) - len(self.buf.lstrip())
            else:
                return ""
        body = self.buf[self.start :]
        m = _SECTION_END.search(body)
        limit = m.start() if m else len(body)
        new = body[self.emitted : limit]
        self.emitted = limit
        self.done = True
        return new


@dataclass
class Answer:
    resposta: str
    pontos_chave: list[str] = field(default_factory=list)
    falta_info: list[str] = field(default_factory=list)
    base: Literal["do_perfil", "precisa_confirmar"] = "do_perfil"
    origem: Literal["secoes", "texto_livre"] = "secoes"
    fora_do_assunto: bool = False


_NEXT_MARKER = r"(?=\n[ \t]*(?:ANSWER|KEY POINTS|NEEDS YOUR INPUT)[ \t]*:?[ \t]*(?:\n|$)|\Z)"


def _section(text: str, name: str) -> str | None:
    m = re.search(rf"(?:^|\n)[ \t]*{name}[ \t]*:?[ \t]*\n(.*?){_NEXT_MARKER}", text, re.S)
    return m.group(1).strip() if m else None


def _bullets(block: str | None) -> list[str]:
    if not block:
        return []
    return [re.sub(r"^\s*[-•*]\s*", "", line).strip() for line in block.splitlines() if line.strip()]


def parse_sections(text: str) -> Answer:
    if text.strip().startswith(OFF_TOPIC_MARKER):
        return Answer("", fora_do_assunto=True)
    answer = _section(text, "ANSWER")
    origem: Literal["secoes", "texto_livre"] = "secoes"
    if answer is None:
        origem = "texto_livre"
        cut = _SECTION_END.search("\n" + text)
        answer = text[: max(0, cut.start() - 1)] if cut else text
    resposta = clean_answer_text(answer)
    pontos = _bullets(_section(text, "KEY POINTS"))[:4]
    falta = _bullets(_section(text, "NEEDS YOUR INPUT"))
    for ph in _PLACEHOLDER.findall(resposta):
        if not any(ph in f for f in falta):
            falta.append(ph)
    return Answer(resposta, pontos, falta, "precisa_confirmar" if falta else "do_perfil", origem)


@dataclass
class StreamEvent:
    kind: Literal["delta", "reset", "final"]
    text: str = ""
    answer: Answer | None = None


async def stream_answer(llm: LLMProvider, inp: PromptInput, style: str) -> AsyncIterator[StreamEvent]:
    req = LLMRequest(
        system=build_system(inp, style),
        messages=[{"role": "user", "content": build_user(inp)}],
        max_tokens=answer_budget(inp.question, inp.mode),
        effort="low",
    )
    reader = SectionStream()
    full = ""
    buffering = True  # segura o comecinho para tirar "Ótima pergunta" antes de mostrar
    lead = ""
    async for event in llm.stream(req):
        if event.kind != "text":
            continue
        full += event.data
        new = reader.feed(event.data)
        if not new:
            continue
        if buffering:
            lead += new
            if len(lead) < 40 and not reader.done:
                continue
            buffering, new = False, strip_preamble(lead)
        yield StreamEvent("delta", new)
    tail = reader.flush()
    if buffering:
        tail = strip_preamble(lead + tail)
    if tail.strip() or (tail and not buffering):
        yield StreamEvent("delta", tail.rstrip())
    yield StreamEvent("final", answer=parse_sections(full))
