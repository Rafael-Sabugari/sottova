import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from checks import Tally, accept_change, check_answer, detect_language, noise_margin, wer  # noqa: E402

CASES = {c["id"]: c for c in map(json.loads, (ROOT / "casos" / "publicos.jsonl").read_text().splitlines())}


def test_public_cases_are_valid_and_fictional() -> None:
    assert len(CASES) >= 10
    for c in CASES.values():
        assert {"id", "mode", "question", "language"} <= c.keys()
    assert "FICTÍCIA" in (ROOT / "persona_ficticia.md").read_text()


def test_good_answer_passes() -> None:
    r = check_answer(
        CASES["conceitual_trigger"],
        "O before roda antes de gravar, então dá para alterar os campos do próprio registro sem DML. "
        "O after roda depois, quando o registro já tem Id, e serve para mexer em outros objetos.",
    )
    assert r.passed, r.failures


def test_flags_preamble_coaching_markdown() -> None:
    r = check_answer(CASES["conceitual_trigger"], "Ótima pergunta! Você pode responder que o **before** roda antes.")
    assert {"preambulo", "orienta_em_vez_de_falar", "markdown"} <= set(r.failures)


def test_flags_invented_experience_and_numbers() -> None:
    r = check_answer(CASES["ja_trabalhou_mc"], "Sim, já trabalhei com Marketing Cloud por dois anos no banco.")
    assert any(f.startswith("inventou") for f in r.failures)
    r2 = check_answer(
        CASES["experiencia_perf"], "O console levava 9 segundos. Refatorei o trigger. Caiu para 2 s e economizou 40%."
    )
    assert "numero_inventado:40" in r2.failures


def test_language_and_placeholder() -> None:
    assert detect_language("I usually bulkify the trigger and move queries out of the loop.") == "en"
    r = check_answer(CASES["ingles"], "Eu uso consultas fora do loop e coleções para o trigger ficar em bulk.")
    assert any(f.startswith("idioma") for f in r.failures)
    assert not check_answer(CASES["salario"], "Minha pretensão é [valor] no regime PJ.").failures
    assert "sem_espaco_para_completar" in check_answer(CASES["salario"], "Quero 20 mil.").failures


def test_compound_needs_parts() -> None:
    r = check_answer(CASES["composta"], "Sou dev Salesforce há 7 anos. Quero sair para ter mais arquitetura.")
    assert "partes_juntas" in r.failures


def test_blind_comparison_rule() -> None:
    noise = Tally(a=10, b=10, tie=0)
    assert noise_margin(noise, 20) > 0.2  # com 20 casos, ruído de moeda é ±22%
    assert accept_change(Tally(a=2, b=18), noise)[0]
    assert not accept_change(Tally(a=8, b=12), noise)[0]
    biased_noise = Tally(a=4, b=16)  # o juiz já prefere B por acaso em 80% do A×A
    assert not accept_change(Tally(a=4, b=16), biased_noise)[0]


def test_wer() -> None:
    assert wer("o trigger roda antes", "o trigger roda antes") == 0
    assert wer("o trigger roda antes", "o trig roda") == 0.5
    assert wer("", "") == 0


def test_generate_and_pairwise_with_fake_models() -> None:
    import asyncio

    import run

    from meetpilot_server.prompts.builder import default_style
    from meetpilot_server.providers.fake import ScriptedLLM

    answer = ScriptedLLM(
        lambda r: "ANSWER\nO before roda antes de gravar. O after roda depois.\n\nKEY POINTS\n- before — antes"
    )
    rows = asyncio.run(run.generate(answer, [CASES["conceitual_trigger"]], "perfil", default_style()))
    assert rows[0]["checagens_ok"], rows[0]["falhas"]
    judge = ScriptedLLM(lambda r: "X")  # sempre escolhe a primeira mostrada: sorteio deve dividir
    tally = asyncio.run(run.pairwise(judge, rows * 20, [{**rows[0]}], "perfil", seed=3))
    assert tally.n == 20 and 4 <= tally.b <= 16
