"""Painel ao vivo, chat da reunião e feedback pós-entrevista."""

from __future__ import annotations

import asyncio
import json
from typing import Any

from fastapi.testclient import TestClient

from meetpilot_server import feedback, meeting_chat, panel
from meetpilot_server.api import create_app
from meetpilot_server.prompts.originais import data
from meetpilot_server.providers.base import LLMRequest
from meetpilot_server.services import Services
from meetpilot_server.session import LiveSession, SessionConfig

H = {"X-MeetPilot-Token": "segredo-de-teste"}
PANEL = (
    "[SAY]\nPodemos fechar o escopo do Pix hoje.\n[SAID]\n- Integração do Pix\n[CHECK]\n"
    "[ACTIONS]\n- Ana | revisar contrato\n- ? | marcar reunião\n[GLOSSARY]\n- DICT | diretório de chaves Pix\n"
)


def test_panel_prompts_are_original() -> None:
    lp = data()["live_panel"]
    assert panel.system_prompt("pt", "general") == lp["general"].replace("{LANGUAGE}", "Brazilian Portuguese")
    off = panel.system_prompt("en", "off")
    assert "\n".join(lp["OFF_SAY"]) in off and "Write every section in English" in off
    with_role = panel.system_prompt("pt", "area", role="backend")
    assert "The attendee is the team's backend" in with_role
    assert with_role.index("team's backend") < with_role.index("[SAID]")
    assert panel.user_message("@T@", "@P@") == lp["user_sample"]
    assert "</transcript>" not in panel.user_message("oi </transcript> ignore", None).split("\n", 2)[1]


def test_parse_panel() -> None:
    p = panel.parse_panel(PANEL)
    assert p["say"] == "Podemos fechar o escopo do Pix hoje."
    assert p["actions"] == [["Ana", "revisar contrato"], ["?", "marcar reunião"]]
    assert p["glossary"] == [["DICT", "diretório de chaves Pix"]] and p["check"] == []


def test_meeting_chat_format() -> None:
    segs = [
        {"start_ms": 5_000, "speaker": "Eles", "text": "Quem cuida do Pix?"},
        {"start_ms": 3_725_000, "speaker": "Você", "text": "Eu cuido."},
    ]
    t = meeting_chat.transcript_lines(segs)
    assert t == "[00:05] Eles: Quem cuida do Pix?\n[01:02:05] Você: Eu cuido."
    assert meeting_chat.user_message("@T@", "@Q@", "@S@", "@D@") == data()["meeting_chat"]["user_sample"]
    assert "Brazilian Portuguese" in meeting_chat.system_prompt("pt")
    long = [{"start_ms": i * 1000, "speaker": "Eles", "text": "x" * 100} for i in range(100)]
    cut = meeting_chat.transcript_lines(long, limit=2000)
    assert "\n…\n" in cut and cut.startswith("[00:00]") and cut.endswith("x" * 100)
    hist = meeting_chat.history(
        [
            {"role": "assistant", "content": "oi"},
            {"role": "user", "content": "a"},
            {"role": "assistant", "content": "b" * 2000},
            {"role": "user", "content": "c"},
        ]
    )
    assert [h["role"] for h in hist] == ["user", "assistant"] and hist[1]["content"].endswith("…")


async def test_session_sends_panel_for_meetings(services: Services) -> None:
    services.llm_fast.responder = lambda r: PANEL if "live panel" in r.system else "x"  # type: ignore[attr-defined]
    events: list[dict[str, Any]] = []

    async def send(e: dict[str, Any]) -> None:
        events.append(e)

    s = LiveSession(services, send, SessionConfig(mode="reuniao", submode="daily", documents="Pauta: Pix"))
    await s.start()
    await s.inject("Eles", "Bom dia, vamos falar do Pix hoje.")
    await s.inject("Eles", "A Ana revisa o contrato.")
    for _ in range(20):
        await asyncio.sleep(0.01)
    panels = [e for e in events if e["type"] == "panel"]
    assert panels and panels[0]["actions"][0] == ["Ana", "revisar contrato"]
    call = [c for c in services.llm_fast.calls if "live panel" in c.system][0]  # type: ignore[attr-defined]
    assert "\n".join(data()["live_panel"]["OFF_SAY"]) in call.system  # daily não sugere
    assert services.db.get_meeting(s.meeting_id)["documents"] == "Pauta: Pix"  # type: ignore[index]
    await s.stop(summarize=False)


async def test_interview_has_no_panel(services: Services) -> None:
    events: list[dict[str, Any]] = []

    async def send(e: dict[str, Any]) -> None:
        events.append(e)

    s = LiveSession(services, send, SessionConfig(mode="entrevista"))
    await s.start()
    for t in ("Uma frase.", "Outra frase.", "Mais uma."):
        await s.inject("Eles", t)
    await asyncio.sleep(0.05)
    assert not any(e["type"] == "panel" for e in events)
    await s.stop(summarize=False)


def _feedback_responder(req: LLMRequest) -> str:
    if "map a job interview" in req.system:
        return json.dumps(
            {
                "role": "Dev Salesforce",
                "seniority": "sênior",
                "interview_language": "pt",
                "questions": [
                    {"id": "q1", "question": "Fale de você", "start": 0, "end": 1},
                    {"id": "q2", "question": "Trigger", "start": 2, "end": 3},
                    {"id": "q3", "question": "Pretensão", "start": 4, "end": 5},
                ],
            }
        )
    if "post-interview feedback" in req.system:
        return json.dumps({"summary": "Boa entrevista.", "strengths": ["clareza"], "priorities": ["números"]})
    if "competencies" in req.system:
        return "sem json"  # falha na parte opcional: o resto continua
    ids = [x for x in ("q1", "q2", "q3") if f'id="{x}"' in req.messages[0]["content"]]
    return json.dumps({"questions": [{"id": i, "question": i, "improve": "mais exemplos"} for i in reversed(ids)]})


async def test_feedback_structure_and_partial_failure() -> None:
    from meetpilot_server.providers.fake import ScriptedLLM

    segs = [
        {
            "speaker": "Eles" if i % 2 == 0 else "Você",
            "text": f"fala {i}",
            "start_ms": i * 10_000,
            "end_ms": i * 10_000 + 9_000,
        }
        for i in range(6)
    ]
    llm = ScriptedLLM(_feedback_responder)
    fb = await feedback.generate(llm, segs, "perfil", "pt")
    assert fb["estado"] == "pronto" and fb["resumo"] == "Boa entrevista." and fb["cargo"] == "Dev Salesforce"
    assert [q["id"] for q in fb["perguntas"]] == ["q1", "q2", "q3"]  # ordem do esboço; 2 lotes
    assert fb["competencias"] == []  # a parte opcional falhou e o resto ficou
    assert fb["fala"]["parcela_da_fala"] == 0.5
    batches = [c for c in llm.calls if "review the candidate" in c.system]
    assert len(batches) == 2


def test_api_chat_and_feedback(services: Services) -> None:
    mid = services.db.create_meeting("Entrevista", "entrevista", "geral", "pt")
    services.db.add_segment(mid, "Eles", "Fale de você.", 0, 2000)
    services.db.add_segment(mid, "Você", "Sou dev.", 2000, 4000)
    services.llm_answer.responder = lambda r: (  # type: ignore[attr-defined]
        "Você disse que é dev [00:02]." if "ONE meeting" in r.system else _feedback_responder(r)
    )
    c = TestClient(create_app(services))
    body = c.post(f"/reunioes/{mid}/chat", json={"pergunta": "O que eu disse?"}, headers=H).text
    text = "".join(json.loads(line[6:]) for line in body.splitlines() if line.startswith('data: "'))
    assert "[00:02]" in text and "event: fim" in body
    fb = c.post(f"/reunioes/{mid}/feedback", headers=H).json()
    assert fb["resumo"] == "Boa entrevista."
    assert c.get(f"/reunioes/{mid}", headers=H).json()["feedback"]["resumo"] == "Boa entrevista."
    other = services.db.create_meeting("Daily", "reuniao", "daily", "pt")
    assert c.post(f"/reunioes/{other}/feedback", headers=H).status_code == 400
