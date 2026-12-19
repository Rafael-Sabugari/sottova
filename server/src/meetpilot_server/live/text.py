"""Utilitários de texto compartilhados pelo pipeline ao vivo."""

from __future__ import annotations

import re

_WS = re.compile(r"\s+")
# "?" e "!" sempre fecham a frase; "." e "…" só quando a próxima começa com maiúscula,
# para não quebrar "Node.js", "2.0", "R$ 15.000", "Account.Name" ou "Sr. Silva".
_SPLIT = re.compile(r"(?<=[?!？])\s+|(?<=[.…])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÀÇ¿¡\"“'(])")
_ABBREV_END = re.compile(r"\b(?:sr|sra|srta|dr|dra|mr|mrs|ms|prof|st|jr|vs|etc|ex|aprox|n[oº])\.$", re.I)
_WORD = re.compile(r"[\wÀ-ÿ][\wÀ-ÿ'’.\-/#+]*")


def normalize(text: str) -> str:
    return _WS.sub(" ", text).strip()


def split_sentences(text: str) -> list[str]:
    clean = normalize(text)
    if not clean:
        return []
    out: list[str] = []
    for piece in _SPLIT.split(clean):
        if out and _ABBREV_END.search(out[-1]):
            out[-1] = f"{out[-1]} {piece}"
        else:
            out.append(piece)
    return [s.strip() for s in out if s.strip()]


def words(text: str) -> list[str]:
    return _WORD.findall(text)


def word_count(text: str) -> int:
    return len(words(text))


def fold(text: str) -> str:
    """Minúsculas, sem pontuação: para comparar textos."""
    return normalize(re.sub(r"[^\w]+", " ", text.lower()))


def contains_text(outer: str, inner: str) -> bool:
    a, b = fold(outer), fold(inner)
    return bool(a) and bool(b) and b in a
