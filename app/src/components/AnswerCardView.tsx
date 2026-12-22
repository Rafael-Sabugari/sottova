import { CircleAlert, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AnswerCard } from "../lib/types";

interface Props {
  card: AnswerCard;
  prominent?: boolean;
  onRate?: (rating: 1 | -1) => void;
}

/** Uma fala sugerida: a pergunta em cima, a resposta com a linha violeta à esquerda e os pontos-chave. */
export function AnswerCardView({ card, prominent, onRate }: Props) {
  return (
    <article
      className={cn("overflow-hidden rounded-lg border bg-card", !prominent && "opacity-75")}
      aria-live={prominent ? "polite" : undefined}
    >
      <p className="border-b px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        <span className="text-faint">{card.direct ? "Você pediu" : "Pergunta"} · </span>
        {card.question}
        {card.questionTranslation && (
          <span className="mt-0.5 block text-[13px] text-foreground">{card.questionTranslation}</span>
        )}
      </p>

      <div className={cn("border-l-2 px-3 py-2.5", card.error ? "border-destructive" : "border-primary")}>
        {card.error ? (
          <p className="text-[13px] text-destructive">{card.error}</p>
        ) : card.offTopic ? (
          <p className="text-[13px] text-muted-foreground">
            Fora do assunto desta reunião. O copiloto só responde sobre a conversa.
          </p>
        ) : (
          <p className={cn("script", !prominent && "text-[13px]")}>
            {card.text || <span className="text-[13px] text-muted-foreground">Preparando a resposta…</span>}
            {!card.done && card.text && <span className="caret" />}
          </p>
        )}
        {card.translation && <p className="mt-2 text-xs text-muted-foreground italic">{card.translation}</p>}
      </div>

      {card.keyPoints.length > 0 && (
        <ul className="space-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
          {card.keyPoints.map((k) => (
            <li key={k} className="flex gap-2">
              <span className="mt-[6px] size-1 shrink-0 rounded-full bg-primary/70" />
              {k}
            </li>
          ))}
        </ul>
      )}

      {card.missing.length > 0 && (
        <p className="flex gap-1.5 border-t bg-caution/5 px-3 py-2 text-xs text-caution">
          <CircleAlert className="mt-px size-3.5 shrink-0" />
          Complete antes de falar: {card.missing.join(", ")}
        </p>
      )}

      {card.done && !card.error && !card.offTopic && (
        <footer className="flex items-center gap-2 border-t px-3 py-1.5">
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px]",
              card.basis === "precisa_confirmar" ? "border-caution/30 text-caution" : "text-muted-foreground",
            )}
          >
            {card.basis === "precisa_confirmar" ? "Confira antes" : "Do seu perfil"}
          </span>
          {card.answerId && onRate && (
            <span className="ml-auto flex gap-0.5">
              <RateBtn label="Boa resposta" active={card.rating === 1} tone="ok" onClick={() => onRate(1)}>
                <ThumbsUp />
              </RateBtn>
              <RateBtn
                label="Resposta ruim"
                active={card.rating === -1}
                tone="bad"
                onClick={() => onRate(-1)}
              >
                <ThumbsDown />
              </RateBtn>
            </span>
          )}
        </footer>
      )}
    </article>
  );
}

function RateBtn({
  label,
  active,
  tone,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  tone: "ok" | "bad";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "grid size-6 place-items-center rounded-md text-faint transition-colors hover:bg-raised hover:text-foreground [&_svg]:size-3.5",
        active && (tone === "ok" ? "text-ok" : "text-destructive"),
      )}
    >
      {children}
    </button>
  );
}
