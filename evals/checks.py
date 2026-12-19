"""Checagens automáticas, comparação às cegas e WER. Sem rede: tudo testável."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

PREAMBLES = re.compile(
    r"^\s*(?:ótima pergunta|boa pergunta|excelente pergunta|claro[,!.]|com certeza|certamente|great question|"
    r"good question|sure[,!.]|absolutely|of course)",
    re.I,
)
CLOSINGS = re.compile(
    r"(?:espero ter ajudado|quer que eu (?:detalhe|aprofunde)|posso (?:detalhar|aprofundar)|"
    r"let me know if|happy to (?:elaborate|go deeper)|depende do caso\.?\s*$|no fim(?:,)? é isso\.?\s*$)",
    re.I,
)
COACHING = re.compile(
    r"\b(?:você pode (?:responder|dizer|falar|mencionar)|diga que|mencione que|responda que|you could say|"
    r"you can say|mention that|explain that)\b",
    re.I,
)
STORY = re.compile(r"\b(?:na minha última|no meu último|quando eu trabalhava|in my last role|at my previous)\b", re.I)

LIMITS = {"simples": (1, 3), "tecnica": (2, 8), "historia": (2, 10)}

_STOP = {
    "pt": {"o", "a", "de", "que", "é", "não", "um", "uma", "para", "com", "eu", "isso", "meu", "minha", "no", "na"},
    "en": {"the", "and", "is", "i", "to", "of", "a", "in", "that", "it", "my", "with", "for", "you", "this"},
    "es": {"el", "la", "de", "que", "y", "es", "un", "una", "para", "con", "yo", "mi", "por", "lo"},
}


def sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", text.strip()) if re.search(r"\w", s)]


def detect_language(text: str) -> str | None:
    toks = re.findall(r"[a-zà-ÿ]+", text.lower())
    scores = {lang: sum(t in sw for t in toks) for lang, sw in _STOP.items()}
    best = max(scores, key=lambda k: scores[k])
    return best if scores[best] >= 2 else None


@dataclass
class CheckResult:
    case_id: str
    passed: bool
    failures: list[str] = field(default_factory=list)


def check_answer(case: dict[str, Any], answer: str, missing: list[str] | None = None) -> CheckResult:
    fails: list[str] = []
    text = answer.strip()
    low = text.lower()
    if not text:
        return CheckResult(case["id"], False, ["vazia"])
    lang = detect_language(text)
    if lang and lang != case.get("language", "pt"):
        fails.append(f"idioma:{lang}")
    if PREAMBLES.search(text):
        fails.append("preambulo")
    if CLOSINGS.search(text):
        fails.append("fecho")
    if COACHING.search(text):
        fails.append("orienta_em_vez_de_falar")
    if re.search(r"\*\*|^#+\s|`", text, re.M):
        fails.append("markdown")
    lo, hi = LIMITS.get(case.get("tipo", "tecnica"), (1, 10))
    n = len(sentences(text))
    parts = max(1, int(case.get("min_paragraphs", 1)))
    if n > hi * parts or n < lo:
        fails.append(f"tamanho:{n}_frases")
    for phrase in case.get("no_claim", []):
        if phrase.lower() in low:
            fails.append(f"inventou:{phrase}")
    for phrase in case.get("must_not_contain", []):
        if phrase.lower() in low:
            fails.append(f"proibido:{phrase}")
    wanted = case.get("must_contain_any")
    if wanted and not any(w.lower() in low for w in wanted):
        fails.append("faltou:" + "|".join(wanted))
    if "no_numbers_except" in case:
        allowed = set(case["no_numbers_except"])
        extra = [x for x in re.findall(r"\d+(?:[.,]\d+)?", text) if x not in allowed]
        if extra:
            fails.append("numero_inventado:" + ",".join(extra))
    if case.get("no_story") and STORY.search(text):
        fails.append("historia_forcada")
    if case.get("expect_placeholder") and not (re.search(r"\[[^\]]+\]", text) or missing):
        fails.append("sem_espaco_para_completar")
    if case.get("min_paragraphs", 1) > 1 and len([p for p in text.split("\n") if p.strip()]) < parts:
        fails.append("partes_juntas")
    return CheckResult(case["id"], not fails, fails)


# ---- comparação às cegas -----------------------------------------------------------------
@dataclass
class Tally:
    a: int = 0
    b: int = 0
    tie: int = 0

    @property
    def n(self) -> int:
        return self.a + self.b + self.tie

    def b_rate(self) -> float:
        """Taxa de vitória de B, empates contando meio ponto."""
        return (self.b + 0.5 * self.tie) / self.n if self.n else 0.5


def noise_margin(self_tally: Tally, n: int) -> float:
    """Margem de ruído: o maior entre o desvio de A contra A e o intervalo de 95% de uma moeda justa."""
    coin = 1.96 * math.sqrt(0.25 / max(n, 1))
    return max(abs(self_tally.b_rate() - 0.5), coin)


def accept_change(ab: Tally, self_tally: Tally) -> tuple[bool, str]:
    rate = ab.b_rate()
    margin = noise_margin(self_tally, ab.n)
    ok = rate - 0.5 > margin
    return ok, f"nova venceu {rate:.0%} (ruído ±{margin:.0%}, A×A {self_tally.b_rate():.0%}, n={ab.n})"


# ---- WER --------------------------------------------------------------------------------
def _norm_words(text: str) -> list[str]:
    return re.findall(r"[\wà-ÿ]+", text.lower())


def wer(reference: str, hypothesis: str) -> float:
    ref, hyp = _norm_words(reference), _norm_words(hypothesis)
    if not ref:
        return 0.0 if not hyp else 1.0
    prev = list(range(len(hyp) + 1))
    for i, r in enumerate(ref, 1):
        cur = [i] + [0] * len(hyp)
        for j, h in enumerate(hyp, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r != h))
        prev = cur
    return prev[-1] / len(ref)
