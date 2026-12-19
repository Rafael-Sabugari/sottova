"""Teste de conexões a partir do próprio servidor (DNS, HTTPS e proxy em uso).

Mostra por que a transcrição ou as respostas não conectam, sem expor chaves.
"""

from __future__ import annotations

import asyncio
import re
import socket
import time
import urllib.request
from typing import Any

import httpx

HOSTS = {"deepgram": "api.deepgram.com", "anthropic": "api.anthropic.com"}


def describe_error(exc: BaseException) -> str:
    """Motivo legível de uma falha de rede (gaierror vira 'DNS não resolveu …')."""
    if isinstance(exc, socket.gaierror):
        return f"DNS não resolveu o endereço ({exc.strerror or exc})"
    if isinstance(exc, TimeoutError | asyncio.TimeoutError):
        return "tempo esgotado"
    if isinstance(exc, ConnectionRefusedError):
        return "conexão recusada"
    if isinstance(exc, OSError) and exc.strerror:
        return f"{type(exc).__name__}: {exc.strerror}"
    text = str(exc).strip()
    return f"{type(exc).__name__}: {text[:160]}" if text else type(exc).__name__


def system_proxies() -> dict[str, str]:
    """Proxies que o Python enxerga (variáveis de ambiente e, no Mac, as configurações do sistema)."""
    out = {}
    for scheme, url in urllib.request.getproxies().items():
        if scheme not in {"http", "https", "all", "socks", "no"}:
            continue
        out[scheme] = re.sub(r"//[^@/]*@", "//***@", url)  # nunca mostra usuário/senha
    return out


async def _dns(host: str) -> dict[str, Any]:
    start = time.monotonic()
    try:
        infos = await asyncio.wait_for(asyncio.to_thread(socket.getaddrinfo, host, 443), 6)
        addrs = sorted({i[4][0] for i in infos})[:3]
        return {"ok": True, "enderecos": addrs, "ms": round((time.monotonic() - start) * 1000)}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "erro": describe_error(exc)}


async def _https(host: str) -> dict[str, Any]:
    start = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=8, trust_env=True) as client:
            res = await client.get(f"https://{host}/")
        # qualquer resposta HTTP (até 401/404) prova que a conexão chegou lá
        return {"ok": True, "status": res.status_code, "ms": round((time.monotonic() - start) * 1000)}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "erro": describe_error(exc)}


async def run() -> dict[str, Any]:
    results: dict[str, Any] = {"proxy": system_proxies() or None}
    for name, host in HOSTS.items():
        dns, https = await asyncio.gather(_dns(host), _https(host))
        results[name] = {"host": host, "dns": dns, "https": https}
    return results
