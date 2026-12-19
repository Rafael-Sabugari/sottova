"""Acesso aos prompts e regex originais do autor (originais.json).

O JSON é gerado por `scripts/dump_prompts.js` a partir de material_tecnico/prompts,
executando os módulos originais. Não editar o JSON à mão: regenere.
"""

from __future__ import annotations

import json
from functools import cache
from importlib import resources
from typing import Any

import regex


@cache
def data() -> dict[str, Any]:
    raw = resources.files(__package__).joinpath("originais.json").read_text(encoding="utf-8")
    parsed: dict[str, Any] = json.loads(raw)
    return parsed


def compile_js(spec: dict[str, str]) -> regex.Pattern[str]:
    """Compila uma regex JavaScript (fonte + flags) com o módulo `regex` (suporta \\p{L})."""
    flags = regex.V0
    if "i" in spec["flags"]:
        flags |= regex.IGNORECASE
    if "m" in spec["flags"]:
        flags |= regex.MULTILINE
    if "s" in spec["flags"]:
        flags |= regex.DOTALL
    return regex.compile(spec["source"], flags)


@cache
def pattern(name: str) -> regex.Pattern[str]:
    return compile_js(data()["regex"][name])


@cache
def patterns(name: str) -> tuple[regex.Pattern[str], ...]:
    return tuple(compile_js(s) for s in data()["regex"][name])
