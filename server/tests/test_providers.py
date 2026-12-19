import json
from urllib.parse import parse_qs

from sottova_server.providers.anthropic_llm import AnthropicLLM
from sottova_server.providers.base import LLMRequest, ToolSpec
from sottova_server.providers.deepgram_stt import build_query, parse_message
from sottova_server.providers.whisper_stt import rms

ANSWER_TOOL = ToolSpec("responder", "teste", {"type": "object", "properties": {}})


def test_deepgram_query_has_streaming_params() -> None:
    q = parse_qs(build_query("nova-3", "auto"))
    assert q["model"] == ["nova-3"] and q["language"] == ["multi"]
    assert q["interim_results"] == ["true"] and q["endpointing"] == ["300"]
    assert q["utterance_end_ms"] == ["1000"] and q["smart_format"] == ["true"]
    assert q["encoding"] == ["linear16"] and q["sample_rate"] == ["16000"]
    assert parse_qs(build_query("nova-3", "pt-BR"))["language"] == ["pt-BR"]


def test_deepgram_parse_results() -> None:
    msg = {
        "type": "Results",
        "is_final": True,
        "start": 1.5,
        "duration": 2.0,
        "channel": {"alternatives": [{"transcript": "O que é um trigger?", "languages": ["pt"]}]},
    }
    ev = parse_message(json.dumps(msg))
    assert ev and ev.kind == "final" and ev.start_ms == 1500 and ev.end_ms == 3500 and ev.language == "pt"
    msg["is_final"] = False
    assert parse_message(json.dumps(msg)).kind == "interim"  # type: ignore[union-attr]
    msg["channel"]["alternatives"][0]["transcript"] = "  "  # type: ignore[index]
    assert parse_message(json.dumps(msg)) is None
    assert parse_message('{"type":"UtteranceEnd"}').kind == "utterance_end"  # type: ignore[union-attr]
    assert parse_message('{"type":"Metadata"}') is None


def test_anthropic_request_shape() -> None:
    llm = AnthropicLLM("sk-ant-teste", "claude-sonnet-5-5")
    kw = llm._kwargs(LLMRequest(system="s", messages=[{"role": "user", "content": "x"}], tool=ANSWER_TOOL))
    assert kw["model"] == "claude-sonnet-5-5"
    assert kw["output_config"] == {"effort": "low"}
    assert kw["tools"][0]["name"] == "responder" and kw["tool_choice"] == {"type": "auto"}
    assert "temperature" not in kw
    kw2 = llm._kwargs(LLMRequest(system="s", messages=[], model="claude-haiku-5-5", effort=None))
    assert kw2["model"] == "claude-haiku-5-5" and "output_config" not in kw2 and "tools" not in kw2


def test_rms() -> None:
    assert rms(b"\x00\x00" * 10) == 0.0
    assert rms((1000).to_bytes(2, "little", signed=True) * 10) == 1000.0


def test_parent_watch_detects_dead_process() -> None:
    import os
    import subprocess

    from sottova_server.main import parent_alive

    assert parent_alive(os.getpid())
    p = subprocess.Popen(["true"])
    p.wait()
    assert not parent_alive(p.pid)


def test_describe_error_and_proxy_redaction(monkeypatch: object) -> None:
    import socket
    import urllib.request

    from sottova_server.diagnostics import describe_error, system_proxies

    msg = describe_error(socket.gaierror(8, "nodename nor servname provided, or not known"))
    assert msg.startswith("DNS não resolveu") and "nodename" in msg
    assert describe_error(TimeoutError()) == "tempo esgotado"
    monkeypatch.setattr(urllib.request, "getproxies", lambda: {"https": "http://user:segredo@proxy:8080"})  # type: ignore[attr-defined]
    assert system_proxies() == {"https": "http://***@proxy:8080"}


async def test_diagnostics_reports_dns_failure(monkeypatch: object) -> None:
    import socket

    from sottova_server import diagnostics

    def fail(*a: object, **k: object) -> None:
        raise socket.gaierror(8, "nodename nor servname provided")

    monkeypatch.setattr(socket, "getaddrinfo", fail)  # type: ignore[attr-defined]
    out = await diagnostics._dns("api.deepgram.com")
    assert out["ok"] is False and "DNS" in out["erro"]


def test_setup_trust_uses_system_store() -> None:
    import ssl

    from sottova_server.tls import setup_trust

    try:
        assert setup_trust() == "sistema"
        ctx = ssl.create_default_context()
        assert type(ctx).__module__.startswith("truststore")
    finally:
        import truststore

        truststore.extract_from_ssl()
