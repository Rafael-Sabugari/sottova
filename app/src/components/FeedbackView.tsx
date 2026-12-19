import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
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

/** Nota de 1 a 5 em cinco segmentos. */
function Score({ value }: { value: number }) {
  return (
    <span className="flex gap-0.5" aria-label={`${value} de 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={cn("h-1.5 w-4 rounded-full", n <= value ? "bg-cue" : "bg-muted")} />
      ))}
    </span>
  );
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

  const facts = [
    fb?.cargo,
    fb?.senioridade,
    fb?.fala.palavras_por_minuto ? `${fb.fala.palavras_por_minuto} palavras por minuto` : null,
    fb ? `você falou ${Math.round(fb.fala.parcela_da_fala * 100)}% do tempo` : null,
  ].filter(Boolean);

  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3">
        <h3 className="text-base font-semibold">Feedback da entrevista</h3>
        <Button
          size="sm"
          variant={fb ? "outline" : "default"}
          disabled={busy}
          onClick={() => void generate()}
        >
          {busy && <Spinner />}
          {busy ? "Gerando (leva cerca de um minuto)" : fb ? "Gerar de novo" : "Gerar feedback"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {fb && (
        <>
          {facts.length > 0 && <p className="text-xs text-muted-foreground">{facts.join(", ")}</p>}
          <p className="max-w-[68ch] leading-relaxed">{fb.resumo}</p>
          <div className="grid gap-6 sm:grid-cols-2">
            {fb.pontos_fortes.length > 0 && (
              <div>
                <h4 className="mb-1 text-xs font-semibold text-muted-foreground">Pontos fortes</h4>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {fb.pontos_fortes.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
            {fb.prioridades.length > 0 && (
              <div>
                <h4 className="mb-1 text-xs font-semibold text-muted-foreground">O que treinar</h4>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {fb.prioridades.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {fb.competencias.length > 0 && (
            <div>
              <h4 className="mb-2 text-xs font-semibold text-muted-foreground">Competências</h4>
              <ul className="space-y-2 text-sm">
                {fb.competencias.map((c) => (
                  <li key={c.name} className="grid grid-cols-[10rem_auto_1fr] items-center gap-3">
                    <span className="font-medium">{c.name}</span>
                    <Score value={c.score} />
                    <span className="text-muted-foreground">{c.evidence}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {fb.comunicacao && <p className="max-w-[68ch] text-sm text-muted-foreground">{fb.comunicacao}</p>}
          {fb.perguntas.length > 0 && (
            <div className="space-y-4">
              <h4 className="text-xs font-semibold text-muted-foreground">Pergunta por pergunta</h4>
              {fb.perguntas.map((q) => (
                <div key={q.id} className="space-y-1 text-sm">
                  <p className="font-medium">{q.question}</p>
                  {q.answer_summary && (
                    <p className="text-muted-foreground">Você disse: {q.answer_summary}</p>
                  )}
                  {q.worked && <p>Funcionou: {q.worked}</p>}
                  {q.improve && <p className="text-caution">Melhorar: {q.improve}</p>}
                  {q.stronger_answer && (
                    <div className="mt-1 border-l-2 border-cue pl-3">
                      <p className="script text-base">{q.stronger_answer}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
