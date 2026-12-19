import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { isTauri, native } from "../lib/native";
import { api } from "../lib/server";
import type { MeetingConfig } from "../lib/types";
import { useLive } from "../lib/useLive";
import { AnswerCardView } from "./AnswerCardView";
import { Assistant } from "./Assistant";
import { MeetingChat } from "./MeetingChat";
import { PanelView } from "./PanelView";

const QUICK_ASKS = ["Como respondo?", "Resume até agora", "Que pergunta posso fazer agora?"];

interface OverlayProps {
  /** Fora do Tauri (navegador), a janela principal passa o pedido de início direto. */
  startRequest?: { config: MeetingConfig; n: number } | null;
}

export function Overlay({ startRequest }: OverlayProps = {}) {
  const live = useLive();
  const { state } = live;
  const [tab, setTab] = useState<"aovivo" | "painel" | "reuniao" | "assistente">("aovivo");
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

  async function saveMemory() {
    if (!state.meetingId) return;
    await api(`/reunioes/${state.meetingId}/salvar-memoria`, { method: "POST" });
    setSaved(true);
  }

  return (
    <div className="overlay">
      <header className="overlay-bar" data-tauri-drag-region>
        <span
          className={`indicator ${state.status}${state.audioOk === false ? " noaudio" : ""}`}
          role="status"
        >
          {state.status === "ouvindo" && (state.audioOk === false ? "○ Sem áudio" : "● Ouvindo")}
          {state.status === "pausado" && "❚❚ Pausado"}
          {state.status === "conectando" && "Conectando…"}
          {state.status === "encerrando" && "Encerrando…"}
          {(state.status === "parado" || state.status === "encerrado") && "Sottova"}
        </span>
        <nav className="tabs">
          <button className={tab === "aovivo" ? "on" : ""} onClick={() => setTab("aovivo")}>
            Ao vivo
          </button>
          {mode !== "entrevista" && (
            <button className={tab === "painel" ? "on" : ""} onClick={() => setTab("painel")}>
              Painel
            </button>
          )}
          {state.meetingId && (
            <button className={tab === "reuniao" ? "on" : ""} onClick={() => setTab("reuniao")}>
              Esta reunião
            </button>
          )}
          <button className={tab === "assistente" ? "on" : ""} onClick={() => setTab("assistente")}>
            Assistente
          </button>
        </nav>
        {active && (
          <span className="controls">
            {state.status === "ouvindo" ? (
              <button onClick={() => void live.pause()}>Pausar</button>
            ) : (
              <button onClick={() => void live.resume()}>Continuar</button>
            )}
            <button className="danger" onClick={() => void live.stop()}>
              Parar
            </button>
          </span>
        )}
        <button aria-label="Esconder" onClick={() => void native.hideOverlay()}>
          ✕
        </button>
      </header>

      {tab === "assistente" ? (
        <Assistant autoFocusKey={focusKey} />
      ) : tab === "painel" ? (
        <main className="overlay-body">
          <PanelView panel={state.panel} />
        </main>
      ) : tab === "reuniao" && state.meetingId ? (
        <MeetingChat meetingId={state.meetingId} />
      ) : (
        <main className="overlay-body">
          {state.errors.map((e) => (
            <p key={e} className="error">
              {e}
            </p>
          ))}

          {active && !shareTipSeen && (
            <p className="tip small">
              Vai compartilhar a tela? Compartilhe <b>uma janela</b>, não a tela inteira: no macOS atual, o
              Zoom, o Teams e o Chrome podem mostrar o overlay numa tela inteira. ⌃⌘H esconde o overlay na
              hora.{" "}
              <button
                className="link small"
                onClick={() => {
                  setShareTipSeen(true);
                  try {
                    localStorage.setItem("sottova-dica-compartilhar", "1");
                  } catch {
                    /* sem armazenamento: só some nesta sessão */
                  }
                }}
              >
                Entendi
              </button>
            </p>
          )}

          {state.status === "parado" && (
            <p className="muted">
              Inicie uma reunião na janela principal. A captura só começa quando você mandar.
            </p>
          )}

          {state.status === "encerrado" && (
            <section className="summary">
              <h3>{state.summary?.titulo ?? "Reunião encerrada"}</h3>
              {state.summary ? (
                <>
                  <p>{state.summary.resumo}</p>
                  {state.summary.decisoes.length > 0 && (
                    <>
                      <h4>Decisões</h4>
                      <ul>
                        {state.summary.decisoes.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {state.summary.proximos_passos.length > 0 && (
                    <>
                      <h4>Próximos passos</h4>
                      <ul>
                        {state.summary.proximos_passos.map((d) => (
                          <li key={d}>{d}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <button disabled={saved} onClick={() => void saveMemory()}>
                    {saved ? "Salvo no segundo cérebro" : "Salvar no segundo cérebro"}
                  </button>
                </>
              ) : (
                <p className="muted">Sem resumo (nada foi transcrito ou o resumo falhou).</p>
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
              className="row ask"
              onSubmit={(e) => {
                e.preventDefault();
                if (ask.trim()) live.ask(ask.trim());
                setAsk("");
              }}
            >
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                placeholder="Pergunte direto…"
                aria-label="Pergunta direta ao copiloto"
              />
              {QUICK_ASKS.map((q) => (
                <button type="button" key={q} onClick={() => live.ask(q)}>
                  {q}
                </button>
              ))}
            </form>
          )}

          {active && state.stt === "manual" && (
            <form
              className="row ask"
              onSubmit={(e) => {
                e.preventDefault();
                if (said.trim()) live.inject(said.trim());
                setSaid("");
              }}
            >
              <input
                value={said}
                onChange={(e) => setSaid(e.target.value)}
                placeholder="Sem transcrição configurada: digite o que o outro lado disse"
                aria-label="Fala do outro lado"
              />
              <button type="submit">Enviar fala</button>
            </form>
          )}

          {state.lines.length > 0 && (
            <section className="transcript">
              <button className="link small" onClick={() => setShowTranscript((s) => !s)}>
                {showTranscript ? "Esconder transcrição" : "Mostrar transcrição"}
              </button>
              {showTranscript &&
                state.lines.slice(-8).map((l) => (
                  <p
                    key={l.key}
                    className={`line ${l.final ? "" : "interim"} ${l.speaker === "Você" ? "me" : ""}`}
                  >
                    <b>{l.speaker}:</b> {l.text}
                    {l.translation && <span className="translation"> — {l.translation}</span>}
                  </p>
                ))}
            </section>
          )}

          {older.length > 0 && (
            <details className="older">
              <summary>Respostas anteriores ({older.length})</summary>
              {older.map((c) => (
                <AnswerCardView
                  key={c.id}
                  card={c}
                  onRate={(r) => c.answerId && void live.rate(c.id, c.answerId, r)}
                />
              ))}
            </details>
          )}
        </main>
      )}
    </div>
  );
}
