import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Barra do topo de cada página: título (com trilha) à esquerda, ações à direita. */
export function PageHeader({
  title,
  crumb,
  actions,
}: {
  title: ReactNode;
  crumb?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header
      className="flex h-12 shrink-0 items-center gap-2 border-b px-5 text-[13px]"
      data-tauri-drag-region
    >
      {crumb && (
        <>
          <span className="text-muted-foreground">{crumb}</span>
          <span className="text-faint">/</span>
        </>
      )}
      <h1 className="truncate font-medium">{title}</h1>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </header>
  );
}

/** Área rolável abaixo do cabeçalho. */
export function PageBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("scroll-thin min-h-0 flex-1 overflow-y-auto", className)}>{children}</div>;
}

/** Grupo de configurações: título pequeno e linhas dentro de um bloco com borda. */
export function SettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2.5">
      <div>
        <h2 className="text-[13px] font-medium">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="divide-y rounded-lg border bg-card">{children}</div>
    </section>
  );
}

/** Linha de configuração: nome e explicação à esquerda, valor ou controle à direita. */
export function SettingRow({
  label,
  hint,
  children,
  tone,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  tone?: "ok" | "bad" | "warn";
}) {
  return (
    <div className="flex min-h-12 items-center gap-6 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div
        className={cn(
          "flex max-w-[60%] shrink-0 items-center gap-2 text-right text-[13px] text-muted-foreground",
          tone === "ok" && "text-ok",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-caution",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function StatusDot({
  tone,
  pulse,
}: {
  tone: "ok" | "bad" | "warn" | "off" | "live";
  pulse?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-1.5 shrink-0 rounded-full",
        tone === "ok" && "bg-ok",
        tone === "bad" && "bg-destructive",
        tone === "warn" && "bg-caution",
        tone === "off" && "bg-faint",
        tone === "live" && "bg-live",
        pulse && "live-dot",
      )}
    />
  );
}

/** Estado vazio: um ícone discreto, uma frase e, se houver, a ação que resolve. */
export function EmptyState({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-60 flex-col items-center justify-center gap-2 px-8 text-center">
      <div className="mb-1 rounded-lg border bg-card p-2.5 text-muted-foreground [&>svg]:size-5">{icon}</div>
      <p className="text-[13px] font-medium">{title}</p>
      {children && (
        <div className="max-w-[44ch] text-xs leading-relaxed text-muted-foreground">{children}</div>
      )}
    </div>
  );
}

/** Rótulo pequeno acima de um grupo de campos. */
export function FieldTitle({ children }: { children: ReactNode }) {
  return <div className="mb-2 text-xs font-medium text-muted-foreground">{children}</div>;
}

/** Classe das abas sublinhadas (estilo Linear). */
export const underlineTabs = {
  list: "h-9 w-full justify-start gap-4 rounded-none border-b bg-transparent p-0",
  trigger:
    "h-9 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 text-[13px] text-muted-foreground shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-primary",
};

export function relativeDate(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  const today = new Date();
  const days = Math.floor((today.setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return `Hoje, ${time}`;
  if (days === 1) return `Ontem, ${time}`;
  if (days < 7) return `${d.toLocaleDateString("pt-BR", { weekday: "long" })}, ${time}`;
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" });
}
