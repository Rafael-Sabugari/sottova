import { useState } from "react";
import { api } from "../lib/server";

export interface Feedback {
  cargo: string | null;
  senioridade: string | null;
  resumo: string;
  pontos_fortes: string[];
  prioridades: string[];
  competencias: { name: string; score: number; evidence: string }[];
  comunicacao: string;
  fala: { palavras_por_minuto: number | null; parcela_da_fala: number };
  perguntas: {
    id: string;
    question: string;
    answer_summary?: string;
    worked?: string;
    improve?: string;
    stronger_answer?: string;
  }[];
}

/** Feedback pós-entrevista: gera sob demanda e mostra. */
export function FeedbackView({ meetingId, initial }: { meetingId: string; initial: Feedback | null }) {
  const [fb, setFb] = useState<Feedback | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      setFb(await api<Feedback>(`/reunioes/${meetingId}/feedback`, { method: "POST" }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="feedback">
      <h3>Feedback da entrevista</h3>
      <button disabled={busy} onClick={() => void generate()}>
        {busy ? "Gerando… (pode levar um minuto)" : fb ? "Gerar de novo" : "Gerar feedback"}
      </button>
      {error && <p className="error">{error}</p>}
      {fb && (
        <>
          <p className="muted small">
            {[fb.cargo, fb.senioridade].filter(Boolean).join(" · ")}
            {fb.fala.palavras_por_minuto ? ` · ${fb.fala.palavras_por_minuto} palavras/min` : ""}
            {` · você falou ${Math.round(fb.fala.parcela_da_fala * 100)}% do tempo`}
          </p>
          <p>{fb.resumo}</p>
          {fb.pontos_fortes.length > 0 && (
            <>
              <h4>Pontos fortes</h4>
              <ul>
                {fb.pontos_fortes.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {fb.prioridades.length > 0 && (
            <>
              <h4>O que treinar</h4>
              <ul>
                {fb.prioridades.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </>
          )}
          {fb.competencias.length > 0 && (
            <>
              <h4>Competências</h4>
              <ul>
                {fb.competencias.map((c) => (
                  <li key={c.name}>
                    <b>
                      {c.name}: {c.score}/5
                    </b>{" "}
                    — {c.evidence}
                  </li>
                ))}
              </ul>
            </>
          )}
          {fb.comunicacao && <p className="small">{fb.comunicacao}</p>}
          {fb.perguntas.map((q) => (
            <div key={q.id} className="card">
              <p className="question">{q.question}</p>
              {q.answer_summary && <p className="small">Você: {q.answer_summary}</p>}
              {q.worked && <p className="small">Funcionou: {q.worked}</p>}
              {q.improve && <p className="small warn">Melhorar: {q.improve}</p>}
              {q.stronger_answer && <p className="translation">{q.stronger_answer}</p>}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
