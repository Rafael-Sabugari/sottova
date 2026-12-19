"""Limpeza da transcrição.

Descarta trechos que são claramente lixo de reconhecimento:
- repetições em laço ("o o o o", "tipo assim tipo assim tipo assim");
- fragmentos colados por pontuação ("a. de. que. ok. é.");
- mistura de alfabetos (latim com cirílico/CJK/árabe) num trecho curto;
- sopa de palavras de várias línguas sem nenhuma dominante.

Nunca descarta termos técnicos ditos em voz alta, como `Account.Name` ou
`Trigger.new`: pontos dentro de uma palavra não contam como pontuação.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from .text import normalize, words

_STOPWORDS = {
    "pt": {
        "o",
        "a",
        "os",
        "as",
        "de",
        "do",
        "da",
        "que",
        "não",
        "nao",
        "é",
        "um",
        "uma",
        "para",
        "com",
        "por",
        "isso",
        "eu",
        "você",
        "voce",
        "ele",
        "ela",
        "mas",
        "como",
        "no",
        "na",
        "em",
        "se",
        "já",
    },
    "en": {
        "the",
        "and",
        "is",
        "are",
        "you",
        "i",
        "it",
        "of",
        "to",
        "in",
        "that",
        "this",
        "with",
        "for",
        "was",
        "what",
        "how",
        "we",
        "they",
        "be",
        "have",
        "do",
        "not",
        "on",
    },
    "es": {
        "el",
        "los",
        "las",
        "del",
        "es",
        "y",
        "pero",
        "muy",
        "está",
        "esto",
        "usted",
        "yo",
        "porque",
        "también",
        "cuando",
        "donde",
        "hay",
        "eso",
    },
    "de": {
        "der",
        "die",
        "das",
        "und",
        "ist",
        "nicht",
        "ich",
        "sie",
        "mit",
        "auf",
        "für",
        "ein",
        "eine",
        "auch",
        "wir",
        "aber",
    },
    "fr": {
        "le",
        "la",
        "les",
        "et",
        "est",
        "je",
        "vous",
        "pas",
        "une",
        "des",
        "avec",
        "pour",
        "dans",
        "qui",
        "mais",
        "nous",
    },
}

_FRAGMENT = re.compile(r"(?:^|\s)([\wÀ-ÿ]{1,3})[.,;!?]+(?=\s|$)")


@dataclass(frozen=True)
class CleanResult:
    text: str
    dropped: bool
    reason: str | None = None


def _script_of(ch: str) -> str | None:
    if not ch.isalpha():
        return None
    name = unicodedata.name(ch, "")
    for script in (
        "LATIN",
        "CYRILLIC",
        "CJK",
        "HIRAGANA",
        "KATAKANA",
        "HANGUL",
        "ARABIC",
        "HEBREW",
        "GREEK",
        "DEVANAGARI",
        "THAI",
    ):
        if name.startswith(script):
            return script
    return "OTHER"


def collapse_repetitions(text: str) -> str:
    """Junta palavras e frases curtas repetidas em sequência ("o o o o" → "o")."""

    def key(chunk: list[str]) -> list[str]:
        return [t.lower().strip(".,!?") for t in chunk]

    tokens = text.split(" ")
    # n-gramas de 4 até 1 palavra: 3+ repetições seguidas viram uma só.
    # Duas repetições ("muito muito") são fala normal e ficam.
    for n in range(4, 0, -1):
        out: list[str] = []
        i = 0
        while i < len(tokens):
            gram = tokens[i : i + n]
            if len(gram) < n:
                out.extend(gram)
                break
            reps = 1
            while key(tokens[i + reps * n : i + (reps + 1) * n]) == key(gram):
                reps += 1
            if reps >= 3:
                out.extend(gram)
                i += reps * n
            else:
                out.append(tokens[i])
                i += 1
        tokens = out
    return " ".join(tokens)


def _mixed_scripts(text: str) -> bool:
    scripts = [s for s in (_script_of(c) for c in text) if s]
    if not scripts:
        return False
    counts: dict[str, int] = {}
    for s in scripts:
        counts[s] = counts.get(s, 0) + 1
    if len(counts) < 2:
        return False
    dominant = max(counts.values()) / len(scripts)
    return dominant < 0.9


def _language_soup(text: str) -> bool:
    toks = [w.lower() for w in words(text)]
    if len(toks) < 5:
        return False
    hits = {lang: sum(1 for t in toks if t in sw) for lang, sw in _STOPWORDS.items()}
    present = [lang for lang, n in hits.items() if n > 0]
    total = sum(hits.values())
    if len(present) < 3 or total < 3:
        return False
    return max(hits.values()) / total < 0.6


def _glued_fragments(text: str) -> bool:
    toks = text.split()
    if len(toks) < 4:
        return False
    fragments = len(_FRAGMENT.findall(" " + text))
    return fragments / len(toks) >= 0.6


def _repetition_ratio(text: str) -> float:
    toks = [t.lower().strip(".,!?") for t in text.split()]
    if len(toks) < 6:
        return 0.0
    return 1 - len(set(toks)) / len(toks)


def clean_segment(raw: str) -> CleanResult:
    text = normalize(raw)
    if not text:
        return CleanResult("", True, "vazio")
    if _mixed_scripts(text):
        return CleanResult(text, True, "alfabetos_misturados")
    if _glued_fragments(text):
        return CleanResult(text, True, "fragmentos_colados")
    if _language_soup(text):
        return CleanResult(text, True, "linguas_misturadas")
    if _repetition_ratio(text) > 0.75:
        return CleanResult(text, True, "repeticao")
    collapsed = collapse_repetitions(text)
    return CleanResult(collapsed, False)
