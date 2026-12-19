import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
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
    <div className="space-y-3 p-4">
      {turns.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Pergunte o que foi decidido, quem ficou com cada tarefa ou o que alguém disse. As respostas citam o
          minuto da conversa.
        </p>
      )}
      {turns.map((t, i) =>
        t.role === "user" ? (
          <p key={i} className="text-xs font-semibold text-muted-foreground">
            {t.content}
          </p>
        ) : (
          <div key={i} className="max-w-[68ch] text-sm leading-relaxed">
            {t.content ? <Markdown text={t.content} /> : <Spinner />}
          </div>
        ),
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <form onSubmit={submit} className="flex gap-2">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ex.: quais foram as decisões?"
          aria-label="Pergunta sobre esta reunião"
        />
        <Button type="submit" variant="outline" disabled={busy || !question.trim()}>
          Perguntar
        </Button>
      </form>
    </div>
  );
}
