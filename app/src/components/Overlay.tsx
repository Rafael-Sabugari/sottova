import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { EyeOff, Mic, Pause, Play, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { isTauri, native } from "../lib/native";
import { api } from "../lib/server";
import type { MeetingConfig, TranscriptLine } from "../lib/types";
import { useLive } from "../lib/useLive";
import { AnswerCardView } from "./AnswerCardView";
import { Assistant } from "./Assistant";
import { MeetingChat } from "./MeetingChat";
import { PanelView } from "./PanelView";

const QUICK_ASKS = ["Como respondo?", "Resume até agora", "Que pergunta posso fazer agora?"];
type Tab = "aovivo" | "painel" | "reuniao" | "assistente";

interface OverlayProps {
  /** Fora do Tauri (navegador), a janela principal passa o pedido de início direto. */
  startRequest?: { config: MeetingConfig; n: number } | null;
}

export function Overlay({ startRequest }: OverlayProps = {}) {
  const live = useLive();
  const { state } = live;
  const [tab, setTab] = useState<Tab>("aovivo");
  const [mode, setMode] = useState<MeetingConfig["mode"]>("entrevista");
  const [focusKey, setFocusKey] = useState(0);
  const [ask, setAsk] = useState("");
  const [showTranscript, setShowTranscript] = useState(true);
  const [saved, setSaved] = useState(false);
  const [said, setSaid] = useState("");
  const [shareTipSeen, setShareTipSeen] = useState(() => {
    try {
      return localStorage.getItem("sottova-dica-compartilhar") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (startRequest) {
      setMode(startRequest.config.mode);
      void live.start(startRequest.config);
    }
  }, [startRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isTauri()) return;
    const offs = [
      listen<MeetingConfig>("meeting:start", (e) => {
        setTab("aovivo");
        // já tem uma reunião rodando: não abre outra por cima (nem cria outra no histórico)
        if (activeRef.current) {
          setNotice("Já tem uma reunião em andamento. Pare esta antes de começar outra.");
          return;
        }
        setNotice("");
        setSaved(false);
        setMode(e.payload.mode);
        void live.start(e.payload);
      }),
      listen("assistant:open", () => {
        setTab("assistente");
        setFocusKey((k) => k + 1);
      }),
    ];
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, [live.start]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = state.status === "ouvindo" || state.status === "pausado" || state.status === "conectando";
  const activeRef = useRef(active);
  activeRef.current = active;
  const [notice, setNotice] = useState("");
  // A mais nova fica no topo; as anteriores descem e continuam à vista.
  const feed = [...state.cards].reverse();
  const latest = feed[0];

  const liveScroll = useRef<HTMLDivElement>(null);
  const cardCount = state.cards.length;
  useEffect(() => {
    if (cardCount > 0) liveScroll.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [cardCount]);
  const noAudio = state.status === "ouvindo" && state.audioOk === false;

  async function saveMemory() {
    if (!state.meetingId) return;
    await api(`/reunioes/${state.meetingId}/salvar-memoria`, { method: "POST" });
    setSaved(true);
  }

  function dismissTip() {
    setShareTipSeen(true);
    try {
      localStorage.setItem("sottova-dica-compartilhar", "1");
    } catch {
      /* sem armazenamento: só some nesta sessão */
    }
  }

  const statusLabel =
    state.status === "ouvindo"
      ? noAudio
        ? "Sem áudio"
        : "Ouvindo"
      : state.status === "pausado"
        ? "Pausado"
        : state.status === "conectando"
          ? "Conectando…"
          : state.status === "encerrando"
            ? "Encerrando…"
            : state.status === "encerrado"
              ? "Encerrada"
              : "Pronto";
  const tabs: [Tab, string][] = [
    ["aovivo", "Ao vivo"],
    ...(mode !== "entrevista" ? ([["painel", "Painel"]] as [Tab, string][]) : []),
    ...(state.meetingId ? ([["reuniao", "Esta reunião"]] as [Tab, string][]) : []),
    ["assistente", "Assistente"],
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden rounded-xl border bg-background text-[13px]">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-3" data-tauri-drag-region>
        <span
          role="status"
          className={cn(
            "flex h-6 items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap",
            state.status === "ouvindo" && !noAudio && "border-live/30 bg-live/10 text-live",
            (state.status === "pausado" || noAudio) && "border-caution/30 bg-caution/10 text-caution",
            !active && "text-muted-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              state.status === "ouvindo" && !noAudio
                ? "live-dot bg-live"
                : active
                  ? "bg-caution"
                  : "bg-faint",
            )}
          />
          {statusLabel}
          {active && <Elapsed running={state.status === "ouvindo"} />}
        </span>
        <span className="ml-auto flex items-center gap-0.5">
          {active &&
            (state.status === "ouvindo" ? (
              <IconBtn label="Pausar" onClick={() => void live.pause()}>
                <Pause />
              </IconBtn>
            ) : (
              <IconBtn label="Continuar" onClick={() => void live.resume()}>
                <Play />
              </IconBtn>
            ))}
          {active && (
            <IconBtn
              label="Parar e resumir"
              className="hover:text-destructive"
              onClick={() => void live.stop()}
            >
              <Square />
            </IconBtn>
          )}
          <IconBtn label="Esconder (⌃⌘H)" onClick={() => void native.hideOverlay()}>
            <EyeOff />
          </IconBtn>
        </span>
      </header>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-0 flex-1 gap-0">
        <TabsList className="h-9 w-full shrink-0 justify-start gap-4 rounded-none border-b bg-transparent px-3 py-0">
          {tabs.map(([v, l]) => (
            <TabsTrigger
              key={v}
              value={v}
              className="h-9 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 text-xs text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-primary dark:data-[state=active]:bg-transparent"
            >
              {l}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="assistente" className="scroll-thin overflow-y-auto">
          <Assistant autoFocusKey={focusKey} />
        </TabsContent>
        <TabsContent value="painel" className="scroll-thin overflow-y-auto px-3 py-3">
          <PanelView panel={state.panel} />
        </TabsContent>
        <TabsContent value="reuniao" className="scroll-thin overflow-y-auto">
          {state.meetingId && <MeetingChat meetingId={state.meetingId} />}
        </TabsContent>

        <TabsContent value="aovivo" className="flex min-h-0 flex-col">
          {active && <TheySaid lines={state.lines} />}
          <div ref={liveScroll} className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
            {state.errors.map((e) => (
              <div
                key={e}
                className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
              >
                {e}
              </div>
            ))}

            {notice && active && (
              <div className="rounded-md border border-caution/30 bg-caution/5 px-3 py-2 text-xs text-caution">
                {notice}
              </div>
            )}

            {(state.reconnecting ?? []).length > 0 && (
              <div className="rounded-md border border-caution/30 bg-caution/5 px-3 py-2 text-xs text-caution">
                Transcrição reconectando ({state.reconnecting?.join(" e ")})… o áudio desses segundos pode
                faltar.
              </div>
            )}

            {active && !shareTipSeen && (
              <div className="flex gap-2 rounded-md border bg-card px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                <span className="flex-1">
                  Vai compartilhar a tela? Compartilhe <span className="text-foreground">uma janela</span>,
                  não a tela inteira. <Kbd>⌃⌘H</Kbd> esconde o overlay na hora.
                </span>
                <button className="self-start text-primary hover:underline" onClick={dismissTip}>
                  Entendi
                </button>
              </div>
            )}

            {state.status === "parado" && (
              <div className="flex flex-col items-center gap-2 py-14 text-center">
                <Mic className="size-5 text-faint" />
                <p className="text-xs text-muted-foreground">
                  Inicie uma reunião na janela principal.
                  <br />A captura só começa quando você mandar.
                </p>
              </div>
            )}

            {active && !latest && state.errors.length === 0 && (
              <p className="py-10 text-center text-xs text-muted-foreground">
                Ouvindo. Quando fizerem uma pergunta, a resposta aparece aqui.
              </p>
            )}

            {state.status === "encerrado" && (
              <section className="space-y-3 rounded-lg border bg-card p-3.5">
                <h3 className="text-sm font-semibold">{state.summary?.titulo ?? "Reunião encerrada"}</h3>
                {state.summary ? (
                  <>
                    <p className="leading-relaxed text-muted-foreground">{state.summary.resumo}</p>
                    {state.summary.decisoes.length > 0 && (
                      <SummaryList title="Decisões" items={state.summary.decisoes} />
                    )}
                    {state.summary.proximos_passos.length > 0 && (
                      <SummaryList title="Próximos passos" items={state.summary.proximos_passos} />
                    )}
                    <Button size="sm" variant="outline" disabled={saved} onClick={() => void saveMemory()}>
                      {saved ? "Salvo no segundo cérebro" : "Salvar no segundo cérebro"}
                    </Button>
                  </>
                ) : (
                  <p className="text-muted-foreground">Sem resumo: nada foi transcrito ou o resumo falhou.</p>
                )}
              </section>
            )}

            {feed.length > 0 && (
              <div className="space-y-2">
                {feed.map((c, i) => (
                  <AnswerCardView
                    key={c.id}
                    card={c}
                    prominent={i === 0}
                    onRate={(r) => c.answerId && void live.rate(c.id, c.answerId, r)}
                  />
                ))}
              </div>
            )}

            {state.lines.length > 0 && (
              <section>
                <button
                  className="text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => setShowTranscript((s) => !s)}
                >
                  {showTranscript ? "Esconder transcrição" : "Mostrar transcrição"}
                </button>
                {showTranscript && (
                  <div className="mt-2 space-y-1.5">
                    {state.lines.slice(-8).map((l) => (
                      <div key={l.key} className="grid grid-cols-[2.75rem_1fr] gap-2 text-xs leading-relaxed">
                        <span className={cn("text-faint", l.speaker === "Você" && "text-primary")}>
                          {l.speaker}
                        </span>
                        <span className={cn(!l.final && "text-muted-foreground")}>
                          {l.text}
                          {l.translation && (
                            <span className="block text-muted-foreground italic">{l.translation}</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>

          {active && (
            <div className="shrink-0 space-y-2 border-t px-3 py-2.5">
              {state.stt === "manual" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (said.trim()) live.inject(said.trim());
                    setSaid("");
                  }}
                >
                  <input
                    value={said}
                    onChange={(e) => setSaid(e.target.value)}
                    placeholder="Sem transcrição: digite o que o outro lado disse e ↵"
                    aria-label="Fala do outro lado"
                    className="h-8 w-full rounded-md border bg-card px-2.5 text-xs outline-none placeholder:text-faint focus:border-primary/60"
                  />
                </form>
              )}
              <div className="flex gap-1.5 overflow-x-auto">
                {QUICK_ASKS.map((q) => (
                  <button
                    type="button"
                    key={q}
                    onClick={() => live.ask(q)}
                    className="h-6 shrink-0 rounded-full border bg-card px-2.5 text-[11px] text-muted-foreground transition-colors hover:border-input hover:text-foreground"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form
                className="flex h-9 items-center gap-2 rounded-lg border bg-card px-2.5 focus-within:border-primary/60"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ask.trim()) live.ask(ask.trim());
                  setAsk("");
                }}
              >
                <Sparkles className="size-3.5 shrink-0 text-primary" />
                <input
                  value={ask}
                  onChange={(e) => setAsk(e.target.value)}
                  placeholder="Pergunte direto ao copiloto"
                  aria-label="Pergunta direta ao copiloto"
                  className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
                />
                <Kbd>↵</Kbd>
              </form>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-raised hover:text-foreground [&_svg]:size-3.5",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Fixo no topo: as últimas falas do outro lado, já traduzidas, com o original embaixo. */
function TheySaid({ lines }: { lines: TranscriptLine[] }) {
  const recent = lines
    .filter((l) => l.speaker === "Eles" && l.translation)
    .slice(-2)
    .reverse(); // a mais nova em cima
  if (recent.length === 0) return null;
  return (
    <section
      aria-label="O que eles disseram, traduzido"
      aria-live="polite"
      className="scroll-thin max-h-36 shrink-0 space-y-1.5 overflow-y-auto border-b bg-card px-3 py-2"
    >
      {recent.map((l, i) => (
        <div key={l.key} className={cn("leading-relaxed", i > 0 && "opacity-60")}>
          <p className="text-[13px]">
            <span className="text-faint">Eles · </span>
            {l.translation}
          </p>
          <p className="text-[11px] text-muted-foreground">{l.text}</p>
        </div>
      ))}
    </section>
  );
}

function SummaryList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h4 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h4>
      <ul className="space-y-1">
        {items.map((d) => (
          <li key={d} className="flex gap-2">
            <span className="mt-[7px] size-1 shrink-0 rounded-full bg-primary" />
            {d}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Tempo desde o início da captura (para enquanto pausado). */
function Elapsed({ running }: { running: boolean }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [running]);
  const m = Math.floor(secs / 60);
  return (
    <span className="tabular-nums opacity-80">
      {m}:{String(secs % 60).padStart(2, "0")}
    </span>
  );
}
