"""Sessão ao vivo de uma reunião: áudio → transcrição → perguntas → respostas.

Fala com a interface por eventos JSON (enviados pelo WebSocket):
  transcript {speaker, text, final, segment_id?}
  dropped {reason}                        trecho descartado pela limpeza
  translation {segment_id, text}
  question {id, text}
  question_translation {id, text}
  answer_delta {id, text} / answer_reset {id} / answer_final {id, ...}
  answer_translation {id, text}
  panel {say, said, check, actions, glossary}   painel ao vivo (reuniões e audiências)
  error {message}
"""

from __future__ import annotations

import asyncio
import contextlib
import functools
import logging
import re
import time
import wave
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .copilot import stream_answer
from .fast_tasks import confirm_question, meeting_summary, rolling_summary, summary_to_markdown
from .live.cleanup import clean_segment
from .live.extensoes import has_question_signal
from .live.idioma import already_in
from .live.questions import extract_question, is_small_talk_only
from .live.stt_channel import SpeakerChannel
from .live.turn import CompletedTurn, TurnBuffer
from .panel import update_panel
from .prompts.builder import PromptInput
from .prompts.modes import mode_spec, submode
from .providers.base import ProviderError, STTEvent
from .services import Services

log = logging.getLogger("sottova.session")

SPEAKERS = ("Eles", "Você")
AUDIO_GAP_S = 8.0  # sem nenhum quadro de áudio por este tempo = a captura travou
SUMMARY_BATCH = 8
PANEL_MIN_INTERVAL = 15.0
PANEL_MIN_NEW_SEGMENTS = 2

Send = Callable[[dict[str, Any]], Awaitable[None]]


@dataclass
class Segment:
    id: int
    speaker: str
    text: str
    start_ms: int
    end_ms: int
    wall: float


@dataclass
class SessionConfig:
    mode: str = "entrevista"
    submode: str = "geral"
    language: str = "pt"
    stt_language: str = "multi"
    translate_to: str | None = None
    title: str = "Reunião"
    documents: str = ""
    panel: bool = True


@dataclass
class LiveSession:
    services: Services
    send: Send
    config: SessionConfig
    meeting_id: str = ""
    segments: list[Segment] = field(default_factory=list)
    earlier_summary: str = ""
    summarized_upto: int = 0
    paused: bool = False
    questions: list[str] = field(default_factory=list)
    _channels: dict[str, SpeakerChannel] = field(default_factory=dict)
    _tasks: set[asyncio.Task[Any]] = field(default_factory=set)
    _turn: TurnBuffer = field(default_factory=TurnBuffer)
    _wavs: dict[str, wave.Wave_write] = field(default_factory=dict)
    _answer_seq: int = 0
    _summary_running: bool = False
    _ticker_task: asyncio.Task[Any] | None = None
    _t0: float = 0.0
    _panel_text: str | None = None
    _panel_running: bool = False
    _panel_last: float = -1e9
    _panel_new: int = 0
    _clock: Callable[[], float] = time.monotonic
    _last_audio: float | None = None
    _audio_gap_warned: bool = False

    # ---- ciclo de vida ----------------------------------------------------------------------
    async def start(self) -> str:
        mode_spec(self.config.mode)  # valida
        self.meeting_id = self.services.db.create_meeting(
            self.config.title, self.config.mode, self.config.submode, self.config.language, self.config.documents
        )
        self._t0 = time.time()
        for speaker in SPEAKERS:
            channel = SpeakerChannel(
                speaker,
                self.services.stt,
                self.config.stt_language,
                on_event=functools.partial(self._handle, speaker),
                on_status=functools.partial(self._stt_status, speaker),
            )
            try:
                await channel.open()
            except ProviderError as exc:
                await self.send(
                    {
                        "type": "error",
                        "message": f"Transcrição indisponível ({speaker}): {exc}. "
                        "Em Configuração, use “Testar conexões” para ver o motivo.",
                    }
                )
                continue
            self._channels[speaker] = channel
        if self.services.settings.store_raw_audio:
            self._open_wavs()
        self._ticker_task = self._spawn(self._ticker())
        return self.meeting_id

    def _open_wavs(self) -> None:
        folder = self.services.settings.data_dir / "audio"
        folder.mkdir(parents=True, exist_ok=True)
        for speaker in SPEAKERS:
            w = wave.open(str(wav_path(self.services.settings.data_dir, self.meeting_id, speaker)), "wb")  # noqa: SIM115
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            self._wavs[speaker] = w

    def _spawn(self, coro: Awaitable[Any]) -> asyncio.Task[Any]:
        task = asyncio.ensure_future(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def stop(self, summarize: bool = True) -> dict[str, Any] | None:
        done = self._turn.flush(self._clock())
        if done:
            await self._on_turn(done)
        for channel in self._channels.values():
            with contextlib.suppress(Exception):
                await channel.close()
        await asyncio.sleep(0)
        for w in self._wavs.values():
            w.close()
        # deixa respostas em andamento terminarem (com limite)
        if self._ticker_task:
            self._ticker_task.cancel()
        pending = [t for t in self._tasks if not t.done() and t is not self._ticker_task]
        if pending:
            await asyncio.wait(pending, timeout=20)
        summary: dict[str, Any] | None = None
        if summarize and self.segments:
            try:
                summary = await meeting_summary(
                    self.services.llm_fast, self.transcript_text(), self.questions, self.config.language
                )
            except ProviderError as exc:
                await self.send({"type": "error", "message": f"Resumo indisponível: {exc}"})
        if not self.segments and not self.questions:
            # nada foi dito nem perguntado: não deixa uma reunião vazia no histórico
            self.services.db.delete_meeting(self.meeting_id)
        else:
            self.services.db.end_meeting(self.meeting_id, summary_to_markdown(summary) if summary else None)
        for t in list(self._tasks):
            t.cancel()
        return summary

    # ---- entrada --------------------------------------------------------------------------
    async def feed_audio(self, speaker: str, pcm: bytes) -> None:
        if self.paused or speaker not in self._channels:
            return
        self._last_audio = self._clock()
        if self._audio_gap_warned:
            self._audio_gap_warned = False
            await self.send({"type": "audio_status", "ok": True})
        if speaker in self._wavs:
            self._wavs[speaker].writeframes(pcm)
        self._channels[speaker].feed(pcm)

    async def inject(self, speaker: str, text: str, final: bool = True) -> None:
        """Transcrição injetada (testes, demonstração, colar uma pergunta)."""
        kind = "final" if final else "interim"
        await self._handle(speaker, STTEvent(kind, text))  # type: ignore[arg-type]

    async def _stt_status(self, speaker: str, state: str, why: str) -> None:
        await self.send({"type": "stt_status", "speaker": speaker, "state": state, "detail": why})

    async def _ticker(self) -> None:
        while True:
            await asyncio.sleep(0.1)
            now = self._clock()
            done = self._turn.tick(now)
            if done:
                self._spawn(self._on_turn(done))
            if self.paused:
                self._last_audio = None  # ao continuar, conta de novo
            # a captura parou de mandar áudio (sem pausa): avisa uma vez por intervalo
            if (
                not self.paused
                and self._last_audio is not None
                and not self._audio_gap_warned
                and now - self._last_audio > AUDIO_GAP_S
            ):
                self._audio_gap_warned = True
                log.warning("nenhum áudio da captura há %.0f s", now - self._last_audio)
                await self.send({"type": "audio_status", "ok": False})

    # ---- transcrição ----------------------------------------------------------------------
    async def _handle(self, speaker: str, event: STTEvent) -> None:
        if self.paused:
            return
        now = self._clock()
        if event.kind in ("interim", "speech_started"):
            if speaker == "Eles":
                self._turn.speech_activity(now)
            if event.kind == "interim":
                await self.send({"type": "transcript", "speaker": speaker, "text": event.text, "final": False})
            return
        if event.kind == "error":
            await self.send({"type": "error", "message": f"Transcrição: {event.text}"})
            return
        if event.kind != "final":
            return
        cleaned = clean_segment(event.text)
        if cleaned.dropped:
            await self.send({"type": "dropped", "speaker": speaker, "reason": cleaned.reason})
            return
        # tempo desde o início da reunião (os dois canais têm relógios próprios no STT)
        end_ms = int((time.time() - self._t0) * 1000)
        start_ms = max(0, end_ms - max(0, event.end_ms - event.start_ms))
        seg_id = self.services.db.add_segment(self.meeting_id, speaker, cleaned.text, start_ms, end_ms)
        seg = Segment(seg_id, speaker, cleaned.text, start_ms, end_ms, time.time())
        self.segments.append(seg)
        await self.send(
            {"type": "transcript", "speaker": speaker, "text": cleaned.text, "final": True, "segment_id": seg_id}
        )
        if self.config.translate_to:
            # vale mesmo quando as respostas já são nesse idioma: quem fala pode estar em outro
            self._spawn(self._translate_segment(seg))
        self._maybe_roll_summary()
        self._maybe_update_panel()

        if speaker == "Eles":
            q = extract_question(cleaned.text)
            if q:
                self._turn.add_question(seg_id, q.text, q.confidence, now)
            elif not self._turn.pending and _worth_confirming(cleaned.text):
                # a regex não pegou, mas há sinal de pergunta: o modelo rápido decide (como a nuvem no original)
                self._turn.add_question(seg_id, cleaned.text, "duvida", now)
            else:
                done = self._turn.add_other(seg_id, cleaned.text, now)
                if done:
                    self._spawn(self._on_turn(done))
        else:
            # o usuário começou a responder: fecha o turno pendente
            done = self._turn.add_other(seg_id, cleaned.text, now) if self._turn.pending else None
            if done:
                self._spawn(self._on_turn(done))

    async def _translate(self, text: str) -> str | None:
        """Tradução para o idioma escolhido; None se já está nele ou se falhou."""
        target = self.config.translate_to
        if not target or already_in(text, target):
            return None
        try:
            out = await self.services.translator.translate(text, target)
        except ProviderError as exc:
            log.warning("tradução falhou: %s", exc)
            return None
        same = re.sub(r"\W+", "", out.lower()) == re.sub(r"\W+", "", text.lower())
        return out if out and not same else None

    async def _translate_segment(self, seg: Segment) -> None:
        if text := await self._translate(seg.text):
            self.services.db.set_segment_translation(seg.id, text)
            await self.send({"type": "translation", "segment_id": seg.id, "text": text})

    async def _translate_question(self, local_id: str, question: str) -> None:
        if text := await self._translate(question):
            await self.send({"type": "question_translation", "id": local_id, "text": text})

    # ---- contexto -------------------------------------------------------------------------
    def transcript_text(self, segments: list[Segment] | None = None) -> str:
        return "\n".join(f"{s.speaker}: {s.text}" for s in (segments if segments is not None else self.segments))

    def recent_segments(self) -> list[Segment]:
        minutes = mode_spec(self.config.mode).transcript_minutes
        if not self.segments:
            return []
        cutoff = self.segments[-1].wall - minutes * 60
        recent = [s for s in self.segments if s.wall >= cutoff]
        # nunca deixa buraco entre o resumo e a janela recente
        first_unsummarized = self.summarized_upto
        if recent and recent[0].id > first_unsummarized:
            older = [s for s in self.segments if first_unsummarized < s.id < recent[0].id]
            recent = older + recent
        return recent

    def _maybe_roll_summary(self) -> None:
        if self._summary_running:
            return
        recent_ids = {s.id for s in self.recent_segments()}
        old = [s for s in self.segments if s.id > self.summarized_upto and s.id not in recent_ids]
        if len(old) >= SUMMARY_BATCH:
            self._summary_running = True
            self._spawn(self._roll_summary(old))

    async def _roll_summary(self, old: list[Segment]) -> None:
        try:
            self.earlier_summary = await rolling_summary(
                self.services.llm_fast, self.earlier_summary, self.transcript_text(old), self.config.language
            )
            self.summarized_upto = old[-1].id
        except ProviderError as exc:
            log.warning("resumo contínuo falhou: %s", exc)
        finally:
            self._summary_running = False

    def _maybe_update_panel(self) -> None:
        if not self.config.panel or mode_spec(self.config.mode).kind == "interview":
            return
        self._panel_new += 1
        now = self._clock()
        if self._panel_running or self._panel_new < PANEL_MIN_NEW_SEGMENTS:
            return
        if now - self._panel_last < PANEL_MIN_INTERVAL:
            return
        self._panel_running, self._panel_new, self._panel_last = True, 0, now
        self._spawn(self._update_panel())

    async def _update_panel(self) -> None:
        try:
            text, panel = await update_panel(
                self.services.llm_fast,
                self.transcript_text(self.recent_segments()),
                self._panel_text,
                self.config.language,
                submode(self.config.mode, self.config.submode).panel,
            )
            self._panel_text = text
            self.services.db.set_meeting_field(self.meeting_id, "panel", text)
            await self.send({"type": "panel", **panel})
        except ProviderError as exc:
            log.warning("painel falhou: %s", exc)
        finally:
            self._panel_running = False

    def _prompt(self, question: str, direct: bool = False) -> PromptInput:
        memories = [
            {"origem": h.title, "texto": h.body[:1500]} for h in self.services.memory.strong_matches(question, k=3)
        ]
        examples = self.services.db.rated_examples(self.config.mode, limit=3)
        return PromptInput(
            mode=self.config.mode,
            submode=self.config.submode,
            language=self.config.language,
            question=question,
            profile=self.services.read_profile(),
            memories=memories,
            earlier_summary=self.earlier_summary,
            recent_transcript=self.transcript_text(self.recent_segments()),
            direct_request=direct,
            examples=examples,
            documents=self.config.documents,
        )

    # ---- perguntas e respostas ------------------------------------------------------------
    async def _on_turn(self, turn: CompletedTurn) -> None:
        if is_small_talk_only(turn.question):
            return
        if turn.needs_confirmation:
            try:
                ok = await confirm_question(
                    self.services.llm_fast, turn.question, self.transcript_text(self.segments[-12:]), self.config.mode
                )
            except ProviderError:
                ok = turn.question.rstrip().endswith("?")
            if not ok:
                return
        self.questions.append(turn.question)
        await self.answer(turn.question)

    async def ask(self, text: str) -> None:
        """Pedido direto do usuário pelo overlay ("como respondo?", "resume até agora")."""
        await self.answer(text, direct=True)

    async def answer(self, question: str, direct: bool = False) -> str | None:
        self._answer_seq += 1
        local_id = f"{self.meeting_id[:8]}-{self._answer_seq}"
        await self.send({"type": "question", "id": local_id, "text": question, "direct": direct})
        if self.config.translate_to and not direct:
            self._spawn(self._translate_question(local_id, question))
        started = time.monotonic()
        first_at: float | None = None
        try:
            async for ev in stream_answer(
                self.services.llm_answer, self._prompt(question, direct), self.services.style()
            ):
                if ev.kind == "delta" and ev.text:
                    if first_at is None:
                        first_at = time.monotonic() - started
                    await self.send({"type": "answer_delta", "id": local_id, "text": ev.text})
                elif ev.kind == "reset":
                    await self.send({"type": "answer_reset", "id": local_id})
                elif ev.kind == "final" and ev.answer:
                    a = ev.answer
                    answer_id = self.services.db.add_answer(
                        self.meeting_id, question, a.resposta, a.pontos_chave, a.falta_info, a.base
                    )
                    await self.send(
                        {
                            "type": "answer_final",
                            "id": local_id,
                            "answer_id": answer_id,
                            "resposta": a.resposta,
                            "pontos_chave": a.pontos_chave,
                            "falta_info": a.falta_info,
                            "base": a.base,
                            "origem": a.origem,
                            "fora_do_assunto": a.fora_do_assunto,
                            "latencia_primeiro_texto_s": round(first_at or 0.0, 2),
                        }
                    )
                    if a.resposta and self.config.translate_to and self.config.translate_to != self.config.language:
                        self._spawn(self._translate_answer(local_id, a.resposta))
                    return answer_id
        except ProviderError as exc:
            await self.send({"type": "error", "id": local_id, "message": f"Resposta indisponível: {exc}"})
        return None

    async def _translate_answer(self, local_id: str, text: str) -> None:
        if tr := await self._translate(text):
            await self.send({"type": "answer_translation", "id": local_id, "text": tr})


def _worth_confirming(text: str) -> bool:
    words = len(text.split())
    return words >= 4 and has_question_signal(text) and not is_small_talk_only(text) and not ANSWER_LEAD.match(text)


ANSWER_LEAD = re.compile(r"^\s*(?:eu|a gente|n[oó]s|i|we|my|meu|minha)\b", re.I)


def wav_path(data_dir: Path, meeting_id: str, speaker: str) -> Path:
    return data_dir / "audio" / f"{meeting_id}_{'eles' if speaker == 'Eles' else 'voce'}.wav"
