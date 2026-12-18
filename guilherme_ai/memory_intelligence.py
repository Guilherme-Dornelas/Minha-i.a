"""Conservative memory scoring, deduplication and explicit preference extraction."""
from __future__ import annotations

import re
from typing import Any

from .database import add_memory_item, list_memory_items


EXPLICIT_PATTERNS = (
    (re.compile(r"(?i)\b(?:meu nome é|pode me chamar de)\s+([^.!?\n]{2,80})"), "identity", 0.98),
    (re.compile(r"(?i)\b(?:prefiro|minha preferência é)\s+([^.!?\n]{2,180})"), "preference", 0.92),
    (re.compile(r"(?i)\b(?:estou desenvolvendo|meu projeto é)\s+([^.!?\n]{2,180})"), "project", 0.9),
)


def extract_explicit_memories(text: str) -> list[dict[str, Any]]:
    if not isinstance(text,str) or len(text)>8000:
        raise ValueError("Texto para extração inválido.")
    found=[]
    for pattern,category,confidence in EXPLICIT_PATTERNS:
        for match in pattern.finditer(text):
            value=" ".join(match.group(1).split()).strip(" ,;:")
            if value:
                found.append({"category":category,"content":value,"confidence":confidence,"requiresConfirmation":True})
    return found[:10]


def remember_confirmed(connection, content: str, category: str = "user", source: str = "explicit_user") -> dict[str, Any]:
    return add_memory_item(connection,content,category=category,source=source,confidence=0.95)


def retrieve_ranked(connection, query: str, limit: int = 8) -> list[dict[str, Any]]:
    if not isinstance(query,str) or not query.strip() or len(query)>1000:
        raise ValueError("Consulta de memória inválida.")
    if not 1<=limit<=30:
        raise ValueError("Limite de memórias inválido.")
    terms={term.casefold() for term in re.findall(r"[\wÀ-ÿ]{3,}",query)}
    scored=[]
    for item in list_memory_items(connection):
        content=str(item.get("content_sanitized",""))
        words={term.casefold() for term in re.findall(r"[\wÀ-ÿ]{3,}",content)}
        overlap=len(terms & words)
        if not overlap:
            continue
        confidence=max(0.0,min(1.0,float(item.get("confidence",0.5))))
        recency=0.15 if item.get("updated_at") else 0.0
        score=overlap/max(1,len(terms)) + confidence*0.2 + recency
        scored.append((score,item))
    scored.sort(key=lambda pair:pair[0],reverse=True)
    return [{"id":item["id"],"category":item["category"],"content":item["content_sanitized"],"confidence":item["confidence"],"score":round(score,4)} for score,item in scored[:limit]]
