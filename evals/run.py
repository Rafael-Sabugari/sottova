"""Avaliação das respostas do MeetPilot.

Uso (a partir da raiz do repositório; precisa de ANTHROPIC_API_KEY em chaves.env ou no ambiente):

  # gerar respostas com o estilo atual (ou outro arquivo de estilo) e checar
  uv run --project server python evals/run.py gerar --nome atual
  uv run --project server python evals/run.py gerar --nome novo --estilo meu_estilo.txt

  # dar notas com o juiz (modelo rápido)
  uv run --project server python evals/run.py julgar --nome novo

  # comparação às cegas antes de trocar o estilo (inclui A×A para medir o ruído)
  uv run --project server python evals/run.py comparar --a atual --b novo

  # WER de um motor de transcrição: referência e hipótese em texto
  uv run --project server python evals/run.py wer --ref ref.txt --hip hip.txt

Casos reais (com seus dados) vão em evals/private/*.jsonl e relatórios em evals/reports/ — as duas
pastas são ignoradas pelo git.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import re
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from checks import Tally, accept_change, check_answer, wer  # noqa: E402

from meetpilot_server.config import load_settings  # noqa: E402
from meetpilot_server.copilot import stream_answer  # noqa: E402
from meetpilot_server.prompts.builder import PromptInput, load_style  # noqa: E402
from meetpilot_server.providers.base import LLMProvider, LLMRequest  # noqa: E402

REPORTS = ROOT / "reports"
JUDGE_CRITERIA = ["relevancia", "fala_natural", "veracidade", "utilidade", "soa_humano"]


def load_cases(include_private: bool) -> list[dict[str, Any]]:
    files = [ROOT / "casos" / "publicos.jsonl"]
    if include_private:
        files += sorted((ROOT / "private").glob("*.jsonl"))
    cases = []
    for f in files:
        for line in f.read_text(encoding="utf-8").splitlines():
            if line.strip():
                cases.append(json.loads(line))
    return cases


def persona(include_private: bool) -> str:
    private = ROOT / "private" / "perfil.md"
    if include_private and private.is_file():
        return private.read_text(encoding="utf-8")
    return (ROOT / "persona_ficticia.md").read_text(encoding="utf-8")


def make_llms() -> tuple[LLMProvider, LLMProvider]:
    from meetpilot_server.providers.anthropic_llm import AnthropicLLM
    from meetpilot_server.providers.resilient import ResilientLLM

    s = load_settings()
    if not s.anthropic_api_key:
        sys.exit("Falta ANTHROPIC_API_KEY (chaves.env ou ambiente).")
    strong = AnthropicLLM(s.anthropic_api_key, s.model_answer)
    fast = AnthropicLLM(s.anthropic_api_key, s.model_fast)
    return ResilientLLM(strong, fast, fallback_model=s.model_fast), ResilientLLM(fast)


async def generate(llm: LLMProvider, cases: list[dict[str, Any]], profile: str, style: str) -> list[dict[str, Any]]:
    out = []
    for case in cases:
        inp = PromptInput(
            mode=case["mode"],
            submode=case.get("submode", "geral"),
            language=case.get("language", "pt"),
            question=case["question"],
            profile=profile,
            recent_transcript=case.get("transcript", f"Eles: {case['question']}"),
        )
        final = None
        async for ev in stream_answer(llm, inp, style):
            if ev.kind == "final":
                final = ev.answer
        assert final is not None
        res = check_answer(case, final.resposta, final.falta_info)
        out.append(
            {
                "id": case["id"],
                "pergunta": case["question"],
                "resposta": final.resposta,
                "pontos_chave": final.pontos_chave,
                "falta_info": final.falta_info,
                "origem": final.origem,
                "checagens_ok": res.passed,
                "falhas": res.failures,
            }
        )
        print(f"{'✓' if res.passed else '✗'} {case['id']}: {', '.join(res.failures) or 'ok'}")
    return out


def judge_prompt(profile: str) -> str:
    return (
        "Você avalia respostas de um copiloto de entrevistas/reuniões. A resposta é o que o usuário vai FALAR. "
        f"Dê notas de 1 a 5 para: {', '.join(JUDGE_CRITERIA)}. 'veracidade' = 1 se afirma fato pessoal que não "
        'está no perfil. Responda só JSON: {"relevancia":n,...,"comentario":"curto"}.\n'
        f"<perfil>\n{profile}\n</perfil>"
    )


async def judge(fast: LLMProvider, rows: list[dict[str, Any]], profile: str) -> list[dict[str, Any]]:
    for row in rows:
        res = await fast.complete(
            LLMRequest(
                system=judge_prompt(profile),
                messages=[{"role": "user", "content": f"Pergunta: {row['pergunta']}\nResposta: {row['resposta']}"}],
                max_tokens=600,
            )
        )
        m = re.search(r"\{.*\}", res.text, re.S)
        row["notas"] = json.loads(m.group(0)) if m else {}
        print(row["id"], {k: row["notas"].get(k) for k in JUDGE_CRITERIA})
    return rows


async def pairwise(
    fast: LLMProvider, a: list[dict[str, Any]], b: list[dict[str, Any]], profile: str, seed: int
) -> Tally:
    rng = random.Random(seed)
    by_id = {r["id"]: r for r in b}
    tally = Tally()
    system = (
        "Compare duas respostas (X e Y) para a mesma pergunta. Elas são o que o usuário vai falar numa "
        "entrevista/reunião. Prefira: correta e fiel ao perfil, responde de verdade na 1ª frase, soa como "
        "pessoa falando, tamanho certo. Responda só com X, Y ou EMPATE.\n"
        f"<perfil>\n{profile}\n</perfil>"
    )
    for ra in a:
        rb = by_id.get(ra["id"])
        if not rb:
            continue
        flip = rng.random() < 0.5  # ordem sorteada: o juiz não sabe qual é a nova
        x, y = (rb, ra) if flip else (ra, rb)
        res = await fast.complete(
            LLMRequest(
                system=system,
                messages=[
                    {
                        "role": "user",
                        "content": f"Pergunta: {ra['pergunta']}\n\nX: {x['resposta']}\n\nY: {y['resposta']}",
                    }
                ],
                max_tokens=300,
            )
        )
        verdict = res.text.strip().upper()
        if "EMPATE" in verdict or ("X" in verdict and "Y" in verdict):
            tally.tie += 1
        elif verdict.startswith("X"):
            tally.b += flip
            tally.a += not flip
        elif verdict.startswith("Y"):
            tally.a += flip
            tally.b += not flip
        else:
            tally.tie += 1
    return tally


def save(name: str, rows: list[dict[str, Any]]) -> Path:
    REPORTS.mkdir(exist_ok=True)
    path = REPORTS / f"{name}.jsonl"
    path.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n", encoding="utf-8")
    return path


def load(name: str) -> list[dict[str, Any]]:
    return [json.loads(x) for x in (REPORTS / f"{name}.jsonl").read_text(encoding="utf-8").splitlines() if x]


async def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("gerar")
    g.add_argument("--nome", required=True)
    g.add_argument("--estilo", type=Path)
    g.add_argument("--privados", action="store_true", help="inclui evals/private/*.jsonl e perfil.md")
    j = sub.add_parser("julgar")
    j.add_argument("--nome", required=True)
    j.add_argument("--privados", action="store_true")
    c = sub.add_parser("comparar")
    c.add_argument("--a", required=True)
    c.add_argument("--b", required=True)
    c.add_argument("--a2", help="segunda geração de A, para medir o ruído (A×A); senão gera agora")
    c.add_argument("--privados", action="store_true")
    w = sub.add_parser("wer")
    w.add_argument("--ref", type=Path, required=True)
    w.add_argument("--hip", type=Path, required=True)
    args = p.parse_args()

    if args.cmd == "wer":
        print(f"WER: {wer(args.ref.read_text(encoding='utf-8'), args.hip.read_text(encoding='utf-8')):.1%}")
        return

    strong, fast = make_llms()
    profile = persona(getattr(args, "privados", False))
    if args.cmd == "gerar":
        rows = await generate(strong, load_cases(args.privados), profile, load_style(args.estilo))
        ok = sum(r["checagens_ok"] for r in rows)
        print(f"\n{ok}/{len(rows)} passaram nas checagens. Relatório: {save(args.nome, rows)}")
    elif args.cmd == "julgar":
        rows = await judge(fast, load(args.nome), profile)
        save(args.nome, rows)
        for k in JUDGE_CRITERIA:
            vals = [r["notas"].get(k) for r in rows if isinstance(r["notas"].get(k), int | float)]
            print(f"{k}: {sum(vals) / len(vals):.2f}" if vals else f"{k}: -")
    elif args.cmd == "comparar":
        a, b = load(args.a), load(args.b)
        if args.a2:
            a2 = load(args.a2)
        else:
            print("Gerando A de novo para medir o ruído (A×A)…")
            # A×A usa o mesmo estilo de A; se A veio de outro arquivo, passe --a2
            a2 = await generate(strong, load_cases(args.privados), profile, load_style(None))
            save(f"{args.a}_repeticao", a2)
        noise = await pairwise(fast, a, a2, profile, seed=1)
        ab = await pairwise(fast, a, b, profile, seed=2)
        ok, msg = accept_change(ab, noise)
        print(("ACEITAR: " if ok else "NÃO ACEITAR: ") + msg)


if __name__ == "__main__":
    asyncio.run(main())
