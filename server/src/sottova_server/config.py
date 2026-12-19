"""Configuração local do servidor.

As chaves de API ficam num arquivo `.env` fora do repositório
(padrão: ~/Documents/Sottova/chaves.env). Se ele não existir, o Sottova lê o
chaves.env da instalação anterior (~/Documents/MeetPilot/chaves.env), só para
leitura. Nada aqui é registrado em log.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_HOME = Path.home() / "Documents" / "Sottova"
LEGACY_ENV_FILE = Path.home() / "Documents" / "MeetPilot" / "chaves.env"

# nomes alternativos aceitos (o chaves.env antigo usa o prefixo SOTTOVA_)
ALIASES: dict[str, tuple[str, ...]] = {
    "ANTHROPIC_API_KEY": ("MEETPILOT_ANTHROPIC_API_KEY",),
    "DEEPGRAM_API_KEY": ("MEETPILOT_DEEPGRAM_API_KEY",),
    "SOTTOVA_MODEL_ANSWER": ("MEETPILOT_ANTHROPIC_ANSWER_MODEL",),
}


def parse_env_file(path: Path) -> dict[str, str]:
    """Lê um arquivo KEY=VALUE simples. Linhas vazias e com # são ignoradas."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    return values


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    anthropic_api_key: str | None = None
    deepgram_api_key: str | None = None
    model_answer: str = "claude-sonnet-5-5"
    model_fast: str = "claude-haiku-5-5"
    model_answer_fallback: str = "claude-haiku-5-5"
    stt_provider: str = "deepgram"
    deepgram_model: str = "nova-3"
    store_raw_audio: bool = False
    host: str = "127.0.0.1"
    port: int = 8765
    auth_token: str | None = None
    extra: dict[str, str] = field(default_factory=dict)

    env_file: Path | None = None

    @property
    def db_path(self) -> Path:
        path = self.data_dir / "sottova.sqlite3"
        old = self.data_dir / "meetpilot.sqlite3"
        if not path.exists() and old.exists():
            # banco do nome antigo do projeto: renomeia junto com os arquivos -wal/-shm
            for suffix in ("", "-wal", "-shm"):
                src = old.with_name(old.name + suffix)
                if src.exists():
                    src.rename(path.with_name(path.name + suffix))
        return path

    @property
    def style_path(self) -> Path:
        """Estilo editável pelo usuário; se não existir, usa o padrão embutido."""
        return self.data_dir / "estilo.txt"

    def redacted(self) -> dict[str, object]:
        """Versão segura para mostrar na interface (sem segredos)."""
        return {
            "data_dir": str(self.data_dir),
            "anthropic_configurada": bool(self.anthropic_api_key),
            "deepgram_configurada": bool(self.deepgram_api_key),
            "model_answer": self.model_answer,
            "model_fast": self.model_fast,
            "stt_provider": self.stt_provider,
            "store_raw_audio": self.store_raw_audio,
            "arquivo_de_chaves": str(self.env_file) if self.env_file else None,
        }


def _truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "sim", "yes", "on"}


def load_settings(
    env_file: Path | None = None, data_dir: Path | None = None, legacy_env_file: Path | None = LEGACY_ENV_FILE
) -> Settings:
    data = data_dir or Path(os.environ.get("SOTTOVA_HOME", DEFAULT_HOME))
    file_path = env_file or Path(os.environ.get("SOTTOVA_ENV_FILE", data / "chaves.env"))
    if not file_path.is_file() and legacy_env_file is not None and env_file is None:
        file_path = legacy_env_file
    file_values = parse_env_file(file_path)

    def get(key: str, default: str | None = None) -> str | None:
        names = [key, *ALIASES.get(key, ())]
        if key.startswith("SOTTOVA_"):
            # nome antigo do projeto (MeetPilot): MEETPILOT_X continua valendo
            names.append("MEETPILOT_" + key.removeprefix("SOTTOVA_"))
        for name in names:
            value = os.environ.get(name) or file_values.get(name)
            if value:
                return value
        return default

    return Settings(
        data_dir=data,
        anthropic_api_key=get("ANTHROPIC_API_KEY"),
        deepgram_api_key=get("DEEPGRAM_API_KEY"),
        model_answer=get("SOTTOVA_MODEL_ANSWER", "claude-sonnet-5-5") or "claude-sonnet-5-5",
        model_fast=get("SOTTOVA_MODEL_FAST", "claude-haiku-5-5") or "claude-haiku-5-5",
        model_answer_fallback=get("SOTTOVA_MODEL_FALLBACK", "claude-haiku-5-5") or "claude-haiku-5-5",
        stt_provider=get("SOTTOVA_STT", "deepgram") or "deepgram",
        deepgram_model=get("SOTTOVA_DEEPGRAM_MODEL", "nova-3") or "nova-3",
        store_raw_audio=_truthy(get("SOTTOVA_GUARDAR_AUDIO")),
        host="127.0.0.1",
        port=int(get("SOTTOVA_PORT", "8765") or 8765),
        auth_token=get("SOTTOVA_TOKEN"),
        env_file=file_path if file_path.is_file() else None,
    )
