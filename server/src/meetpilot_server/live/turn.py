"""Fim de turno e junção de perguntas compostas.

O reconhecedor fecha um trecho depois de ~300 ms de silêncio, então
"Fala de você. E por que quer sair?" chega em dois pedaços. Este buffer
segura as partes até o turno de quem perguntou acabar e emite UM cartão.

Tempos e regras do módulo original `question-turn`. O turno acaba quando:
- a última parte termina com "?" e passa uma pausa curta (QUESTION_END_WINDOW, 0,6 s);
- senão, depois de CONTINUATION_WINDOW (~1,5 s) sem fala nova;
- chega um trecho final que não pergunta nem continua a pergunta;
- ou passa MAX_TURN desde a primeira parte (teto de latência).
Fala parcial (interim) que começa dentro da janela mantém o turno aberto.

O relógio é injetado (`now` em segundos) para os testes serem determinísticos.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..prompts.originais import pattern
from .questions import MAX_QUESTION_CHARS, is_directed
from .small_talk import is_small_talk
from .text import contains_text, normalize, word_count

CONTINUATION_WINDOW = 1.5
QUESTION_END_WINDOW = 0.6
MAX_TURN = 6.0
CUT_OFF_WINDOW = 5.0
CUT_OFF_MAX = 15.0
MAX_FRAGMENT_WORDS = 12

_TERMINAL = re.compile(r"[.?!…][\"'”’)\]]*\s*$")
_QUESTION_END = re.compile(r"[?？][\"'”’)\]]*\s*$")
_CUT_OFF = re.compile(r"\s*(?:…|\.\s*\.\s*\.)[\"'”’)\]]*\s*$")


@dataclass
class Part:
    segment_id: int
    text: str
    confidence: str
    extended: bool = False


@dataclass
class CompletedTurn:
    question: str
    segment_ids: list[int]
    needs_confirmation: bool
    waited: float


@dataclass
class _Turn:
    parts: list[Part] = field(default_factory=list)
    started_at: float = 0.0
    last_final_at: float = 0.0
    continuing: bool = False


def merge_parts(texts: list[str]) -> str:
    merged = " ".join(normalize(t) for t in texts if t.strip())
    if len(merged) <= MAX_QUESTION_CHARS:
        return merged
    return merged[: MAX_QUESTION_CHARS - 3] + "..."


class TurnBuffer:
    def __init__(self) -> None:
        self._turn: _Turn | None = None

    @property
    def pending(self) -> bool:
        return self._turn is not None

    def _cut_off(self) -> bool:
        return bool(self._turn and self._turn.parts and _CUT_OFF.search(self._turn.parts[-1].text))

    def _window(self) -> float:
        assert self._turn is not None
        if self._cut_off():
            return CUT_OFF_WINDOW
        last = self._turn.parts[-1].text if self._turn.parts else ""
        if _QUESTION_END.search(last):
            return QUESTION_END_WINDOW
        return CONTINUATION_WINDOW

    def _max(self) -> float:
        return CUT_OFF_MAX if self._cut_off() else MAX_TURN

    def deadline(self) -> float | None:
        """Momento em que o turno fecha sozinho (para o laço do servidor agendar)."""
        if not self._turn:
            return None
        hard = self._turn.started_at + self._max()
        if self._turn.continuing:
            return hard
        return min(self._turn.last_final_at + self._window(), hard)

    def add_question(self, segment_id: int, text: str, confidence: str, now: float) -> None:
        if self._turn is None:
            self._turn = _Turn(started_at=now, last_final_at=now)
        if not any(p.segment_id == segment_id for p in self._turn.parts):
            self._turn.parts.append(Part(segment_id, normalize(text), confidence))
        self._turn.last_final_at = now
        self._turn.continuing = False

    def add_other(self, segment_id: int, text: str, now: float) -> CompletedTurn | None:
        """Trecho final sem pergunta: continua o turno ou fecha o que está pendente."""
        turn = self._turn
        if turn is None:
            return None
        fragment = normalize(text)
        last = turn.parts[-1]
        kind = _classify(last, fragment)
        if kind == "outro":
            return self.flush(now)
        if kind == "continuacao":
            turn.parts.append(Part(segment_id, fragment, last.confidence))
        else:  # cauda: completa a frase cortada
            last.text = f"{_CUT_OFF.sub('', last.text)} {fragment}"
            last.extended = True
        turn.last_final_at = now
        turn.continuing = False
        return None

    def speech_activity(self, now: float) -> None:
        """Fala parcial (interim): segura o turno se começou dentro da janela."""
        turn = self._turn
        if turn is None or turn.continuing:
            return
        if now - turn.last_final_at <= self._window():
            turn.continuing = True

    def tick(self, now: float) -> CompletedTurn | None:
        deadline = self.deadline()
        if deadline is not None and now >= deadline:
            return self.flush(now)
        return None

    def flush(self, now: float) -> CompletedTurn | None:
        turn, self._turn = self._turn, None
        if not turn or not turn.parts:
            return None
        return CompletedTurn(
            question=merge_parts([p.text for p in turn.parts]),
            segment_ids=[p.segment_id for p in turn.parts],
            needs_confirmation=all(p.confidence != "alta" for p in turn.parts),
            waited=now - turn.started_at,
        )


def _classify(last: Part, fragment: str) -> str:
    """continuacao: parte nova da pergunta. cauda: termina a frase cortada. outro: outra pessoa falando."""
    if not fragment or is_small_talk(fragment):
        return "outro"
    if _CUT_OFF.search(last.text):
        return "cauda"
    n = word_count(fragment)
    asks = fragment.endswith("?") or is_directed(fragment) or not pattern("answer_cue").search(fragment)
    if pattern("continuation_lead").search(fragment) and asks and n <= MAX_FRAGMENT_WORDS + 3:
        return "continuacao"
    if last.extended or _TERMINAL.search(last.text) or n > MAX_FRAGMENT_WORDS:
        return "outro"
    return "cauda"


def overlaps(a: str, b: str) -> bool:
    return contains_text(a, b) or contains_text(b, a)
