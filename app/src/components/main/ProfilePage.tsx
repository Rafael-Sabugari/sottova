import { useCallback, useEffect, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import {
  checkProfile,
  PROFILE_LIMIT_INTERVIEW,
  PROFILE_LIMIT_MEETING,
  PROFILE_TEMPLATE,
} from "../../lib/profile";
import { api } from "../../lib/server";
import { PageHeader } from "./bits";

export function ProfilePage() {
  const [text, setText] = useState<string | null>(null);
  const [savedText, setSavedText] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ texto: string }>("/perfil")
      .then((r) => {
        setText(r.texto);
        setSavedText(r.texto);
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const save = useCallback(async () => {
    if (text === null) return;
    await api("/perfil", { method: "PUT", body: JSON.stringify({ texto: text }) });
    setSavedText(text);
  }, [text]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        void save();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  const dirty = text !== savedText;
  const check = checkProfile(text ?? "");
  const pct = Math.min(100, Math.round((check.chars / PROFILE_LIMIT_INTERVIEW) * 100));
  const meetingMark = Math.round((PROFILE_LIMIT_MEETING / PROFILE_LIMIT_INTERVIEW) * 100);

  return (
    <>
      <PageHeader
        title="Meu contexto"
        actions={
          <>
            <span className="text-xs text-muted-foreground">
              {dirty ? "Alterações não salvas" : savedText !== null ? "Salvo neste computador" : ""}
            </span>
            <Button size="sm" disabled={!dirty} onClick={() => void save()}>
              Salvar <Kbd className="ml-1 bg-primary-foreground/15 text-primary-foreground">⌘S</Kbd>
            </Button>
          </>
        }
      />
      {text === null ? (
        <p className="p-8 text-xs text-muted-foreground">{error || "Carregando…"}</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label="Meu contexto"
            spellCheck={false}
            placeholder="Experiência, projetos, histórias reais, remuneração… só fatos."
            className="scroll-thin min-w-0 flex-1 resize-none bg-transparent px-8 py-7 font-mono text-[13px] leading-[1.7] outline-none placeholder:text-faint"
          />
          <aside className="scroll-thin w-72 shrink-0 space-y-5 overflow-y-auto border-l px-5 py-6">
            <div>
              <div className="mb-2 flex items-baseline justify-between text-xs">
                <span className="text-muted-foreground">Tamanho</span>
                <span
                  className={cn(
                    check.overInterview ? "text-destructive" : check.overMeeting && "text-caution",
                  )}
                >
                  {check.chars.toLocaleString("pt-BR")} caracteres
                </span>
              </div>
              <div className="relative h-1.5 rounded-full bg-raised">
                <div
                  className={cn(
                    "h-full rounded-full bg-primary",
                    check.overMeeting && "bg-caution",
                    check.overInterview && "bg-destructive",
                  )}
                  style={{ width: `${pct}%` }}
                />
                <span
                  className="absolute -top-0.5 h-2.5 w-px bg-muted-foreground"
                  style={{ left: `${meetingMark}%` }}
                />
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Entram até {PROFILE_LIMIT_MEETING.toLocaleString("pt-BR")} em reuniões (a marca) e{" "}
                {PROFILE_LIMIT_INTERVIEW.toLocaleString("pt-BR")} em entrevistas. O que passar disso é cortado
                do final.
              </p>
            </div>

            <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <div className="font-medium text-foreground">O que escrever</div>
              <p>
                Só fatos: experiência, projetos, histórias reais, remuneração, o que é experiência de verdade
                e o que é só conhecimento.
              </p>
              <p>
                Regras de estilo, tamanho ou idioma atrapalham: o app já cuida disso. Tudo fica só neste
                computador.
              </p>
            </div>

            {check.styleWarnings.length > 0 ? (
              <div className="rounded-md border border-caution/30 bg-caution/5 p-3 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-medium text-caution">
                  <TriangleAlert className="size-3.5" /> Parecem regras de estilo
                </div>
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {check.styleWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : (
              text.trim() && (
                <p className="flex items-center gap-1.5 text-xs text-ok">
                  <Check className="size-3.5" /> Nenhuma regra de estilo encontrada
                </p>
              )
            )}

            {!text.trim() && (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => setText(PROFILE_TEMPLATE)}
              >
                Começar pelo modelo de seções
              </Button>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
