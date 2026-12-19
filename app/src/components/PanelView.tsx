import type { ReactNode } from "react";
import type { PanelData } from "../lib/types";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
      <ul className="space-y-1 text-[13px] leading-snug">{children}</ul>
    </section>
  );
}

/** Painel ao vivo: o que dizer, o que está em discussão, correções, ações e glossário. */
export function PanelView({ panel }: { panel?: PanelData }) {
  if (!panel) {
    return <p className="py-6 text-sm text-muted-foreground">O painel aparece depois das primeiras falas.</p>;
  }
  return (
    <div className="space-y-4">
      {panel.say && (
        <div className="rounded-lg border bg-card border-l-2 border-l-primary px-3 py-2.5">
          <p className="script">{panel.say}</p>
        </div>
      )}
      {panel.said.length > 0 && (
        <Section title="Em discussão">
          {panel.said.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </Section>
      )}
      {panel.check.length > 0 && (
        <Section title="Conferir">
          {panel.check.map(([said, fact]) => (
            <li key={said}>
              <s className="text-muted-foreground">{said}</s> <span className="text-caution">→ {fact}</span>
            </li>
          ))}
        </Section>
      )}
      {panel.actions.length > 0 && (
        <Section title="Ações">
          {panel.actions.map(([owner, action]) => (
            <li key={owner + action} className="grid grid-cols-[minmax(3rem,auto)_1fr] gap-2">
              <span className="font-semibold">{owner}</span>
              <span>{action}</span>
            </li>
          ))}
        </Section>
      )}
      {panel.glossary.length > 0 && (
        <Section title="Glossário">
          {panel.glossary.map(([term, def]) => (
            <li key={term}>
              <span className="font-semibold">{term}</span>{" "}
              <span className="text-muted-foreground">{def}</span>
            </li>
          ))}
        </Section>
      )}
    </div>
  );
}
