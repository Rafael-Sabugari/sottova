import { useCallback, useEffect, useMemo, useState } from "react";
import { BrainCircuit, History as HistoryIcon, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { api } from "../../lib/server";
import { ConfirmDelete } from "../ConfirmDelete";
import { type Feedback, FeedbackView } from "../FeedbackView";
import { Markdown } from "../Markdown";
import { MeetingChat } from "../MeetingChat";
import { EmptyState, PageHeader, relativeDate, underlineTabs } from "./bits";

interface MeetingRow {
  id: string;
  title: string;
  mode: string;
  started_at: number;
  ended_at: number | null;
  summary: string | null;
}

interface MeetingDetail extends MeetingRow {
  feedback: Feedback | null;
  segmentos: { id: number; speaker: string; text: string; translation: string | null }[];
  respostas: { id: string; question: string; answer: string; rating: number | null }[];
}

const MODE_LABEL: Record<string, string> = {
  entrevista: "Entrevista",
  reuniao: "Reunião",
  audiencia: "Audiência",
};

function duration(r: MeetingRow): string | null {
  if (!r.ended_at) return null;
  const min = Math.max(1, Math.round((r.ended_at - r.started_at) / 60));
  return `${min} min`;
}

export function HistoryPage() {
  const [rows, setRows] = useState<MeetingRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<MeetingDetail | null>(null);
  const [filter, setFilter] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    api<MeetingRow[]>("/reunioes")
      .then((r) => {
        setRows(r);
        setSelected((s) => (s && r.some((x) => x.id === s) ? s : (r[0]?.id ?? null)));
      })
      .catch((e: unknown) => setMsg(String(e)));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    setDetail(null);
    if (!selected) return;
    api<MeetingDetail>(`/reunioes/${selected}`)
      .then(setDetail)
      .catch((e: unknown) => setMsg(String(e)));
  }, [selected]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? rows.filter((r) => r.title.toLowerCase().includes(q)) : rows;
  }, [rows, filter]);

  const remove = (id: string) =>
    api(`/reunioes/${id}`, { method: "DELETE" })
      .then(() => {
        if (selected === id) setSelected(null);
        load();
      })
      .catch((e: unknown) => setMsg(String(e)));

  return (
    <>
      <PageHeader
        title="Histórico"
        actions={
          rows.length > 0 && (
            <ConfirmDelete
              text="Apagar tudo"
              label="Apagar todo o histórico"
              onConfirm={() =>
                api("/reunioes", { method: "DELETE" })
                  .then(() => {
                    setSelected(null);
                    load();
                  })
                  .catch((e: unknown) => setMsg(String(e)))
              }
            />
          )
        }
      />
      {msg && <p className="border-b px-5 py-2 text-xs text-destructive">{msg}</p>}
      {rows.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title="Nenhuma reunião ainda">
          Quando você terminar a primeira, ela aparece aqui com resumo, transcrição e as respostas sugeridas.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex w-72 shrink-0 flex-col border-r">
            <div className="flex h-10 items-center gap-2 border-b px-3">
              <Search className="size-3.5 text-faint" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrar reuniões"
                aria-label="Filtrar reuniões"
                className="h-full flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
              />
            </div>
            <ul className="scroll-thin flex-1 overflow-y-auto p-1.5">
              {visible.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => setSelected(r.id)}
                    aria-current={selected === r.id ? "true" : undefined}
                    className={cn(
                      "w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised",
                      selected === r.id && "bg-raised",
                    )}
                  >
                    <span className="block truncate text-[13px] font-medium">{r.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      {MODE_LABEL[r.mode] ?? r.mode}
                      <span className="text-faint">·</span>
                      {relativeDate(r.started_at)}
                    </span>
                  </button>
                </li>
              ))}
              {visible.length === 0 && (
                <li className="px-3 py-4 text-xs text-muted-foreground">Nada encontrado.</li>
              )}
            </ul>
          </div>

          <div className="scroll-thin min-w-0 flex-1 overflow-y-auto">
            {detail ? (
              <Detail detail={detail} onDelete={() => remove(detail.id)} />
            ) : (
              <p className="p-8 text-xs text-muted-foreground">
                {selected ? "Carregando…" : "Escolha uma reunião."}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Detail({ detail, onDelete }: { detail: MeetingDetail; onDelete: () => Promise<unknown> }) {
  const [saved, setSaved] = useState(false);
  const d = duration(detail);
  return (
    <div className="mx-auto max-w-3xl px-8 py-7">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold tracking-tight">{detail.title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="outline" className="font-normal text-muted-foreground">
              {MODE_LABEL[detail.mode] ?? detail.mode}
            </Badge>
            <span>{new Date(detail.started_at * 1000).toLocaleString("pt-BR")}</span>
            {d && (
              <>
                <span className="text-faint">·</span>
                <span>{d}</span>
              </>
            )}
            <span className="text-faint">·</span>
            <span>{detail.respostas.length} respostas</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {detail.summary && (
            <Button
              variant="outline"
              size="sm"
              disabled={saved}
              onClick={() =>
                void api(`/reunioes/${detail.id}/salvar-memoria`, { method: "POST" }).then(() =>
                  setSaved(true),
                )
              }
            >
              <BrainCircuit /> {saved ? "Salvo" : "Salvar no cérebro"}
            </Button>
          )}
          <ConfirmDelete label={`Apagar ${detail.title}`} onConfirm={onDelete} />
        </div>
      </div>

      <Tabs defaultValue="resumo" className="mt-6 gap-0">
        <TabsList className={underlineTabs.list}>
          <TabsTrigger value="resumo" className={underlineTabs.trigger}>
            Resumo
          </TabsTrigger>
          <TabsTrigger value="respostas" className={underlineTabs.trigger}>
            Respostas
          </TabsTrigger>
          <TabsTrigger value="transcricao" className={underlineTabs.trigger}>
            Transcrição
          </TabsTrigger>
          {detail.mode === "entrevista" && (
            <TabsTrigger value="feedback" className={underlineTabs.trigger}>
              Feedback
            </TabsTrigger>
          )}
          <TabsTrigger value="perguntar" className={underlineTabs.trigger}>
            Perguntar
          </TabsTrigger>
        </TabsList>

        <TabsContent value="resumo" className="pt-5">
          {detail.summary ? (
            <div className="markdown text-[13.5px] leading-relaxed">
              <Markdown text={detail.summary} />
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">Esta reunião não tem resumo.</p>
          )}
        </TabsContent>

        <TabsContent value="respostas" className="space-y-4 pt-5">
          {detail.respostas.length === 0 && (
            <p className="text-[13px] text-muted-foreground">Nenhuma resposta sugerida nesta reunião.</p>
          )}
          {detail.respostas.map((r) => (
            <div key={r.id} className="rounded-lg border bg-card">
              <p className="border-b px-4 py-2.5 text-xs text-muted-foreground">{r.question}</p>
              <div className="border-l-2 border-primary px-4 py-3">
                <p className="script">{r.answer}</p>
              </div>
              {r.rating ? (
                <p className={cn("px-4 pb-2.5 text-xs", r.rating > 0 ? "text-ok" : "text-destructive")}>
                  {r.rating > 0 ? "Você marcou como boa" : "Você marcou como ruim"}
                </p>
              ) : null}
            </div>
          ))}
        </TabsContent>

        <TabsContent value="transcricao" className="space-y-2.5 pt-5">
          {detail.segmentos.length === 0 && (
            <p className="text-[13px] text-muted-foreground">Nada foi transcrito.</p>
          )}
          {detail.segmentos.map((s) => (
            <div key={s.id} className="grid grid-cols-[3.5rem_1fr] gap-3 text-[13px] leading-relaxed">
              <span
                className={cn(
                  "text-xs font-medium text-muted-foreground",
                  s.speaker === "Você" && "text-primary",
                )}
              >
                {s.speaker}
              </span>
              <span>
                {s.text}
                {s.translation && <span className="block text-muted-foreground italic">{s.translation}</span>}
              </span>
            </div>
          ))}
        </TabsContent>

        {detail.mode === "entrevista" && (
          <TabsContent value="feedback" className="pt-5">
            <FeedbackView meetingId={detail.id} initial={detail.feedback} />
          </TabsContent>
        )}

        <TabsContent value="perguntar" className="pt-3">
          <MeetingChat meetingId={detail.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
