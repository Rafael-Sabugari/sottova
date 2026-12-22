import { render } from "@testing-library/react";
import { Markdown } from "../components/Markdown";
import { AnswerCardView } from "../components/AnswerCardView";
import { initialLiveState, liveReducer, type LiveAction } from "./liveState";
import { checkProfile } from "./profile";
import { parseSse } from "./server";
import type { LiveState, ServerEvent } from "./types";

const run = (events: ServerEvent[], start: LiveState = initialLiveState) =>
  events.reduce((s, event) => liveReducer(s, { type: "server", event } as LiveAction), start);

describe("liveReducer", () => {
  it("mostra a pergunta traduzida no cartão", () => {
    const s = run([
      { type: "question", id: "q1", text: "What motivates you?" },
      { type: "question_translation", id: "q1", text: "O que te motiva?" },
    ]);
    const { getByText } = render(<AnswerCardView card={s.cards[0]} />);
    expect(getByText("O que te motiva?")).toBeTruthy();
  });

  it("queda da conexão não deixa o overlay preso em Ouvindo", () => {
    const on = run([{ type: "started", meeting_id: "m1", stt: "x" }]);
    const off = liveReducer(on, { type: "disconnected" });
    expect(off.status).toBe("encerrado");
    expect(off.errors).toHaveLength(1);
    expect(liveReducer(liveReducer(on, { type: "connecting" }), { type: "disconnected" }).status).toBe(
      "parado",
    );
  });

  it("troca o parcial pelo final do mesmo falante", () => {
    const s = run([
      { type: "transcript", speaker: "Eles", text: "O que", final: false },
      { type: "transcript", speaker: "Eles", text: "O que é um", final: false },
      { type: "transcript", speaker: "Você", text: "hum", final: false },
      { type: "transcript", speaker: "Eles", text: "O que é um trigger?", final: true, segment_id: 7 },
    ]);
    expect(s.lines.map((l) => [l.speaker, l.text, l.final])).toEqual([
      ["Eles", "O que é um trigger?", true],
      ["Você", "hum", false],
    ]);
    const t = run([{ type: "translation", segment_id: 7, text: "What is a trigger?" }], s);
    expect(t.lines[0].translation).toBe("What is a trigger?");
  });

  it("monta o cartão com streaming, reset e final", () => {
    const s = run([
      { type: "started", meeting_id: "m1", stt: "deepgram:nova-3" },
      { type: "question", id: "q1", text: "Fala de você." },
      { type: "answer_delta", id: "q1", text: "rascunho" },
      { type: "answer_reset", id: "q1" },
      { type: "answer_delta", id: "q1", text: "Sou " },
      { type: "answer_delta", id: "q1", text: "dev." },
    ]);
    expect(s.status).toBe("ouvindo");
    expect(s.cards[0].text).toBe("Sou dev.");
    const f = run(
      [
        {
          type: "answer_final",
          id: "q1",
          answer_id: "a1",
          resposta: "Sou dev Salesforce.",
          pontos_chave: ["dev"],
          falta_info: [],
          base: "do_perfil",
          origem: "secoes",
          latencia_primeiro_texto_s: 1.2,
        },
      ],
      s,
    );
    expect(f.cards[0]).toMatchObject({ done: true, answerId: "a1", text: "Sou dev Salesforce." });
    const r = liveReducer(f, { type: "rate", id: "q1", rating: 1 });
    expect(r.cards[0].rating).toBe(1);
    expect(liveReducer(r, { type: "audio", ok: false }).audioOk).toBe(false);
    const off = run(
      [
        { type: "question", id: "q2", text: "Quem ganhou a Copa de 70?", direct: true },
        {
          type: "answer_final",
          id: "q2",
          answer_id: "a2",
          resposta: "",
          pontos_chave: [],
          falta_info: [],
          base: "do_perfil",
          origem: "secoes",
          fora_do_assunto: true,
          latencia_primeiro_texto_s: 0,
        },
      ],
      r,
    );
    expect(off.cards[1].offTopic).toBe(true);
  });

  it("erros de cartão e gerais vão para o lugar certo", () => {
    const s = run([
      { type: "question", id: "q1", text: "x?" },
      { type: "error", id: "q1", message: "falhou" },
      { type: "error", message: "sem servidor" },
      { type: "dropped", speaker: "Eles", reason: "repeticao" },
    ]);
    expect(s.cards[0].error).toBe("falhou");
    expect(s.errors).toEqual(["sem servidor"]);
    expect(s.dropped).toBe(1);
  });
});

describe("painel", () => {
  it("guarda o último painel", () => {
    const s = run([
      {
        type: "panel",
        say: "Podemos fechar hoje.",
        said: ["Pix"],
        check: [],
        actions: [["Ana", "revisar"]],
        glossary: [],
      },
    ]);
    expect(s.panel?.actions).toEqual([["Ana", "revisar"]]);
  });
});

describe("perfil", () => {
  it("conta caracteres e avisa regras de estilo", () => {
    const c = checkProfile("Sou dev há 8 anos.\nResponda sempre em inglês.\nSeja breve.");
    expect(c.styleWarnings).toEqual(["Responda sempre em inglês.", "Seja breve."]);
    expect(c.overMeeting).toBe(false);
    expect(checkProfile("x".repeat(9000)).overInterview).toBe(true);
  });
});

describe("SSE", () => {
  it("separa eventos completos e guarda o resto", () => {
    const { events, rest } = parseSse('event: fontes\ndata: []\n\ndata: "Oi"\n\ndata: "me');
    expect(events).toEqual([
      { event: "fontes", data: "[]" },
      { event: "message", data: '"Oi"' },
    ]);
    expect(rest).toBe('data: "me');
  });
});

describe("Markdown seguro", () => {
  it("renderiza markdown e não injeta HTML", () => {
    const { container } = render(
      <Markdown
        text={
          '**negrito** e `código`\n\n<img src=x onerror="alert(1)"><script>alert(1)</script>\n\n[x](javascript:alert(1))'
        }
      />,
    );
    expect(container.querySelector("strong")?.textContent).toBe("negrito");
    expect(container.querySelector("code")?.textContent).toBe("código");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("cartão de resposta", () => {
  it("mostra falta de info e selo de conferir", () => {
    const { getByText } = render(
      <AnswerCardView
        card={{
          id: "q",
          question: "Pretensão?",
          direct: false,
          text: "Minha pretensão é [valor].",
          done: true,
          answerId: "a",
          keyPoints: [],
          missing: ["valor"],
          basis: "precisa_confirmar",
        }}
        onRate={() => undefined}
      />,
    );
    expect(getByText("Complete antes de falar: valor")).toBeTruthy();
    expect(getByText("Confira antes")).toBeTruthy();
  });
});
