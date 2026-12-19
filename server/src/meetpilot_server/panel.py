"""Painel ao vivo ([SAY] [SAID] [CHECK] [ACTIONS] [GLOSSARY]) com o prompt original."""

from __future__ import annotations

import re
from typing import Any

from .prompts.builder import LANGUAGE_NAMES
from .prompts.modes import PanelPolicy
from .prompts.originais import data
from .providers.base import LLMProvider, LLMRequest

MARKERS = ("SAY", "SAID", "CHECK", "ACTIONS", "GLOSSARY")
_POLICY_KEY = {"general": "general", "off": "eng_off", "area": "eng_area", "proactive": "eng_proactive"}


def system_prompt(language: str, policy: PanelPolicy, role: str | None = None) -> str:
    lp = data()["live_panel"]
    prompt: str = lp[_POLICY_KEY[policy]]
    name = LANGUAGE_NAMES.get(language)
    prompt = (
        prompt.replace("{LANGUAGE}", name) if name else prompt.replace("{LANGUAGE}", "the language of the transcript")
    )
    if role and policy != "general":
        # a linha do papel vem logo depois das regras do [SAY], como na original
        say_end = prompt.index("\n[SAID]")
        prompt = prompt[:say_end] + "\n" + lp["role_line"].replace("{ROLE}", role) + prompt[say_end:]
    return prompt


def _strip_tags(text: str) -> str:
    return re.sub(r"</?\s*(?:transcript|previous_panel)\s*>", "", text, flags=re.I)


def user_message(transcript: str, previous: str | None) -> str:
    parts = []
    if previous:
        parts.append(f"<previous_panel>\n{_strip_tags(previous)}\n</previous_panel>")
    parts.append(f"<transcript>\n{_strip_tags(transcript)}\n</transcript>")
    return "\n\n".join(parts)


def parse_panel(text: str) -> dict[str, Any]:
    sections: dict[str, list[str]] = {m.lower(): [] for m in MARKERS}
    current: str | None = None
    for raw in text.splitlines():
        line = raw.strip()
        m = re.fullmatch(r"\[(SAY|SAID|CHECK|ACTIONS|GLOSSARY)\]", line)
        if m:
            current = m.group(1).lower()
            continue
        if current and line:
            sections[current].append(re.sub(r"^[-•*]\s*", "", line))

    def pairs(items: list[str]) -> list[list[str]]:
        return [[p.strip() for p in item.split("|", 1)] if "|" in item else [item, ""] for item in items]

    return {
        "say": " ".join(sections["say"]).strip(),
        "said": sections["said"][:2],
        "check": pairs(sections["check"])[:2],
        "actions": pairs(sections["actions"])[:5],
        "glossary": pairs(sections["glossary"])[:5],
    }


async def update_panel(
    llm: LLMProvider, transcript: str, previous: str | None, language: str, policy: PanelPolicy
) -> tuple[str, dict[str, Any]]:
    res = await llm.complete(
        LLMRequest(
            system=system_prompt(language, policy),
            messages=[{"role": "user", "content": user_message(transcript, previous)}],
            max_tokens=1200,
            effort="low",
        )
    )
    return res.text.strip(), parse_panel(res.text)
