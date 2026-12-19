import pytest

from meetpilot_server.live.cleanup import clean_segment, collapse_repetitions
from meetpilot_server.live.questions import (
    extract_question,
    is_small_talk_only,
    split_question_parts,
    strip_small_talk,
)
from meetpilot_server.live.small_talk import is_small_talk
from meetpilot_server.live.text import split_sentences
from meetpilot_server.live.turn import TurnBuffer


@pytest.mark.parametrize(
    "text",
    [
        "Tudo bem?",
        "Oi Ana, tudo bem?",
        "E aí, tudo bem com você?",
        "Tá me ouvindo?",
        "Você consegue me ouvir bem?",
        "Consegue ver minha tela?",
        "Vamos começar?",
        "Podemos começar?",
        "Pronto para falar sobre Salesforce?",
        "How are you doing today?",
        "Can you hear me?",
        "Can you see my screen?",
        "Shall we start?",
        "Ready to discuss Kubernetes?",
        "¿Me escuchas bien?",
    ],
)
def test_small_talk_is_filtered(text: str) -> None:
    assert is_small_talk(text)
    assert extract_question(text) is None


@pytest.mark.parametrize(
    "text",
    [
        "Como você lida com retries numa integração?",
        "How are you handling governor limits?",
        "Você já trabalhou com Service Cloud?",
        "Me conta uma vez que você teve um conflito no time.",
        "Fala de você.",
        "O que é um trigger before insert?",
        "Explain the difference between a flow and a trigger.",
    ],
)
def test_real_questions_are_detected(text: str) -> None:
    q = extract_question(text)
    assert q is not None
    assert q.confidence == "alta"


def test_original_french_small_talk_still_works() -> None:
    assert is_small_talk("Vous m'entendez bien ?")


def test_question_signal_needs_model() -> None:
    from meetpilot_server.live.extensoes import has_question_signal

    assert extract_question("Isso escala bem quando o volume dobra") is None
    assert has_question_signal("Como isso escala quando o volume dobra")


def test_reported_question_is_not_a_question() -> None:
    assert extract_question("Ontem o cliente perguntou como funciona o deploy.") is None


def test_sentence_split_keeps_technical_terms() -> None:
    parts = split_sentences("Uso Account.Name e Trigger.new no Node.js 2.0. Depois testo.")
    assert parts == ["Uso Account.Name e Trigger.new no Node.js 2.0.", "Depois testo."]


def test_compound_parts_and_strip() -> None:
    q = "Fala de você. E por que quer sair da empresa atual?"
    assert split_question_parts(q) == ["Fala de você.", "E por que quer sair da empresa atual?"]
    assert strip_small_talk("Oi. Vamos começar? O que é um trigger?") == "O que é um trigger?"
    assert is_small_talk_only("Ok. Tudo bem?")
    assert not is_small_talk_only("Tudo bem? O que é um trigger?")


# ---- limpeza ---------------------------------------------------------------------------
def test_cleanup_keeps_technical_terms() -> None:
    r = clean_segment("No trigger eu leio Trigger.new e comparo o Account.Name com o valor antigo.")
    assert not r.dropped
    assert "Trigger.new" in r.text and "Account.Name" in r.text


def test_cleanup_collapses_loops() -> None:
    assert collapse_repetitions("então o o o o deploy") == "então o deploy"
    assert collapse_repetitions("muito muito bom") == "muito muito bom"
    assert collapse_repetitions("tipo assim tipo assim tipo assim funciona") == "tipo assim funciona"


@pytest.mark.parametrize(
    ("text", "reason"),
    [
        ("a. de. que. ok. é. no.", "fragmentos_colados"),
        ("der the и 的 que nicht", "alfabetos_misturados"),
        ("der und the is que nicht pas avec les", "linguas_misturadas"),
        ("sim sim sim sim sim sim sim sim", "repeticao"),
    ],
)
def test_cleanup_drops_garbage(text: str, reason: str) -> None:
    r = clean_segment(text)
    assert r.dropped and r.reason == reason


def test_cleanup_keeps_code_switching_speech() -> None:
    # pt com termos técnicos em inglês é fala normal de trabalho
    r = clean_segment("A gente fez o deploy do flow no sandbox e o trigger quebrou no bulk")
    assert not r.dropped


# ---- fim de turno ----------------------------------------------------------------------
def test_question_mark_with_four_words_answers_fast() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "O que é um trigger?", "alta", now=0.0)
    assert tb.tick(0.3) is None
    done = tb.tick(0.7)
    assert done and done.question == "O que é um trigger?"


def test_without_question_mark_waits_pause() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Fala de você.", "alta", now=0.0)
    assert tb.tick(1.0) is None
    assert tb.tick(1.6) is not None


def test_compound_question_becomes_one_card() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Fala de você.", "alta", now=0.0)
    assert tb.add_other(2, "E por que quer sair?", now=1.0) is None
    done = tb.tick(1.7)
    assert done is not None
    assert done.question == "Fala de você. E por que quer sair?"
    assert done.segment_ids == [1, 2]


def test_answer_from_listener_closes_turn() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Fala de você.", "alta", now=0.0)
    done = tb.add_other(2, "Então, eu trabalho com Salesforce há oito anos em bancos e seguradoras.", now=0.5)
    assert done is not None and done.question == "Fala de você."


def test_interim_speech_holds_turn_until_max() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Me conta do seu último projeto", "alta", now=0.0)
    tb.speech_activity(1.0)
    assert tb.tick(2.0) is None
    assert tb.tick(6.1) is not None


def test_cut_off_sentence_waits_for_tail() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Como você faria a integração com o...", "alta", now=0.0)
    assert tb.tick(2.0) is None
    tb.add_other(2, "sistema legado de cobrança?", now=2.5)
    done = tb.tick(3.2)
    assert done and done.question.endswith("sistema legado de cobrança?")


def test_doubtful_question_needs_confirmation() -> None:
    tb = TurnBuffer()
    tb.add_question(1, "Isso escala?", "duvida", now=0.0)
    done = tb.tick(2.0)
    assert done and done.needs_confirmation
