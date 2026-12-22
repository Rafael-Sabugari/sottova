"""Reconhece, sem chamar modelo, quando uma fala JÁ está no idioma da tradução.

Serve só para economizar: conta palavras que existem num idioma e não nos outros.
Na dúvida (frase curta, empate, mistura) devolve False e a fala é traduzida.
"""

from __future__ import annotations

import re

_WORDS = {
    "pt": "não você vocês é são está estão isso esse essa uma um em com do da dos das no na ao à às mas também muito "
    "eu ele ela foi tem ter fazer então aqui obrigado obrigada qual quais meu minha seu sua pelo pela até já "
    "gente porquê",
    "en": "the and you your is are was were what how why which with for of to in it this that have has do does did "
    "can could would should my we they not about from tell when where",
    "es": "el los las y usted ustedes está están eso ese esa una un en con del al pero también muy yo él ella fue "
    "tiene hacer entonces aquí gracias cuál cuáles mi su por qué cómo es son lo le hay puede cuando dónde",
}
_SETS = {k: set(v.split()) for k, v in _WORDS.items()}
_UNIQUE = {k: v - set().union(*(o for j, o in _SETS.items() if j != k)) for k, v in _SETS.items()}


def already_in(text: str, language: str) -> bool:
    if language not in _UNIQUE:
        return False
    words = re.findall(r"[^\W\d_]+", text.lower())
    hits = {k: sum(w in u for w in words) for k, u in _UNIQUE.items()}
    others = sum(n for k, n in hits.items() if k != language)
    return hits[language] >= 2 and others == 0
