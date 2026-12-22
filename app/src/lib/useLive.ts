import { useCallback, useEffect, useReducer, useRef } from "react";
import { initialLiveState, liveReducer } from "./liveState";
import { native } from "./native";
import { api, liveSocketUrl, resetServerInfo } from "./server";
import type { MeetingConfig, ServerEvent, Speaker } from "./types";

/** Sessão ao vivo: WebSocket com o servidor + controle da captura nativa. */
export function useLive() {
  const [state, dispatch] = useReducer(liveReducer, initialLiveState);
  const ws = useRef<WebSocket | null>(null);

  const send = useCallback((msg: unknown) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  const start = useCallback(async (config: MeetingConfig) => {
    const previous = ws.current;
    ws.current = null; // o onclose da anterior não mexe mais nesta
    previous?.close();
    dispatch({ type: "connecting" });
    resetServerInfo();
    const socket = new WebSocket(await liveSocketUrl());
    ws.current = socket;
    socket.onopen = () => socket.send(JSON.stringify({ type: "start", ...config }));
    socket.onmessage = (msg) => {
      const event = JSON.parse(String(msg.data)) as ServerEvent;
      dispatch({ type: "server", event });
      if (event.type === "started") {
        // A captura só começa depois que o usuário clicou em iniciar e o servidor aceitou.
        native
          .startCapture(event.meeting_id)
          .then((st) => dispatch({ type: "audio", ok: st?.capturing ?? false }))
          .catch((e: unknown) => {
            dispatch({ type: "audio", ok: false });
            dispatch({ type: "server", event: { type: "error", message: `Captura de áudio: ${String(e)}` } });
          });
      }
      if (event.type === "stopped") socket.close();
    };
    socket.onclose = () => {
      // o fechamento atrasado de uma reunião antiga não pode parar a captura da atual
      if (ws.current !== socket) return;
      native.stopCapture().catch(() => undefined);
      dispatch({ type: "disconnected" });
    };
    socket.onerror = () =>
      dispatch({ type: "server", event: { type: "error", message: "Sem conexão com o servidor local." } });
  }, []);

  const pause = useCallback(async () => {
    await native.pauseCapture();
    send({ type: "pause" });
  }, [send]);

  const resume = useCallback(async () => {
    await native.resumeCapture();
    send({ type: "resume" });
  }, [send]);

  const stop = useCallback(async () => {
    await native.stopCapture();
    dispatch({ type: "closing" });
    send({ type: "stop", summarize: true });
  }, [send]);

  const ask = useCallback((text: string) => send({ type: "ask", text }), [send]);

  const inject = useCallback(
    (text: string, speaker: Speaker = "Eles") => send({ type: "inject", speaker, text, final: true }),
    [send],
  );

  const rate = useCallback(async (cardId: string, answerId: string, rating: 1 | -1) => {
    dispatch({ type: "rate", id: cardId, rating });
    await api(`/respostas/${answerId}/avaliacao`, { method: "POST", body: JSON.stringify({ nota: rating }) });
  }, []);

  const reset = useCallback(() => dispatch({ type: "reset" }), []);

  useEffect(() => () => ws.current?.close(), []);

  return { state, start, pause, resume, stop, ask, inject, rate, reset };
}
