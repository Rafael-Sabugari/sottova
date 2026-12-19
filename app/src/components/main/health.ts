import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/server";

export interface ServerConfig {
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

export interface Health {
  server: "ok" | "erro" | "carregando";
  config: ServerConfig | null;
  error: string | null;
  refresh: () => void;
}

/** Estado do servidor local e das chaves; atualiza quando a janela volta ao foco. */
export function useHealth(): Health {
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [server, setServer] = useState<Health["server"]>("carregando");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api<ServerConfig>("/config")
      .then((c) => {
        setConfig(c);
        setServer("ok");
        setError(null);
      })
      .catch((e: unknown) => {
        setServer("erro");
        setError(String(e));
      });
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  return { server, config, error, refresh };
}
