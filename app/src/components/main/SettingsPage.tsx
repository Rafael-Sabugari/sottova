import { useEffect, useState } from "react";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { isTauri, native } from "../../lib/native";
import { api } from "../../lib/server";
import { PageBody, PageHeader, SettingRow, SettingsGroup, StatusDot } from "./bits";
import type { Health } from "./health";

interface Check {
  ok: boolean;
  erro?: string;
  status?: number;
  ms?: number;
}
interface Service {
  host: string;
  dns: Check;
  https: Check;
  chave?: Check;
}
interface Diagnostico {
  proxy: Record<string, string> | null;
  deepgram: Service;
  anthropic: Service;
}

export function SettingsPage({ health }: { health: Health }) {
  const cfg = health.config;
  const [diag, setDiag] = useState<Diagnostico | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  const [protection, setProtection] = useState("");

  useEffect(() => {
    void native.contentProtection().then((p) => p && setProtection(p.note));
  }, []);

  async function test() {
    setTesting(true);
    setTestError("");
    try {
      setDiag(await api<Diagnostico>("/diagnostico"));
      health.refresh();
    } catch (e) {
      setTestError(String(e));
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <PageHeader title="Configuração" />
      <PageBody>
        <div className="mx-auto max-w-3xl space-y-9 px-8 py-8">
          {health.error && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-[13px] text-destructive">
              {health.error}
            </div>
          )}

          <SettingsGroup
            title="Chaves e conexões"
            description={
              <>
                As chaves ficam em{" "}
                <code className="text-foreground">{cfg?.arquivo_de_chaves ?? "chaves.env"}</code>, fora do
                app.
              </>
            }
          >
            <ServiceRow
              label="Transcrição"
              sub="Deepgram"
              configured={cfg?.deepgram_configurada}
              result={diag?.deepgram}
            />
            <ServiceRow
              label="Respostas"
              sub="Anthropic"
              configured={cfg?.anthropic_configurada}
              result={diag?.anthropic}
            />
            <SettingRow
              label="Testar conexões"
              hint={
                diag
                  ? `Proxy: ${
                      diag.proxy
                        ? Object.entries(diag.proxy)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(", ")
                        : "nenhum"
                    }`
                  : "Confere endereço, conexão segura e se cada chave é aceita."
              }
            >
              <Button size="sm" variant="outline" disabled={testing} onClick={() => void test()}>
                {testing ? "Testando…" : "Testar agora"}
              </Button>
            </SettingRow>
          </SettingsGroup>
          {testError && <p className="-mt-6 text-xs text-destructive">{testError}</p>}
          {diag && (!diag.deepgram.dns.ok || !diag.anthropic.dns.ok) && (
            <p className="-mt-6 text-xs leading-relaxed text-muted-foreground">
              Se o endereço não resolve mas a internet funciona, o mais comum é VPN, proxy da empresa ou um
              filtro de segurança bloqueando o Sottova.
            </p>
          )}

          <SettingsGroup title="Geral">
            <AutoStartRow />
            <SettingRow label="Guardar o áudio" hint="Grava um WAV de cada reunião na pasta de dados">
              {cfg?.store_raw_audio ? "Sim" : "Não"}
            </SettingRow>
            <SettingRow
              label="Busca por significado"
              hint="Além das palavras, compara o sentido das memórias"
            >
              {cfg?.embeddings ? "Ligada" : "Desligada"}
            </SettingRow>
            <SettingRow label="Pasta de dados">
              <code className="truncate text-xs">{cfg?.data_dir ?? "…"}</code>
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup title="Modelos">
            <SettingRow label="Respostas">
              <code className="text-xs">{cfg?.model_answer ?? "…"}</code>
            </SettingRow>
            <SettingRow label="Tarefas rápidas" hint="Confirmar perguntas, resumir e traduzir">
              <code className="text-xs">{cfg?.model_fast ?? "…"}</code>
            </SettingRow>
            <SettingRow label="Transcrição">
              <code className="text-xs">{cfg?.stt ?? "…"}</code>
            </SettingRow>
          </SettingsGroup>

          <SettingsGroup title="Compartilhamento de tela">
            <div className="px-4 py-3.5 text-[13px] leading-relaxed text-muted-foreground">
              {protection ||
                "As janelas pedem ao sistema para ficar fora de capturas, mas isso não é garantido em todo app. Compartilhe uma janela, não a tela inteira."}
            </div>
          </SettingsGroup>

          <StyleGroup />
        </div>
      </PageBody>
    </>
  );
}

function ServiceRow({
  label,
  sub,
  configured,
  result,
}: {
  label: string;
  sub: string;
  configured: boolean | undefined;
  result?: Service;
}) {
  const steps: [string, Check | undefined][] = result
    ? [
        ["Endereço", result.dns],
        ["Conexão", result.https],
        ["Chave", result.chave],
      ]
    : [];
  const failed = steps.find(([, c]) => c && !c.ok);
  const tone = !configured ? "bad" : result ? (failed ? "bad" : "ok") : "off";
  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-3">
        <StatusDot tone={tone} />
        <div className="flex-1 text-[13px]">
          {label} <span className="text-muted-foreground">· {sub}</span>
        </div>
        <span className={cn("text-xs text-muted-foreground", !configured && "text-destructive")}>
          {!configured
            ? "Chave faltando"
            : result
              ? failed
                ? "Com problema"
                : "Funcionando"
              : "Chave configurada"}
        </span>
      </div>
      {result && (
        <div className="mt-2 ml-[18px] flex flex-wrap gap-1.5">
          {steps.map(([name, c]) =>
            c ? (
              <span
                key={name}
                title={c.erro}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px]",
                  c.ok ? "border-ok/30 text-ok" : "border-destructive/40 text-destructive",
                )}
              >
                {name}: {c.ok ? (c.ms !== undefined ? `${c.ms} ms` : "ok") : c.erro}
              </span>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}

function AutoStartRow() {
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
    <SettingRow
      label="Abrir ao entrar no computador"
      hint={err || "Abre escondido, só com o ícone na barra de menus. Nada é gravado até você iniciar."}
      tone={err ? "bad" : undefined}
    >
      <Switch
        checked={on ?? false}
        disabled={on === null}
        onCheckedChange={(v) => void toggle(v)}
        aria-label="Abrir ao entrar no computador"
      />
    </SettingRow>
  );
}

function StyleGroup() {
  const [style, setStyle] = useState("");
  const [custom, setCustom] = useState(false);
  const [msg, setMsg] = useState("");

  const load = () =>
    api<{ texto: string; personalizado?: boolean }>("/estilo")
      .then((r) => {
        setStyle(r.texto);
        setCustom(Boolean(r.personalizado));
      })
      .catch(() => undefined);
  useEffect(() => {
    void load();
  }, []);

  return (
    <SettingsGroup
      title="Estilo das respostas"
      description="O bloco de voz das respostas de entrevista. O padrão é o seu VOICE_RULES original; nas reuniões vale o prompt de reunião original."
    >
      <div className="space-y-3 p-3">
        <Textarea
          className="min-h-[220px] border-0 bg-transparent font-mono text-[12.5px] leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
          value={style}
          onChange={(e) => {
            setStyle(e.target.value);
            setMsg("");
          }}
          aria-label="Estilo"
        />
        <div className="flex items-center gap-2 border-t pt-3">
          <span className="text-xs text-muted-foreground">
            {msg || (custom ? "Personalizado" : "Padrão")}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() =>
              void api("/estilo", { method: "DELETE" })
                .then(load)
                .then(() => setMsg("Voltou ao padrão."))
            }
          >
            Voltar ao padrão
          </Button>
          <Button
            size="sm"
            onClick={() =>
              void api("/estilo", { method: "PUT", body: JSON.stringify({ texto: style }) }).then(() => {
                setCustom(true);
                setMsg("Estilo salvo.");
              })
            }
          >
            Salvar estilo
          </Button>
        </div>
      </div>
    </SettingsGroup>
  );
}
