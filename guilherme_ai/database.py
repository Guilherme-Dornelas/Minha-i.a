import re
import sqlite3
from pathlib import Path

from .config import (
    DATABASE,
    KNOWLEDGE_DIR,
    MAX_CONTEXT_MEMORIES,
    MAX_CONTEXT_MESSAGES,
    MAX_MEMORIES,
)


def connect_database(path: Path | str = DATABASE) -> sqlite3.Connection:
    database_path = Path(path)
    if str(path) != ":memory:":
        database_path.parent.mkdir(parents=True, exist_ok=True)

    connection = sqlite3.connect(str(path), timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 30000")
    initialize_database(connection)
    return connection


def initialize_database(connection: sqlite3.Connection) -> None:
    KNOWLEDGE_DIR.mkdir(parents=True, exist_ok=True)
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS mensagens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS memorias (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            content TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS conhecimentos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fonte TEXT NOT NULL,
            conteudo TEXT NOT NULL,
            embedding TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS documentos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fonte TEXT NOT NULL UNIQUE,
            sha256 TEXT,
            tipo TEXT NOT NULL DEFAULT 'txt',
            total_trechos INTEGER NOT NULL DEFAULT 0,
            indexado_em DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS notas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conteudo TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER,
            preset TEXT NOT NULL DEFAULT 'chat',
            provider TEXT NOT NULL DEFAULT 'ollama',
            model TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'created',
            question_summary TEXT NOT NULL DEFAULT '',
            step_count INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            finished_at DATETIME,
            error_sanitized TEXT
        );
        CREATE TABLE IF NOT EXISTS agent_steps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            step_number INTEGER NOT NULL,
            action_type TEXT NOT NULL,
            tool_name TEXT,
            status TEXT NOT NULL,
            summary_sanitized TEXT NOT NULL DEFAULT '',
            confirmation INTEGER,
            duration_ms INTEGER,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE,
            UNIQUE(session_id, step_number)
        );
        """
    )

    session_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(agent_sessions)")
    }
    session_migrations = {
        "conversation_id": "INTEGER",
        "preset": "TEXT NOT NULL DEFAULT 'chat'",
        "provider": "TEXT NOT NULL DEFAULT 'ollama'",
        "model": "TEXT NOT NULL DEFAULT ''",
        "status": "TEXT NOT NULL DEFAULT 'created'",
        "question_summary": "TEXT NOT NULL DEFAULT ''",
        "step_count": "INTEGER NOT NULL DEFAULT 0",
        "created_at": "DATETIME DEFAULT CURRENT_TIMESTAMP",
        "updated_at": "DATETIME DEFAULT CURRENT_TIMESTAMP",
        "finished_at": "DATETIME",
        "error_sanitized": "TEXT",
    }
    for column, declaration in session_migrations.items():
        if column not in session_columns:
            connection.execute(
                f"ALTER TABLE agent_sessions ADD COLUMN {column} {declaration}"
            )

    step_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(agent_steps)")
    }
    step_migrations = {
        "session_id": "INTEGER",
        "step_number": "INTEGER NOT NULL DEFAULT 1",
        "action_type": "TEXT NOT NULL DEFAULT 'tool'",
        "tool_name": "TEXT",
        "status": "TEXT NOT NULL DEFAULT 'completed'",
        "summary_sanitized": "TEXT NOT NULL DEFAULT ''",
        "confirmation": "INTEGER",
        "duration_ms": "INTEGER",
        "created_at": "DATETIME DEFAULT CURRENT_TIMESTAMP",
    }
    for column, declaration in step_migrations.items():
        if column not in step_columns:
            connection.execute(
                f"ALTER TABLE agent_steps ADD COLUMN {column} {declaration}"
            )

    connection.executescript(
        """
        CREATE INDEX IF NOT EXISTS idx_agent_sessions_conversation
            ON agent_sessions(conversation_id);
        CREATE INDEX IF NOT EXISTS idx_agent_sessions_status
            ON agent_sessions(status);
        CREATE INDEX IF NOT EXISTS idx_agent_steps_session
            ON agent_steps(session_id, step_number);
        """
    )

    # Register legacy sources without touching their existing text or embeddings.
    legacy_sources = connection.execute(
        "SELECT DISTINCT fonte FROM conhecimentos"
    ).fetchall()
    for row in legacy_sources:
        source = str(row["fonte"]).replace("\\", "/")
        connection.execute(
            """
            INSERT OR IGNORE INTO documentos (fonte, tipo, total_trechos)
            SELECT ?, ?, COUNT(*)
            FROM conhecimentos
            WHERE REPLACE(fonte, '\\', '/') = ?
            """,
            (source, Path(source).suffix.lstrip(".").lower() or "txt", source),
        )

    documents = connection.execute("SELECT id, fonte FROM documentos").fetchall()
    normalized_sources = {
        str(row["fonte"]).replace("\\", "/")
        for row in documents
    }
    for row in documents:
        source = str(row["fonte"]).replace("\\", "/")
        if (
            source.startswith("biblioteca/")
            and source.removeprefix("biblioteca/") in normalized_sources
        ):
            connection.execute("DELETE FROM documentos WHERE id = ?", (row["id"],))
    connection.commit()


def save_message(connection: sqlite3.Connection, role: str, content: str) -> None:
    connection.execute(
        "INSERT INTO mensagens (role, content) VALUES (?, ?)",
        (role, content),
    )
    connection.commit()


def load_history(
    connection: sqlite3.Connection,
    limit: int = MAX_CONTEXT_MESSAGES,
) -> list[dict[str, str]]:
    rows = connection.execute(
        "SELECT role, content FROM mensagens ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in reversed(rows)]


def clear_history(connection: sqlite3.Connection) -> int:
    cursor = connection.execute("DELETE FROM mensagens")
    connection.commit()
    return cursor.rowcount


AGENT_SESSION_STATUSES = {
    "created",
    "running",
    "waiting_confirmation",
    "completed",
    "failed",
    "timeout",
    "cancelled",
}
AGENT_STEP_STATUSES = {
    "running",
    "completed",
    "failed",
    "timeout",
    "cancelled",
    "confirmation_required",
    "confirmation_denied",
}
AGENT_ACTION_TYPES = {
    "final",
    "tool",
    "invalid_tool",
    "invalid_arguments",
    "repeated_call",
    "confirmation_required",
    "confirmation_denied",
    "tool_error",
    "timeout",
}
_SECRET_TEXT_PATTERNS = (
    re.compile(r"(?i)(api[_ -]?key|token|password|secret|secreto|senha|chave)\s*[:=]\s*[^\s,;]+"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+"),
)


def sanitize_persisted_text(value: object, max_length: int = 2_000) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        text = value
    else:
        text = str(value)
    text = " ".join(text.replace("\r", " ").replace("\n", " ").split())
    for pattern in _SECRET_TEXT_PATTERNS:
        text = pattern.sub("[redacted]", text)
    return text[:max_length].strip()


def _valid_positive_id(value: object, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError(f"Identificador de {name} inválido.")
    return value


def create_agent_session(
    connection: sqlite3.Connection,
    *,
    conversation_id: int | None = None,
    preset: str = "chat",
    provider: str = "ollama",
    model: str = "",
    question: str = "",
) -> dict[str, object]:
    if conversation_id is not None:
        conversation_id = _valid_positive_id(conversation_id, "conversa")
    preset = sanitize_persisted_text(preset, 100)
    provider = sanitize_persisted_text(provider, 100)
    model = sanitize_persisted_text(model, 100)
    question_summary = sanitize_persisted_text(question, 500)
    cursor = connection.execute(
        """
        INSERT INTO agent_sessions
            (conversation_id, preset, provider, model, status, question_summary)
        VALUES (?, ?, ?, ?, 'created', ?)
        """,
        (conversation_id, preset or "chat", provider or "ollama", model, question_summary),
    )
    connection.commit()
    session = get_agent_session(connection, int(cursor.lastrowid))
    if session is None:
        raise RuntimeError("Não foi possível criar a sessão do agente.")
    return session


def update_agent_session_status(
    connection: sqlite3.Connection,
    session_id: int,
    status: str,
    *,
    step_count: int | None = None,
) -> dict[str, object]:
    session_id = _valid_positive_id(session_id, "sessão")
    if status not in AGENT_SESSION_STATUSES:
        raise ValueError("Status da sessão inválido.")
    if step_count is not None:
        if isinstance(step_count, bool) or not isinstance(step_count, int) or step_count < 0:
            raise ValueError("Quantidade de etapas inválida.")
        connection.execute(
            """
            UPDATE agent_sessions
            SET status = ?, step_count = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (status, step_count, session_id),
        )
    else:
        connection.execute(
            """
            UPDATE agent_sessions
            SET status = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (status, session_id),
        )
    connection.commit()
    session = get_agent_session(connection, session_id)
    if session is None:
        raise ValueError("Sessão do agente não encontrada.")
    return session


def register_agent_step(
    connection: sqlite3.Connection,
    session_id: int,
    *,
    step_number: int,
    action_type: str,
    tool_name: str | None = None,
    status: str = "completed",
    summary: object = "",
    confirmation: bool | None = None,
    duration_ms: int | None = None,
) -> dict[str, object]:
    session_id = _valid_positive_id(session_id, "sessão")
    if (
        isinstance(step_number, bool)
        or not isinstance(step_number, int)
        or step_number < 1
    ):
        raise ValueError("Número da etapa inválido.")
    if action_type not in AGENT_ACTION_TYPES:
        raise ValueError("Tipo de ação da etapa inválido.")
    if status not in AGENT_STEP_STATUSES:
        raise ValueError("Status da etapa inválido.")
    if confirmation is not None and not isinstance(confirmation, bool):
        raise ValueError("Valor de confirmação inválido.")
    if duration_ms is not None:
        if isinstance(duration_ms, bool) or not isinstance(duration_ms, int) or duration_ms < 0:
            raise ValueError("Duração da etapa inválida.")
    if get_agent_session(connection, session_id) is None:
        raise ValueError("Sessão do agente não encontrada.")

    connection.execute(
        """
        INSERT INTO agent_steps
            (session_id, step_number, action_type, tool_name, status,
             summary_sanitized, confirmation, duration_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, step_number) DO UPDATE SET
            action_type = excluded.action_type,
            tool_name = excluded.tool_name,
            status = excluded.status,
            summary_sanitized = excluded.summary_sanitized,
            confirmation = excluded.confirmation,
            duration_ms = excluded.duration_ms
        """,
        (
            session_id,
            step_number,
            action_type,
            sanitize_persisted_text(tool_name, 100) if tool_name else None,
            status,
            sanitize_persisted_text(summary, 2_000),
            None if confirmation is None else int(confirmation),
            duration_ms,
        ),
    )
    connection.execute(
        """
        UPDATE agent_sessions
        SET step_count = MAX(step_count, ?),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (step_number, session_id),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_steps WHERE session_id = ? AND step_number = ?",
        (session_id, step_number),
    ).fetchone()
    return dict(row) if row else {}


def finalize_agent_session(
    connection: sqlite3.Connection,
    session_id: int,
    status: str,
    *,
    step_count: int | None = None,
    error: object = None,
) -> dict[str, object]:
    session_id = _valid_positive_id(session_id, "sessão")
    if status not in AGENT_SESSION_STATUSES:
        raise ValueError("Status da sessão inválido.")
    if step_count is not None:
        if isinstance(step_count, bool) or not isinstance(step_count, int) or step_count < 0:
            raise ValueError("Quantidade de etapas inválida.")
    connection.execute(
        """
        UPDATE agent_sessions
        SET status = ?, step_count = COALESCE(?, step_count),
            finished_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP,
            error_sanitized = ?
        WHERE id = ?
        """,
        (
            status,
            step_count,
            sanitize_persisted_text(error, 2_000) if error is not None else None,
            session_id,
        ),
    )
    connection.commit()
    session = get_agent_session(connection, session_id)
    if session is None:
        raise ValueError("Sessão do agente não encontrada.")
    return session


def get_agent_session(connection: sqlite3.Connection, session_id: int) -> dict[str, object] | None:
    if isinstance(session_id, bool) or not isinstance(session_id, int) or session_id < 1:
        raise ValueError("Identificador de sessão inválido.")
    row = connection.execute(
        "SELECT * FROM agent_sessions WHERE id = ?", (session_id,)
    ).fetchone()
    return dict(row) if row else None


def list_agent_sessions(connection: sqlite3.Connection, limit: int = 100) -> list[dict[str, object]]:
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 500:
        raise ValueError("Limite de sessões inválido.")
    rows = connection.execute(
        """
        SELECT * FROM agent_sessions
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """,
        (limit,),
    ).fetchall()
    return [dict(row) for row in rows]


def list_agent_steps(connection: sqlite3.Connection, session_id: int) -> list[dict[str, object]]:
    session_id = _valid_positive_id(session_id, "sessão")
    rows = connection.execute(
        """
        SELECT * FROM agent_steps
        WHERE session_id = ?
        ORDER BY step_number ASC, id ASC
        """,
        (session_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def list_memories(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        "SELECT id, content, created_at FROM memorias ORDER BY id"
    ).fetchall()


def add_memory(connection: sqlite3.Connection, content: str) -> int:
    value = content.strip()
    if not value:
        raise ValueError("A memória não pode estar vazia.")
    if len(value) > 500:
        raise ValueError("A memória deve ter no máximo 500 caracteres.")

    count = connection.execute("SELECT COUNT(*) FROM memorias").fetchone()[0]
    if count >= MAX_MEMORIES:
        raise ValueError(f"O limite de {MAX_MEMORIES} memórias foi atingido.")

    cursor = connection.execute("INSERT INTO memorias (content) VALUES (?)", (value,))
    connection.commit()
    return int(cursor.lastrowid)


def delete_memory(connection: sqlite3.Connection, memory_id: int) -> bool:
    cursor = connection.execute("DELETE FROM memorias WHERE id = ?", (memory_id,))
    connection.commit()
    return cursor.rowcount > 0


def delete_all_memories(connection: sqlite3.Connection) -> int:
    cursor = connection.execute("DELETE FROM memorias")
    connection.commit()
    return cursor.rowcount


def relevant_memories(
    connection: sqlite3.Connection,
    query: str,
    limit: int = MAX_CONTEXT_MEMORIES,
) -> list[str]:
    rows = connection.execute(
        "SELECT content FROM memorias ORDER BY id DESC LIMIT ?",
        (MAX_MEMORIES,),
    ).fetchall()
    memories = [row["content"] for row in rows]
    terms = {
        term for term in re.findall(r"\w+", query.casefold())
        if len(term) > 2
    }
    ranked = []
    for position, memory in enumerate(memories):
        memory_terms = set(re.findall(r"\w+", memory.casefold()))
        overlap = len(terms & memory_terms)
        if overlap:
            ranked.append((overlap, position, memory))
    if ranked:
        ranked.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return [memory for _, _, memory in ranked[:limit]]
    return memories[:limit]


def save_note(connection: sqlite3.Connection, content: str) -> int:
    value = content.strip()
    if not value:
        raise ValueError("A nota não pode estar vazia.")
    cursor = connection.execute("INSERT INTO notas (conteudo) VALUES (?)", (value,))
    connection.commit()
    return int(cursor.lastrowid)


def list_notes(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        "SELECT id, conteudo, created_at FROM notas ORDER BY id DESC"
    ).fetchall()


def delete_note(connection: sqlite3.Connection, note_id: int) -> bool:
    cursor = connection.execute("DELETE FROM notas WHERE id = ?", (note_id,))
    connection.commit()
    return cursor.rowcount > 0
