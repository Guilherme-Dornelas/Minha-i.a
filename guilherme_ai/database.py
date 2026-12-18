import re
import sqlite3
import os
import json
from pathlib import Path

from .config import (
    DATABASE,
    KNOWLEDGE_DIR,
    MAX_CONTEXT_MEMORIES,
    MAX_CONTEXT_HISTORY_CHARS,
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
        CREATE TABLE IF NOT EXISTS agent_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            prompt TEXT NOT NULL,
            preset TEXT NOT NULL DEFAULT 'chat',
            status TEXT NOT NULL DEFAULT 'paused',
            max_runs INTEGER NOT NULL DEFAULT 1,
            run_count INTEGER NOT NULL DEFAULT 0,
            timeout_seconds INTEGER NOT NULL DEFAULT 900,
            policy_json TEXT NOT NULL DEFAULT '{}',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_task_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER NOT NULL,
            session_id INTEGER,
            status TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 1,
            error_sanitized TEXT,
            started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            finished_at DATETIME,
            FOREIGN KEY(task_id) REFERENCES agent_tasks(id) ON DELETE CASCADE,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS agent_schedules (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER NOT NULL,
            timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
            interval_seconds INTEGER,
            cron_expression TEXT,
            next_run_at DATETIME,
            last_run_at DATETIME,
            status TEXT NOT NULL DEFAULT 'paused',
            attempts INTEGER NOT NULL DEFAULT 0,
            backoff_seconds INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(task_id) REFERENCES agent_tasks(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS agent_agents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            role TEXT NOT NULL,
            preset TEXT NOT NULL DEFAULT 'chat',
            status TEXT NOT NULL DEFAULT 'paused',
            config_json TEXT NOT NULL DEFAULT '{}',
            heartbeat_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            parent_session_id INTEGER,
            target_session_id INTEGER,
            sender_agent_id INTEGER,
            receiver_agent_id INTEGER,
            message_type TEXT NOT NULL DEFAULT 'message',
            content_sanitized TEXT NOT NULL DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(parent_session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE,
            FOREIGN KEY(target_session_id) REFERENCES agent_sessions(id) ON DELETE CASCADE,
            FOREIGN KEY(sender_agent_id) REFERENCES agent_agents(id) ON DELETE SET NULL,
            FOREIGN KEY(receiver_agent_id) REFERENCES agent_agents(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS agent_permissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            principal TEXT NOT NULL,
            permission TEXT NOT NULL,
            scope TEXT NOT NULL DEFAULT '*',
            granted INTEGER NOT NULL DEFAULT 0,
            expires_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(principal, permission, scope)
        );
        CREATE TABLE IF NOT EXISTS agent_audit_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            event_type TEXT NOT NULL,
            status TEXT NOT NULL,
            details_sanitized TEXT NOT NULL DEFAULT '',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS installed_skills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            version TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            origin TEXT NOT NULL DEFAULT 'local',
            checksum TEXT,
            status TEXT NOT NULL DEFAULT 'disabled',
            manifest_json TEXT NOT NULL DEFAULT '{}',
            install_path TEXT,
            installed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS skill_permissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            skill_id INTEGER NOT NULL,
            permission TEXT NOT NULL,
            granted INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(skill_id) REFERENCES installed_skills(id) ON DELETE CASCADE,
            UNIQUE(skill_id, permission)
        );
        CREATE TABLE IF NOT EXISTS memory_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL DEFAULT 'user',
            content_sanitized TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'user',
            confidence REAL NOT NULL DEFAULT 1.0,
            uses INTEGER NOT NULL DEFAULT 0,
            expires_at DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_used_at DATETIME
        );
        CREATE TABLE IF NOT EXISTS memory_usage (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            memory_id INTEGER NOT NULL,
            session_id INTEGER,
            used_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(memory_id) REFERENCES memory_items(id) ON DELETE CASCADE,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS filesystem_operations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            operation TEXT NOT NULL,
            path_sanitized TEXT NOT NULL,
            status TEXT NOT NULL,
            preview_sanitized TEXT,
            confirmed INTEGER NOT NULL DEFAULT 0,
            dry_run INTEGER NOT NULL DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS process_operations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            command TEXT NOT NULL,
            status TEXT NOT NULL,
            exit_code INTEGER,
            stdout_sanitized TEXT,
            stderr_sanitized TEXT,
            confirmed INTEGER NOT NULL DEFAULT 0,
            dry_run INTEGER NOT NULL DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL
        );
        CREATE TABLE IF NOT EXISTS gmail_operations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER,
            operation TEXT NOT NULL,
            recipient_digest TEXT,
            status TEXT NOT NULL,
            preview_sanitized TEXT,
            confirmed INTEGER NOT NULL DEFAULT 0,
            idempotency_key TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(session_id) REFERENCES agent_sessions(id) ON DELETE SET NULL,
            UNIQUE(idempotency_key)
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
        CREATE INDEX IF NOT EXISTS idx_agent_tasks_status
            ON agent_tasks(status);
        CREATE INDEX IF NOT EXISTS idx_agent_schedules_next_run
            ON agent_schedules(status, next_run_at);
        CREATE INDEX IF NOT EXISTS idx_agent_audit_session
            ON agent_audit_events(session_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_memory_items_category
            ON memory_items(category, updated_at);
        CREATE INDEX IF NOT EXISTS idx_filesystem_operations_session
            ON filesystem_operations(session_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_process_operations_session
            ON process_operations(session_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_gmail_operations_session
            ON gmail_operations(session_id, created_at);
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
    history = [{"role": row["role"], "content": row["content"]} for row in reversed(rows)]
    return limit_history_messages(history)


def limit_history_messages(
    messages: list[dict[str, str]],
    max_chars: int = MAX_CONTEXT_HISTORY_CHARS,
) -> list[dict[str, str]]:
    if max_chars <= 0:
        return []
    turns: list[list[dict[str, str]]] = []
    for message in messages:
        if message["role"] == "user":
            turns.append([message])
        elif turns:
            turns[-1].append(message)

    if not turns:
        return []

    latest_turn = turns.pop()
    latest_size = sum(len(message["content"]) for message in latest_turn)
    if latest_size > max_chars:
        user_message = next((item for item in latest_turn if item["role"] == "user"), None)
        assistant_message = next(
            (item for item in reversed(latest_turn) if item["role"] == "assistant"),
            None,
        )
        if user_message is None or assistant_message is None:
            latest_turn = latest_turn[-1:]
            message_budget = max_chars
        else:
            latest_turn = [user_message, assistant_message]

        def shortened(message: dict[str, str], budget: int) -> dict[str, str]:
            content = message["content"]
            if len(content) <= budget:
                return {"role": message["role"], "content": content}
            if budget <= 0:
                return {"role": message["role"], "content": ""}
            return {"role": message["role"], "content": content[:budget - 1] + "…"}

        if len(latest_turn) == 2 and latest_turn[0]["role"] == "user":
            user_budget = min(len(latest_turn[0]["content"]), max(1, max_chars - 1))
            assistant_budget = max_chars - user_budget
            latest_turn = [shortened(latest_turn[0], user_budget), shortened(latest_turn[1], assistant_budget)]
        else:
            latest_turn = [shortened(latest_turn[-1], message_budget)]

    selected = list(latest_turn)
    remaining = max_chars - sum(len(message["content"]) for message in selected)
    for turn in reversed(turns):
        turn_size = sum(len(message["content"]) for message in turn)
        if turn_size > remaining:
            break
        selected = turn + selected
        remaining -= turn_size
    return selected


def clear_history(connection: sqlite3.Connection) -> int:
    cursor = connection.execute("DELETE FROM mensagens")
    connection.commit()
    return cursor.rowcount


AGENT_SESSION_STATUSES = {
    "created",
    "running",
    "paused",
    "waiting_confirmation",
    "blocked",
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
        conversation = connection.execute(
            "SELECT id FROM conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if conversation is None:
            raise ValueError("Conversa não encontrada.")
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


def record_agent_audit(
    connection: sqlite3.Connection,
    *,
    session_id: int | None,
    event_type: str,
    status: str,
    details: object = "",
) -> dict[str, object]:
    if session_id is not None:
        session_id = _valid_positive_id(session_id, "sessão")
        if get_agent_session(connection, session_id) is None:
            raise ValueError("Sessão do agente não encontrada.")
    event_type = sanitize_persisted_text(event_type, 100)
    status = sanitize_persisted_text(status, 100)
    cursor = connection.execute(
        """
        INSERT INTO agent_audit_events
            (session_id, event_type, status, details_sanitized)
        VALUES (?, ?, ?, ?)
        """,
        (
            session_id,
            event_type,
            status,
            sanitize_persisted_text(details, 2_000),
        ),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_audit_events WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def list_agent_audit(
    connection: sqlite3.Connection,
    session_id: int,
) -> list[dict[str, object]]:
    session_id = _valid_positive_id(session_id, "sessão")
    rows = connection.execute(
        """
        SELECT * FROM agent_audit_events
        WHERE session_id = ?
        ORDER BY created_at DESC, id DESC
        """,
        (session_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def add_memory_item(
    connection: sqlite3.Connection,
    content: object,
    *,
    category: str = "user",
    source: str = "user",
    confidence: float = 1.0,
    expires_at: str | None = None,
) -> dict[str, object]:
    sanitized = sanitize_persisted_text(content, 2_000)
    if not sanitized:
        raise ValueError("Conteúdo da memória é obrigatório.")
    category = sanitize_persisted_text(category, 100) or "user"
    source = sanitize_persisted_text(source, 100) or "user"
    if not isinstance(confidence, (int, float)) or isinstance(confidence, bool):
        raise ValueError("Confiança da memória inválida.")
    confidence = min(1.0, max(0.0, float(confidence)))
    duplicate = connection.execute(
        """
        SELECT id FROM memory_items
        WHERE category = ? AND content_sanitized = ?
        """,
        (category, sanitized),
    ).fetchone()
    if duplicate:
        return dict(connection.execute(
            "SELECT * FROM memory_items WHERE id = ?",
            (int(duplicate["id"]),),
        ).fetchone())
    count = connection.execute("SELECT COUNT(*) AS count FROM memory_items").fetchone()["count"]
    max_items = int(os.environ.get("MEMORY_MAX_ITEMS", "10000"))
    if count >= max_items:
        raise ValueError("Limite de itens de memória atingido.")
    cursor = connection.execute(
        """
        INSERT INTO memory_items
            (category, content_sanitized, source, confidence, expires_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (category, sanitized, source, confidence, expires_at),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM memory_items WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def list_memory_items(connection: sqlite3.Connection) -> list[dict[str, object]]:
    connection.execute(
        "DELETE FROM memory_items WHERE expires_at IS NOT NULL AND expires_at < CURRENT_TIMESTAMP"
    )
    connection.commit()
    rows = connection.execute(
        "SELECT * FROM memory_items ORDER BY updated_at DESC, id DESC"
    ).fetchall()
    return [dict(row) for row in rows]


def delete_memory_item(connection: sqlite3.Connection, memory_id: int) -> bool:
    memory_id = _valid_positive_id(memory_id, "memória")
    cursor = connection.execute("DELETE FROM memory_items WHERE id = ?", (memory_id,))
    connection.commit()
    return cursor.rowcount > 0


def cleanup_memory_items(connection: sqlite3.Connection) -> int:
    retention_days = int(os.environ.get("MEMORY_RETENTION_DAYS", "365"))
    cursor = connection.execute(
        """
        DELETE FROM memory_items
        WHERE expires_at IS NOT NULL AND expires_at < CURRENT_TIMESTAMP
           OR julianday('now') - julianday(created_at) > ?
        """,
        (retention_days,),
    )
    connection.commit()
    return cursor.rowcount


def list_installed_skills(connection: sqlite3.Connection) -> list[dict[str, object]]:
    rows = connection.execute(
        "SELECT * FROM installed_skills ORDER BY name, version"
    ).fetchall()
    return [dict(row) for row in rows]


def upsert_installed_skill(
    connection: sqlite3.Connection,
    *,
    name: str,
    version: str,
    description: str = "",
    origin: str = "local",
    checksum: str | None = None,
    manifest: object = None,
    install_path: str | None = None,
) -> dict[str, object]:
    name = sanitize_persisted_text(name, 100)
    version = sanitize_persisted_text(version, 50)
    if not name or not version:
        raise ValueError("Nome e versão da skill são obrigatórios.")
    manifest_text = sanitize_persisted_text(
        json.dumps(manifest, ensure_ascii=False) if manifest is not None else "{}",
        20_000,
    )
    connection.execute(
        """
        INSERT INTO installed_skills
            (name, version, description, origin, checksum, status,
             manifest_json, install_path)
        VALUES (?, ?, ?, ?, ?, 'disabled', ?, ?)
        ON CONFLICT(name) DO UPDATE SET
            version = excluded.version,
            description = excluded.description,
            origin = excluded.origin,
            checksum = excluded.checksum,
            manifest_json = excluded.manifest_json,
            install_path = excluded.install_path,
            updated_at = CURRENT_TIMESTAMP
        """,
        (
            name,
            version,
            sanitize_persisted_text(description, 500),
            sanitize_persisted_text(origin, 100),
            sanitize_persisted_text(checksum, 128) if checksum else None,
            manifest_text,
            sanitize_persisted_text(install_path, 500) if install_path else None,
        ),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM installed_skills WHERE name = ?",
        (name,),
    ).fetchone()
    return dict(row) if row else {}


def set_installed_skill_status(
    connection: sqlite3.Connection,
    skill_id: int,
    status: str,
) -> dict[str, object]:
    skill_id = _valid_positive_id(skill_id, "skill")
    if status not in {"installed", "enabled", "disabled", "quarantined"}:
        raise ValueError("Status da skill inválido.")
    cursor = connection.execute(
        """
        UPDATE installed_skills
        SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (status, skill_id),
    )
    connection.commit()
    if cursor.rowcount == 0:
        raise ValueError("Skill não encontrada.")
    row = connection.execute(
        "SELECT * FROM installed_skills WHERE id = ?",
        (skill_id,),
    ).fetchone()
    return dict(row)


def delete_installed_skill(connection: sqlite3.Connection, skill_id: int) -> bool:
    skill_id = _valid_positive_id(skill_id, "skill")
    cursor = connection.execute(
        "DELETE FROM installed_skills WHERE id = ?",
        (skill_id,),
    )
    connection.commit()
    return cursor.rowcount > 0


def create_agent_task(
    connection: sqlite3.Connection,
    *,
    name: str,
    prompt: str,
    preset: str = "chat",
    max_runs: int = 1,
    timeout_seconds: int = 900,
    policy: object = None,
) -> dict[str, object]:
    name = sanitize_persisted_text(name, 100)
    prompt = sanitize_persisted_text(prompt, 4_000)
    if not name or not prompt:
        raise ValueError("Nome e prompt da tarefa são obrigatórios.")
    if isinstance(max_runs, bool) or not isinstance(max_runs, int) or not 1 <= max_runs <= 100:
        raise ValueError("Limite de execuções da tarefa inválido.")
    if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 3600:
        raise ValueError("Timeout da tarefa inválido.")
    policy_text = sanitize_persisted_text(
        json.dumps(policy if isinstance(policy, dict) else {}, ensure_ascii=False),
        20_000,
    )
    cursor = connection.execute(
        """
        INSERT INTO agent_tasks
            (name, prompt, preset, status, max_runs, timeout_seconds, policy_json)
        VALUES (?, ?, ?, 'paused', ?, ?, ?)
        """,
        (
            name,
            prompt,
            sanitize_persisted_text(preset, 100) or "chat",
            max_runs,
            timeout_seconds,
            policy_text,
        ),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_tasks WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def list_agent_tasks(connection: sqlite3.Connection) -> list[dict[str, object]]:
    rows = connection.execute(
        "SELECT * FROM agent_tasks ORDER BY updated_at DESC, id DESC"
    ).fetchall()
    return [dict(row) for row in rows]


def record_agent_task_run(
    connection: sqlite3.Connection,
    task_id: int,
    *,
    session_id: int | None,
    status: str,
    error: object = None,
) -> dict[str, object]:
    task_id = _valid_positive_id(task_id, "tarefa")
    if status not in {"completed", "failed", "timeout", "cancelled", "blocked"}:
        raise ValueError("Status da execução da tarefa inválido.")
    if session_id is not None:
        session_id = _valid_positive_id(session_id, "sessão")
        if get_agent_session(connection, session_id) is None:
            raise ValueError("Sessão do agente não encontrada.")
    task = get_agent_task(connection, task_id)
    if task is None:
        raise ValueError("Tarefa não encontrada.")
    if int(task["run_count"]) >= int(task["max_runs"]):
        raise ValueError("Limite máximo de execuções da tarefa atingido.")
    attempts = connection.execute(
        "SELECT COUNT(*) AS count FROM agent_task_runs WHERE task_id = ?",
        (task_id,),
    ).fetchone()["count"] + 1
    cursor = connection.execute(
        """
        INSERT INTO agent_task_runs
            (task_id, session_id, status, attempts, error_sanitized, finished_at)
        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        """,
        (
            task_id,
            session_id,
            status,
            attempts,
            sanitize_persisted_text(error, 2_000) if error is not None else None,
        ),
    )
    connection.execute(
        """
        UPDATE agent_tasks
        SET run_count = run_count + 1,
            status = CASE WHEN run_count + 1 >= max_runs THEN 'completed' ELSE status END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (task_id,),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_task_runs WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def set_agent_task_status(
    connection: sqlite3.Connection,
    task_id: int,
    status: str,
) -> dict[str, object]:
    task_id = _valid_positive_id(task_id, "tarefa")
    if status not in {"active", "paused", "running", "completed", "failed", "cancelled"}:
        raise ValueError("Status da tarefa inválido.")
    cursor = connection.execute(
        """
        UPDATE agent_tasks
        SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (status, task_id),
    )
    connection.commit()
    if cursor.rowcount == 0:
        raise ValueError("Tarefa não encontrada.")
    row = connection.execute(
        "SELECT * FROM agent_tasks WHERE id = ?",
        (task_id,),
    ).fetchone()
    return dict(row)


def delete_agent_task(connection: sqlite3.Connection, task_id: int) -> bool:
    task_id = _valid_positive_id(task_id, "tarefa")
    cursor = connection.execute(
        "DELETE FROM agent_tasks WHERE id = ?",
        (task_id,),
    )
    connection.commit()
    return cursor.rowcount > 0


def create_agent_schedule(
    connection: sqlite3.Connection,
    *,
    task_id: int,
    interval_seconds: int | None = None,
    cron_expression: str | None = None,
    timezone: str = "America/Sao_Paulo",
) -> dict[str, object]:
    task_id = _valid_positive_id(task_id, "tarefa")
    if get_agent_task(connection, task_id) is None:
        raise ValueError("Tarefa não encontrada.")
    if interval_seconds is not None:
        if isinstance(interval_seconds, bool) or not isinstance(interval_seconds, int) or interval_seconds < 1:
            raise ValueError("Intervalo da agenda inválido.")
        cron_expression = None
    elif cron_expression is not None:
        cron_expression = sanitize_persisted_text(cron_expression, 100)
        if not is_valid_cron_expression(cron_expression):
            raise ValueError("Expressão cron inválida.")
        interval_seconds = None
    else:
        raise ValueError("Informe intervalo ou expressão cron.")
    cursor = connection.execute(
        """
        INSERT INTO agent_schedules
            (task_id, timezone, interval_seconds, cron_expression,
             next_run_at, status)
        VALUES (?, ?, ?, ?, datetime('now', '+1 minute'), 'paused')
        """,
        (
            task_id,
            sanitize_persisted_text(timezone, 100) or "America/Sao_Paulo",
            interval_seconds,
            cron_expression,
        ),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_schedules WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def is_valid_cron_expression(expression: str) -> bool:
    if not expression:
        return False
    fields = expression.split()
    if len(fields) != 5:
        return False
    for field in fields:
        if not re.fullmatch(r"[0-9*,/\-]+", field):
            return False
    return True


def get_agent_task(connection: sqlite3.Connection, task_id: int) -> dict[str, object] | None:
    row = connection.execute(
        "SELECT * FROM agent_tasks WHERE id = ?",
        (task_id,),
    ).fetchone()
    return dict(row) if row else None


def list_agent_schedules(connection: sqlite3.Connection) -> list[dict[str, object]]:
    rows = connection.execute(
        "SELECT * FROM agent_schedules ORDER BY updated_at DESC, id DESC"
    ).fetchall()
    return [dict(row) for row in rows]


def set_agent_schedule_status(
    connection: sqlite3.Connection,
    schedule_id: int,
    status: str,
) -> dict[str, object]:
    schedule_id = _valid_positive_id(schedule_id, "agenda")
    if status not in {"active", "paused"}:
        raise ValueError("Status da agenda inválido.")
    cursor = connection.execute(
        """
        UPDATE agent_schedules
        SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (status, schedule_id),
    )
    connection.commit()
    if cursor.rowcount == 0:
        raise ValueError("Agenda não encontrada.")
    row = connection.execute(
        "SELECT * FROM agent_schedules WHERE id = ?",
        (schedule_id,),
    ).fetchone()
    return dict(row)


def get_agent_schedule(
    connection: sqlite3.Connection,
    schedule_id: int,
) -> dict[str, object] | None:
    schedule_id = _valid_positive_id(schedule_id, "agenda")
    row = connection.execute(
        "SELECT * FROM agent_schedules WHERE id = ?",
        (schedule_id,),
    ).fetchone()
    return dict(row) if row else None


def mark_agent_schedule_run(
    connection: sqlite3.Connection,
    schedule_id: int,
    *,
    status: str = "completed",
    error: object = None,
) -> dict[str, object]:
    schedule_id = _valid_positive_id(schedule_id, "agenda")
    connection.execute(
        """
        UPDATE agent_schedules
        SET last_run_at = CURRENT_TIMESTAMP,
            next_run_at = CASE
                WHEN interval_seconds IS NOT NULL
                THEN datetime('now', '+' || (
                    interval_seconds + CASE
                        WHEN ? = 'failed' THEN MIN(backoff_seconds + 30, 3600)
                        ELSE 0
                    END
                ) || ' seconds')
                ELSE next_run_at
            END,
            attempts = attempts + 1,
            backoff_seconds = CASE WHEN ? = 'failed' THEN MIN(backoff_seconds + 30, 3600) ELSE 0 END,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (status, status, schedule_id),
    )
    connection.commit()
    schedule = get_agent_schedule(connection, schedule_id)
    if schedule is None:
        raise ValueError("Agenda não encontrada.")
    return schedule


def delete_agent_schedule(connection: sqlite3.Connection, schedule_id: int) -> bool:
    schedule_id = _valid_positive_id(schedule_id, "agenda")
    cursor = connection.execute(
        "DELETE FROM agent_schedules WHERE id = ?",
        (schedule_id,),
    )
    connection.commit()
    return cursor.rowcount > 0


def get_system_policies(connection: sqlite3.Connection) -> dict[str, object]:
    defaults = {
        "agentAutonomyEnabled": False,
        "gmailAutoSend": False,
        "memoryAutoSave": False,
        "schedulerEnabled": False,
        "emergencyStop": False,
    }
    rows = connection.execute(
        "SELECT principal, permission, granted FROM agent_permissions"
    ).fetchall()
    for row in rows:
        key = {
            "agent.autonomy": "agentAutonomyEnabled",
            "gmail.auto_send": "gmailAutoSend",
            "memory.auto_save": "memoryAutoSave",
            "scheduler.enabled": "schedulerEnabled",
            "system.emergency_stop": "emergencyStop",
        }.get(row["permission"])
        if key:
            defaults[key] = bool(row["granted"])
    return defaults


def set_system_policies(
    connection: sqlite3.Connection,
    policies: dict[str, object],
) -> dict[str, object]:
    allowed = {
        "agentAutonomyEnabled": "agent.autonomy",
        "gmailAutoSend": "gmail.auto_send",
        "memoryAutoSave": "memory.auto_save",
        "schedulerEnabled": "scheduler.enabled",
        "emergencyStop": "system.emergency_stop",
    }
    for key, permission in allowed.items():
        if key not in policies:
            continue
        value = policies[key]
        if not isinstance(value, bool):
            raise ValueError(f"A política {key} deve ser booleana.")
        connection.execute(
            """
            INSERT INTO agent_permissions
                (principal, permission, scope, granted)
            VALUES ('system', ?, '*', ?)
            ON CONFLICT(principal, permission, scope)
            DO UPDATE SET granted = excluded.granted
            """,
            (permission, int(value)),
        )
    connection.commit()
    return get_system_policies(connection)


def create_agent(
    connection: sqlite3.Connection,
    *,
    name: str,
    role: str,
    preset: str = "chat",
    config: object = None,
) -> dict[str, object]:
    name = sanitize_persisted_text(name, 100)
    role = sanitize_persisted_text(role, 100)
    if not name or not role:
        raise ValueError("Nome e papel do agente são obrigatórios.")
    config_text = sanitize_persisted_text(
        json.dumps(config if isinstance(config, dict) else {}, ensure_ascii=False),
        20_000,
    )
    cursor = connection.execute(
        """
        INSERT INTO agent_agents
            (name, role, preset, status, config_json)
        VALUES (?, ?, ?, 'paused', ?)
        """,
        (name, role, sanitize_persisted_text(preset, 100) or "chat", config_text),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_agents WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


def list_agents(connection: sqlite3.Connection) -> list[dict[str, object]]:
    rows = connection.execute(
        "SELECT * FROM agent_agents ORDER BY id"
    ).fetchall()
    return [dict(row) for row in rows]


def record_agent_message(
    connection: sqlite3.Connection,
    *,
    parent_session_id: int | None,
    target_session_id: int | None,
    sender_agent_id: int | None,
    receiver_agent_id: int | None,
    message_type: str,
    content: object,
    depth: int = 0,
) -> dict[str, object]:
    if depth > 2:
        raise ValueError("Profundidade máxima de delegação excedida.")
    if sender_agent_id is not None:
        sender_agent_id = _valid_positive_id(sender_agent_id, "agente")
    if receiver_agent_id is not None:
        receiver_agent_id = _valid_positive_id(receiver_agent_id, "agente")
    cursor = connection.execute(
        """
        INSERT INTO agent_messages
            (parent_session_id, target_session_id, sender_agent_id,
             receiver_agent_id, message_type, content_sanitized)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            parent_session_id,
            target_session_id,
            sender_agent_id,
            receiver_agent_id,
            sanitize_persisted_text(message_type, 100),
            sanitize_persisted_text(content, 4_000),
        ),
    )
    connection.commit()
    row = connection.execute(
        "SELECT * FROM agent_messages WHERE id = ?",
        (int(cursor.lastrowid),),
    ).fetchone()
    return dict(row) if row else {}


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
