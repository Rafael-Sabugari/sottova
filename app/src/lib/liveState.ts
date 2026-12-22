import type { AnswerCard, LiveState, ServerEvent, TranscriptLine } from "./types";

export const MAX_LINES = 400;

export const initialLiveState: LiveState = {
  status: "parado",
  lines: [],
  cards: [],
  errors: [],
  dropped: 0,
};

export type LiveAction =
  | { type: "server"; event: ServerEvent }
  | { type: "connecting" }
  | { type: "closing" }
  | { type: "disconnected" }
  | { type: "rate"; id: string; rating: 1 | -1 }
  | { type: "audio"; ok: boolean }
  | { type: "reset" };

function updateCard(cards: AnswerCard[], id: string, patch: (c: AnswerCard) => AnswerCard): AnswerCard[] {
  return cards.map((c) => (c.id === id ? patch(c) : c));
}

/** Parcial do mesmo falante é substituído; o final troca o parcial pelo texto definitivo. */
function applyTranscript(lines: TranscriptLine[], ev: Extract<ServerEvent, { type: "transcript" }>) {
  const openIdx = lines.findLastIndex((l) => l.speaker === ev.speaker && !l.final);
  const next = [...lines];
  const line: TranscriptLine = {
    key: ev.segment_id ? `s${ev.segment_id}` : `i-${ev.speaker}-${lines.length}`,
    speaker: ev.speaker,
    text: ev.text,
    final: ev.final,
    segmentId: ev.segment_id,
  };
  if (openIdx >= 0) {
    next[openIdx] = { ...line, key: ev.final ? line.key : next[openIdx].key };
  } else {
    next.push(line);
  }
  return next.slice(-MAX_LINES);
}

export function liveReducer(state: LiveState, action: LiveAction): LiveState {
  switch (action.type) {
    case "reset":
      return initialLiveState;
    case "connecting":
      return { ...initialLiveState, status: "conectando" };
    case "closing":
      return { ...state, status: "encerrando" };
    case "disconnected":
      // sem isto o overlay ficaria "Ouvindo" para sempre e não deixaria começar outra
      if (state.status === "conectando") return { ...state, status: "parado" };
      if (state.status === "parado" || state.status === "encerrado") return state;
      return {
        ...state,
        status: "encerrado",
        errors: [...state.errors, "A conexão com o servidor caiu e a reunião foi encerrada."].slice(-5),
      };
    case "rate":
      return {
        ...state,
        cards: updateCard(state.cards, action.id, (c) => ({ ...c, rating: action.rating })),
      };
    case "audio":
      return { ...state, audioOk: action.ok };
    case "server":
      break;
  }
  const ev = action.event;
  switch (ev.type) {
    case "started":
      return { ...state, status: "ouvindo", meetingId: ev.meeting_id, stt: ev.stt };
    case "paused":
      return { ...state, status: "pausado" };
    case "resumed":
      return { ...state, status: "ouvindo" };
    case "stopped":
      return { ...state, status: "encerrado", summary: ev.summary };
    case "transcript":
      return { ...state, lines: applyTranscript(state.lines, ev) };
    case "dropped":
      return { ...state, dropped: state.dropped + 1 };
    case "translation":
      return {
        ...state,
        lines: state.lines.map((l) => (l.segmentId === ev.segment_id ? { ...l, translation: ev.text } : l)),
      };
    case "question": {
      const card: AnswerCard = {
        id: ev.id,
        question: ev.text,
        direct: Boolean(ev.direct),
        text: "",
        done: false,
        keyPoints: [],
        missing: [],
      };
      return { ...state, cards: [...state.cards, card].slice(-30) };
    }
    case "question_translation":
      return {
        ...state,
        cards: updateCard(state.cards, ev.id, (c) => ({ ...c, questionTranslation: ev.text })),
      };
    case "answer_delta":
      return { ...state, cards: updateCard(state.cards, ev.id, (c) => ({ ...c, text: c.text + ev.text })) };
    case "answer_reset":
      return { ...state, cards: updateCard(state.cards, ev.id, (c) => ({ ...c, text: "" })) };
    case "answer_final":
      return {
        ...state,
        cards: updateCard(state.cards, ev.id, (c) => ({
          ...c,
          text: ev.resposta,
          done: true,
          answerId: ev.answer_id,
          keyPoints: ev.pontos_chave,
          missing: ev.falta_info,
          basis: ev.base,
          offTopic: Boolean(ev.fora_do_assunto),
        })),
      };
    case "panel": {
      const { type: _type, ...panel } = ev;
      void _type;
      return { ...state, panel };
    }
    case "answer_translation":
      return { ...state, cards: updateCard(state.cards, ev.id, (c) => ({ ...c, translation: ev.text })) };
    case "audio_status":
      return { ...state, audioOk: ev.ok };
    case "stt_status": {
      const others = (state.reconnecting ?? []).filter((s) => s !== ev.speaker);
      return { ...state, reconnecting: ev.state === "reconectando" ? [...others, ev.speaker] : others };
    }
    case "error":
      if (ev.id) {
        return {
          ...state,
          cards: updateCard(state.cards, ev.id, (c) => ({ ...c, error: ev.message, done: true })),
        };
      }
      return { ...state, errors: [...state.errors, ev.message].slice(-5) };
  }
}
