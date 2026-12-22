import { useCallback, useEffect, useState } from "react";
import { emitTo } from "@tauri-apps/api/event";
import { BriefcaseBusiness, Check, CircleAlert, Info, Mic, Scale, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { isTauri, native } from "../../lib/native";
import { api } from "../../lib/server";
import type { MeetingConfig, Mode } from "../../lib/types";
import { Overlay } from "../Overlay";
import { FieldTitle, PageBody, PageHeader } from "./bits";
import type { Health } from "./health";

const MODES: { key: Mode; label: string; hint: string; icon: typeof Mic }[] = [
  { key: "entrevista", label: "Entrevista", hint: "Você é o candidato", icon: BriefcaseBusiness },
  { key: "reuniao", label: "Reunião", hint: "Trabalho, vendas, aula", icon: Users },
  { key: "audiencia", label: "Audiência", hint: "Com os documentos do caso", icon: Scale },
];

// Lista padrão; a lista real vem do servidor (/modos), que liga cada tipo ao template original.
const DEFAULT_SUBMODES: Record<Mode, [string, string][]> = {
  entrevista: [["geral", "Geral"]],
  reuniao: [["geral", "Geral"]],
  audiencia: [["geral", "Audiência"]],
};

const LANGS: [string, string][] = [
  ["pt", "Português"],
  ["en", "Inglês"],
  ["es", "Espanhol"],
];

export function NewMeetingPage({ health }: { health: Health }) {
  const [config, setConfig] = useState<MeetingConfig>({
    mode: "entrevista",
    submode: "geral",
    language: "pt",
    stt_language: "multi",
    translate_to: "pt",
    title: "",
    documents: "",
    panel: true,
  });
  const [browserStart, setBrowserStart] = useState<{ config: MeetingConfig; n: number } | null>(null);
  const [submodes, setSubmodes] = useState(DEFAULT_SUBMODES);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    api<Record<Mode, { submodos: [string, string][] }>>("/modos")
      .then((m) =>
        setSubmodes({
          entrevista: m.entrevista.submodos,
          reuniao: m.reuniao.submodos,
          audiencia: m.audiencia?.submodos ?? DEFAULT_SUBMODES.audiencia,
        }),
      )
      .catch(() => undefined);
  }, []);
  const set = (patch: Partial<MeetingConfig>) => setConfig((c) => ({ ...c, ...patch }));

  const start = useCallback(async () => {
    const cfg = {
      ...config,
      title: config.title.trim() || (config.mode === "entrevista" ? "Entrevista" : "Reunião"),
    };
    if (isTauri()) {
      await native.showOverlay();
      await emitTo("overlay", "meeting:start", cfg);
    } else {
      setBrowserStart((s) => ({ config: cfg, n: (s?.n ?? 0) + 1 }));
    }
    setStarted(true);
    setTimeout(() => setStarted(false), 2500);
  }, [config]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void start();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [start]);

  const cfg = health.config;

  return (
    <>
      <PageHeader
        title="Nova reunião"
        actions={
          <Button size="sm" onClick={() => void start()}>
            <Mic /> {started ? "Abrindo o overlay…" : "Iniciar e ouvir"}
            <Kbd className="ml-1 bg-primary-foreground/15 text-primary-foreground">⌘↵</Kbd>
          </Button>
        }
      />
      <PageBody>
        <div className="mx-auto grid max-w-5xl gap-10 px-8 py-8 lg:grid-cols-[minmax(0,1fr)_260px]">
          <div className="space-y-7">
            <input
              value={config.title}
              onChange={(e) => set({ title: e.target.value })}
              placeholder={config.mode === "entrevista" ? "Entrevista sem título" : "Reunião sem título"}
              aria-label="Título"
              className="w-full bg-transparent text-2xl font-semibold tracking-tight outline-none placeholder:text-faint"
            />

            <div>
              <FieldTitle>Modo</FieldTitle>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Modo">
                {MODES.map((m) => {
                  const active = config.mode === m.key;
                  return (
                    <button
                      key={m.key}
                      role="radio"
                      aria-checked={active}
                      onClick={() => set({ mode: m.key, submode: "geral" })}
                      className={cn(
                        "flex flex-col items-start gap-2 rounded-lg border bg-card p-3 text-left transition-colors hover:border-input",
                        active && "border-primary/60 bg-accent",
                      )}
                    >
                      <m.icon className={cn("size-4 text-muted-foreground", active && "text-primary")} />
                      <span>
                        <span className="block text-[13px] font-medium">{m.label}</span>
                        <span className="block text-xs text-muted-foreground">{m.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {submodes[config.mode].length > 1 && (
              <div>
                <FieldTitle>Tipo</FieldTitle>
                <div className="flex flex-wrap gap-1.5">
                  {submodes[config.mode].map(([v, l]) => (
                    <button
                      key={v}
                      onClick={() => set({ submode: v })}
                      aria-pressed={config.submode === v}
                      className={cn(
                        "h-7 rounded-full border px-3 text-xs text-muted-foreground transition-colors hover:border-input hover:text-foreground",
                        config.submode === v && "border-primary/60 bg-accent text-accent-foreground",
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <FieldTitle>
                {config.mode === "audiencia" ? "Documentos do caso" : "Documentos desta reunião"}
              </FieldTitle>
              <Textarea
                value={config.documents}
                onChange={(e) => set({ documents: e.target.value })}
                placeholder={
                  config.mode === "audiencia"
                    ? "Cole petições, contratos e decisões. As respostas citam este material."
                    : "Opcional: cole a pauta, o ticket ou a descrição da vaga."
                }
                rows={5}
                className="bg-card"
              />
            </div>

            <div>
              <FieldTitle>Opções</FieldTitle>
              <div className="divide-y rounded-lg border bg-card">
                <OptionRow label="Idioma das respostas">
                  <NativeSelect
                    size="sm"
                    value={config.language}
                    onChange={(e) => set({ language: e.target.value })}
                    aria-label="Idioma das respostas"
                  >
                    {LANGS.map(([v, l]) => (
                      <NativeSelectOption key={v} value={v}>
                        {l}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </OptionRow>
                <OptionRow
                  label="Traduzir a conversa para"
                  hint="O que os outros falam e as respostas, quando estiverem em outro idioma"
                >
                  <NativeSelect
                    size="sm"
                    value={config.translate_to ?? ""}
                    onChange={(e) => set({ translate_to: e.target.value || null })}
                    aria-label="Traduzir para"
                  >
                    <NativeSelectOption value="">Não traduzir</NativeSelectOption>
                    {LANGS.map(([v, l]) => (
                      <NativeSelectOption key={v} value={v}>
                        {l}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </OptionRow>
                {config.mode !== "entrevista" && (
                  <OptionRow label="Painel ao vivo" hint="O que dizer, ações, glossário e correções">
                    <Switch
                      checked={config.panel}
                      onCheckedChange={(v) => set({ panel: v })}
                      aria-label="Painel ao vivo"
                    />
                  </OptionRow>
                )}
              </div>
            </div>
          </div>

          <aside className="space-y-3 lg:pt-12">
            <div className="rounded-lg border bg-card p-4">
              <h2 className="mb-3 text-xs font-medium text-muted-foreground">Antes de começar</h2>
              <ul className="space-y-2.5 text-[13px]">
                <Check3 ok={cfg?.deepgram_configurada} label="Transcrição" />
                <Check3 ok={cfg?.anthropic_configurada} label="Respostas" />
                <li className="flex gap-2 text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Na primeira vez, o macOS pede para o Sottova gravar o áudio do sistema e usar o microfone.
                  </span>
                </li>
                <li className="flex gap-2 text-muted-foreground">
                  <Info className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    Compartilhe uma janela, não a tela inteira. <Kbd>⌃⌘H</Kbd> esconde o overlay.
                  </span>
                </li>
              </ul>
            </div>
            <p className="px-1 text-xs leading-relaxed text-faint">
              Nenhum bot entra na chamada. O áudio não é guardado, e você pausa ou para no overlay.
            </p>
          </aside>
        </div>
        {!isTauri() && browserStart && (
          <div className="mx-8 mb-8 h-[600px] w-[440px]">
            <Overlay startRequest={browserStart} />
          </div>
        )}
      </PageBody>
    </>
  );
}

function OptionRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-4 px-3.5 py-2">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="w-44 shrink-0 [&_select]:w-full">{children}</div>
    </div>
  );
}

function Check3({ ok, label }: { ok: boolean | undefined; label: string }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? (
        <Check className="size-3.5 text-ok" />
      ) : (
        <CircleAlert className={cn("size-3.5", ok === false ? "text-caution" : "text-faint")} />
      )}
      <span className={cn(!ok && "text-muted-foreground")}>{label}</span>
      <span className="ml-auto text-xs text-faint">{ok ? "pronta" : ok === false ? "sem chave" : "…"}</span>
    </li>
  );
}
