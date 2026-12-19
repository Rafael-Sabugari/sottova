import { useCallback, useEffect, useState } from "react";
import { emitTo } from "@tauri-apps/api/event";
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
import { type Feedback, FeedbackView } from "./FeedbackView";
import { MeetingChat } from "./MeetingChat";
import { Markdown } from "./Markdown";
import { Overlay } from "./Overlay";

type Section = "reuniao" | "contexto" | "historico" | "cerebro" | "assistente" | "config";

const SECTIONS: [Section, string][] = [
  ["reuniao", "Nova reunião"],
  ["contexto", "Meu contexto"],
  ["historico", "Histórico"],
  ["cerebro", "Segundo cérebro"],
  ["assistente", "Assistente"],
  ["config", "Configuração"],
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

export function MainWindow() {
  const [section, setSection] = useState<Section>("reuniao");
  return (
    <div className="main">
      <aside className="sidebar">
        <h1>Sottova</h1>
        {SECTIONS.map(([key, label]) => (
          <button key={key} className={section === key ? "on" : ""} onClick={() => setSection(key)}>
            {label}
          </button>
        ))}
      </aside>
      <section className="content">
        {section === "reuniao" && <NewMeeting />}
        {section === "contexto" && <Profile />}
        {section === "historico" && <History />}
        {section === "cerebro" && <Brain />}
        {section === "assistente" && (
          <>
            <h2>Assistente</h2>
            <p className="muted">
              Também abre com ⌘⇧Espaço (Ctrl+Shift+Espaço no Windows), em cima de qualquer app.
            </p>
            <Assistant />
          </>
        )}
        {section === "config" && <Settings />}
      </section>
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
    <>
      <h2>Nova reunião</h2>
      <div className="form">
        <label>
          Título
          <input
            value={config.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Ex.: Entrevista Acme"
          />
        </label>
        <label>
          Modo
          <select
            value={config.mode}
            onChange={(e) => set({ mode: e.target.value as Mode, submode: "geral" })}
          >
            <option value="entrevista">Entrevista (eu sou o candidato)</option>
            <option value="reuniao">Reunião de trabalho (eu sou colega)</option>
            <option value="audiencia">Audiência jurídica</option>
          </select>
        </label>
        <label>
          Tipo
          <select value={config.submode} onChange={(e) => set({ submode: e.target.value })}>
            {submodes[config.mode].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Idioma das respostas
          <select value={config.language} onChange={(e) => set({ language: e.target.value })}>
            {LANGS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Traduzir transcrição e respostas para
          <select
            value={config.translate_to ?? ""}
            onChange={(e) => set({ translate_to: e.target.value || null })}
          >
            <option value="">Não traduzir</option>
            {LANGS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          {config.mode === "audiencia"
            ? "Documentos do caso (petições, contratos, decisões) — as respostas citam este material"
            : "Documentos desta reunião (opcional: pauta, ticket, descrição da vaga)"}
          <textarea
            value={config.documents}
            onChange={(e) => set({ documents: e.target.value })}
            placeholder="Cole aqui o texto"
            rows={5}
          />
        </label>
        {config.mode !== "entrevista" && (
          <label className="check">
            <input
              type="checkbox"
              checked={config.panel}
              onChange={(e) => set({ panel: e.target.checked })}
            />
            Painel ao vivo (o que dizer, ações, glossário e correções)
          </label>
        )}
      </div>
      <p className="muted small">
        Ao iniciar, o Sottova passa a ouvir o áudio do computador (“Eles”) e o seu microfone (“Você”). O
        indicador fica visível no overlay e você pode pausar ou parar a qualquer momento. Nenhum bot entra na
        reunião, e o áudio não é guardado (a menos que você ative isso em chaves.env).
      </p>
      <button className="primary" onClick={() => void start()}>
        Iniciar e ouvir
      </button>
      {!isTauri() && browserStart && (
        <div className="embedded-overlay">
          <Overlay startRequest={browserStart} />
        </div>
      )}
    </>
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

  if (text === null) return <p className="muted">{status || "Carregando…"}</p>;
  const check = checkProfile(text);

  async function save() {
    await api("/perfil", { method: "PUT", body: JSON.stringify({ texto: text }) });
    setStatus("Salvo neste computador.");
  }

  return (
    <>
      <h2>Meu contexto</h2>
      <p className="muted small">
        Escreva só <b>fatos</b>: experiência, projetos, histórias reais, remuneração, o que é experiência de
        verdade e o que é só conhecimento. Não escreva regras de estilo, tamanho ou idioma — isso o app já
        controla, e as duas coisas brigam. Fica salvo só neste computador e vai para o modelo durante a
        reunião.
      </p>
      {!text.trim() && (
        <button onClick={() => setText(PROFILE_TEMPLATE)}>Usar o modelo de seções sugerido</button>
      )}
      <textarea
        className="profile"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setStatus("");
        }}
        aria-label="Meu contexto"
      />
      <p className={`small ${check.overInterview ? "error" : check.overMeeting ? "warn" : "muted"}`}>
        {check.chars.toLocaleString("pt-BR")} caracteres. Entram até{" "}
        {PROFILE_LIMIT_INTERVIEW.toLocaleString("pt-BR")} na entrevista e{" "}
        {PROFILE_LIMIT_MEETING.toLocaleString("pt-BR")} nos outros modos
        {check.overInterview
          ? " — o final vai ser cortado."
          : check.overMeeting
            ? " — em reuniões, o final é cortado."
            : "."}
      </p>
      {check.styleWarnings.length > 0 && (
        <div className="warn small">
          Estas linhas parecem regras de estilo e podem atrapalhar as respostas:
          <ul>
            {check.styleWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <button className="primary" onClick={() => void save()}>
        Salvar
      </button>{" "}
      <span className="muted small">{status}</span>
    </>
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
      <>
        <button className="link" onClick={() => setOpen(null)}>
          ← Voltar
        </button>
        <h2>{open.title}</h2>
        {open.summary ? <Markdown text={open.summary} /> : <p className="muted">Sem resumo.</p>}
        {open.summary && (
          <button
            onClick={() =>
              void api(`/reunioes/${open.id}/salvar-memoria`, { method: "POST" }).then(() =>
                setMsg("Salvo no segundo cérebro."),
              )
            }
          >
            Salvar no segundo cérebro
          </button>
        )}{" "}
        <span className="muted small">{msg}</span>
        {open.mode === "entrevista" && <FeedbackView meetingId={open.id} initial={open.feedback} />}
        <h3>Perguntar sobre esta reunião</h3>
        <MeetingChat meetingId={open.id} />
        <h3>Perguntas e respostas</h3>
        {open.respostas.map((r) => (
          <div key={r.id} className="card">
            <p className="question">{r.question}</p>
            <p>{r.answer}</p>
            {r.rating ? <span className="small">{r.rating > 0 ? "👍" : "👎"}</span> : null}
          </div>
        ))}
        <h3>Transcrição</h3>
        {open.segmentos.map((s) => (
          <p key={s.id} className="line">
            <b>{s.speaker}:</b> {s.text}
          </p>
        ))}
      </>
    );
  }

  return (
    <>
      <h2>Histórico</h2>
      {msg && <p className="error">{msg}</p>}
      {rows.length === 0 && <p className="muted">Nenhuma reunião ainda.</p>}
      <ul className="list">
        {rows.map((r) => (
          <li key={r.id}>
            <button
              className="link"
              onClick={() => void api<MeetingDetail>(`/reunioes/${r.id}`).then(setOpen)}
            >
              {r.title}
            </button>{" "}
            <span className="muted small">
              {new Date(r.started_at * 1000).toLocaleString("pt-BR")} · {r.mode}
            </span>{" "}
            <button
              className="link small"
              onClick={() => {
                if (confirm(`Apagar "${r.title}" e toda a transcrição? Não dá para desfazer.`)) {
                  void api(`/reunioes/${r.id}`, { method: "DELETE" }).then(load);
                }
              }}
            >
              apagar
            </button>
          </li>
        ))}
      </ul>
    </>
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
    <>
      <h2>Segundo cérebro</h2>
      <p className="muted small">
        Resumos de reuniões que você escolheu salvar e notas suas. Tudo fica neste computador. No ao vivo, o
        copiloto só usa uma memória quando ela tem relação forte com a pergunta.
      </p>
      <form onSubmit={search} className="row">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar nas memórias" />
        <button type="submit">Buscar</button>
      </form>
      <form onSubmit={add} className="form">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Título da nota"
          required
        />
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Texto da nota"
          required
        />
        <button type="submit">Adicionar nota</button>
      </form>
      {items.map((m) => (
        <div key={m.id} className="card">
          <p className="question">
            {m.title} <span className="muted small">({m.kind})</span>
          </p>
          <Markdown text={m.body} />
          <button
            className="link small"
            onClick={() => {
              if (confirm(`Apagar a memória "${m.title}"?`))
                void api(`/memorias/${m.id}`, { method: "DELETE" }).then(load);
            }}
          >
            apagar
          </button>
        </div>
      ))}
    </>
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
    <>
      <h2>Configuração</h2>
      {msg && <p className="error">{msg}</p>}
      {cfg && (
        <ul className="list">
          <li>Pasta de dados: {cfg.data_dir}</li>
          <li>
            Chave Anthropic: {cfg.anthropic_configurada ? "configurada" : "faltando"} · Deepgram:{" "}
            {cfg.deepgram_configurada ? "configurada" : "faltando"}
          </li>
          <li>
            Respostas: {cfg.model_answer} · Tarefas rápidas: {cfg.model_fast} · Transcrição: {cfg.stt}
          </li>
          <li>
            Busca por significado (embeddings locais): {cfg.embeddings ? "ligada" : "desligada (só palavras)"}
          </li>
          <li>Guardar áudio bruto: {cfg.store_raw_audio ? "sim" : "não"}</li>
        </ul>
      )}
      <p className="muted small">
        As chaves ficam no arquivo <code>chaves.env</code> dentro da pasta de dados, nunca no app. Veja o
        README para o formato.
      </p>
      <h3>Overlay em compartilhamento de tela</h3>
      <p className="small">
        {protection ||
          "O overlay pede ao sistema para não aparecer em capturas de tela, mas isso não é garantido em todo app de reunião."}
      </p>
      <h3>Estilo das respostas</h3>
      <p className="muted small">
        Bloco de voz das respostas de entrevista (o padrão é o seu VOICE_RULES original). Nas reuniões vale o
        prompt de reunião original. Antes de adotar uma mudança, compare com a versão anterior (veja evals/ no
        README).
      </p>
      <textarea
        className="profile"
        value={style}
        onChange={(e) => setStyle(e.target.value)}
        aria-label="Estilo"
      />
      <button
        onClick={() =>
          void api("/estilo", { method: "PUT", body: JSON.stringify({ texto: style }) }).then(() =>
            setMsg("Estilo salvo."),
          )
        }
      >
        Salvar estilo
      </button>{" "}
      <button
        onClick={() =>
          void api("/estilo", { method: "DELETE" })
            .then(() => api<{ texto: string }>("/estilo"))
            .then((r) => setStyle(r.texto))
        }
      >
        Voltar ao padrão
      </button>
    </>
  );
}
