"""Certificados para as conexões HTTPS/WSS (Deepgram, Anthropic).

O Python embutido no app não enxerga os certificados do macOS/Windows por conta
própria, o que dá CERTIFICATE_VERIFY_FAILED. Aqui o Python passa a usar o
cofre de certificados do sistema (truststore), que também aceita proxies de
empresa instalados no sistema; se isso falhar, usa o pacote do certifi.
"""

from __future__ import annotations

import os


def setup_trust() -> str:
    """Configura a verificação de certificados. Devolve qual fonte ficou valendo."""
    try:
        import truststore

        truststore.inject_into_ssl()
        return "sistema"
    except Exception:  # noqa: BLE001 - qualquer falha cai no certifi
        pass
    try:
        import certifi

        os.environ.setdefault("SSL_CERT_FILE", certifi.where())
        return "certifi"
    except Exception:  # noqa: BLE001
        return "padrão do Python"
