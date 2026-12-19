import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { streamSse } from "../lib/server";
import { Markdown } from "./Markdown";

interface Source {
  titulo: string;
  id: string;
}

/** Assistente por texto: responde a partir das memórias e cita de onde tirou. */
export function Assistant({ autoFocusKey }: { autoFocusKey?: number }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [sources, setSources] = useState<Source[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), [autoFocusKey]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setAnswer("");
    setSources([]);
    setError(null);
    try {
      await streamSse("/assistente", { pergunta: q }, (ev) => {
        if (ev.event === "fontes") setSources(JSON.parse(ev.data) as Source[]);
        else if (ev.event === "erro") setError(JSON.parse(ev.data) as string);
        else if (ev.event === "message") setAnswer((a) => a + (JSON.parse(ev.data) as string));
      });
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 p-4">
      <form onSubmit={submit} className="flex gap-2">
        <Input
          ref={input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Pergunte sobre suas reuniões, notas ou qualquer assunto"
          aria-label="Pergunta para o assistente"
        />
        <Button type="submit" disabled={busy || !question.trim()}>
          {busy ? <Spinner /> : "Perguntar"}
        </Button>
      </form>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {answer && (
        <div className="max-w-[68ch] text-sm leading-relaxed">
          <Markdown text={answer} />
        </div>
      )}
      {sources.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Memórias consultadas: {sources.map((s) => s.titulo).join(", ")}
        </p>
      )}
    </div>
  );
}
