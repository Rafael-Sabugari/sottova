export type Speaker = "Eles" | "Você";
export type Mode = "entrevista" | "reuniao" | "audiencia";

export interface MeetingConfig {
  mode: Mode;
  submode: string;
  language: string;
  stt_language: string;
  translate_to: string | null;
  title: string;
  documents: string;
  panel: boolean;
}

export interface PanelData {
  say: string;
  said: string[];
  check: [string, string][];
  actions: [string, string][];
  glossary: [string, string][];
}

export interface SummaryData {
  titulo: string;
  resumo: string;
  decisoes: string[];
  proximos_passos: string[];
  perguntas_feitas: string[];
}

/** Eventos enviados pelo servidor no WebSocket /ws/live. */
export type ServerEvent =
  | { type: "started"; meeting_id: string; stt: string }
  | { type: "paused" }
  | { type: "resumed" }
  | { type: "stopped"; meeting_id: string; summary: SummaryData | null }
  | { type: "transcript"; speaker: Speaker; text: string; final: boolean; segment_id?: number }
  | { type: "dropped"; speaker: Speaker; reason: string }
  | { type: "translation"; segment_id: number; text: string }
  | { type: "question"; id: string; text: string; direct?: boolean }
  | { type: "question_translation"; id: string; text: string }
  | { type: "answer_delta"; id: string; text: string }
  | { type: "answer_reset"; id: string }
  | {
      type: "answer_final";
      id: string;
      answer_id: string;
      resposta: string;
      pontos_chave: string[];
      falta_info: string[];
      base: "do_perfil" | "precisa_confirmar";
      origem: "secoes" | "texto_livre";
      fora_do_assunto?: boolean;
      latencia_primeiro_texto_s: number;
    }
  | { type: "answer_translation"; id: string; text: string }
  | ({ type: "panel" } & PanelData)
  | { type: "audio_status"; ok: boolean }
  | { type: "stt_status"; speaker: Speaker; state: "reconectando" | "ok"; detail: string }
  | { type: "error"; message: string; id?: string };

export interface TranscriptLine {
  key: string;
  speaker: Speaker;
  text: string;
  final: boolean;
  segmentId?: number;
  translation?: string;
}

export interface AnswerCard {
  id: string;
  question: string;
  questionTranslation?: string;
  direct: boolean;
  text: string;
  done: boolean;
  answerId?: string;
  keyPoints: string[];
  missing: string[];
  basis?: "do_perfil" | "precisa_confirmar";
  translation?: string;
  error?: string;
  offTopic?: boolean;
  rating?: 1 | -1;
}

export type Status = "parado" | "conectando" | "ouvindo" | "pausado" | "encerrando" | "encerrado";

export interface LiveState {
  /** Canais de transcrição reconectando agora ("Eles", "Você"). */
  reconnecting?: Speaker[];
  status: Status;
  meetingId?: string;
  stt?: string;
  lines: TranscriptLine[];
  cards: AnswerCard[];
  errors: string[];
  dropped: number;
  summary?: SummaryData | null;
  /** null = ainda não sabemos; false = a captura nativa falhou (sessão aberta, sem áudio). */
  audioOk?: boolean | null;
  panel?: PanelData;
}
