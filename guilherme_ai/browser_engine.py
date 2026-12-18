"""Safe browser engine: SSRF-checked fetch, bounded PDF extraction and local cache."""
from __future__ import annotations

import hashlib
import io
import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Callable
from urllib.parse import urlsplit

import requests
from pypdf import PdfReader

from .config import DATABASE, WEB_FETCH_MAX_CHARS, WEB_FETCH_TIMEOUT_SECONDS


CACHE_TTL_SECONDS = 6 * 60 * 60
CACHE_MAX_ROWS = 500
PDF_MAX_PAGES = 40


@contextmanager
def _cache_db():
    connection = _cache_connection()
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def _cache_connection() -> sqlite3.Connection:
    path = Path(DATABASE)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(path), timeout=10)
    connection.execute("PRAGMA busy_timeout = 10000")
    connection.execute("""
        CREATE TABLE IF NOT EXISTS browser_cache (
            cache_key TEXT PRIMARY KEY, url TEXT NOT NULL, payload_json TEXT NOT NULL,
            created_at REAL NOT NULL, expires_at REAL NOT NULL
        )
    """)
    return connection


def cache_stats() -> dict[str, int]:
    with _cache_db() as connection:
        connection.execute("DELETE FROM browser_cache WHERE expires_at <= ?", (time.time(),))
        count, = connection.execute("SELECT COUNT(*) FROM browser_cache").fetchone()
        return {"entries": int(count), "maxEntries": CACHE_MAX_ROWS}


def clear_cache() -> dict[str, int]:
    with _cache_connection() as connection:
        cursor = connection.execute("DELETE FROM browser_cache")
        return {"cleared": cursor.rowcount}


def fetch_page(
    url: str,
    *,
    request_page: Callable[[str, float], tuple[int, dict[str, str], bytes]] | None = None,
    use_cache: bool = True,
) -> dict[str, str]:
    # Import lazily to share the canonical DNS/IP/redirect protection without a cycle.
    from .tools import (
        ToolError, WebFetchError, _PageTextParser, _decode_page,
        _request_public_page, _resolve_public_ips, _validate_fetch_url,
    )

    if not isinstance(url, str) or not url.strip() or len(url) > 2048:
        raise ToolError("Informe uma URL HTTP(S) válida.")
    canonical = url.strip()
    key = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    cache_enabled = use_cache and request_page is None
    if cache_enabled:
        with _cache_connection() as connection:
            row = connection.execute(
                "SELECT payload_json FROM browser_cache WHERE cache_key=? AND expires_at>?",
                (key, time.time()),
            ).fetchone()
            if row:
                try:
                    return json.loads(row[0])
                except (TypeError, ValueError):
                    connection.execute("DELETE FROM browser_cache WHERE cache_key=?", (key,))

    fetch = request_page or _request_public_page
    current = canonical
    started = time.monotonic()
    last_error: Exception | None = None
    for redirect in range(4):
        scheme, host, port, _ = _validate_fetch_url(current)
        _resolve_public_ips(host, port)
        remaining = WEB_FETCH_TIMEOUT_SECONDS - (time.monotonic() - started)
        if remaining <= 0:
            raise WebFetchError("A leitura da página excedeu o tempo limite.")
        try:
            status, headers, body = fetch(current, remaining)
        except Exception as error:
            last_error = error
            break
        if status in {301, 302, 303, 307, 308}:
            location = headers.get("location")
            if not location or redirect == 3:
                raise WebFetchError("A página excedeu o limite de redirecionamentos.")
            from urllib.parse import urljoin
            current = urljoin(current, location)
            continue
        if status < 200 or status >= 300:
            last_error = WebFetchError(f"A página respondeu com HTTP {status}.")
            break
        if len(body) > 1_000_000:
            raise WebFetchError("A página excede o limite de tamanho permitido.")
        content_type = headers.get("content-type", "").casefold()
        title = urlsplit(current).hostname or current
        published = ""
        if "application/pdf" in content_type or body.startswith(b"%PDF-"):
            try:
                reader = PdfReader(io.BytesIO(body), strict=False)
                pages = reader.pages[:PDF_MAX_PAGES]
                content = "\n\n".join((page.extract_text() or "") for page in pages)
                if not content.strip():
                    raise WebFetchError("O PDF não contém texto extraível; pode ser digitalizado.")
                metadata = reader.metadata
                title = str(getattr(metadata, "title", None) or title)
                content = content[:WEB_FETCH_MAX_CHARS]
            except WebFetchError:
                raise
            except Exception as error:
                raise WebFetchError("Não foi possível interpretar o PDF.") from error
        elif any(content_type.startswith(x) for x in ("text/html", "application/xhtml+xml", "text/plain")):
            decoded = _decode_page(body, content_type)
            parser = _PageTextParser()
            if content_type.startswith("text/plain"):
                parser.text_parts = [decoded]
            else:
                parser.feed(decoded)
            content = " ".join(parser.text_parts).strip()
            title = " ".join(parser.title_parts).strip() or title
            published = parser.published_at
            if not content:
                raise WebFetchError("A página não contém texto legível.")
            content = content[:WEB_FETCH_MAX_CHARS]
        else:
            raise WebFetchError("Formato não suportado. O navegador aceita HTML, texto e PDF.")
        result = {"title": title[:300], "url": current, "publishedAt": published, "content": content}
        if cache_enabled:
            with _cache_connection() as connection:
                connection.execute(
                    "INSERT OR REPLACE INTO browser_cache VALUES (?, ?, ?, ?, ?)",
                    (key, current, json.dumps(result, ensure_ascii=False), time.time(),
                     time.time() + CACHE_TTL_SECONDS),
                )
                connection.execute(
                    "DELETE FROM browser_cache WHERE cache_key IN (SELECT cache_key FROM browser_cache ORDER BY created_at DESC LIMIT -1 OFFSET ?)",
                    (CACHE_MAX_ROWS,),
                )
        return result

    # Firecrawl is an optional rendering fallback. Validate the URL locally first;
    # never send loopback, private, reserved or non-standard-port destinations.
    api_key = os.environ.get("FIRECRAWL_API_KEY", "").strip()
    if api_key:
        scheme, host, port, _ = _validate_fetch_url(canonical)
        _resolve_public_ips(host, port)
        endpoint = "https://api.firecrawl.dev/v1/scrape"
        try:
            response = requests.post(
                endpoint, headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={"url": canonical, "formats": ["markdown"]},
                timeout=min(20, WEB_FETCH_TIMEOUT_SECONDS + 12),
            )
            response.raise_for_status()
            payload = response.json()
            data = payload.get("data", payload)
            markdown = data.get("markdown", "") if isinstance(data, dict) else ""
            if isinstance(markdown, str) and markdown.strip():
                result = {"title": str(data.get("metadata", {}).get("title") or host)[:300],
                          "url": canonical, "publishedAt": "", "content": markdown[:WEB_FETCH_MAX_CHARS]}
                if cache_enabled:
                    with _cache_connection() as connection:
                        connection.execute("INSERT OR REPLACE INTO browser_cache VALUES (?, ?, ?, ?, ?)",
                            (key, canonical, json.dumps(result, ensure_ascii=False), time.time(),
                             time.time() + CACHE_TTL_SECONDS))
                return result
        except (requests.RequestException, ValueError, TypeError):
            pass
    if last_error:
        raise WebFetchError(str(last_error)) from last_error
    raise WebFetchError("Não foi possível extrair o conteúdo da página.")
