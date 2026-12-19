"""Modos e submodos, ligados aos templates originais (mode-template-prompts)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .originais import data


@dataclass(frozen=True)
class ModeSpec:
    key: str
    label: str
    kind: Literal["interview", "meeting", "legal"]
    profile_chars: int
    transcript_minutes: int


PanelPolicy = Literal["general", "off", "area", "proactive"]


@dataclass(frozen=True)
class Submode:
    label: str
    template: str | None  # chave em mode_templates; None = só o prompt base
    engineering: bool = False
    # o que a linha [SAY] do painel ao vivo pode sugerir (como no original: daily/review não sugerem)
    panel: PanelPolicy = "general"


MODES: dict[str, ModeSpec] = {
    "entrevista": ModeSpec("entrevista", "Entrevista", "interview", 8000, 20),
    "reuniao": ModeSpec("reuniao", "Reunião de trabalho", "meeting", 2500, 5),
    "audiencia": ModeSpec("audiencia", "Audiência jurídica", "legal", 2500, 5),
}

SUBMODES: dict[str, dict[str, Submode]] = {
    "entrevista": {
        "geral": Submode("Geral", "interview"),
        "comportamental": Submode("Comportamental", "behavioral_interview"),
        "tecnica": Submode("Técnica", None),  # o prompt base já é o de entrevista técnica
        "coding": Submode("Live coding", "coding_interview"),
        "system_design": Submode("System design", "system_design"),
        "case": Submode("Case", "case_interview"),
        "recrutador": Submode("Recrutador", "recruiter_screen"),
    },
    "reuniao": {
        "geral": Submode("Geral", None),
        "daily": Submode("Daily", "eng_daily", engineering=True, panel="off"),
        "refinamento": Submode("Refinamento / planning", "eng_planning", engineering=True, panel="area"),
        "review": Submode("Review / demo", "eng_review", engineering=True, panel="off"),
        "arquitetura": Submode("Arquitetura", "eng_architecture", engineering=True, panel="proactive"),
        "engenharia": Submode("Reunião de engenharia", None, engineering=True, panel="proactive"),
        "cliente": Submode("Cliente / PO", None),
        "time": Submode("Reunião de time", "team_meeting"),
        "vendas": Submode("Vendas", "sales"),
        "recrutamento": Submode("Recrutamento (eu entrevisto)", "recruiting"),
        "aula": Submode("Aula", "lecture"),
        "academico": Submode("Discussão acadêmica", "academic_discussion"),
    },
    "audiencia": {
        "geral": Submode("Audiência", None),
    },
}


def mode_spec(mode: str) -> ModeSpec:
    if mode not in MODES:
        raise ValueError(f"modo inválido: {mode}")
    return MODES[mode]


def submodes_for(mode: str) -> dict[str, Submode]:
    return SUBMODES[mode_spec(mode).key]


def submode(mode: str, key: str) -> Submode:
    table = submodes_for(mode)
    return table.get(key, table["geral"])


def submode_template(mode: str, submode: str) -> tuple[str | None, bool]:
    table = submodes_for(mode)
    sub = table.get(submode, table["geral"])
    text = data()["mode_templates"][sub.template] if sub.template else None
    return text, sub.engineering
