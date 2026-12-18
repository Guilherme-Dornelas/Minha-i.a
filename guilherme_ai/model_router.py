"""Lightweight, local-first model discovery and task-aware routing for Ollama.

No model is downloaded automatically. Routing only considers models already installed.
"""
from __future__ import annotations

import os
import re
import time
from dataclasses import dataclass
from typing import Any, Callable

import requests

from .config import MODEL, MODEL_KEEP_ALIVE, OLLAMA_BASE_URL

OLLAMA_TAGS_URL = f"{OLLAMA_BASE_URL}/api/tags"
OLLAMA_SHOW_URL = f"{OLLAMA_BASE_URL}/api/show"

TASKS = {"chat", "reasoning", "coding", "research", "classification", "embeddings"}
PREFERRED_ENV = {
    "chat": "NENO_MODEL_CHAT",
    "reasoning": "NENO_MODEL_REASONING",
    "coding": "NENO_MODEL_CODING",
    "research": "NENO_MODEL_RESEARCH",
    "classification": "NENO_MODEL_FAST",
    "embeddings": "GUILHERME_AI_EMBED_MODEL",
}


@dataclass(frozen=True)
class ModelCandidate:
    name: str
    size_bytes: int = 0
    parameter_size: str = ""
    quantization: str = ""


@dataclass(frozen=True)
class ModelRoute:
    task: str
    model: str
    reason: str
    alternatives: tuple[str, ...] = ()


def _parameter_billions(value: str) -> float:
    match = re.search(r"([0-9]+(?:\.[0-9]+)?)\s*B", value.upper())
    return float(match.group(1)) if match else 0.0


def _memory_budget_bytes() -> int:
    # Conservative default for a 16 GB laptop: reserve memory for Windows,
    # browser, API and embeddings. User can explicitly tune this ceiling.
    try:
        gb = float(os.environ.get("NENO_MODEL_MAX_GB", "7"))
    except ValueError:
        gb = 7.0
    return int(max(1.0, min(gb, 64.0)) * 1024**3)


def discover_models(*, get: Callable[..., Any] = requests.get) -> list[ModelCandidate]:
    response = get(OLLAMA_TAGS_URL, timeout=3)
    response.raise_for_status()
    payload = response.json()
    rows = payload.get("models", []) if isinstance(payload, dict) else []
    result: list[ModelCandidate] = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("name"), str):
            continue
        details = row.get("details") if isinstance(row.get("details"), dict) else {}
        result.append(ModelCandidate(
            name=row["name"],
            size_bytes=int(row.get("size", 0) or 0),
            parameter_size=str(details.get("parameter_size", "")),
            quantization=str(details.get("quantization_level", "")),
        ))
    return sorted(result, key=lambda item: (item.size_bytes, item.name))


def route_model(
    task: str,
    *,
    models: list[ModelCandidate] | None = None,
    preferred: str | None = None,
    fallback: str = MODEL,
    memory_budget_bytes: int | None = None,
) -> ModelRoute:
    normalized = task.strip().lower()
    if normalized not in TASKS:
        normalized = "chat"
    installed = models if models is not None else discover_models()
    budget = memory_budget_bytes if memory_budget_bytes is not None else _memory_budget_bytes()
    eligible = [item for item in installed if not item.size_bytes or item.size_bytes <= budget]
    if not eligible:
        eligible = list(installed)
    names = {item.name for item in installed}
    env_preference = preferred or os.environ.get(PREFERRED_ENV[normalized], "")
    if normalized == "embeddings":
        env_preference = preferred or os.environ.get(PREFERRED_ENV[normalized], "")
    if env_preference and env_preference in names:
        chosen = next(item for item in installed if item.name == env_preference)
        reason = "Modelo preferido configurado e já instalado."
    elif normalized in {"reasoning", "coding", "research"} and eligible:
        # Prefer the largest model that fits the configured budget.
        chosen = eligible[-1]
        reason = "Modelo de maior capacidade entre os instalados dentro do limite configurado."
    elif eligible:
        # Fast tasks favor the smallest installed model to reduce latency.
        chosen = eligible[0]
        reason = "Modelo mais leve disponível para reduzir latência e consumo."
    else:
        chosen = ModelCandidate(fallback)
        reason = "Nenhum modelo foi descoberto; usando o modelo padrão configurado."
    alternatives = tuple(item.name for item in reversed(eligible) if item.name != chosen.name)
    return ModelRoute(normalized, chosen.name, reason, alternatives)


def model_inventory(*, get: Callable[..., Any] = requests.get) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        models = discover_models(get=get)
        return {
            "connected": True,
            "models": [item.__dict__ for item in models],
            "memoryBudgetBytes": _memory_budget_bytes(),
            "discoveryMs": round((time.perf_counter() - started) * 1000, 2),
            "automaticDownloads": False,
        }
    except (requests.RequestException, ValueError, TypeError) as error:
        return {
            "connected": False, "models": [], "error": str(error),
            "memoryBudgetBytes": _memory_budget_bytes(),
            "automaticDownloads": False,
        }


def route_for_agent(task: str = "chat") -> ModelRoute:
    return route_model(task, fallback=MODEL)
