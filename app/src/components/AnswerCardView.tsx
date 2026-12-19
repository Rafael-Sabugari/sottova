import { ThumbsDown, ThumbsUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AnswerCard } from "../lib/types";

interface Props {
  card: AnswerCard;
  prominent?: boolean;
  onRate?: (rating: 1 | -1) => void;
}

/** Uma fala sugerida: a pergunta em cinza e a resposta como roteiro, com a linha de deixa à esquerda. */
export function AnswerCardView({ card, prominent, onRate }: Props) {
  return (
    <article className={cn("py-3", !prominent && "opacity-80")} aria-live={prominent ? "polite" : undefined}>
      <p className="mb-2 text-xs text-muted-foreground">
        {card.direct ? "Você pediu: " : ""}
        {card.question}
      </p>

      <div className={cn("border-l-2 pl-3", card.error ? "border-destructive" : "border-cue")}>
        {card.error ? (
          <p className="text-sm text-destructive">{card.error}</p>
        ) : card.offTopic ? (
          <p className="text-sm text-muted-foreground">
            Fora do assunto desta reunião — o copiloto só responde sobre a conversa.
          </p>
        ) : (
          <p className={cn("script", !prominent && "text-base")}>
            {card.text || (
              <span className="font-sans text-sm text-muted-foreground">Preparando a resposta…</span>
            )}
            {!card.done && card.text && <span className="caret" />}
          </p>
        )}
        {card.translation && <p className="mt-2 text-sm text-muted-foreground italic">{card.translation}</p>}
      </div>

      {card.keyPoints.length > 0 && (
        <ul className="mt-3 space-y-0.5 pl-3.5 text-xs text-muted-foreground">
          {card.keyPoints.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      )}

      {card.missing.length > 0 && (
        <p className="mt-2 pl-3.5 text-xs text-caution">Complete antes de falar: {card.missing.join(", ")}</p>
      )}

      {card.done && !card.error && !card.offTopic && (
        <footer className="mt-2 flex items-center justify-between pl-3.5">
          {card.basis === "precisa_confirmar" ? (
            <Badge variant="outline" className="border-caution/40 text-caution">
              confira antes
            </Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              do seu perfil
            </Badge>
          )}
          {card.answerId && onRate && (
            <span className="flex gap-1">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Boa resposta"
                aria-pressed={card.rating === 1}
                className={cn(card.rating === 1 && "text-cue")}
                onClick={() => onRate(1)}
              >
                <ThumbsUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Resposta ruim"
                aria-pressed={card.rating === -1}
                className={cn(card.rating === -1 && "text-destructive")}
                onClick={() => onRate(-1)}
              >
                <ThumbsDown />
              </Button>
            </span>
          )}
        </footer>
      )}
    </article>
  );
}
