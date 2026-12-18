import html
import ipaddress
import os
import re
from dataclasses import dataclass
from typing import Callable
from urllib.parse import urlsplit

import requests


DEFAULT_PRECEDENCE = (
    "tavily",
    "you",
    "serply",
    "firecrawl",
    "duckduckgo",
)


class SearchProviderError(RuntimeError):
    pass


@dataclass(frozen=True)
class SearchExecution:
    provider: str
    results: list[dict[str, str]]
    fallback: bool
    attempted: tuple[str, ...]


def configured_provider_precedence() -> tuple[str, ...]:
    configured = os.environ.get("NENO_SEARCH_PROVIDERS", "").strip()
    names = [item.strip().lower() for item in configured.split(",") if item.strip()]
    if not names:
        return DEFAULT_PRECEDENCE
    valid = {"tavily", "you", "serply", "firecrawl", "duckduckgo"}
    return tuple(dict.fromkeys(name for name in names if name in valid))


def _public_web_url(value: object) -> str:
    if not isinstance(value, str):
        return ""
    url = html.unescape(value.strip())
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").rstrip(".").casefold()
    except ValueError:
        return ""
    if (
        parsed.scheme.casefold() not in {"http", "https"}
        or not host
        or parsed.username is not None
        or parsed.password is not None
        or len(url) > 2048
        or host in {"localhost", "localhost.localdomain"}
        or host.endswith(".localhost")
    ):
        return ""
    try:
        address = ipaddress.ip_address(host)
        if not address.is_global:
            return ""
    except ValueError:
        pass
    return url


def normalize_results(items: list[object], max_results: int) -> list[dict[str, str]]:
    normalized: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        url = _public_web_url(item.get("url"))
        title = item.get("title")
        description = item.get("description", item.get("snippet", item.get("content", "")))
        if not url or not isinstance(title, str) or not isinstance(description, str):
            continue
        title = re.sub(r"\s+", " ", title).strip()[:300]
        description = re.sub(r"\s+", " ", description).strip()[:1600]
        if not title or url in seen:
            continue
        seen.add(url)
        normalized.append({"title": title, "url": url, "description": description})
        if len(normalized) >= max_results:
            break
    return normalized


def _request(
    method: str,
    url: str,
    *,
    timeout: float,
    get: Callable[..., requests.Response],
    **kwargs: object,
) -> requests.Response:
    if method == "GET":
        return get(url, timeout=timeout, **kwargs)
    return requests.post(url, timeout=timeout, **kwargs)


def _tavily(query: str, max_results: int, timeout: float) -> list[dict[str, str]]:
    key = os.environ.get("TAVILY_API_KEY", "").strip()
    if not key:
        raise SearchProviderError("TAVILY_API_KEY não configurada.")
    response = requests.post(
        "https://api.tavily.com/search",
        json={"api_key": key, "query": query, "max_results": max_results},
        timeout=timeout,
    )
    response.raise_for_status()
    payload = response.json()
    return normalize_results(payload.get("results", []), max_results)


def _you(query: str, max_results: int, timeout: float) -> list[dict[str, str]]:
    key = os.environ.get("YOUDOTCOM_API_KEY", "").strip()
    headers = {"X-API-Key": key} if key else {}
    if key:
        response = requests.get(
            "https://api.ydc-index.io/v1/search",
            params={"query": query, "count": max_results},
            headers=headers,
            timeout=timeout,
        )
    else:
        response = requests.get(
            "https://you.com/search",
            params={"q": query, "tbm": "isearch"},
            headers={"User-Agent": "Neno/1.0 local assistant"},
            timeout=timeout,
        )
    response.raise_for_status()
    if key:
        payload = response.json()
        raw = payload.get("hits") or payload.get("results") or []
        return normalize_results(raw, max_results)

    html_text = response.text
    items: list[dict[str, str]] = []
    for match in re.finditer(
        r'<a[^>]+href=["\'](https?://[^"\']+)["\'][^>]*>(.*?)</a>',
        html_text,
        re.IGNORECASE | re.DOTALL,
    ):
        url = html.unescape(match.group(1))
        title = re.sub(r"<[^>]+>", " ", match.group(2))
        if url and title:
            items.append({"title": title, "url": url, "description": ""})
    return normalize_results(items, max_results)


def _serply(query: str, max_results: int, timeout: float) -> list[dict[str, str]]:
    key = os.environ.get("SERPLY_API_KEY", "").strip()
    if not key:
        raise SearchProviderError("SERPLY_API_KEY não configurada.")
    response = requests.get(
        "https://api.serply.io/v1/search",
        params={"q": query, "num": max_results},
        headers={"X-API-KEY": key},
        timeout=timeout,
    )
    response.raise_for_status()
    payload = response.json()
    return normalize_results(payload.get("results", []), max_results)


def _firecrawl(query: str, max_results: int, timeout: float) -> list[dict[str, str]]:
    key = os.environ.get("FIRECRAWL_API_KEY", "").strip()
    if not key:
        raise SearchProviderError("FIRECRAWL_API_KEY não configurada.")
    base = os.environ.get("FIRECRAWL_API_URL", "https://api.firecrawl.dev").rstrip("/")
    response = requests.post(
        f"{base}/v1/search",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        json={"query": query, "limit": max_results},
        timeout=timeout,
    )
    response.raise_for_status()
    payload = response.json()
    raw = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(raw, list):
        raw = payload.get("results", []) if isinstance(payload, dict) else []
    items = [
        {
            "title": item.get("title") or item.get("url") or "",
            "url": item.get("url"),
            "description": item.get("description") or item.get("markdown") or "",
        }
        for item in raw
        if isinstance(item, dict)
    ]
    return normalize_results(items, max_results)


def _duckduckgo(query: str, max_results: int, timeout: float) -> list[dict[str, str]]:
    response = requests.get(
        "https://html.duckduckgo.com/html/",
        params={"q": query},
        headers={"User-Agent": "Neno/1.0 local assistant"},
        timeout=timeout,
    )
    response.raise_for_status()
    text = response.text
    items: list[dict[str, str]] = []
    for match in re.finditer(
        r'<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>(.*?)</a>'
        r'(?:.*?<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</a>)?',
        text,
        re.IGNORECASE | re.DOTALL,
    ):
        href = html.unescape(match.group(1))
        if "uddg=" in href:
            href_match = re.search(r"[?&]uddg=([^&]+)", href)
            if href_match:
                href = html.unescape(
                    requests.utils.unquote(href_match.group(1))
                )
        title = re.sub(r"<[^>]+>", " ", html.unescape(match.group(2)))
        description = re.sub(r"<[^>]+>", " ", html.unescape(match.group(3) or ""))
        items.append({"title": title, "url": href, "description": description})
    return normalize_results(items, max_results)


def search(
    query: str,
    max_results: int,
    *,
    provider: str | None = None,
    timeout: float = 8.0,
) -> SearchExecution:
    normalized = re.sub(r"\s+", " ", query).strip()
    if not normalized or len(normalized) > 500:
        raise SearchProviderError("A consulta de pesquisa deve ter entre 1 e 500 caracteres.")
    if isinstance(max_results, bool) or not isinstance(max_results, int) or not 1 <= max_results <= 10:
        raise SearchProviderError("A quantidade de resultados deve estar entre 1 e 10.")

    if provider:
        provider = provider.strip().lower()
        precedence = (provider,) if provider in {
            "tavily", "you", "serply", "firecrawl", "duckduckgo"
        } else ()
    else:
        precedence = configured_provider_precedence()
    if not precedence:
        raise SearchProviderError("Provedor de pesquisa inválido.")

    implementations = {
        "tavily": _tavily,
        "you": _you,
        "serply": _serply,
        "firecrawl": _firecrawl,
        "duckduckgo": _duckduckgo,
    }
    attempted: list[str] = []
    last_error = ""
    for index, name in enumerate(precedence):
        attempted.append(name)
        try:
            results = implementations[name](normalized, max_results, timeout)
            if results:
                return SearchExecution(
                    provider=name,
                    results=results,
                    fallback=index > 0,
                    attempted=tuple(attempted),
                )
            last_error = f"{name} não retornou resultados."
        except (SearchProviderError, requests.RequestException, ValueError) as error:
            last_error = str(error)
    raise SearchProviderError(
        f"Nenhum provedor de pesquisa respondeu. Último erro: {last_error or 'sem detalhes'}"
    )
