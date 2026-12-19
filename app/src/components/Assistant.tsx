import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { streamSse } from "../lib/server";
import { Markdown } from "./Markdown";

interface Source {
  titulo: string;
  id: string;
}

/** Assistente por texto: responde a partir das memórias e cita de onde tirou. */
export function Assistant({ autoFocusKey, large }: { autoFocusKey?: number; large?: boolean }) {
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
    <div className={cn("space-y-4", large ? "" : "p-3")}>
      <form
        onSubmit={submit}
        className={cn(
          "flex items-center gap-2 rounded-lg border bg-card px-3 focus-within:border-primary/60",
          large ? "h-12" : "h-9",
        )}
      >
        <Sparkles className="size-4 shrink-0 text-primary" />
        <input
          ref={input}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Pergunte sobre suas reuniões, notas ou qualquer assunto"
          aria-label="Pergunta para o assistente"
          className={cn(
            "h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint",
            large ? "text-[15px]" : "text-[13px]",
          )}
        />
        {busy ? <Spinner /> : <Kbd>↵</Kbd>}
      </form>
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      {answer && (
        <div className="markdown max-w-[68ch] text-[13.5px] leading-relaxed">
          <Markdown text={answer} />
        </div>
      )}
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          Memórias consultadas:
          {sources.map((s) => (
            <span key={s.id} className="rounded-full border bg-card px-2 py-0.5">
              {s.titulo}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
