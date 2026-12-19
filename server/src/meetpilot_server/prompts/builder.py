"""Montagem do pedido ao modelo com os prompts originais do autor.

Sistema: o prompt original do modo (entrevista ou reunião, com o contexto de
engenharia quando se aplica) + o template original do submodo. O bloco de voz da
entrevista vem do arquivo de estilo (padrão = VOICE_RULES original).
Usuário: o mesmo formato da `buildCopilotPrompt` original
([USER BACKGROUND] [KNOWLEDGE BASE CONTEXT] [EARLIER IN THIS CONVERSATION]
[RECENT TRANSCRIPT] [RESPONDING TO] / [USER QUESTION]).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from ..live.questions import split_question_parts, strip_small_talk
from .acrescimos import INTERVIEW_SPEC_RULES
from .modes import mode_spec, submode_template
from .originais import data

LANGUAGE_NAMES = {
    "pt": "Brazilian Portuguese",
    "en": "English",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "it": "Italian",
}

OFF_TOPIC_MARKER: str = data()["copilot"]["off_topic_marker"]
_HEADERS = re.compile(
    r"^\s*\[(?:USER BACKGROUND|KNOWLEDGE BASE CONTEXT|EARLIER IN THIS CONVERSATION|RECENT TRANSCRIPT|"
    r"RESPONDING TO|USER QUESTION|USER INSTRUCTIONS AND NOTES|APPROVED ANSWERS)",
    re.M,
)


# ---- estilo (bloco de voz da entrevista) ------------------------------------------------
def default_style() -> str:
    return "\n".join(data()["interview"]["VOICE_RULES"])


def load_style(path: Path | None) -> str:
    raw = path.read_text(encoding="utf-8") if path and path.is_file() else default_style()
    return "\n".join(line for line in raw.splitlines() if not line.lstrip().startswith("#")).strip()


# ---- idioma -----------------------------------------------------------------------------
def language_directive(language: str) -> str:
    name = LANGUAGE_NAMES.get(language)
    c = data()["copilot"]
    out: str = c["language_directive"].replace("{LANGUAGE}", name) if name else c["language_directive_auto"]
    return out


def meeting_language_rule(language: str) -> str:
    name = LANGUAGE_NAMES.get(language)
    rule: str = data()["copilot"]["meeting_language_rule"]
    if name:
        return rule.replace("{LANGUAGE}", name)
    return rule.replace(
        "{LANGUAGE}, the language spoken in the meeting",
        "the language spoken in the meeting (the language of the RECENT TRANSCRIPT)",
    )


# ---- sistema ----------------------------------------------------------------------------
def _interview_system(directive: str, style: str) -> str:
    iv = data()["interview"]
    fmt = data()["format"]["answer_sections_interview"]
    lines = [
        *iv["ROLE_AND_INPUTS"],
        "",
        *style.splitlines(),
        "",
        *iv["STRUCTURE_RULES"],
        f"- {directive}",
        *iv["INTERVIEW_COMPOUND_RULES"],
        "",
        *fmt,
        "",
        *iv["TECHNICAL_RULES"],
        "",
        *iv["EXPERIENCE_RULES"],
        "",
        *iv["GROUNDING_RULES"],
    ]
    return "\n".join(lines)


def _meeting_system(directive: str, engineering: bool) -> str:
    prompt: str = data()["meeting"]["system_prompt"].replace("{LANGUAGE_DIRECTIVE}", directive)
    if engineering:
        prompt = f"{prompt}\n\n{data()['engineering']['context']}"
    return prompt


@dataclass
class PromptInput:
    mode: str
    submode: str
    language: str
    question: str
    profile: str = ""
    memories: list[dict[str, str]] = field(default_factory=list)
    earlier_summary: str = ""
    recent_transcript: str = ""
    direct_request: bool = False
    examples: list[dict[str, Any]] = field(default_factory=list)
    documents: str = ""  # documentos desta reunião; na audiência, os documentos do caso


def build_system(inp: PromptInput, style: str) -> str:
    spec = mode_spec(inp.mode)
    directive = language_directive(inp.language)
    template, engineering = submode_template(inp.mode, inp.submode)
    if spec.kind == "interview":
        base = f"{_interview_system(directive, style)}\n\n{INTERVIEW_SPEC_RULES}"
    elif spec.kind == "legal":
        base = data()["legal"]["system_prompt"].replace("{LANGUAGE_DIRECTIVE}", directive)
    else:
        base = _meeting_system(directive, engineering)
    if template:
        base = f"{base}\n\n{template}"
    if inp.direct_request:
        suffix: str = data()["copilot"]["question_system_suffix"]
        suffix = suffix.replace(data()["copilot"]["meeting_language_rule"], meeting_language_rule(inp.language))
        base = f"{base}\n{suffix}"
    return base


# ---- usuário ----------------------------------------------------------------------------
def _neutralize(text: str) -> str:
    """Um dado colado não pode abrir um cabeçalho de seção e se passar por instrução."""
    return _HEADERS.sub(lambda m: m.group(0).replace("[", "(", 1), text)


def clip_profile(profile: str, limit: int) -> str:
    profile = profile.strip()
    if len(profile) <= limit:
        return profile
    return profile[:limit].rsplit("\n", 1)[0] + "\n…(rest of the background truncated)…"


def _responding_to(inp: PromptInput) -> list[str]:
    cp = data()["copilot"]
    ut = data()["user_turn"]
    kind = "question"
    spec = mode_spec(inp.mode)
    _, engineering = submode_template(inp.mode, inp.submode)
    quote = strip_small_talk(inp.question)
    if spec.kind == "interview":
        guidance = cp["INTERVIEW_GUIDANCE"][kind]
    elif engineering:
        guidance = cp["ENGINEERING_GUIDANCE"][kind]
    else:
        guidance = cp["RESPONDING_TO_GUIDANCE"][kind]
    lines = [cp["RESPONDING_TO_HEADERS"][kind], f'{ut["responding_quote_prefix"]}{_neutralize(quote)}"']
    lines.append(f"Task: {guidance}")
    parts = split_question_parts(quote)
    if len(parts) > 1:
        line = ut["parts_line_interview"] if spec.kind == "interview" else ut["parts_line_meeting"]
        lines.append(line.replace("{n}", str(len(parts))))
        lines.extend(ut["part_item"].replace("{i}", str(i)).replace("{part}", p) for i, p in enumerate(parts, 1))
    return lines


def _context(inp: PromptInput) -> tuple[str, str]:
    """Cabeçalho e corpo do contexto, como na original: na audiência os documentos do caso
    (que devem ser citados); nos outros modos o material privado do usuário (que não se cita)."""
    ut = data()["user_turn"]
    spec = mode_spec(inp.mode)
    if spec.kind == "legal":
        body = inp.documents.strip() or inp.profile.strip()
        return data()["legal"]["case_documents_header"], clip_profile(body, spec.profile_chars)
    body = inp.profile.strip()
    if inp.documents.strip():
        body = f"{body}\n\n### Documentos desta reunião (text)\n{inp.documents.strip()}".strip()
    return ut["background_header"], clip_profile(body, spec.profile_chars)


def build_user(inp: PromptInput) -> str:
    ut = data()["user_turn"]
    header, body = _context(inp)
    out = [header, _neutralize(body or ut["empty_background"])]
    if inp.memories:
        knowledge = "\n\n".join(f"### {m.get('origem', 'nota')}\n{m['texto']}" for m in inp.memories[:3])
        out += ["", ut["knowledge_header"], _neutralize(knowledge[:2000])]
    if inp.examples:
        ex = "\n\n".join(f"Q: {e['question']}\nA: {e['answer']}" for e in inp.examples[:3])
        out += [
            "",
            "[APPROVED ANSWERS — rated 👍 by the user; match their tone and length, not their facts]",
            _neutralize(ex),
        ]
    if inp.earlier_summary.strip():
        out += ["", ut["earlier_header"], _neutralize(inp.earlier_summary.strip()[:1500])]
    out += ["", ut["transcript_header"], _neutralize(inp.recent_transcript.strip())]
    if inp.direct_request:
        out += [
            "",
            ut["user_question_header"],
            _neutralize(inp.question),
            *ut["user_question_after"],
            meeting_language_rule(inp.language),
        ]
    else:
        out += ["", *_responding_to(inp)]
    return "\n".join(out)


def answer_budget(question: str, mode: str) -> int:
    """Teto de tokens. Os valores originais (480/360 + 150 por parte) não incluíam o
    raciocínio adaptativo dos modelos atuais da Anthropic, que conta no mesmo teto;
    por isso há folga. O tamanho da resposta continua controlado pelo prompt."""
    parts = max(1, len(split_question_parts(question)))
    base = {"interview": 1600, "legal": 1800}.get(mode_spec(mode).kind, 1200)
    return min(base + 250 * (parts - 1), 2600)
