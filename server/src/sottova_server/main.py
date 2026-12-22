"""Ponto de entrada: `sottova-server` (ou `uv run sottova-server`)."""

from __future__ import annotations

import logging
import os
import threading
import time

import uvicorn

from .api import create_app
from .config import load_settings
from .services import build_services
from .tls import setup_trust


class _NoSecrets(logging.Filter):
    """Corta qualquer coisa parecida com chave de API dos logs, por garantia."""

    def filter(self, record: logging.LogRecord) -> bool:
        import re

        msg = record.getMessage()
        if re.search(r"(sk-ant-[\w-]+|token=[\w-]{16,}|Token [\w]{20,})", msg):
            record.msg = re.sub(r"(sk-ant-[\w-]+|token=[\w-]{16,}|Token [\w]{20,})", "[segredo]", msg)
            record.args = ()
        return True


def parent_alive(pid: int) -> bool:
    """True enquanto o processo do app existir (POSIX e Windows)."""
    if os.name == "nt":
        import ctypes

        synchronize, wait_timeout = 0x00100000, 0x00000102
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        handle = kernel32.OpenProcess(synchronize, False, pid)
        if not handle:
            return False
        try:
            return bool(kernel32.WaitForSingleObject(handle, 0) == wait_timeout)
        finally:
            kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def watch_parent(pid: int, interval: float = 2.0) -> threading.Thread:
    """Encerra o servidor se o app morrer (mesmo num kill -9, quando nada é avisado)."""

    def loop() -> None:
        while parent_alive(pid):
            time.sleep(interval)
        logging.getLogger("sottova").warning("app encerrado; desligando o servidor")
        os._exit(0)

    t = threading.Thread(target=loop, name="watch-parent", daemon=True)
    t.start()
    return t


def run() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    for handler in logging.getLogger().handlers:
        handler.addFilter(_NoSecrets())
    logging.getLogger("sottova").info("certificados: %s", setup_trust())
    parent = os.environ.get("SOTTOVA_PARENT_PID")
    if parent and parent.isdigit():
        watch_parent(int(parent))
    settings = load_settings()
    services = build_services(settings)
    app = create_app(services)
    # access_log desligado: a URL do WebSocket leva o token na query.
    # Sem ping do WebSocket: é tudo no mesmo computador, e uma queda já fecha a conexão.
    # O ping padrão (20 s + 20 s) cortava o áudio de quem demorasse a responder.
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=settings.port,
        log_level="info",
        access_log=False,
        ws_ping_interval=None,
        ws_ping_timeout=None,
    )


if __name__ == "__main__":
    run()
