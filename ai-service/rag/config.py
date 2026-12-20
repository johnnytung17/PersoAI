"""Retrieval config read from YAML: config/prod.yaml for the app, experiments/configs/*.yaml for A/B."""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]  # root directory of PersoAI/
PROD_CONFIG = ROOT / "config" / "prod.yaml"


@dataclass
class RetrievalCfg:
    mode: str = "hybrid"  # dense | bm25 | hybrid
    top_n: int = 20  # number of candidates before re-rank
    rrf_k: int = 60  # Reciprocal Rank Fusion constant when mode = hybrid


@dataclass
class DenseCfg:
    model: str = "BAAI/bge-m3"
    device: str = "auto"  # auto | cuda | cpu
    fp16: bool = True
    max_length: int = 512
    batch_size: int = 8
    cache_dir: str = "data/models"


@dataclass
class RerankCfg:
    enabled: bool = True
    method: str = "heuristic"  # heuristic | bge (BGE-reranker-v2-m3)
    model: str = "BAAI/bge-reranker-v2-m3"  # only used when method = bge
    device: str = "auto"
    fp16: bool = True
    max_length: int = 512
    batch_size: int = 20  # one Top-20 re-rank per batch (K8: p95 838 ms, VRAM 1.3 GB)


@dataclass
class AnswerCfg:
    top_k: int = 5  # number of chunks passed into the answer context
    min_coverage: float = 0.5  # evidence threshold for the heuristic re-ranker (keyword overlap); below it, refuse to answer (RAG-04)
    min_rerank_score: float = 0.0  # BGE-reranker probability threshold 0-1 (method = bge); replaces min_coverage because keyword overlap is meaningless for Vietnamese questions over English documents
    max_sources: int = 2


@dataclass
class RagConfig:
    name: str
    corpus: str
    retrieval: RetrievalCfg = field(default_factory=RetrievalCfg)
    dense: DenseCfg = field(default_factory=DenseCfg)
    rerank: RerankCfg = field(default_factory=RerankCfg)
    answer: AnswerCfg = field(default_factory=AnswerCfg)

    def path(self, rel: str) -> Path:
        p = Path(rel)
        return p if p.is_absolute() else ROOT / p

    def behaviour(self) -> dict:
        """The result-determining part (without the name), to compare prod with an A/B variant."""
        d = asdict(self)
        d.pop("name")
        return d

    def fingerprint(self) -> str:
        return hashlib.sha256(json.dumps(self.behaviour(), sort_keys=True).encode()).hexdigest()[:12]


def load_config(path: Path = PROD_CONFIG) -> RagConfig:
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    return RagConfig(
        name=raw["name"],
        corpus=raw["corpus"],
        retrieval=RetrievalCfg(**raw.get("retrieval", {})),
        dense=DenseCfg(**raw.get("dense", {})),
        rerank=RerankCfg(**raw.get("rerank", {})),
        answer=AnswerCfg(**raw.get("answer", {})),
    )
