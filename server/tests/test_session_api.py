from __future__ import annotations

import asyncio
from typing import Any

from fastapi.testclient import TestClient

from sottova_server.api import create_app
from sottova_server.brain.memory import MemoryStore
from sottova_server.config import load_settings, parse_env_file
from sottova_server.db import MIGRATIONS, Database
from sottova_server.services import Services
from sottova_server.session import LiveSession, SessionConfig

H = {"X-Sottova-Token": "segredo-de-teste"}


class Clock:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t


async def _session(services: Services) -> tuple[LiveSession, list[dict[str, Any]], Clock]:
    events: list[dict[str, Any]] = []

    async def send(e: dict[str, Any]) -> None:
        events.append(e)

    clock = Clock()
    s = LiveSession(services, send, SessionConfig(mode="entrevista", language="pt", translate_to="en"))
    s._clock = clock
    await s.start()
    return s, events, clock


async def _settle() -> None:
    for _ in range(20):
        await asyncio.sleep(0.01)


async def test_compound_question_one_card_and_small_talk_ignored(services: Services) -> None:
    s, events, clock = await _session(services)
    await s.inject("Eles", "Oi, tudo bem?")
    await s.inject("Eles", "Fala de você.")
    clock.t = 1.0
    await s.inject("Eles", "E por que quer sair?")
    clock.t = 2.0
    await asyncio.sleep(0.25)  # o ticker fecha o turno
    await _settle()
    questions = [e for e in events if e["type"] == "question"]
    assert [q["text"] for q in questions] == ["Fala de você. E por que quer sair?"]
    final = [e for e in events if e["type"] == "answer_final"]
    assert final and final[0]["resposta"].startswith("Resposta para:")
    assert any(e["type"] == "answer_translation" for e in events)
    assert any(e["type"] == "translation" for e in events)
    summary = await s.stop()
    assert summary and summary["proximos_passos"]
    m = services.db.get_meeting(s.meeting_id)
    assert m and m["ended_at"] and "Próximos passos" in m["summary"]
    assert len(services.db.answers(s.meeting_id)) == 1


async def test_user_speaking_closes_turn(services: Services) -> None:
    s, events, clock = await _session(services)
    await s.inject("Eles", "Fala de você.")
    await s.inject("Você", "Então, eu trabalho com Salesforce há oito anos em bancos e seguradoras.")
    await _settle()
    assert [e["text"] for e in events if e["type"] == "question"] == ["Fala de você."]
    await s.stop(summarize=False)


async def test_garbage_dropped_and_paused(services: Services) -> None:
    s, events, _ = await _session(services)
    await s.inject("Eles", "a. de. que. ok. é. no.")
    assert events[-1]["type"] == "dropped"
    s.paused = True
    await s.inject("Eles", "O que é um trigger?")
    assert not any(e["type"] == "transcript" and e.get("final") for e in events)
    await s.stop(summarize=False)


async def test_signal_only_line_is_confirmed_by_model(services: Services) -> None:
    s, events, clock = await _session(services)
    await s.inject("Eles", "So the plan is it scales fine with more pods")
    clock.t = 2.0
    await asyncio.sleep(0.25)
    await _settle()
    assert [e["text"] for e in events if e["type"] == "question"] == ["So the plan is it scales fine with more pods"]
    assert any("classifica falas" in c.system for c in services.llm_fast.calls)  # type: ignore[attr-defined]
    services.llm_fast.responder = lambda r: '{"e_pergunta": false}'  # type: ignore[attr-defined]
    await s.inject("Eles", "We think the plan is it scales with pods")
    clock.t = 5.0
    await asyncio.sleep(0.25)
    await _settle()
    assert len([e for e in events if e["type"] == "question"]) == 1  # o modelo disse que não é pergunta
    await s.stop(summarize=False)


async def test_direct_ask(services: Services) -> None:
    s, events, _ = await _session(services)
    await s.ask("resume até agora")
    q = [e for e in events if e["type"] == "question"][0]
    assert q["direct"] is True
    req = services.llm_answer.calls[-1]  # type: ignore[attr-defined]
    assert "Explicit user-question override" in req.system
    await s.stop(summarize=False)


async def test_rated_answers_become_examples(services: Services) -> None:
    s, events, clock = await _session(services)
    await s.answer("O que é um trigger?")
    answer_id = [e for e in events if e["type"] == "answer_final"][0]["answer_id"]
    services.db.rate_answer(answer_id, 1)
    await s.answer("O que é um flow?")
    assert "[APPROVED ANSWERS" in services.llm_answer.calls[-1].messages[0]["content"]  # type: ignore[attr-defined]
    await s.stop(summarize=False)


# ---- banco, memória, configuração ------------------------------------------------------------
def test_migrations_are_idempotent(tmp_path: Any) -> None:
    db = Database(tmp_path / "x.sqlite3")
    assert db.migrate() == len(MIGRATIONS)
    db2 = Database(tmp_path / "x.sqlite3")
    assert int(db2.conn.execute("PRAGMA user_version").fetchone()[0]) == len(MIGRATIONS)


def test_memory_search_and_strong_match() -> None:
    db = Database(":memory:")
    mem = MemoryStore(db, None)
    mem.add("reuniao", "Refinamento Pix", "Decidimos usar Platform Events para notificar o core bancário.")
    mem.add("nota", "Viagem", "Comprar passagem para Recife.")
    hits = mem.search("platform events pix", k=3)
    assert hits[0].title == "Refinamento Pix"
    assert [h.title for h in mem.strong_matches("Como notificar o core bancário com platform events?")] == [
        "Refinamento Pix"
    ]
    assert mem.strong_matches("Qual sua pretensão salarial?") == []
    mid = hits[0].id
    mem.update(mid, "Refinamento Pix", "Agora usamos Change Data Capture.")
    assert mem.search("change data capture")[0].id == mid
    mem.delete(mid)
    assert mem.search("change data capture") == []


def test_env_file_and_redaction(tmp_path: Any) -> None:
    env = tmp_path / "chaves.env"
    env.write_text(
        '# comentário\nANTHROPIC_API_KEY="sk-ant-xyz"\nexport DEEPGRAM_API_KEY=dg123\nSOTTOVA_GUARDAR_AUDIO=sim\n'
    )
    assert parse_env_file(env)["DEEPGRAM_API_KEY"] == "dg123"
    s = load_settings(env_file=env, data_dir=tmp_path)
    assert s.anthropic_api_key == "sk-ant-xyz" and s.store_raw_audio
    red = s.redacted()
    assert "sk-ant" not in str(red) and red["anthropic_configurada"] is True


# ---- API --------------------------------------------------------------------------------
def test_api_requires_token(services: Services) -> None:
    c = TestClient(create_app(services))
    assert c.get("/health").status_code == 200
    assert c.get("/perfil").status_code == 401
    assert c.get("/perfil", headers={"X-Sottova-Token": "errado"}).status_code == 401


def test_api_profile_style_memories(services: Services) -> None:
    c = TestClient(create_app(services))
    r = c.put("/perfil", json={"texto": "x" * 9000}, headers=H).json()
    assert r["acima_do_limite"] is True
    assert c.get("/perfil", headers=H).json()["caracteres"] == 9000
    assert "Voice:" in c.get("/estilo", headers=H).json()["texto"]
    c.put("/estilo", json={"texto": "Voz:\n- curto"}, headers=H)
    assert c.get("/estilo", headers=H).json()["personalizado"] is True
    mid = c.post("/memorias", json={"titulo": "Nota", "texto": "Gosto de Apex."}, headers=H).json()["id"]
    assert c.get("/memorias/busca?q=apex", headers=H).json()[0]["id"] == mid


def test_api_websocket_flow(services: Services) -> None:
    c = TestClient(create_app(services))
    import pytest
    from starlette.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect) as exc, c.websocket_connect("/ws/live?token=errado"):
        pass
    assert exc.value.code == 4401
    with c.websocket_connect("/ws/live?token=segredo-de-teste") as ws:
        ws.send_json({"type": "start", "mode": "entrevista", "language": "pt", "title": "Teste"})
        started = ws.receive_json()
        assert started["type"] == "started"
        ws.send_bytes(b"\x00" + b"\x00\x00" * 160)  # áudio do canal "Eles"
        with c.websocket_connect(f"/ws/audio/{started['meeting_id']}?token=segredo-de-teste") as audio:
            audio.send_bytes(b"\x01" + b"\x00\x00" * 80)  # microfone ("Você") pela captura nativa
        with pytest.raises(WebSocketDisconnect), c.websocket_connect("/ws/audio/nao-existe?token=segredo-de-teste"):
            pass
        ws.send_json({"type": "inject", "speaker": "Eles", "text": "O que é um governor limit no Apex?"})
        seen = []
        while not any(e["type"] == "answer_final" for e in seen):
            seen.append(ws.receive_json())
        ws.send_json({"type": "stop"})
        while (e := ws.receive_json())["type"] != "stopped":
            pass
        assert e["summary"]["titulo"] == "Entrevista teste"
        meeting_id = e["meeting_id"]
    assert services.stt.streams[0].received_bytes == 320  # type: ignore[attr-defined]
    assert services.stt.streams[1].received_bytes == 160  # type: ignore[attr-defined]
    detail = c.get(f"/reunioes/{meeting_id}", headers=H).json()
    assert detail["respostas"][0]["question"] == "O que é um governor limit no Apex?"
    answer_id = detail["respostas"][0]["id"]
    assert c.post(f"/respostas/{answer_id}/avaliacao", json={"nota": 1}, headers=H).json()["ok"]
    assert c.post(f"/reunioes/{meeting_id}/salvar-memoria", headers=H).json()["ok"]


def test_assistant_sse_cites_sources(services: Services) -> None:
    services.memory.add("reuniao", "Refinamento Pix", "Decidimos usar Platform Events.")

    def resp(req: Any) -> str:
        return "Vocês decidiram usar **Platform Events** (Refinamento Pix)."

    services.llm_answer.responder = resp  # type: ignore[attr-defined]
    c = TestClient(create_app(services))
    body = c.post("/assistente", json={"pergunta": "O que decidimos sobre platform events?"}, headers=H).text
    assert "event: fontes" in body and "Refinamento Pix" in body and "event: fim" in body


def test_legacy_env_file_and_aliases(tmp_path: Any) -> None:
    legacy = tmp_path / "antigo.env"
    legacy.write_text(
        "MEETPILOT_ANTHROPIC_API_KEY=sk-ant-antiga\nMEETPILOT_DEEPGRAM_API_KEY=dg-antiga\n"
        "MEETPILOT_ANTHROPIC_ANSWER_MODEL=claude-sonnet-5-5\n"
    )
    s = load_settings(data_dir=tmp_path / "Sottova", legacy_env_file=legacy)
    assert s.anthropic_api_key == "sk-ant-antiga" and s.deepgram_api_key == "dg-antiga"
    assert s.env_file == legacy and "sk-ant" not in str(s.redacted())
    (tmp_path / "Sottova").mkdir()
    (tmp_path / "Sottova" / "chaves.env").write_text("ANTHROPIC_API_KEY=sk-ant-nova\n")
    assert load_settings(data_dir=tmp_path / "Sottova", legacy_env_file=legacy).anthropic_api_key == "sk-ant-nova"


def test_old_project_names_still_work(tmp_path: Any) -> None:
    home = tmp_path / "Sottova"
    home.mkdir()
    (home / "chaves.env").write_text("MEETPILOT_MODEL_ANSWER=claude-opus-5-5\nMEETPILOT_GUARDAR_AUDIO=sim\n")
    for suffix in ("", "-wal"):
        (home / f"meetpilot.sqlite3{suffix}").write_text("x")
    s = load_settings(data_dir=home, legacy_env_file=None)
    assert s.model_answer == "claude-opus-5-5" and s.store_raw_audio
    assert s.db_path == home / "sottova.sqlite3"
    assert (home / "sottova.sqlite3").exists() and (home / "sottova.sqlite3-wal").exists()
    assert not (home / "meetpilot.sqlite3").exists()


def test_api_delete_meetings(services: Services) -> None:
    c = TestClient(create_app(services))
    a = services.db.create_meeting("A", "reuniao", "geral", "pt")
    services.db.create_meeting("B", "reuniao", "geral", "pt")
    services.db.add_segment(a, "Eles", "oi", 0, 100)
    assert c.delete(f"/reunioes/{a}", headers=H).status_code == 200
    assert [r["title"] for r in c.get("/reunioes", headers=H).json()] == ["B"]
    assert c.delete("/reunioes", headers=H).json()["apagadas"] == 1
    assert c.get("/reunioes", headers=H).json() == []


async def test_empty_meeting_is_not_kept(services: Services) -> None:
    s, _, _ = await _session(services)
    mid = s.meeting_id
    await s.stop()
    assert services.db.get_meeting(mid) is None


async def test_audio_gap_is_reported(services: Services) -> None:
    s, events, clock = await _session(services)
    await s.feed_audio("Eles", b"\0\0" * 320)
    clock.t += 10
    await asyncio.sleep(0.25)
    assert {"type": "audio_status", "ok": False} in events
    await s.feed_audio("Eles", b"\0\0" * 320)
    assert {"type": "audio_status", "ok": True} in events
    await s.stop(summarize=False)


async def test_translates_other_side_even_when_answers_use_same_language(services: Services) -> None:
    s, events, _ = await _session(services)
    s.config.translate_to = "pt"  # respostas em português, conversa em inglês
    await s.inject("Eles", "What motivates you most in a Salesforce consulting role?")
    await s.inject("Você", "Eu gosto muito de resolver problemas com o time.")
    await _settle()
    seg = {e["segment_id"]: e["speaker"] for e in events if e["type"] == "transcript"}
    assert [seg[e["segment_id"]] for e in events if e["type"] == "translation"] == ["Eles"]
    question = next(e for e in events if e["type"] == "question")
    assert [e["id"] for e in events if e["type"] == "question_translation"] == [question["id"]]
    await s.stop(summarize=False)


def test_already_in_language() -> None:
    from sottova_server.live.idioma import already_in

    assert already_in("Você pode me falar do projeto que não deu certo?", "pt")
    assert not already_in("Can you tell me about a project that failed?", "pt")
    assert not already_in("¿Cuál es su experiencia con los clientes y por qué quiere cambiar?", "pt")
    assert not already_in("Cuéntame de una experiencia", "pt")
    assert not already_in("Ok.", "pt")
