import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Apagar em dois cliques: o primeiro pede confirmação ali mesmo.
 * (O confirm() do navegador não abre dentro do app no macOS, então não dá para usá-lo.)
 */
export function ConfirmDelete({
  label,
  onConfirm,
  className,
  text,
}: {
  label: string;
  onConfirm: () => Promise<unknown> | void;
  className?: string;
  text?: string;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 5000);
    return () => clearTimeout(t);
  }, [asking]);

  if (!asking) {
    return text ? (
      <Button variant="outline" size="sm" className={className} onClick={() => setAsking(true)}>
        <Trash2 /> {text}
      </Button>
    ) : (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        className={className}
        onClick={() => setAsking(true)}
      >
        <Trash2 />
      </Button>
    );
  }

  return (
    <span className={cn("flex items-center gap-1", className, "opacity-100")}>
      <Button
        variant="destructive"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {busy ? "Apagando…" : "Apagar"}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
        Cancelar
      </Button>
    </span>
  );
}
