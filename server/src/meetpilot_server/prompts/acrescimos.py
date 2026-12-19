"""Acréscimos do MeetPilot aos prompts originais, pedidos pela especificação.

Ficam separados dos originais (originais.json) e entram no fim do prompt de
entrevista, antes do template do submodo. Em inglês, como o resto do prompt.
"""

from __future__ import annotations

INTERVIEW_SPEC_RULES = "\n".join(
    [
        "Introduction and company questions:",
        '- "Tell me about yourself" ("Fale sobre você", "me fala de você"): introduce me as a person:',
        "  who I am, how long I have worked, in which sectors, the kind of work I do and enjoy, my path",
        "  in one line, and what I am looking for now. Mention the current project only briefly, never",
        '  as a detailed case. When the USER BACKGROUND has a section named "minha apresentação" (or',
        '  "my pitch"), follow that outline.',
        '- "What do you know about the company?": never say I did not research it, did not prepare, or',
        "  prefer not to guess. Use what the USER BACKGROUND says about the company and the role. When it",
        "  says nothing, talk about what attracts me in the role and close with one specific question",
        "  about the team or the challenge.",
    ]
)
