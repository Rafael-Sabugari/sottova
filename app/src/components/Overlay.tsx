import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { EyeOff, Pause, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { isTauri, native } from "../lib/native";
import { api } from "../lib/server";
import type { MeetingConfig } from "../lib/types";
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

  const active = state.status === "ouvindo" || state.status === "pausado";
  const latest = state.cards.at(-1);
  const older = state.cards.slice(0, -1).reverse();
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

  return (
    <div className="flex h-screen flex-col overflow-hidden rounded-xl border bg-background/95 backdrop-blur">
      <header className="flex items-center gap-2 px-3 pt-2.5 pb-1.5" data-tauri-drag-region>
        <span
          role="status"
          className={cn(
            "flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap",
            state.status === "ouvindo" && !noAudio && "text-live",
            (state.status === "pausado" || noAudio) && "text-caution",
            (state.status === "parado" || state.status === "encerrado") && "text-foreground",
          )}
        >
          {state.status === "ouvindo" && (
            <span
              aria-hidden
              className={cn("size-2 rounded-full", noAudio ? "border border-caution" : "live-dot bg-live")}
            />
          )}
          {state.status === "ouvindo" && (noAudio ? "Sem áudio" : "Ouvindo")}
          {state.status === "pausado" && "Pausado"}
          {state.status === "conectando" && "Conectando…"}
          {state.status === "encerrando" && "Encerrando…"}
          {(state.status === "parado" || state.status === "encerrado") && "Sottova"}
        </span>
        <span className="ml-auto flex gap-1">
          {active &&
            (state.status === "ouvindo" ? (
              <Button variant="outline" size="xs" onClick={() => void live.pause()}>
                <Pause /> Pausar
              </Button>
            ) : (
              <Button variant="outline" size="xs" onClick={() => void live.resume()}>
                <Play /> Continuar
              </Button>
            ))}
          {active && (
            <Button variant="outline" size="xs" className="text-destructive" onClick={() => void live.stop()}>
              <Square /> Parar
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Esconder"
            onClick={() => void native.hideOverlay()}
          >
            <EyeOff />
          </Button>
        </span>
      </header>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="min-h-0 flex-1 gap-0">
        <TabsList className="mx-3 h-8 w-auto justify-start bg-transparent p-0">
          <TabsTrigger value="aovivo" className="flex-none px-2.5 text-xs data-[state=active]:text-cue">
            Ao vivo
          </TabsTrigger>
          {mode !== "entrevista" && (
            <TabsTrigger value="painel" className="flex-none px-2.5 text-xs data-[state=active]:text-cue">
              Painel
            </TabsTrigger>
          )}
          {state.meetingId && (
            <TabsTrigger value="reuniao" className="flex-none px-2.5 text-xs data-[state=active]:text-cue">
              Esta reunião
            </TabsTrigger>
          )}
          <TabsTrigger value="assistente" className="flex-none px-2.5 text-xs data-[state=active]:text-cue">
            Assistente
          </TabsTrigger>
        </TabsList>

        <TabsContent value="assistente" className="overflow-y-auto border-t">
          <Assistant autoFocusKey={focusKey} />
        </TabsContent>
        <TabsContent value="painel" className="overflow-y-auto border-t px-4 py-3">
          <PanelView panel={state.panel} />
        </TabsContent>
        <TabsContent value="reuniao" className="overflow-y-auto border-t">
          {state.meetingId && <MeetingChat meetingId={state.meetingId} />}
        </TabsContent>

        <TabsContent value="aovivo" className="overflow-y-auto border-t px-4 py-2">
          {state.errors.map((e) => (
            <p key={e} className="py-1 text-sm text-destructive">
              {e}
            </p>
          ))}

          {active && !shareTipSeen && (
            <div className="my-2 rounded-md border border-caution/30 bg-caution/5 px-3 py-2 text-xs leading-relaxed">
              Vai compartilhar a tela? Compartilhe <b>uma janela</b>, não a tela inteira: no macOS atual, o
              Zoom, o Teams e o Chrome podem mostrar o overlay numa tela inteira. <Kbd>⌃⌘H</Kbd> esconde o
              overlay na hora.{" "}
              <button
                className="font-medium text-cue underline-offset-2 hover:underline"
                onClick={dismissTip}
              >
                Entendi
              </button>
            </div>
          )}

          {state.status === "parado" && (
            <p className="py-6 text-sm text-muted-foreground">
              Inicie uma reunião na janela principal. A captura só começa quando você mandar.
            </p>
          )}

          {state.status === "encerrado" && (
            <section className="space-y-2 py-3 text-sm">
              <h3 className="text-base font-semibold">{state.summary?.titulo ?? "Reunião encerrada"}</h3>
              {state.summary ? (
                <>
                  <p className="leading-relaxed">{state.summary.resumo}</p>
                  {state.summary.decisoes.length > 0 && (
                    <>
                      <h4 className="pt-1 text-xs font-semibold text-muted-foreground">Decisões</h4>
                      <ul className="list-disc space-y-0.5 pl-5">
                        {state.summary.decisoes.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {state.summary.proximos_passos.length > 0 && (
                    <>
                      <h4 className="pt-1 text-xs font-semibold text-muted-foreground">Próximos passos</h4>
                      <ul className="list-disc space-y-0.5 pl-5">
                        {state.summary.proximos_passos.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <Button size="sm" disabled={saved} onClick={() => void saveMemory()}>
                    {saved ? "Salvo no segundo cérebro" : "Salvar no segundo cérebro"}
                  </Button>
                </>
              ) : (
                <p className="text-muted-foreground">Sem resumo: nada foi transcrito ou o resumo falhou.</p>
              )}
            </section>
          )}

          {latest && (
            <AnswerCardView
              card={latest}
              prominent
              onRate={(r) => latest.answerId && void live.rate(latest.id, latest.answerId, r)}
            />
          )}

          {active && (
            <form
              className="space-y-1.5 py-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (ask.trim()) live.ask(ask.trim());
                setAsk("");
              }}
            >
              <Input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                placeholder="Pergunte direto ao copiloto"
                aria-label="Pergunta direta ao copiloto"
                className="h-8 text-sm md:text-sm"
              />
              <div className="flex flex-wrap gap-1">
                {QUICK_ASKS.map((q) => (
                  <Button type="button" variant="secondary" size="xs" key={q} onClick={() => live.ask(q)}>
                    {q}
                  </Button>
                ))}
              </div>
            </form>
          )}

          {active && state.stt === "manual" && (
            <form
              className="flex gap-1.5 py-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (said.trim()) live.inject(said.trim());
                setSaid("");
              }}
            >
              <Input
                value={said}
                onChange={(e) => setSaid(e.target.value)}
                placeholder="Sem transcrição: digite o que o outro lado disse"
                aria-label="Fala do outro lado"
                className="h-8 text-sm md:text-sm"
              />
              <Button type="submit" variant="outline" size="sm">
                Enviar fala
              </Button>
            </form>
          )}

          {state.lines.length > 0 && (
            <section className="mt-2 border-t pt-2">
              <button
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setShowTranscript((s) => !s)}
              >
                {showTranscript ? "Esconder transcrição" : "Mostrar transcrição"}
              </button>
              {showTranscript && (
                <div className="mt-1 space-y-1">
                  {state.lines.slice(-8).map((l) => (
                    <p
                      key={l.key}
                      className={cn("text-[13px] leading-snug", !l.final && "text-muted-foreground")}
                    >
                      <span className={cn("font-semibold", l.speaker === "Você" && "text-cue")}>
                        {l.speaker}
                      </span>{" "}
                      {l.text}
                      {l.translation && (
                        <span className="text-muted-foreground italic"> — {l.translation}</span>
                      )}
                    </p>
                  ))}
                </div>
              )}
            </section>
          )}

          {older.length > 0 && (
            <details className="mt-2 border-t pt-2">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                Respostas anteriores ({older.length})
              </summary>
              {older.map((c) => (
                <AnswerCardView
                  key={c.id}
                  card={c}
                  onRate={(r) => c.answerId && void live.rate(c.id, c.answerId, r)}
                />
              ))}
            </details>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
