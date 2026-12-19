import { useState } from "react";
import { streamSse } from "../lib/server";
import { Markdown } from "./Markdown";

interface Turn {
  role: "user" | "assistant";
  content: string;
}

/** Perguntas sobre UMA reunião (também durante ela), com citações [mm:ss]. */
export function MeetingChat({ meetingId }: { meetingId: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    const history = turns;
    setTurns([...history, { role: "user", content: q }, { role: "assistant", content: "" }]);
    setQuestion("");
    setBusy(true);
    setError(null);
    try {
      await streamSse(`/reunioes/${meetingId}/chat`, { pergunta: q, historico: history }, (ev) => {
        if (ev.event === "erro") setError(JSON.parse(ev.data) as string);
        else if (ev.event === "message") {
          const chunk = JSON.parse(ev.data) as string;
          setTurns((t) => [
            ...t.slice(0, -1),
            { role: "assistant", content: t[t.length - 1].content + chunk },
          ]);
        }
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
      // sem resposta (erro): tira o balão vazio
      setTurns((t) => (t.length && t[t.length - 1].content === "" ? t.slice(0, -1) : t));
    }
  }

  return (
    <div className="assistant">
      {turns.map((t, i) =>
        t.role === "user" ? (
          <p key={i} className="question">
            {t.content}
          </p>
        ) : (
          <Markdown key={i} text={t.content || "…"} />
        ),
      )}
      {error && <p className="error">{error}</p>}
      <form onSubmit={submit} className="row">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Pergunte sobre esta reunião (ex.: quais foram as decisões?)"
          aria-label="Pergunta sobre esta reunião"
        />
        <button type="submit" disabled={busy || !question.trim()}>
          {busy ? "…" : "Perguntar"}
        </button>
      </form>
    </div>
  );
}
