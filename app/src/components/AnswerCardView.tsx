import type { AnswerCard } from "../lib/types";

interface Props {
  card: AnswerCard;
  prominent?: boolean;
  onRate?: (rating: 1 | -1) => void;
}

export function AnswerCardView({ card, prominent, onRate }: Props) {
  return (
    <article className={`card${prominent ? " prominent" : ""}`} aria-live={prominent ? "polite" : undefined}>
      <p className="question">
        {card.direct ? "Você pediu: " : ""}
        {card.question}
      </p>
      {card.error ? (
        <p className="error">{card.error}</p>
      ) : card.offTopic ? (
        <p className="muted">Fora do assunto desta reunião — o copiloto só responde sobre a conversa.</p>
      ) : (
        <p className="answer">
          {card.text || <span className="muted">gerando resposta…</span>}
          {!card.done && card.text && <span className="caret" />}
        </p>
      )}
      {card.translation && <p className="translation">{card.translation}</p>}
      {card.keyPoints.length > 0 && (
        <ul className="keypoints">
          {card.keyPoints.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      )}
      {card.missing.length > 0 && (
        <p className="missing">Complete antes de falar: {card.missing.join(", ")}</p>
      )}
      {card.done && !card.error && !card.offTopic && (
        <footer className="row small">
          {card.basis === "precisa_confirmar" ? (
            <span className="badge warn">confira antes</span>
          ) : (
            <span className="badge">do seu perfil</span>
          )}
          {card.answerId && onRate && (
            <span className="rate">
              <button
                aria-label="Boa resposta"
                className={card.rating === 1 ? "on" : ""}
                onClick={() => onRate(1)}
              >
                👍
              </button>
              <button
                aria-label="Resposta ruim"
                className={card.rating === -1 ? "on" : ""}
                onClick={() => onRate(-1)}
              >
                👎
              </button>
            </span>
          )}
        </footer>
      )}
    </article>
  );
}
