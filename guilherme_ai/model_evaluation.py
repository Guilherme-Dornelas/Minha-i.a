"""Opt-in Ollama benchmark. Runs only when explicitly requested by the user."""
from __future__ import annotations

import time
from typing import Any, Callable

import requests

from .config import CHAT_URL, MAX_MODEL_CONTEXT_TOKENS, MODEL_KEEP_ALIVE


BENCHMARK_CASES = (
    ("instruction_following", "Responda em português com exatamente três itens numerados sobre organização de estudos."),
    ("reasoning", "Se todos os livros da caixa são azuis e dois objetos são livros, o que podemos concluir? Explique sem extrapolar."),
    ("coding", "Escreva uma função Python curta que verifica se um número é par. Retorne apenas o código."),
)


def benchmark_model(
    model: str,
    *,
    post: Callable[..., Any] = requests.post,
    timeout_seconds: int = 90,
) -> dict[str, Any]:
    if not isinstance(model, str) or not model.strip() or len(model) > 200:
        raise ValueError("Nome de modelo inválido.")
    results = []
    for category, prompt in BENCHMARK_CASES:
        started = time.perf_counter()
        try:
            response = post(
                CHAT_URL,
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": prompt}],
                    "stream": False,
                    "keep_alive": MODEL_KEEP_ALIVE,
                    "options": {"temperature": 0, "num_ctx": min(MAX_MODEL_CONTEXT_TOKENS, 2048)},
                },
                timeout=timeout_seconds,
            )
            response.raise_for_status()
            payload = response.json()
            answer = payload.get("message", {}).get("content", "")
            if not isinstance(answer, str) or not answer.strip():
                raise ValueError("Resposta vazia do modelo.")
            elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
            results.append({
                "category": category, "status": "completed",
                "latencyMs": elapsed_ms, "characters": len(answer),
                "tokensPerSecond": payload.get("eval_count", 0) / max(
                    0.001, payload.get("eval_duration", 0) / 1_000_000_000
                ) if payload.get("eval_duration") else None,
            })
        except (requests.RequestException, ValueError, TypeError, KeyError) as error:
            results.append({
                "category": category, "status": "failed",
                "latencyMs": round((time.perf_counter() - started) * 1000, 2),
                "error": str(error)[:300],
            })
    completed = [item for item in results if item["status"] == "completed"]
    return {
        "model": model,
        "cases": results,
        "completed": len(completed),
        "total": len(results),
        "averageLatencyMs": round(sum(item["latencyMs"] for item in completed) / len(completed), 2) if completed else None,
        "note": "Benchmark técnico curto; não mede verdade factual nem substitui avaliação humana.",
    }
