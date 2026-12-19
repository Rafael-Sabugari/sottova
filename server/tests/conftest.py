from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

from meetpilot_server.brain.memory import MemoryStore
from meetpilot_server.config import Settings
from meetpilot_server.db import Database
from meetpilot_server.fast_tasks import LLMTranslator
from meetpilot_server.providers.base import LLMRequest
from meetpilot_server.providers.fake import ManualSTT, ScriptedLLM
from meetpilot_server.services import Services


def default_responder(req: LLMRequest) -> str | dict[str, Any]:
    """Simula os modelos: resposta pela ferramenta; tarefas rápidas em texto/JSON."""
    content = req.messages[0]["content"] if req.messages else ""
    if "[RECENT TRANSCRIPT]" in content:
        m = re.search(r'Quote: "(.*)"', content) or re.search(r"\[USER QUESTION[^\n]*\n(.*)", content)
        question = m.group(1) if m else "?"
        return f"ANSWER\nResposta para: {question}\n\nKEY POINTS\n- Resposta para — ponto um\n"
    if "classifica falas" in req.system:
        return json.dumps({"e_pergunta": True})
    if "resume uma reunião" in req.system:
        return json.dumps(
            {
                "titulo": "Entrevista teste",
                "resumo": "Conversa de teste.",
                "decisoes": [],
                "proximos_passos": ["Enviar case — Ana — sexta"],
                "perguntas_feitas": [],
            }
        )
    if "Traduza" in req.system:
        return "TRADUZIDO"
    return "resumo contínuo"


@pytest.fixture
def services(tmp_path: Path) -> Services:
    settings = Settings(data_dir=tmp_path, auth_token="segredo-de-teste")
    db = Database(":memory:")
    llm = ScriptedLLM(default_responder, name="fake-forte")
    fast = ScriptedLLM(default_responder, name="fake-rapido")
    return Services(settings, db, MemoryStore(db, None), llm, fast, ManualSTT(), LLMTranslator(fast))
