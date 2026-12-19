/** Acesso ao servidor local. Porta e token vêm do processo Rust (que inicia o servidor). */
import { isTauri, invokeSafe } from "./native";

export interface ServerInfo {
  port: number;
  token: string;
  running: boolean;
  status?: string;
  log_path?: string | null;
}

let cached: ServerInfo | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Porta e token atuais. No app, espera o servidor ficar pronto (até ~45 s na primeira abertura). */
export async function serverInfo(waitMs = 45000): Promise<ServerInfo> {
  if (cached?.running) return cached;
  if (isTauri()) {
    const until = Date.now() + waitMs;
    let info = await invokeSafe<ServerInfo>("server_info");
    while (info && !info.running && Date.now() < until) {
      await sleep(500);
      info = await invokeSafe<ServerInfo>("server_info");
    }
    if (info) {
      if (!info.running) {
        throw new Error(
          `O servidor do Sottova não está rodando (${info.status ?? "sem status"}).` +
            (info.log_path ? ` Detalhes em ${info.log_path}` : ""),
        );
      }
      cached = info;
      return info;
    }
  }
  // Desenvolvimento no navegador: servidor iniciado à mão com MEETPILOT_TOKEN.
  const env = import.meta.env as Record<string, string | undefined>;
  cached = {
    port: Number(env.VITE_MEETPILOT_PORT ?? 8765),
    token: env.VITE_MEETPILOT_TOKEN ?? "",
    running: true,
  };
  return cached;
}

export function resetServerInfo() {
  cached = null;
}

/** fetch no servidor local; se a conexão falhar (servidor reiniciou), pega porta/token de novo e tenta mais uma vez. */
async function localFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const go = async () => {
    const { port, token } = await serverInfo();
    return fetch(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-MeetPilot-Token": token, ...(init.headers ?? {}) },
    });
  };
  try {
    return await go();
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    resetServerInfo();
    await sleep(800);
    return await go();
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await localFetch(path, init);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Servidor respondeu ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  return (await res.json()) as T;
}

export async function liveSocketUrl(): Promise<string> {
  const { port, token } = await serverInfo();
  return `ws://127.0.0.1:${port}/ws/live?token=${encodeURIComponent(token)}`;
}

export interface SseEvent {
  event: string;
  data: string;
}

/** Lê eventos SSE de um buffer; devolve os completos e o resto ainda incompleto. */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = [];
  const blocks = buffer.split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

/** Faz POST e entrega cada evento SSE ao callback. */
export async function streamSse(path: string, body: unknown, onEvent: (e: SseEvent) => void): Promise<void> {
  const res = await localFetch(path, { method: "POST", body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw new Error(`Servidor respondeu ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { events, rest } = parseSse(buffer);
    buffer = rest;
    events.forEach(onEvent);
  }
}
