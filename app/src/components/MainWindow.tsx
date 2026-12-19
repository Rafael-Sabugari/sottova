import { type ReactNode, useCallback, useEffect, useState } from "react";
import { emitTo } from "@tauri-apps/api/event";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import {
  Brain as BrainIcon,
  History as HistoryIcon,
  MessageSquare,
  Mic,
  Settings2,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  checkProfile,
  PROFILE_LIMIT_INTERVIEW,
  PROFILE_LIMIT_MEETING,
  PROFILE_TEMPLATE,
} from "../lib/profile";
import { isTauri, native } from "../lib/native";
import { api } from "../lib/server";
import type { MeetingConfig, Mode } from "../lib/types";
import { Assistant } from "./Assistant";
import { ConfirmDelete } from "./ConfirmDelete";
import { type Feedback, FeedbackView } from "./FeedbackView";
import { MeetingChat } from "./MeetingChat";
import { Markdown } from "./Markdown";
import { Overlay } from "./Overlay";

type Section = "reuniao" | "contexto" | "historico" | "cerebro" | "assistente" | "config";

const SECTIONS: [Section, string, typeof Mic][] = [
  ["reuniao", "Nova reunião", Mic],
  ["contexto", "Meu contexto", UserRound],
  ["historico", "Histórico", HistoryIcon],
  ["cerebro", "Segundo cérebro", BrainIcon],
  ["assistente", "Assistente", MessageSquare],
  ["config", "Configuração", Settings2],
];

// Lista padrão; a lista real vem do servidor (/modos), que liga cada submodo ao template original.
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

function Page({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="max-w-[720px] space-y-6">
      <header className="space-y-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        {intro && <p className="max-w-[64ch] text-sm leading-relaxed text-muted-foreground">{intro}</p>}
      </header>
      {children}
    </div>
  );
}

export function MainWindow() {
  const [section, setSection] = useState<Section>("reuniao");
  return (
    <div className="flex min-h-screen">
      <aside className="flex w-52 shrink-0 flex-col gap-0.5 border-r px-3 py-5">
        <h1 className="mb-5 px-2 font-[family-name:var(--font-script)] text-2xl font-medium italic">
          Sottova
        </h1>
        {SECTIONS.map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setSection(key)}
            aria-current={section === key ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              section === key && "bg-accent font-medium text-accent-foreground",
            )}
          >
            <Icon className="size-4" />
            {label}
          </button>
        ))}
      </aside>
      <main className="flex-1 px-10 py-8">
        {section === "reuniao" && <NewMeeting />}
        {section === "contexto" && <Profile />}
        {section === "historico" && <History />}
        {section === "cerebro" && <Brain />}
        {section === "assistente" && (
          <Page
            title="Assistente"
            intro={
              <>
                Pergunte sobre suas reuniões e notas, ou qualquer outra coisa. Abre também com{" "}
                <Kbd>⌘⇧Espaço</Kbd> (no Windows, <Kbd>Ctrl+Shift+Espaço</Kbd>) em cima de qualquer app.
              </>
            }
          >
            <div className="-mx-4">
              <Assistant />
            </div>
          </Page>
        )}
        {section === "config" && <Settings />}
      </main>
    </div>
  );
}

function NewMeeting() {
  const [config, setConfig] = useState<MeetingConfig>({
    mode: "entrevista",
    submode: "geral",
    language: "pt",
    stt_language: "multi",
    translate_to: null,
    title: "",
    documents: "",
    panel: true,
  });
  const [browserStart, setBrowserStart] = useState<{ config: MeetingConfig; n: number } | null>(null);
  const [submodes, setSubmodes] = useState(DEFAULT_SUBMODES);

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

  async function start() {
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
  }

  return (
    <Page
      title="Nova reunião"
      intro="O Sottova ouve o áudio do computador (o que os outros falam) e o seu microfone, e sugere o que dizer. Nenhum bot entra na chamada e o áudio não é guardado."
    >
      <FieldGroup className="gap-5">
        <Field>
          <FieldLabel htmlFor="titulo">Título</FieldLabel>
          <Input
            id="titulo"
            value={config.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Ex.: Entrevista na Acme"
          />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="modo">Modo</FieldLabel>
            <NativeSelect
              id="modo"
              className="w-full"
              value={config.mode}
              onChange={(e) => set({ mode: e.target.value as Mode, submode: "geral" })}
            >
              <NativeSelectOption value="entrevista">Entrevista (eu sou o candidato)</NativeSelectOption>
              <NativeSelectOption value="reuniao">Reunião de trabalho</NativeSelectOption>
              <NativeSelectOption value="audiencia">Audiência jurídica</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="tipo">Tipo</FieldLabel>
            <NativeSelect
              id="tipo"
              className="w-full"
              value={config.submode}
              onChange={(e) => set({ submode: e.target.value })}
            >
              {submodes[config.mode].map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="idioma">Idioma das respostas</FieldLabel>
            <NativeSelect
              id="idioma"
              className="w-full"
              value={config.language}
              onChange={(e) => set({ language: e.target.value })}
            >
              {LANGS.map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="traducao">Traduzir transcrição e respostas para</FieldLabel>
            <NativeSelect
              id="traducao"
              className="w-full"
              value={config.translate_to ?? ""}
              onChange={(e) => set({ translate_to: e.target.value || null })}
            >
              <NativeSelectOption value="">Não traduzir</NativeSelectOption>
              {LANGS.map(([v, l]) => (
                <NativeSelectOption key={v} value={v}>
                  {l}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="documentos">
            {config.mode === "audiencia" ? "Documentos do caso" : "Documentos desta reunião"}
          </FieldLabel>
          <Textarea
            id="documentos"
            value={config.documents}
            onChange={(e) => set({ documents: e.target.value })}
            placeholder="Cole aqui o texto"
            rows={5}
          />
          <FieldDescription>
            {config.mode === "audiencia"
              ? "Petições, contratos e decisões. As respostas citam este material."
              : "Opcional: pauta, ticket ou descrição da vaga."}
          </FieldDescription>
        </Field>
        {config.mode !== "entrevista" && (
          <Field orientation="horizontal">
            <Switch id="painel" checked={config.panel} onCheckedChange={(v) => set({ panel: v })} />
            <FieldLabel htmlFor="painel" className="font-normal">
              Painel ao vivo: o que dizer, ações, glossário e correções
            </FieldLabel>
          </Field>
        )}
      </FieldGroup>
      <div className="flex items-center gap-4">
        <Button size="lg" onClick={() => void start()}>
          <Mic /> Iniciar e ouvir
        </Button>
        <p className="text-xs text-muted-foreground">
          Você pode pausar ou parar a qualquer momento no overlay.
        </p>
      </div>
      {!isTauri() && browserStart && (
        <div className="h-[600px] w-[440px]">
          <Overlay startRequest={browserStart} />
        </div>
      )}
    </Page>
  );
}

function Profile() {
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState("");

  useEffect(() => {
    api<{ texto: string }>("/perfil")
      .then((r) => setText(r.texto))
      .catch((e: unknown) => setStatus(String(e)));
  }, []);

  if (text === null) return <p className="text-sm text-muted-foreground">{status || "Carregando…"}</p>;
  const check = checkProfile(text);

  async function save() {
    await api("/perfil", { method: "PUT", body: JSON.stringify({ texto: text }) });
    setStatus("Salvo neste computador.");
  }

  return (
    <Page
      title="Meu contexto"
      intro="Escreva só fatos: experiência, projetos, histórias reais, remuneração, o que é experiência de verdade e o que é só conhecimento. Regras de estilo, tamanho ou idioma atrapalham, porque o app já cuida disso. Fica só neste computador."
    >
      {!text.trim() && (
        <Button variant="outline" size="sm" onClick={() => setText(PROFILE_TEMPLATE)}>
          Começar pelo modelo de seções
        </Button>
      )}
      <Textarea
        className="min-h-[360px] font-mono text-[13px] leading-relaxed"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setStatus("");
        }}
        aria-label="Meu contexto"
      />
      <p
        className={cn(
          "text-xs",
          check.overInterview
            ? "text-destructive"
            : check.overMeeting
              ? "text-caution"
              : "text-muted-foreground",
        )}
      >
        {check.chars.toLocaleString("pt-BR")} caracteres. Entram até{" "}
        {PROFILE_LIMIT_INTERVIEW.toLocaleString("pt-BR")} na entrevista e{" "}
        {PROFILE_LIMIT_MEETING.toLocaleString("pt-BR")} nos outros modos
        {check.overInterview
          ? "; o final vai ser cortado."
          : check.overMeeting
            ? "; em reuniões, o final é cortado."
            : "."}
      </p>
      {check.styleWarnings.length > 0 && (
        <div className="rounded-md border border-caution/30 bg-caution/5 px-3 py-2 text-xs">
          Estas linhas parecem regras de estilo e podem atrapalhar as respostas:
          <ul className="mt-1 list-disc pl-5">
            {check.styleWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()}>Salvar</Button>
        <span className="text-xs text-muted-foreground">{status}</span>
      </div>
    </Page>
  );
}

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

function History() {
  const [rows, setRows] = useState<MeetingRow[]>([]);
  const [open, setOpen] = useState<MeetingDetail | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => {
    api<MeetingRow[]>("/reunioes")
      .then(setRows)
      .catch((e: unknown) => setMsg(String(e)));
  }, []);
  useEffect(load, [load]);

  if (open) {
    return (
      <Page title={open.title}>
        <ConfirmDelete
          text="Apagar esta reunião"
          label={`Apagar ${open.title}`}
          onConfirm={() =>
            api(`/reunioes/${open.id}`, { method: "DELETE" })
              .then(() => {
                setOpen(null);
                load();
              })
              .catch((e: unknown) => setMsg(String(e)))
          }
        />
        <Button variant="ghost" size="sm" className="-mt-4 -ml-3" onClick={() => setOpen(null)}>
          Voltar ao histórico
        </Button>
        {open.summary ? (
          <div className="text-sm leading-relaxed">
            <Markdown text={open.summary} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Esta reunião não tem resumo.</p>
        )}
        {open.summary && (
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void api(`/reunioes/${open.id}/salvar-memoria`, { method: "POST" }).then(() =>
                  setMsg("Salvo no segundo cérebro."),
                )
              }
            >
              Salvar no segundo cérebro
            </Button>
            <span className="text-xs text-muted-foreground">{msg}</span>
          </div>
        )}
        {open.mode === "entrevista" && (
          <>
            <Separator />
            <FeedbackView meetingId={open.id} initial={open.feedback} />
          </>
        )}
        <Separator />
        <section className="space-y-2">
          <h3 className="text-base font-semibold">Perguntar sobre esta reunião</h3>
          <div className="-mx-4">
            <MeetingChat meetingId={open.id} />
          </div>
        </section>
        {open.respostas.length > 0 && (
          <>
            <Separator />
            <section className="space-y-4">
              <h3 className="text-base font-semibold">Perguntas e respostas</h3>
              {open.respostas.map((r) => (
                <div key={r.id} className="space-y-1">
                  <p className="text-xs text-muted-foreground">{r.question}</p>
                  <div className="border-l-2 border-cue pl-3">
                    <p className="script text-base">{r.answer}</p>
                  </div>
                  {r.rating ? (
                    <p className="pl-3.5 text-xs text-muted-foreground">
                      {r.rating > 0 ? "Você marcou como boa" : "Você marcou como ruim"}
                    </p>
                  ) : null}
                </div>
              ))}
            </section>
          </>
        )}
        <Separator />
        <section className="space-y-1.5">
          <h3 className="text-base font-semibold">Transcrição</h3>
          {open.segmentos.map((s) => (
            <p key={s.id} className="text-sm leading-snug">
              <span className={cn("font-semibold", s.speaker === "Você" && "text-cue")}>{s.speaker}</span>{" "}
              {s.text}
            </p>
          ))}
        </section>
      </Page>
    );
  }

  return (
    <Page title="Histórico">
      {msg && <p className="text-sm text-destructive">{msg}</p>}
      {rows.length > 0 && (
        <ConfirmDelete
          text="Apagar todo o histórico"
          label="Apagar todo o histórico"
          onConfirm={() =>
            api("/reunioes", { method: "DELETE" })
              .then(load)
              .catch((e: unknown) => setMsg(String(e)))
          }
        />
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhuma reunião ainda. Quando você terminar a primeira, ela aparece aqui com resumo e transcrição.
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-4 py-3">
              <button
                className="flex-1 text-left"
                onClick={() => void api<MeetingDetail>(`/reunioes/${r.id}`).then(setOpen)}
              >
                <span className="block text-sm font-medium">{r.title}</span>
                <span className="text-xs text-muted-foreground">
                  {MODE_LABEL[r.mode] ?? r.mode}, {new Date(r.started_at * 1000).toLocaleString("pt-BR")}
                </span>
              </button>
              <ConfirmDelete
                label={`Apagar ${r.title}`}
                onConfirm={() =>
                  api(`/reunioes/${r.id}`, { method: "DELETE" })
                    .then(load)
                    .catch((e: unknown) => setMsg(String(e)))
                }
              />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

interface Memory {
  id: string;
  kind: string;
  title: string;
  body: string;
  created_at: number;
}

function Brain() {
  const [items, setItems] = useState<Memory[]>([]);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const load = useCallback(() => {
    void api<Memory[]>("/memorias").then(setItems);
  }, []);
  useEffect(load, [load]);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return load();
    setItems(await api<Memory[]>(`/memorias/busca?q=${encodeURIComponent(query)}`));
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    await api("/memorias", { method: "POST", body: JSON.stringify({ titulo: title, texto: body }) });
    setTitle("");
    setBody("");
    load();
  }

  return (
    <Page
      title="Segundo cérebro"
      intro="Resumos de reuniões que você salvou e notas suas, só neste computador. Durante a reunião, o copiloto usa uma memória só quando ela tem relação forte com a pergunta."
    >
      <form onSubmit={search} className="flex gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar nas memórias" />
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>
      <form onSubmit={add} className="space-y-2 rounded-lg border p-4">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Título da nota"
          required
        />
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Texto da nota"
          required
        />
        <Button type="submit" size="sm">
          Adicionar nota
        </Button>
      </form>
      <div className="space-y-5">
        {items.map((m) => (
          <article key={m.id} className="group space-y-1">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{m.title}</h3>
              <span className="text-xs text-muted-foreground">
                {m.kind === "reuniao" ? "reunião" : "nota"}
              </span>
              <ConfirmDelete
                className="ml-auto"
                label={`Apagar ${m.title}`}
                onConfirm={() => api(`/memorias/${m.id}`, { method: "DELETE" }).then(load)}
              />
            </div>
            <div className="text-sm leading-relaxed text-muted-foreground">
              <Markdown text={m.body} />
            </div>
          </article>
        ))}
      </div>
    </Page>
  );
}

interface ServerConfig {
  data_dir: string;
  anthropic_configurada: boolean;
  deepgram_configurada: boolean;
  model_answer: string;
  model_fast: string;
  stt: string;
  store_raw_audio: boolean;
  embeddings: boolean;
  arquivo_de_chaves?: string | null;
}

function Row({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="grid grid-cols-[14rem_1fr] gap-4 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn(ok === false && "text-destructive")}>{value}</dd>
    </div>
  );
}

interface Check {
  ok: boolean;
  erro?: string;
  status?: number;
  ms?: number;
  enderecos?: string[];
}
interface Diagnostico {
  proxy: Record<string, string> | null;
  deepgram: { host: string; dns: Check; https: Check; chave?: Check };
  anthropic: { host: string; dns: Check; https: Check; chave?: Check };
}

function ConnectionTest() {
  const [result, setResult] = useState<Diagnostico | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<Diagnostico>("/diagnostico"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const line = (label: string, c: Check) => (
    <span className={cn(c.ok ? "text-foreground" : "text-destructive")}>
      {label}: {c.ok ? `ok${c.ms !== undefined ? ` (${c.ms} ms)` : ""}` : c.erro}
    </span>
  );

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <h3 className="text-base font-semibold">Conexões</h3>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
          {busy ? "Testando…" : "Testar conexões"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {result && (
        <div className="space-y-2 text-sm">
          {(["deepgram", "anthropic"] as const).map((k) => (
            <div key={k} className="grid grid-cols-[10rem_1fr] gap-x-4">
              <span className="font-medium">
                {k === "deepgram" ? "Transcrição (Deepgram)" : "Respostas (Anthropic)"}
              </span>
              <span className="flex flex-col">
                {line("Endereço (DNS)", result[k].dns)}
                {line("Conexão (HTTPS)", result[k].https)}
                {result[k].chave && line("Chave", result[k].chave)}
              </span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Proxy em uso:{" "}
            {result.proxy
              ? Object.entries(result.proxy)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(", ")
              : "nenhum"}
          </p>
          {(!result.deepgram.dns.ok || !result.anthropic.dns.ok) && (
            <p className="max-w-[68ch] text-xs text-muted-foreground">
              Se o endereço não resolve mas a internet funciona, o mais comum é VPN, proxy da empresa ou um
              filtro de segurança bloqueando o Sottova. Teste fora da VPN ou libere o app no filtro.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function AutoStart() {
  const [on, setOn] = useState<boolean | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!isTauri()) return;
    isEnabled()
      .then(setOn)
      .catch((e: unknown) => setErr(String(e)));
  }, []);

  if (!isTauri()) return null;

  async function toggle(next: boolean) {
    setErr("");
    try {
      if (next) await enable();
      else await disable();
      setOn(await isEnabled());
    } catch (e) {
      setErr(String(e));
    }
  }

  return (
    <section className="space-y-2">
      <div className="flex items-center gap-3">
        <Switch
          id="autostart"
          checked={on ?? false}
          disabled={on === null}
          onCheckedChange={(v) => void toggle(v)}
        />
        <Label htmlFor="autostart" className="text-base font-semibold">
          Abrir ao entrar no computador
        </Label>
      </div>
      <p className="max-w-[68ch] text-sm text-muted-foreground">
        O Sottova abre escondido, só com o ícone na barra de menus, e o servidor já fica pronto. Nada é
        gravado até você iniciar uma reunião.
      </p>
      {err && <p className="text-sm text-destructive">{err}</p>}
    </section>
  );
}

function Settings() {
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [style, setStyle] = useState("");
  const [protection, setProtection] = useState<string>("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api<ServerConfig>("/config")
      .then(setCfg)
      .catch((e: unknown) => setMsg(String(e)));
    api<{ texto: string }>("/estilo")
      .then((r) => setStyle(r.texto))
      .catch(() => undefined);
    void native.contentProtection().then((p) => p && setProtection(p.note));
  }, []);

  return (
    <Page title="Configuração">
      {msg && <p className="text-sm text-destructive">{msg}</p>}
      {cfg && (
        <dl className="divide-y rounded-lg border px-4">
          <Row
            label="Chave da Anthropic"
            value={cfg.anthropic_configurada ? "Configurada" : "Faltando"}
            ok={cfg.anthropic_configurada}
          />
          <Row
            label="Chave da Deepgram"
            value={cfg.deepgram_configurada ? "Configurada" : "Faltando"}
            ok={cfg.deepgram_configurada}
          />
          <Row
            label="Arquivo de chaves"
            value={cfg.arquivo_de_chaves ?? "Nenhum encontrado"}
            ok={Boolean(cfg.arquivo_de_chaves)}
          />
          <Row label="Modelo das respostas" value={cfg.model_answer} />
          <Row label="Modelo das tarefas rápidas" value={cfg.model_fast} />
          <Row label="Transcrição" value={cfg.stt} />
          <Row
            label="Busca por significado"
            value={cfg.embeddings ? "Ligada" : "Desligada (só por palavras)"}
          />
          <Row label="Guardar o áudio" value={cfg.store_raw_audio ? "Sim" : "Não"} />
          <Row label="Pasta de dados" value={cfg.data_dir} />
        </dl>
      )}
      <ConnectionTest />
      <AutoStart />
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Compartilhamento de tela</h3>
        <p className="max-w-[68ch] text-sm leading-relaxed">
          {protection ||
            "As janelas pedem ao sistema para ficar fora de capturas, mas isso não é garantido em todo app. Compartilhe uma janela, não a tela inteira."}
        </p>
      </section>
      <section className="space-y-2">
        <h3 className="text-base font-semibold">Estilo das respostas</h3>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          É o bloco de voz das respostas de entrevista; o padrão é o seu VOICE_RULES original. Nas reuniões
          vale o prompt de reunião original. Antes de adotar uma mudança, compare com a versão anterior (veja
          evals/ no README).
        </p>
        <Textarea
          className="min-h-[240px] font-mono text-[13px]"
          value={style}
          onChange={(e) => setStyle(e.target.value)}
          aria-label="Estilo"
        />
        <div className="flex gap-2">
          <Button
            onClick={() =>
              void api("/estilo", { method: "PUT", body: JSON.stringify({ texto: style }) }).then(() =>
                setMsg("Estilo salvo."),
              )
            }
          >
            Salvar estilo
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              void api("/estilo", { method: "DELETE" })
                .then(() => api<{ texto: string }>("/estilo"))
                .then((r) => setStyle(r.texto))
            }
          >
            Voltar ao padrão
          </Button>
        </div>
      </section>
    </Page>
  );
}
