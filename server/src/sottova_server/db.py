"""SQLite com migrações versionadas e busca FTS5."""

from __future__ import annotations

import json
import sqlite3
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

MIGRATIONS: list[str] = [
    # 1: reuniões, segmentos de transcrição, perguntas e respostas
    """
    CREATE TABLE meetings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mode TEXT NOT NULL,
        submode TEXT NOT NULL DEFAULT 'geral',
        language TEXT NOT NULL DEFAULT 'pt',
        started_at REAL NOT NULL,
        ended_at REAL,
        summary TEXT
    );
    CREATE TABLE segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        speaker TEXT NOT NULL,
        text TEXT NOT NULL,
        translation TEXT,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL
    );
    CREATE INDEX segments_meeting ON segments(meeting_id, id);
    CREATE TABLE answers (
        id TEXT PRIMARY KEY,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        key_points TEXT NOT NULL DEFAULT '[]',
        missing_info TEXT NOT NULL DEFAULT '[]',
        basis TEXT NOT NULL DEFAULT 'do_perfil',
        created_at REAL NOT NULL,
        rating INTEGER
    );
    """,
    # 2: segundo cérebro (memórias) + FTS5
    """
    CREATE TABLE memories (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        meeting_id TEXT,
        created_at REAL NOT NULL,
        embedding BLOB
    );
    CREATE VIRTUAL TABLE memories_fts USING fts5(
        title, body, content='memories', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, title, body)
        VALUES ('delete', old.rowid, old.title, old.body);
    END;
    CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, title, body)
        VALUES ('delete', old.rowid, old.title, old.body);
        INSERT INTO memories_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    """,
    # 3: perfil do usuário ("Meu contexto") e preferências
    """
    CREATE TABLE settings_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    """,
    # 4: documentos da reunião, último painel ao vivo e feedback pós-entrevista
    """
    ALTER TABLE meetings ADD COLUMN documents TEXT;
    ALTER TABLE meetings ADD COLUMN panel TEXT;
    ALTER TABLE meetings ADD COLUMN feedback TEXT;
    """,
]


class Database:
    def __init__(self, path: Path | str) -> None:
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        if self.path != ":memory:":
            self.conn.execute("PRAGMA journal_mode = WAL")
        self.migrate()

    def migrate(self) -> int:
        version = int(self.conn.execute("PRAGMA user_version").fetchone()[0])
        for index, script in enumerate(MIGRATIONS[version:], start=version + 1):
            with self.transaction():
                _exec_script(self.conn, script)
                self.conn.execute(f"PRAGMA user_version = {index}")
        return len(MIGRATIONS)

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        self.conn.execute("BEGIN")
        try:
            yield self.conn
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        self.conn.execute("COMMIT")

    # ---- reuniões -------------------------------------------------------------
    def create_meeting(self, title: str, mode: str, submode: str, language: str, documents: str = "") -> str:
        meeting_id = uuid.uuid4().hex
        self.conn.execute(
            "INSERT INTO meetings(id, title, mode, submode, language, started_at, documents) VALUES (?,?,?,?,?,?,?)",
            (meeting_id, title, mode, submode, language, time.time(), documents or None),
        )
        return meeting_id

    def set_meeting_field(self, meeting_id: str, field: str, value: str | None) -> None:
        if field not in {"panel", "feedback", "summary", "documents"}:
            raise ValueError(field)
        self.conn.execute(f"UPDATE meetings SET {field} = ? WHERE id = ?", (value, meeting_id))

    def end_meeting(self, meeting_id: str, summary: str | None) -> None:
        self.conn.execute(
            "UPDATE meetings SET ended_at = ?, summary = ? WHERE id = ?", (time.time(), summary, meeting_id)
        )

    def get_meeting(self, meeting_id: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
        return dict(row) if row else None

    def list_meetings(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM meetings ORDER BY started_at DESC LIMIT ?", (limit,))
        return [dict(r) for r in rows]

    def delete_all_meetings(self) -> int:
        """Apaga todas as reuniões (transcrições e respostas vão junto). As memórias salvas ficam."""
        cur = self.conn.execute("DELETE FROM meetings")
        return int(cur.rowcount or 0)

    def delete_meeting(self, meeting_id: str) -> None:
        self.conn.execute("DELETE FROM meetings WHERE id = ?", (meeting_id,))

    def add_segment(self, meeting_id: str, speaker: str, text: str, start_ms: int, end_ms: int) -> int:
        cur = self.conn.execute(
            "INSERT INTO segments(meeting_id, speaker, text, start_ms, end_ms) VALUES (?,?,?,?,?)",
            (meeting_id, speaker, text, start_ms, end_ms),
        )
        return int(cur.lastrowid or 0)

    def set_segment_translation(self, segment_id: int, translation: str) -> None:
        self.conn.execute("UPDATE segments SET translation = ? WHERE id = ?", (translation, segment_id))

    def segments(self, meeting_id: str) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM segments WHERE meeting_id = ? ORDER BY id", (meeting_id,))
        return [dict(r) for r in rows]

    def add_answer(
        self,
        meeting_id: str,
        question: str,
        answer: str,
        key_points: list[str],
        missing_info: list[str],
        basis: str,
    ) -> str:
        answer_id = uuid.uuid4().hex
        self.conn.execute(
            "INSERT INTO answers(id, meeting_id, question, answer, key_points, missing_info, basis, created_at)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (
                answer_id,
                meeting_id,
                question,
                answer,
                json.dumps(key_points, ensure_ascii=False),
                json.dumps(missing_info, ensure_ascii=False),
                basis,
                time.time(),
            ),
        )
        return answer_id

    def rate_answer(self, answer_id: str, rating: int) -> bool:
        cur = self.conn.execute("UPDATE answers SET rating = ? WHERE id = ?", (rating, answer_id))
        return cur.rowcount > 0

    def answers(self, meeting_id: str) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT * FROM answers WHERE meeting_id = ? ORDER BY created_at", (meeting_id,))
        return [_decode_answer(dict(r)) for r in rows]

    def rated_examples(self, mode: str, limit: int = 3) -> list[dict[str, Any]]:
        """Respostas avaliadas com 👍 no mesmo modo, mais recentes primeiro."""
        rows = self.conn.execute(
            "SELECT a.* FROM answers a JOIN meetings m ON m.id = a.meeting_id"
            " WHERE a.rating = 1 AND m.mode = ? ORDER BY a.created_at DESC LIMIT ?",
            (mode, limit),
        )
        return [_decode_answer(dict(r)) for r in rows]

    # ---- configurações simples ------------------------------------------------
    def get_setting(self, key: str, default: str = "") -> str:
        row = self.conn.execute("SELECT value FROM settings_kv WHERE key = ?", (key,)).fetchone()
        return str(row[0]) if row else default

    def set_setting(self, key: str, value: str) -> None:
        self.conn.execute(
            "INSERT INTO settings_kv(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )


def _decode_answer(row: dict[str, Any]) -> dict[str, Any]:
    row["key_points"] = json.loads(row["key_points"])
    row["missing_info"] = json.loads(row["missing_info"])
    return row


def _exec_script(conn: sqlite3.Connection, script: str) -> None:
    """Executa cada comando dentro da transação já aberta (executescript faria COMMIT)."""
    buffer = ""
    for line in script.splitlines(keepends=True):
        buffer += line
        if sqlite3.complete_statement(buffer):
            stmt = buffer.strip()
            if stmt:
                conn.execute(stmt)
            buffer = ""
    if buffer.strip():
        conn.execute(buffer)
