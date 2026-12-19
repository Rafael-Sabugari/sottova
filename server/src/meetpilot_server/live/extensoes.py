"""Extensões do MeetPilot à detecção original.

O app original confirma na nuvem o que a regex local não pega; o prompt desse
classificador fica no servidor dele e não veio no material. Para os exemplos da
especificação não se perderem, ficam aqui poucos padrões a mais, separados dos
originais para ficar claro o que é acréscimo.
"""

from __future__ import annotations

import regex

from ..prompts.originais import data

# Imperativos de entrevista em português que a lista original não cobre ("Fala de você.", "Me conta uma vez…").
EXTRA_DIRECTED = (
    regex.compile(
        r"^\s*(?:(?:e|ent[aã]o|ok|bom|agora)[,\s]+)*(?:me\s+)?(?:fala|fale|conta|conte)\s+(?:um\s+pouco\s+)?"
        r"(?:de|sobre|da|do|uma|um|como|o\s+que|por\s*qu[eê])\b",
        regex.I,
    ),
    regex.compile(r"\bme\s+conta\b", regex.I),
)

# Checagem de áudio com "bem"/"direito" no fim, que o filtro original deixa passar.
EXTRA_SMALL_TALK = regex.compile(
    r"^\s*(?:(?:voc[eê]|vc)\s+)?(?:consegue|pode|t[aá]|est[aá])\s+me\s+(?:ouvir|escutar|ver|ouvindo|escutando|vendo)"
    r"\s+(?:bem|direito|agora|ok)\s*[?!.…]*\s*$",
    regex.I,
)


def has_question_signal(text: str) -> bool:
    """Sinais de pergunta do detector original: frase que vale confirmar com o modelo."""
    low = text.lower()
    return any(signal in low for signal in data()["question_signals"])
