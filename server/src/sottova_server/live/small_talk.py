"""Conversa fiada e logística de chamada não viram pergunta.

Regex e lógica do módulo original `question-small-talk` (via originais.json):
a frase INTEIRA é comparada, depois de tirar um cumprimento com nome no começo
e um vocativo no fim, então "How are you handling retries?" continua pergunta.
"""

from __future__ import annotations

from ..prompts.originais import pattern
from .extensoes import EXTRA_SMALL_TALK


def is_small_talk(sentence: str) -> bool:
    normalized = " ".join(sentence.split())
    normalized = pattern("greeting_with_name").sub("", normalized, count=1)
    normalized = pattern("name_tail").sub("", normalized, count=1)
    return bool(pattern("small_talk").search(normalized) or EXTRA_SMALL_TALK.search(normalized))


def is_interjection(sentence: str) -> bool:
    return bool(pattern("interjection").search(sentence))
