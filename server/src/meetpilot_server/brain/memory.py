"""Segundo cérebro: memórias locais com busca híbrida (BM25 + embeddings, por RRF)."""

from __future__ import annotations

import logging
import math
import re
import struct
import time
import uuid
from dataclasses import dataclass
from typing import Any, Protocol

from ..db import Database

log = logging.getLogger("meetpilot.brain")

_STOP = {
    "a",
    "o",
    "as",
    "os",
    "de",
    "da",
    "do",
    "das",
    "dos",
    "e",
    "é",
    "em",
    "no",
    "na",
    "nos",
    "nas",
    "um",
    "uma",
    "que",
    "para",
    "pra",
    "com",
    "por",
    "se",
    "eu",
    "você",
    "voce",
    "meu",
    "minha",
    "foi",
    "como",
    "qual",
    "quais",
    "quando",
    "onde",
    "sobre",
    "isso",
    "esse",
    "essa",
    "the",
    "an",
    "of",
    "to",
    "in",
    "and",
    "is",
    "what",
    "how",
    "my",
    "did",
    "on",
    "for",
    "with",
    "about",
    "mais",
    "já",
}
RRF_K = 60


class Embedder(Protocol):
    dim: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


class FastEmbedder:
    """Embeddings multilíngues locais via fastembed (opcional: extra `embeddings`)."""

    def __init__(self, model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2") -> None:
        from fastembed import TextEmbedding

        self._model = TextEmbedding(model_name=model)
        self.dim = len(next(iter(self._model.embed(["teste"]))))

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [list(map(float, v)) for v in self._model.embed(texts)]


def try_load_embedder() -> Embedder | None:
    try:
        return FastEmbedder()
    except Exception as exc:  # noqa: BLE001 - sem fastembed, segue só com BM25
        log.info("embeddings locais indisponíveis (%s); busca só por BM25", type(exc).__name__)
        return None


def content_terms(text: str) -> list[str]:
    toks = re.findall(r"[\wÀ-ÿ][\wÀ-ÿ.\-]*", text.lower())
    return [t.strip(".-") for t in toks if t.strip(".-") and t not in _STOP and len(t) > 1]


def fts_query(text: str) -> str | None:
    terms = content_terms(text)
    if not terms:
        return None
    return " OR ".join('"' + t.replace('"', "") + '"' for t in dict.fromkeys(terms))


def _pack(v: list[float]) -> bytes:
    return struct.pack(f"{len(v)}f", *v)


def _unpack(b: bytes) -> list[float]:
    return list(struct.unpack(f"{len(b) // 4}f", b))


def _cos(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


@dataclass
class Hit:
    id: str
    title: str
    body: str
    kind: str
    meeting_id: str | None
    created_at: float
    score: float
    term_coverage: float
    cosine: float | None

    def as_dict(self) -> dict[str, Any]:
        return self.__dict__.copy()


class MemoryStore:
    def __init__(self, db: Database, embedder: Embedder | None = None) -> None:
        self.db = db
        self.embedder = embedder

    def add(self, kind: str, title: str, body: str, meeting_id: str | None = None) -> str:
        mem_id = uuid.uuid4().hex
        emb = _pack(self.embedder.embed([f"{title}\n{body}"])[0]) if self.embedder else None
        self.db.conn.execute(
            "INSERT INTO memories(id, kind, title, body, meeting_id, created_at, embedding) VALUES (?,?,?,?,?,?,?)",
            (mem_id, kind, title, body, meeting_id, time.time(), emb),
        )
        return mem_id

    def update(self, mem_id: str, title: str, body: str) -> bool:
        emb = _pack(self.embedder.embed([f"{title}\n{body}"])[0]) if self.embedder else None
        cur = self.db.conn.execute(
            "UPDATE memories SET title = ?, body = ?, embedding = ? WHERE id = ?", (title, body, emb, mem_id)
        )
        return cur.rowcount > 0

    def delete(self, mem_id: str) -> bool:
        return self.db.conn.execute("DELETE FROM memories WHERE id = ?", (mem_id,)).rowcount > 0

    def all(self, limit: int = 200) -> list[dict[str, Any]]:
        rows = self.db.conn.execute(
            "SELECT id, kind, title, body, meeting_id, created_at FROM memories ORDER BY created_at DESC LIMIT ?",
            (limit,),
        )
        return [dict(r) for r in rows]

    def _bm25(self, query: str, limit: int) -> list[tuple[str, float]]:
        q = fts_query(query)
        if not q:
            return []
        rows = self.db.conn.execute(
            "SELECT m.id, bm25(memories_fts) AS s FROM memories_fts JOIN memories m ON m.rowid = memories_fts.rowid"
            " WHERE memories_fts MATCH ? ORDER BY s LIMIT ?",
            (q, limit),
        ).fetchall()
        return [(r["id"], float(r["s"])) for r in rows]

    def _vector(self, query: str, limit: int) -> list[tuple[str, float]]:
        if not self.embedder:
            return []
        qv = self.embedder.embed([query])[0]
        rows = self.db.conn.execute("SELECT id, embedding FROM memories WHERE embedding IS NOT NULL").fetchall()
        scored = [(r["id"], _cos(qv, _unpack(r["embedding"]))) for r in rows]
        scored.sort(key=lambda x: x[1], reverse=True)
        return scored[:limit]

    def search(self, query: str, k: int = 5) -> list[Hit]:
        lexical = self._bm25(query, 30)
        vector = self._vector(query, 30)
        fused: dict[str, float] = {}
        for ranking in (lexical, vector):
            for rank, (mem_id, _) in enumerate(ranking):
                fused[mem_id] = fused.get(mem_id, 0.0) + 1.0 / (RRF_K + rank + 1)
        cos_by_id = dict(vector)
        q_terms = set(content_terms(query))
        hits: list[Hit] = []
        for mem_id, score in sorted(fused.items(), key=lambda x: x[1], reverse=True)[:k]:
            row = self.db.conn.execute("SELECT * FROM memories WHERE id = ?", (mem_id,)).fetchone()
            if row is None:
                continue
            doc_terms = set(content_terms(f"{row['title']} {row['body']}"))
            coverage = len(q_terms & doc_terms) / len(q_terms) if q_terms else 0.0
            hits.append(
                Hit(
                    row["id"],
                    row["title"],
                    row["body"],
                    row["kind"],
                    row["meeting_id"],
                    row["created_at"],
                    score,
                    coverage,
                    cos_by_id.get(mem_id),
                )
            )
        return hits

    def strong_matches(self, query: str, k: int = 3) -> list[Hit]:
        """Só o que tem correspondência forte — usado no ao vivo para não poluir a resposta."""
        out = []
        for hit in self.search(query, k=k * 2):
            lexical_ok = hit.term_coverage >= 0.6 and len(content_terms(query)) >= 2
            vector_ok = hit.cosine is not None and hit.cosine >= 0.62
            if lexical_ok or vector_ok:
                out.append(hit)
        return out[:k]
