import { useCallback, useEffect, useState } from "react";
import { Brain as BrainIcon, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api } from "../../lib/server";
import { ConfirmDelete } from "../ConfirmDelete";
import { Markdown } from "../Markdown";
import { EmptyState, PageHeader, relativeDate } from "./bits";

interface Memory {
  id: string;
  kind: string;
  title: string;
  body: string;
  created_at: number;
}

export function BrainPage() {
  const [items, setItems] = useState<Memory[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | "nova" | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback((keep?: string) => {
    api<Memory[]>("/memorias")
      .then((m) => {
        setItems(m);
        setSelected(
          (s) => keep ?? (s === "nova" ? s : s && m.some((x) => x.id === s) ? s : (m[0]?.id ?? null)),
        );
      })
      .catch((e: unknown) => setMsg(String(e)));
  }, []);
  useEffect(() => load(), [load]);

  async function search(q: string) {
    setQuery(q);
    if (!q.trim()) return load();
    setItems(await api<Memory[]>(`/memorias/busca?q=${encodeURIComponent(q)}`));
  }

  const current = items.find((m) => m.id === selected);

  return (
    <>
      <PageHeader
        title="Segundo cérebro"
        actions={
          <Button size="sm" variant="outline" onClick={() => setSelected("nova")}>
            <Plus /> Nova nota
          </Button>
        }
      />
      {msg && <p className="border-b px-5 py-2 text-xs text-destructive">{msg}</p>}
      <div className="flex min-h-0 flex-1">
        <div className="flex w-72 shrink-0 flex-col border-r">
          <div className="flex h-10 items-center gap-2 border-b px-3">
            <Search className="size-3.5 text-faint" />
            <input
              value={query}
              onChange={(e) => void search(e.target.value)}
              placeholder="Buscar nas memórias"
              aria-label="Buscar nas memórias"
              className="h-full flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
            />
          </div>
          <ul className="scroll-thin flex-1 overflow-y-auto p-1.5">
            {items.map((m) => (
              <li key={m.id}>
                <button
                  onClick={() => setSelected(m.id)}
                  className={cn(
                    "w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised",
                    selected === m.id && "bg-raised",
                  )}
                >
                  <span className="block truncate text-[13px] font-medium">{m.title}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    {m.kind === "reuniao" ? "Reunião" : "Nota"}
                    <span className="text-faint">·</span>
                    {relativeDate(m.created_at)}
                  </span>
                </button>
              </li>
            ))}
            {items.length === 0 && (
              <li className="px-3 py-4 text-xs text-muted-foreground">
                {query ? "Nada encontrado." : "Ainda vazio."}
              </li>
            )}
          </ul>
        </div>

        <div className="scroll-thin min-w-0 flex-1 overflow-y-auto">
          {selected === "nova" ? (
            <NewNote onSaved={() => load()} onCancel={() => setSelected(items[0]?.id ?? null)} />
          ) : current ? (
            <article className="mx-auto max-w-3xl px-8 py-7">
              <div className="flex items-start gap-4">
                <div className="min-w-0 flex-1">
                  <h2 className="text-xl font-semibold tracking-tight">{current.title}</h2>
                  <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant="outline" className="font-normal text-muted-foreground">
                      {current.kind === "reuniao" ? "Reunião" : "Nota"}
                    </Badge>
                    {relativeDate(current.created_at)}
                  </div>
                </div>
                <ConfirmDelete
                  label={`Apagar ${current.title}`}
                  onConfirm={() => api(`/memorias/${current.id}`, { method: "DELETE" }).then(() => load())}
                />
              </div>
              <div className="markdown mt-6 text-[13.5px] leading-relaxed">
                <Markdown text={current.body} />
              </div>
            </article>
          ) : (
            <EmptyState icon={<BrainIcon />} title="Suas memórias ficam aqui">
              Resumos de reuniões que você salvou e notas suas, só neste computador. Durante a reunião, o
              copiloto usa uma memória só quando ela tem relação forte com a pergunta.
            </EmptyState>
          )}
        </div>
      </div>
    </>
  );
}

function NewNote({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  async function add(e: React.FormEvent) {
    e.preventDefault();
    await api("/memorias", { method: "POST", body: JSON.stringify({ titulo: title, texto: body }) });
    onSaved();
  }

  return (
    <form onSubmit={add} className="mx-auto max-w-3xl space-y-4 px-8 py-7">
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Título da nota"
        required
        autoFocus
        className="h-10 border-0 bg-transparent px-0 text-xl font-semibold shadow-none focus-visible:ring-0 md:text-xl dark:bg-transparent"
      />
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Escreva a nota. Use fatos que o copiloto possa citar."
        required
        className="min-h-[280px] bg-card"
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm">
          Salvar nota
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
