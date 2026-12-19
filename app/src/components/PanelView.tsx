import type { PanelData } from "../lib/types";

/** Painel ao vivo: o que dizer, o que está em discussão, correções, ações e glossário. */
export function PanelView({ panel }: { panel?: PanelData }) {
  if (!panel) return <p className="muted">O painel aparece depois das primeiras falas.</p>;
  return (
    <div className="panel">
      {panel.say && <p className="say">{panel.say}</p>}
      {panel.said.length > 0 && (
        <section>
          <h4>Em discussão</h4>
          <ul>
            {panel.said.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      )}
      {panel.check.length > 0 && (
        <section>
          <h4>Conferir</h4>
          <ul>
            {panel.check.map(([said, fact]) => (
              <li key={said}>
                <s>{said}</s> → {fact}
              </li>
            ))}
          </ul>
        </section>
      )}
      {panel.actions.length > 0 && (
        <section>
          <h4>Ações</h4>
          <ul>
            {panel.actions.map(([owner, action]) => (
              <li key={owner + action}>
                <b>{owner}</b> — {action}
              </li>
            ))}
          </ul>
        </section>
      )}
      {panel.glossary.length > 0 && (
        <section>
          <h4>Glossário</h4>
          <ul>
            {panel.glossary.map(([term, def]) => (
              <li key={term}>
                <b>{term}</b>: {def}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
