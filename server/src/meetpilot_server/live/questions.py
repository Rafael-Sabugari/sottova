"""Extração local de perguntas (primeira passada por regex).

Porta do módulo original `question-local-extract`, com as mesmas regex
(originais.json), mais as extensões de `extensoes.py`. Como no original, o que a
regex local pega é emitido direto; o que ela não pega mas tem sinal de pergunta
vai para confirmação do modelo rápido (ver session.py).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

import regex

from ..prompts.originais import pattern, patterns
from .extensoes import EXTRA_DIRECTED
from .small_talk import is_interjection, is_small_talk

MAX_QUESTION_CHARS = 600
_SPLIT = regex.compile(r"(?<=[?!])\s+|(?<=[.…])\s+(?=[\p{Lu}¿¡\"“'(])")

Confidence = Literal["alta", "duvida"]


@dataclass(frozen=True)
class LocalQuestion:
    text: str
    confidence: Confidence


def ANSWER_CUE_search(text: str) -> bool:  # noqa: N802 - nome do original
    return bool(pattern("answer_cue").search(text))


def CONTINUATION_LEAD_match(text: str) -> bool:  # noqa: N802
    return bool(pattern("continuation_lead").search(text))


def split_sentences(text: str) -> list[str]:
    """ "?" e "!" sempre fecham a frase; "." e "…" só antes de maiúscula
    ("Node.js", "2.0", "R$ 15.000" e "Sr. Silva" ficam inteiros)."""
    normalized = " ".join(text.split())
    if not normalized:
        return []
    out: list[str] = []
    for piece in _SPLIT.split(normalized):
        if out and pattern("abbreviation_end").search(out[-1]):
            out[-1] = f"{out[-1]} {piece}"
        else:
            out.append(piece)
    return [s.strip() for s in out if s.strip()]


def _is_negative(text: str) -> bool:
    return is_small_talk(text) or any(p.search(text) for p in patterns("negative"))


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"\s+", re.sub(r"[?!.,;:]+", " ", text).strip()) if w]


def _enough_content(text: str) -> bool:
    return len(_words(regex.sub(r"-(?=(?:vous|tu)(?!\p{L}))", " ", text, flags=regex.I))) >= 3


def _domain_fragment(text: str) -> bool:
    return len(_words(text)) >= 2 and bool(pattern("domain_fragment").search(text))


def _short_question(text: str) -> bool:
    return "?" in text and (bool(pattern("short_question").search(text)) or _domain_fragment(text))


def _likely_directed(text: str) -> bool:
    if "?" not in text:
        return False
    if not _enough_content(text) and not _domain_fragment(text):
        return False
    return not _is_negative(text)


def _pattern_directed(sentence: str) -> bool:
    return any(p.search(sentence) for p in patterns("directed")) or any(p.search(sentence) for p in EXTRA_DIRECTED)


def is_directed(sentence: str) -> bool:
    if _is_negative(sentence):
        return False
    if not (_pattern_directed(sentence) or _likely_directed(sentence)):
        return False
    return _enough_content(sentence) or _short_question(sentence)


def extract_question(text: str) -> LocalQuestion | None:
    """Todas as frases dirigidas do segmento (pergunta composta no mesmo segmento).
    Um "Por quê?" logo depois de uma frase dirigida é parte de seguimento."""
    normalized = " ".join(text.split())
    if not normalized:
        return None
    picked: list[str] = []
    for sentence in split_sentences(normalized):
        follow_up = bool(picked) and sentence.endswith("?") and not _is_negative(sentence)
        if follow_up or is_directed(sentence):
            picked.append(sentence)
    if not picked:
        return None
    merged = " ".join(picked)
    if len(merged) > MAX_QUESTION_CHARS:
        merged = merged[: MAX_QUESTION_CHARS - 3] + "..."
    return LocalQuestion(merged, "alta")


def split_question_parts(quote: str) -> list[str]:
    """Partes de uma pergunta composta: frase dirigida, frase com "?" ou seguimento
    puxado por conjunção sem sinal de resposta ("And the size of the team.")."""
    return [
        s
        for s in split_sentences(quote)
        if not is_small_talk(s)
        and (s.endswith("?") or is_directed(s) or (CONTINUATION_LEAD_match(s) and not ANSWER_CUE_search(s)))
    ]


def strip_small_talk(quote: str) -> str:
    """Tira cumprimentos e aberturas, para o modelo nunca responder à abertura."""
    sentences = split_sentences(quote)
    kept = [s for s in sentences if not is_small_talk(s) and not is_interjection(s)]
    return quote if not kept or len(kept) == len(sentences) else " ".join(kept)


def is_small_talk_only(text: str) -> bool:
    sentences = split_sentences(text)
    if not sentences:
        return False
    return any(is_small_talk(s) for s in sentences) and all(is_small_talk(s) or is_interjection(s) for s in sentences)
