"""API HTTP + WebSocket do servidor local (só em 127.0.0.1)."""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import logging
from collections.abc import AsyncIterator
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import __version__, diagnostics, feedback, meeting_chat
from .fast_tasks import assistant_stream
from .prompts.builder import default_style
from .prompts.modes import MODES, submodes_for
from .providers.base import ProviderError
from .services import Services
from .session import SPEAKERS, LiveSession, SessionConfig

log = logging.getLogger("sottova.api")

PROFILE_SOFT_LIMIT = 8000
CHANNEL = {0: "Eles", 1: "Você"}


class ProfileBody(BaseModel):
    texto: str = Field(max_length=100_000)


class StyleBody(BaseModel):
    texto: str = Field(max_length=20_000)


class RatingBody(BaseModel):
    nota: int = Field(ge=-1, le=1)


class MemoryBody(BaseModel):
    titulo: str = Field(min_length=1, max_length=300)
    texto: str = Field(min_length=1, max_length=50_000)


class AskBody(BaseModel):
    pergunta: str = Field(min_length=1, max_length=4000)


class ChatTurn(BaseModel):
    role: str
    content: str = Field(max_length=20_000)


class ChatBody(BaseModel):
    pergunta: str = Field(min_length=1, max_length=4000)
    historico: list[ChatTurn] = Field(default_factory=list, max_length=40)


def create_app(services: Services) -> FastAPI:
    app = FastAPI(title="Sottova", version=__version__)
    token = services.settings.auth_token
    active: dict[str, LiveSession] = {}
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
            "http://localhost:1420",
            "http://127.0.0.1:1420",
        ],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def check(value: str | None) -> None:
        if token and not (value and hmac.compare_digest(value, token)):
            raise HTTPException(status_code=401, detail="token inválido")

    def auth(x_sottova_token: str | None = Header(default=None)) -> None:
        check(x_sottova_token)

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "versao": __version__}

    @app.get("/config", dependencies=[Depends(auth)])
    async def config() -> dict[str, Any]:
        return {**services.settings.redacted(), "stt": services.stt.name, "embeddings": bool(services.memory.embedder)}

    @app.get("/diagnostico", dependencies=[Depends(auth)])
    async def diagnostico() -> dict[str, Any]:
        st = services.settings
        return await diagnostics.run({"deepgram": st.deepgram_api_key, "anthropic": st.anthropic_api_key})

    @app.get("/modos", dependencies=[Depends(auth)])
    async def modos() -> dict[str, Any]:
        return {
            k: {
                "nome": m.label,
                "submodos": [[key, sub.label] for key, sub in submodes_for(k).items()],
                "limite_perfil": m.profile_chars,
            }
            for k, m in MODES.items()
        }

    # ---- perfil e estilo ------------------------------------------------------------------
    @app.get("/perfil", dependencies=[Depends(auth)])
    async def get_profile() -> dict[str, Any]:
        text = services.read_profile()
        return {"texto": text, "caracteres": len(text), "limite": PROFILE_SOFT_LIMIT}

    @app.put("/perfil", dependencies=[Depends(auth)])
    async def put_profile(body: ProfileBody) -> dict[str, Any]:
        services.write_profile(body.texto)
        return {"ok": True, "caracteres": len(body.texto), "acima_do_limite": len(body.texto) > PROFILE_SOFT_LIMIT}

    @app.get("/estilo", dependencies=[Depends(auth)])
    async def get_style() -> dict[str, Any]:
        p = services.settings.style_path
        return {
            "texto": p.read_text(encoding="utf-8") if p.is_file() else default_style(),
            "personalizado": p.is_file(),
        }

    @app.put("/estilo", dependencies=[Depends(auth)])
    async def put_style(body: StyleBody) -> dict[str, Any]:
        services.settings.style_path.write_text(body.texto, encoding="utf-8")
        return {"ok": True}

    @app.delete("/estilo", dependencies=[Depends(auth)])
    async def reset_style() -> dict[str, Any]:
        services.settings.style_path.unlink(missing_ok=True)
        return {"ok": True}

    # ---- histórico ------------------------------------------------------------------------
    @app.get("/reunioes", dependencies=[Depends(auth)])
    async def meetings() -> list[dict[str, Any]]:
        return services.db.list_meetings()

    @app.get("/reunioes/{meeting_id}", dependencies=[Depends(auth)])
    async def meeting(meeting_id: str) -> dict[str, Any]:
        m = services.db.get_meeting(meeting_id)
        if not m:
            raise HTTPException(404, "reunião não encontrada")
        fb = json.loads(m["feedback"]) if m.get("feedback") else None
        return {
            **m,
            "feedback": fb,
            "segmentos": services.db.segments(meeting_id),
            "respostas": services.db.answers(meeting_id),
        }

    @app.delete("/reunioes", dependencies=[Depends(auth)])
    async def delete_all_meetings() -> dict[str, Any]:
        return {"ok": True, "apagadas": services.db.delete_all_meetings()}

    @app.delete("/reunioes/{meeting_id}", dependencies=[Depends(auth)])
    async def delete_meeting(meeting_id: str) -> dict[str, Any]:
        services.db.delete_meeting(meeting_id)
        return {"ok": True}

    @app.post("/reunioes/{meeting_id}/salvar-memoria", dependencies=[Depends(auth)])
    async def save_to_brain(meeting_id: str) -> dict[str, Any]:
        m = services.db.get_meeting(meeting_id)
        if not m or not m.get("summary"):
            raise HTTPException(400, "reunião sem resumo")
        mem_id = services.memory.add("reuniao", m["title"], m["summary"], meeting_id)
        return {"ok": True, "id": mem_id}

    @app.post("/reunioes/{meeting_id}/chat", dependencies=[Depends(auth)])
    async def chat(meeting_id: str, body: ChatBody) -> StreamingResponse:
        """Perguntas sobre uma reunião (também durante a reunião), com citação de tempo."""
        m = services.db.get_meeting(meeting_id)
        if not m:
            raise HTTPException(404, "reunião não encontrada")
        segments = services.db.segments(meeting_id)
        past = [t.model_dump() for t in body.historico]

        async def gen() -> AsyncIterator[str]:
            try:
                async for chunk in meeting_chat.ask(services.llm_answer, m, segments, body.pergunta, past):
                    yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            except ProviderError as exc:
                yield f"event: erro\ndata: {json.dumps(str(exc), ensure_ascii=False)}\n\n"
            yield "event: fim\ndata: {}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    @app.post("/reunioes/{meeting_id}/feedback", dependencies=[Depends(auth)])
    async def interview_feedback(meeting_id: str) -> dict[str, Any]:
        m = services.db.get_meeting(meeting_id)
        if not m:
            raise HTTPException(404, "reunião não encontrada")
        if m["mode"] != "entrevista":
            raise HTTPException(400, "feedback só existe para entrevistas")
        try:
            fb = await feedback.generate(
                services.llm_answer, services.db.segments(meeting_id), services.read_profile(), "pt"
            )
        except (feedback.FeedbackError, ProviderError) as exc:
            raise HTTPException(502, f"não deu para gerar o feedback: {exc}") from exc
        services.db.set_meeting_field(meeting_id, "feedback", json.dumps(fb, ensure_ascii=False))
        return fb

    @app.post("/respostas/{answer_id}/avaliacao", dependencies=[Depends(auth)])
    async def rate(answer_id: str, body: RatingBody) -> dict[str, Any]:
        if not services.db.rate_answer(answer_id, body.nota):
            raise HTTPException(404, "resposta não encontrada")
        return {"ok": True}

    # ---- segundo cérebro ------------------------------------------------------------------
    @app.get("/memorias", dependencies=[Depends(auth)])
    async def memories() -> list[dict[str, Any]]:
        return services.memory.all()

    @app.post("/memorias", dependencies=[Depends(auth)])
    async def add_memory(body: MemoryBody) -> dict[str, Any]:
        return {"id": services.memory.add("nota", body.titulo, body.texto)}

    @app.put("/memorias/{mem_id}", dependencies=[Depends(auth)])
    async def edit_memory(mem_id: str, body: MemoryBody) -> dict[str, Any]:
        if not services.memory.update(mem_id, body.titulo, body.texto):
            raise HTTPException(404, "memória não encontrada")
        return {"ok": True}

    @app.delete("/memorias/{mem_id}", dependencies=[Depends(auth)])
    async def delete_memory(mem_id: str) -> dict[str, Any]:
        return {"ok": services.memory.delete(mem_id)}

    @app.get("/memorias/busca", dependencies=[Depends(auth)])
    async def search(q: str = Query(min_length=1, max_length=500)) -> list[dict[str, Any]]:
        return [h.as_dict() for h in services.memory.search(q, k=8)]

    @app.post("/assistente", dependencies=[Depends(auth)])
    async def assistant(body: AskBody) -> StreamingResponse:
        hits = services.memory.search(body.pergunta, k=5)
        hits = [h for h in hits if h.term_coverage > 0 or (h.cosine or 0) >= 0.45]
        titles = {m["id"]: m["title"] for m in services.db.list_meetings(500)}

        async def gen() -> AsyncIterator[str]:
            sources = [{"titulo": titles.get(h.meeting_id or "", h.title), "id": h.id} for h in hits]
            yield f"event: fontes\ndata: {json.dumps(sources, ensure_ascii=False)}\n\n"
            try:
                async for chunk in assistant_stream(
                    services.llm_answer, body.pergunta, hits, titles, services.read_profile()
                ):
                    yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            except ProviderError as exc:
                yield f"event: erro\ndata: {json.dumps(str(exc), ensure_ascii=False)}\n\n"
            yield "event: fim\ndata: {}\n\n"

        return StreamingResponse(gen(), media_type="text/event-stream")

    # ---- ao vivo --------------------------------------------------------------------------
    @app.websocket("/ws/live")
    async def live(ws: WebSocket, token_q: str | None = Query(default=None, alias="token")) -> None:
        if token and not (token_q and hmac.compare_digest(token_q, token)):
            await ws.close(code=4401)
            return
        await ws.accept()
        send_lock = asyncio.Lock()

        async def send(event: dict[str, Any]) -> None:
            async with send_lock:
                with contextlib.suppress(Exception):
                    await ws.send_json(event)

        session: LiveSession | None = None
        try:
            while True:
                msg = await ws.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                if (data := msg.get("bytes")) is not None:
                    if session and data:
                        speaker = CHANNEL.get(data[0])
                        if speaker:
                            await session.feed_audio(speaker, data[1:])
                    continue
                try:
                    payload = json.loads(msg.get("text") or "{}")
                except json.JSONDecodeError:
                    continue
                kind = payload.get("type")
                if kind == "start" and session is None:
                    cfg = SessionConfig(
                        mode=payload.get("mode", "entrevista"),
                        submode=payload.get("submode", "geral"),
                        language=payload.get("language", "pt"),
                        stt_language=payload.get("stt_language", "multi"),
                        translate_to=payload.get("translate_to") or None,
                        title=str(payload.get("title") or "Reunião")[:200],
                        documents=str(payload.get("documents") or "")[:100_000],
                        panel=bool(payload.get("panel", True)),
                    )
                    session = LiveSession(services, send, cfg)
                    try:
                        meeting_id = await session.start()
                    except ValueError as exc:
                        await send({"type": "error", "message": str(exc)})
                        session = None
                        continue
                    active[meeting_id] = session
                    await send({"type": "started", "meeting_id": meeting_id, "stt": services.stt.name})
                elif session is None:
                    await send({"type": "error", "message": "envie 'start' primeiro"})
                elif kind == "pause":
                    session.paused = True
                    await send({"type": "paused"})
                elif kind == "resume":
                    session.paused = False
                    await send({"type": "resumed"})
                elif kind == "ask":
                    asyncio.ensure_future(session.ask(str(payload.get("text", ""))[:4000]))
                elif kind == "inject":
                    speaker = payload.get("speaker", "Eles")
                    if speaker in SPEAKERS:
                        await session.inject(speaker, str(payload.get("text", "")), bool(payload.get("final", True)))
                elif kind == "stop":
                    active.pop(session.meeting_id, None)
                    summary = await session.stop(summarize=bool(payload.get("summarize", True)))
                    await send({"type": "stopped", "meeting_id": session.meeting_id, "summary": summary})
                    session = None
        except WebSocketDisconnect:
            pass
        finally:
            if session is not None:
                active.pop(session.meeting_id, None)
                with contextlib.suppress(Exception):
                    await session.stop(summarize=False)

    @app.websocket("/ws/audio/{meeting_id}")
    async def audio(ws: WebSocket, meeting_id: str, token_q: str | None = Query(default=None, alias="token")) -> None:
        """Áudio da captura nativa: quadros binários [canal: 0=Eles, 1=Você][PCM s16le mono 16 kHz]."""
        if token and not (token_q and hmac.compare_digest(token_q, token)):
            await ws.close(code=4401)
            return
        if meeting_id not in active:
            await ws.close(code=4404)
            return
        await ws.accept()
        try:
            while True:
                data = await ws.receive_bytes()
                session = active.get(meeting_id)
                if session is None:
                    break
                speaker = CHANNEL.get(data[0]) if data else None
                if speaker:
                    await session.feed_audio(speaker, data[1:])
        except WebSocketDisconnect:
            pass
        finally:
            with contextlib.suppress(Exception):
                await ws.close()

    return app
