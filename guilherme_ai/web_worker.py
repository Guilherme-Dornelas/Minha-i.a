import json
import logging
import sys
import hashlib
import hmac
import tempfile
from typing import Any
import os

from .assistant import (
    AssistantError,
    WebSearchIntent,
    _build_system_prompt,
    classify_web_search_intent,
    fetch_relevant_web_pages,
    search_web_intent,
)
from .analysis import analyze_project, analyze_spreadsheet, create_spreadsheet
from .agent import AgentRunner, OllamaAgentProvider, ToolPolicy, sanitize_agent_value
from .config import (
    AGENT_AUTONOMY_ENABLED,
    AGENT_MAX_DURATION_SECONDS,
    AGENT_MAX_STEPS,
    AGENT_MAX_TOOL_CALLS,
    AGENT_MODEL,
    MAX_CONTEXT_MESSAGES,
)
from .database import (
    add_memory_item,
    add_memory,
    cleanup_memory_items,
    connect_database,
    create_agent_schedule,
    create_agent_task,
    create_agent,
    delete_memory,
    delete_memory_item,
    delete_note,
    delete_agent_schedule,
    delete_agent_task,
    delete_installed_skill,
    finalize_agent_session,
    get_agent_session,
    get_agent_schedule,
    get_agent_task,
    get_system_policies,
    list_agent_sessions,
    list_agent_steps,
    list_agent_audit,
    list_agent_schedules,
    list_agent_tasks,
    list_agents,
    list_installed_skills,
    limit_history_messages,
    list_memory_items,
    mark_agent_schedule_run,
    list_memories,
    list_notes,
    relevant_memories,
    record_agent_audit,
    record_agent_message,
    record_agent_task_run,
    register_agent_step,
    save_note,
    set_agent_schedule_status,
    set_agent_task_status,
    set_installed_skill_status,
    set_system_policies,
    upsert_installed_skill,
    update_agent_session_status,
)
from .documents import (
    DocumentError,
    index_document,
    index_library,
    list_documents,
    remove_document,
    search_library,
)
from .gmail import (
    GmailIntent,
    classify_gmail_intent,
    compose_email_draft,
    parse_gmail_api_message,
    validate_gmail_message_id,
)
from .tools import (
    ToolError,
    WebSearchError,
    WebFetchError,
    calculate,
    current_datetime,
    create_registry,
    extract_authorized_filename,
    web_fetch,
    web_search,
    web_search_detailed,
)
from .voice import VoiceError, listen_once, list_system_voices, synthesize_wav_base64
from .speaker_identity import enroll as enroll_speaker, identify as identify_speaker, list_profiles as list_speaker_profiles, delete_profile as delete_speaker_profile
from .windows_control import capabilities as windows_capabilities, list_windows as windows_list_windows, launch_app as windows_launch_app, focus_window as windows_focus_window
from .memory_intelligence import extract_explicit_memories, remember_confirmed, retrieve_ranked
from .search_providers import configured_provider_precedence
from .deep_research import run_deep_research

logger = logging.getLogger(__name__)
TOOL_REGISTRY = create_registry()


def _ensure_web_schema(connection: Any) -> None:
    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS deep_research_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            job_id TEXT NOT NULL,
            sequence INTEGER NOT NULL,
            event_type TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'info',
            message TEXT NOT NULL DEFAULT '',
            payload_json TEXT NOT NULL DEFAULT '{}',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(job_id, sequence)
        );
        CREATE INDEX IF NOT EXISTS idx_deep_research_events_job
            ON deep_research_events(job_id, sequence);
        CREATE TABLE IF NOT EXISTS diagnostic_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            provider TEXT,
            duration_ms INTEGER,
            success INTEGER NOT NULL DEFAULT 1,
            details TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT 'Nova conversa',
            is_default INTEGER NOT NULL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE UNIQUE INDEX IF NOT EXISTS one_default_conversation
            ON conversations(is_default) WHERE is_default = 1;
        CREATE TABLE IF NOT EXISTS conversation_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
            role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
            content TEXT NOT NULL,
            provider TEXT CHECK(provider IN ('ollama', 'gemini') OR provider IS NULL),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS gmail_credentials (
            id INTEGER PRIMARY KEY CHECK(id = 1),
            encrypted_payload TEXT NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS deep_research_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER,
            question TEXT NOT NULL,
            report_json TEXT NOT NULL,
            sources_json TEXT NOT NULL DEFAULT '[]',
            timeline_json TEXT NOT NULL DEFAULT '[]',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        """
    )
    message_columns = {
        row["name"]
        for row in connection.execute("PRAGMA table_info(conversation_messages)")
    }
    if "provider" not in message_columns:
        connection.execute(
            "ALTER TABLE conversation_messages ADD COLUMN provider TEXT"
        )
    cursor = connection.execute(
        """
        INSERT OR IGNORE INTO conversations (title, is_default)
        SELECT 'Conversa anterior', 1
        WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE is_default = 1)
        """
    )
    if cursor.rowcount:
        conversation_id = int(cursor.lastrowid)
        legacy_messages = connection.execute(
            "SELECT role, content, created_at FROM mensagens ORDER BY id"
        ).fetchall()
        connection.executemany(
            """
            INSERT INTO conversation_messages
                (conversation_id, role, content, created_at)
            VALUES (?, ?, ?, ?)
            """,
            [
                (conversation_id, row["role"], row["content"], row["created_at"])
                for row in legacy_messages
                if row["role"] in {"user", "assistant"}
            ],
        )
    connection.commit()


def _serialize_rows(rows: list[Any]) -> list[dict[str, Any]]:
    return [dict(row) for row in rows]


def _diagnostic_values(request: Any) -> tuple[str, str | None, int | None, int, str | None]:
    if not isinstance(request, dict):
        raise ValueError("Detalhes de diagnóstico inválidos.")
    event_type = request.get("eventType")
    if not isinstance(event_type, str) or len(event_type) > 80:
        raise ValueError("Evento de diagnóstico inválido.")
    provider = request.get("provider")
    if provider not in {None, "ollama", "gemini"}:
        raise ValueError("Provedor de diagnóstico inválido.")
    duration = request.get("durationMs")
    if duration is not None and (
        isinstance(duration, bool)
        or not isinstance(duration, int)
        or duration < 0
        or duration > 86_400_000
    ):
        raise ValueError("Tempo de diagnóstico inválido.")
    success = request.get("success", True)
    if not isinstance(success, bool):
        raise ValueError("Resultado de diagnóstico inválido.")
    details = request.get("details")
    if details is not None:
        if not isinstance(details, dict):
            raise ValueError("Detalhes de diagnóstico inválidos.")
        details = json.dumps(details, ensure_ascii=False)[:4000]
    return event_type, provider, duration, 1 if success else 0, details


def _serialize_agent_result(result: Any) -> dict[str, Any]:
    serialized = {
        "sessionId": result.session_id,
        "answer": result.answer,
        "status": result.status,
        "error": result.error,
        "steps": [
            {
                "step": step.step,
                "action": step.action,
                "tool": step.tool,
                "summary": step.result_summary,
                "confirmed": step.confirmed,
            }
            for step in result.steps
        ],
    }
    if result.pending_confirmation is not None:
        serialized["pendingConfirmation"] = {
            "action": result.pending_confirmation.action,
            "tool": result.pending_confirmation.tool,
            "arguments": result.pending_confirmation.arguments,
        }
    return serialized


def _conversation_id(request: dict[str, Any]) -> int:
    value = request.get("conversationId")
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError("Identificador de conversa inválido.")
    return value


def _conversation_exists(connection: Any, conversation_id: int) -> Any:
    conversation = connection.execute(
        "SELECT id, is_default, title FROM conversations WHERE id = ?",
        (conversation_id,),
    ).fetchone()
    if conversation is None:
        raise ValueError("Conversa não encontrada.")
    return conversation


def _run_action(request: dict[str, Any], on_event: Any = None) -> Any:
    action = request.get("action")
    if action == "voice_wakeword_listen":
        text = listen_once(duration_seconds=2)
        normalized = " ".join(text.casefold().split())
        activated = any(word in normalized for word in ("neno", "nêno", "ei neno", "ok neno"))
        return {"text": text, "activated": activated, "scope": "interface_aberta"}
    if action == "speaker_enroll":
        label = request.get("label")
        if not isinstance(label, str) or not label.strip() or len(label) > 80:
            raise ValueError("Informe um nome de perfil vocal válido.")
        try:
            import sounddevice as sd
            import numpy as np
            import wave
        except ImportError as error:
            raise RuntimeError("Captura de áudio opcional ausente; instale requirements-voice.txt.") from error
        audio = sd.rec(5 * 16000, samplerate=16000, channels=1, dtype="int16")
        sd.wait()
        descriptor, path = tempfile.mkstemp(prefix="neno-speaker-", suffix=".wav")
        os.close(descriptor)
        try:
            with wave.open(path, "wb") as output:
                output.setnchannels(1); output.setsampwidth(2); output.setframerate(16000); output.writeframes(audio.tobytes())
            return enroll_speaker(label, path)
        finally:
            try: os.unlink(path)
            except OSError: pass
    if action == "speaker_identify":
        try:
            import sounddevice as sd
            import wave
        except ImportError as error:
            raise RuntimeError("Captura de áudio opcional ausente; instale requirements-voice.txt.") from error
        audio = sd.rec(5 * 16000, samplerate=16000, channels=1, dtype="int16")
        sd.wait()
        descriptor, path = tempfile.mkstemp(prefix="neno-speaker-", suffix=".wav")
        os.close(descriptor)
        try:
            with wave.open(path, "wb") as output:
                output.setnchannels(1); output.setsampwidth(2); output.setframerate(16000); output.writeframes(audio.tobytes())
            return identify_speaker(path)
        finally:
            try: os.unlink(path)
            except OSError: pass
    if action == "speaker_profiles":
        return list_speaker_profiles()
    if action == "speaker_delete":
        label = request.get("label")
        if not isinstance(label, str) or not label.strip():
            raise ValueError("Perfil vocal inválido.")
        return {"deleted": delete_speaker_profile(label)}
    if action == "windows_capabilities":
        return windows_capabilities()
    if action == "windows_list":
        return windows_list_windows()
    if action == "windows_launch":
        return windows_launch_app(str(request.get("app", "")), confirmed=request.get("confirmed") is True)
    if action == "windows_focus":
        return windows_focus_window(str(request.get("titleContains", "")), confirmed=request.get("confirmed") is True)
    if action == "memory_extract":
        return extract_explicit_memories(request.get("text", ""))
    if action == "memory_remember_confirmed":
        content = request.get("content")
        category = request.get("category", "user")
        if not isinstance(content, str) or not isinstance(category, str):
            raise ValueError("Memória inválida.")
        memory_connection = connect_database()
        try:
            return remember_confirmed(memory_connection, content, category)
        finally:
            memory_connection.close()
    if action == "memory_retrieve_ranked":
        memory_connection = connect_database()
        try:
            return retrieve_ranked(memory_connection, str(request.get("query", "")), int(request.get("limit", 8)))
        finally:
            memory_connection.close()
    if action == "voice_listen":
        duration = request.get("durationSeconds", 7)
        if isinstance(duration, bool) or not isinstance(duration, int):
            raise ValueError("A duração da gravação deve ser um número inteiro.")
        return {"text": listen_once(duration_seconds=duration)}
    if action == "voice_voices":
        return list_system_voices()
    if action == "voice_synthesize":
        text = request.get("text")
        voice_id = request.get("voiceId", "jarvis")
        if not isinstance(text, str):
            raise ValueError("Informe o texto para sintetizar.")
        if not isinstance(voice_id, str) or len(voice_id) > 1_024:
            raise ValueError("Identificador da voz inválido.")
        return synthesize_wav_base64(text, voice_id)

    connection = connect_database()
    try:
        _ensure_web_schema(connection)

        if action == "gmail_parse_message":
            message = request.get("message")
            return parse_gmail_api_message(message)

        if action == "gmail_compose":
            prompt = request.get("prompt")
            original_message = request.get("originalMessage")
            if not isinstance(prompt, str):
                raise ValueError("Informe a solicitação para preparar o e-mail.")
            if original_message is not None and not isinstance(original_message, dict):
                raise ValueError("O contexto do e-mail original é inválido.")
            return compose_email_draft(prompt, original_message)

        if action == "gmail_credentials_load":
            row = connection.execute(
                "SELECT encrypted_payload FROM gmail_credentials WHERE id = 1"
            ).fetchone()
            return {"encryptedPayload": row["encrypted_payload"] if row else None}

        if action == "gmail_credentials_store":
            encrypted_payload = request.get("encryptedPayload")
            if (
                not isinstance(encrypted_payload, str)
                or not encrypted_payload
                or len(encrypted_payload) > 10_000
            ):
                raise ValueError("Credenciais Gmail criptografadas inválidas.")
            connection.execute(
                """
                INSERT INTO gmail_credentials (id, encrypted_payload)
                VALUES (1, ?)
                ON CONFLICT(id) DO UPDATE SET
                    encrypted_payload = excluded.encrypted_payload,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (encrypted_payload,),
            )
            connection.commit()
            return {"stored": True}

        if action == "gmail_credentials_delete":
            connection.execute("DELETE FROM gmail_credentials WHERE id = 1")
            connection.commit()
            return {"deleted": True}

        if action == "conversations":
            return _serialize_rows(connection.execute(
                """
                SELECT id, title, is_default, created_at, updated_at
                FROM conversations ORDER BY updated_at DESC, id DESC
                """
            ).fetchall())

        if action == "create_conversation":
            cursor = connection.execute(
                "INSERT INTO conversations (title) VALUES ('Nova conversa')"
            )
            connection.commit()
            return {"id": int(cursor.lastrowid), "title": "Nova conversa"}

        if action == "messages":
            conversation_id = _conversation_id(request)
            _conversation_exists(connection, conversation_id)
            return _serialize_rows(connection.execute(
                """
                SELECT id, role, content, provider, created_at
                FROM conversation_messages
                WHERE conversation_id = ? ORDER BY id
                """,
                (conversation_id,),
            ).fetchall())

        if action == "delete_conversation":
            conversation_id = _conversation_id(request)
            conversation = _conversation_exists(connection, conversation_id)
            if conversation["is_default"]:
                raise ValueError("A conversa anterior não pode ser excluída.")
            connection.execute(
                "DELETE FROM conversations WHERE id = ?", (conversation_id,)
            )
            connection.commit()
            return {"deleted": True}

        if action == "agent_sessions":
            limit = request.get("limit", 100)
            if isinstance(limit, bool) or not isinstance(limit, int):
                raise ValueError("Limite de sessões inválido.")
            return list_agent_sessions(connection, limit)

        if action == "agent_session":
            session_id = request.get("id")
            if isinstance(session_id, bool) or not isinstance(session_id, int):
                raise ValueError("Identificador de sessão inválido.")
            session = get_agent_session(connection, session_id)
            if session is None:
                raise ValueError("Sessão do agente não encontrada.")
            return session

        if action == "agent_status":
            session_id = request.get("id")
            status = request.get("status")
            if isinstance(session_id, bool) or not isinstance(session_id, int):
                raise ValueError("Identificador de sessão inválido.")
            if status not in {"running", "cancelled", "paused", "waiting_confirmation", "completed", "failed", "timeout"}:
                raise ValueError("Status da sessão inválido.")
            if get_agent_session(connection, session_id) is None:
                raise ValueError("Sessão do agente não encontrada.")
            if status in {"cancelled", "completed", "failed", "timeout"}:
                return finalize_agent_session(
                    connection,
                    session_id,
                    status,
                    error=request.get("error"),
                )
            return update_agent_session_status(connection, session_id, status)

        if action == "agent_confirm_action":
            session_id = request.get("id")
            tool_name = request.get("tool")
            arguments = request.get("arguments")
            confirmed = request.get("confirmed")
            if isinstance(session_id, bool) or not isinstance(session_id, int):
                raise ValueError("Identificador de sessão inválido.")
            if confirmed is not True:
                raise ValueError("A execução exige confirmação explícita.")
            session = get_agent_session(connection, session_id)
            if session is None or session["status"] != "waiting_confirmation":
                raise ValueError("A sessão não aguarda confirmação.")
            if get_system_policies(connection)["emergencyStop"]:
                raise ValueError("A parada de emergência está ativa.")
            if not isinstance(tool_name, str) or not isinstance(arguments, dict):
                raise ValueError("A ação pendente é inválida.")

            allow_filesystem = request.get("allowFilesystem", False)
            allow_filesystem_write = request.get("allowFilesystemWrite", False)
            allow_filesystem_delete = request.get("allowFilesystemDelete", False)
            if not all(
                isinstance(value, bool)
                for value in (
                    allow_filesystem,
                    allow_filesystem_write,
                    allow_filesystem_delete,
                )
            ):
                raise ValueError("A política de acesso ao sistema de arquivos é inválida.")
            if (allow_filesystem_write or allow_filesystem_delete) and not allow_filesystem:
                raise ValueError("A escrita ou exclusão exige allowFilesystem habilitado.")

            tool = next(
                (item for item in TOOL_REGISTRY.available() if item.name == tool_name),
                None,
            )
            if tool is None or not tool.category.startswith("filesystem"):
                raise ValueError("A ferramenta pendente não pode ser confirmada.")
            if not allow_filesystem:
                raise ValueError("O acesso ao sistema de arquivos não foi autorizado.")
            if tool.category == "filesystem_write" and not allow_filesystem_write:
                raise ValueError("A escrita de arquivos não foi autorizada.")
            if tool.category == "filesystem_delete" and not allow_filesystem_delete:
                raise ValueError("A exclusão de arquivos não foi autorizada.")

            validated_arguments = TOOL_REGISTRY.validate_arguments(tool_name, arguments)
            update_agent_session_status(connection, session_id, "running")
            try:
                result = TOOL_REGISTRY.execute_payload(tool_name, validated_arguments)
            except Exception as error:
                safe_error = sanitize_agent_value(error)
                finalize_agent_session(
                    connection,
                    session_id,
                    "failed",
                    error=safe_error,
                )
                raise

            step_number = len(list_agent_steps(connection, session_id)) + 1
            summary = sanitize_agent_value(result, tool.max_output_bytes)
            register_agent_step(
                connection,
                session_id,
                step_number=step_number,
                action_type="tool",
                tool_name=tool_name,
                status="completed",
                summary=summary[:1_024],
                confirmation=True,
                duration_ms=None,
            )
            finalized = finalize_agent_session(
                connection,
                session_id,
                "completed",
                step_count=step_number,
            )
            return {
                "sessionId": int(finalized["id"]),
                "status": "completed",
                "tool": tool_name,
                "summary": summary[:1_024],
            }

        if action == "agent_steps":
            session_id = request.get("id")
            if isinstance(session_id, bool) or not isinstance(session_id, int):
                raise ValueError("Identificador de sessão inválido.")
            if get_agent_session(connection, session_id) is None:
                raise ValueError("Sessão do agente não encontrada.")
            return list_agent_steps(connection, session_id)

        if action == "agent_audit":
            session_id = request.get("id")
            if isinstance(session_id, bool) or not isinstance(session_id, int):
                raise ValueError("Identificador de sessão inválido.")
            if get_agent_session(connection, session_id) is None:
                raise ValueError("Sessão do agente não encontrada.")
            return list_agent_audit(connection, session_id)

        if action == "memory_list":
            return list_memory_items(connection)

        if action == "memory_add":
            content = request.get("content")
            if not isinstance(content, str):
                raise ValueError("Conteúdo da memória inválido.")
            return add_memory_item(
                connection,
                content,
                category=str(request.get("category", "user")),
                source=str(request.get("source", "user")),
                confidence=request.get("confidence", 1.0),
                expires_at=request.get("expiresAt"),
            )

        if action == "memory_delete":
            memory_id = request.get("id")
            if not delete_memory_item(connection, memory_id):
                raise ValueError("Memória não encontrada.")
            return {"deleted": True}

        if action == "memory_cleanup":
            return {"deleted": cleanup_memory_items(connection)}

        if action == "skills_list":
            existing = connection.execute(
                "SELECT id FROM installed_skills WHERE name = ?",
                ("estudo-teologico",),
            ).fetchone()
            if not existing:
                manifest = {
                    "name": "estudo-teologico", "version": "1.0.0",
                    "description": "Assistente de exegese bíblica confessional, com atenção ao contexto histórico-literário, línguas originais e distinção entre texto e interpretação.",
                    "permissions": ["read"], "tools": ["web_search", "web_fetch"],
                    "entrypoint": "builtin:theology",
                    "instructions": (
                        "Ao estudar uma passagem: delimite perícope e contexto histórico-literário; "
                        "observe estrutura, gênero, fluxo argumentativo e palavras-chave; quando "
                        "houver dados confiáveis, explique hebraico/aramaico/grego sem inventar "
                        "etimologias; compare traduções; distinga observação, interpretação e "
                        "aplicação; apresente leituras históricas relevantes e objeções; cite "
                        "referências verificáveis. Não invente fontes, variantes textuais ou "
                        "consensos. Seja claro sobre incertezas e não substitua o texto bíblico "
                        "por tradição teológica."
                    ),
                }
                upsert_installed_skill(
                    connection, name="estudo-teologico", version="1.0.0",
                    description=manifest["description"], origin="builtin",
                    manifest=manifest,
                )
            return list_installed_skills(connection)

        if action == "skill_install":
            manifest = request.get("manifest")
            if not isinstance(manifest, dict):
                raise ValueError("Manifesto da skill inválido.")
            name = manifest.get("name")
            version = manifest.get("version")
            description = manifest.get("description", "")
            permissions = manifest.get("permissions", [])
            tools = manifest.get("tools", [])
            if (
                not isinstance(name, str)
                or not name.strip()
                or not isinstance(version, str)
                or not version.strip()
                or not isinstance(description, str)
                or not isinstance(permissions, list)
                or not isinstance(tools, list)
                or any(not isinstance(item, str) for item in permissions + tools)
            ):
                raise ValueError("Manifesto da skill inválido.")
            if not 1 <= len(name) <= 100 or len(description) > 500:
                raise ValueError("Manifesto da skill excede os limites.")
            canonical = json.dumps(manifest, ensure_ascii=False, sort_keys=True)
            checksum = str(request.get("checksum", "")).strip()
            actual_checksum = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
            if checksum and not hmac.compare_digest(checksum, actual_checksum):
                raise ValueError("Checksum da skill inválido.")
            with tempfile.TemporaryDirectory(prefix="guilherme-skill-") as temporary:
                if "\n" in temporary:
                    raise ValueError("Caminho temporário inválido.")
            return upsert_installed_skill(
                connection,
                name=name,
                version=version,
                description=description,
                origin=str(request.get("origin", "local")),
                checksum=request.get("checksum"),
                manifest=manifest,
            )

        if action == "skill_status":
            skill_id = request.get("id")
            status = request.get("status")
            if not isinstance(skill_id, int) or isinstance(skill_id, bool):
                raise ValueError("Identificador da skill inválido.")
            return set_installed_skill_status(connection, skill_id, status)

        if action == "skill_delete":
            skill_id = request.get("id")
            if not isinstance(skill_id, int) or isinstance(skill_id, bool):
                raise ValueError("Identificador da skill inválido.")
            if not delete_installed_skill(connection, skill_id):
                raise ValueError("Skill não encontrada.")
            return {"deleted": True}

        if action == "tasks_list":
            return list_agent_tasks(connection)

        if action == "task_create":
            return create_agent_task(
                connection,
                name=request.get("name"),
                prompt=request.get("prompt"),
                preset=str(request.get("preset", "chat")),
                max_runs=request.get("maxRuns", 1),
                timeout_seconds=request.get("timeoutSeconds", 900),
                policy=request.get("policy"),
            )

        if action == "task_status":
            task_id = request.get("id")
            status = request.get("status")
            if not isinstance(task_id, int) or isinstance(task_id, bool):
                raise ValueError("Identificador da tarefa inválido.")
            return set_agent_task_status(connection, task_id, status)

        if action == "task_delete":
            task_id = request.get("id")
            if not isinstance(task_id, int) or isinstance(task_id, bool):
                raise ValueError("Identificador da tarefa inválido.")
            if not delete_agent_task(connection, task_id):
                raise ValueError("Tarefa não encontrada.")
            return {"deleted": True}

        if action == "schedules_list":
            return list_agent_schedules(connection)

        if action == "schedule_create":
            task_id = request.get("taskId")
            if not isinstance(task_id, int) or isinstance(task_id, bool):
                raise ValueError("Identificador da tarefa inválido.")
            return create_agent_schedule(
                connection,
                task_id=task_id,
                interval_seconds=request.get("intervalSeconds"),
                cron_expression=request.get("cronExpression"),
                timezone=str(request.get("timezone", "America/Sao_Paulo")),
            )

        if action == "schedule_status":
            schedule_id = request.get("id")
            status = request.get("status")
            if not isinstance(schedule_id, int) or isinstance(schedule_id, bool):
                raise ValueError("Identificador da agenda inválido.")
            return set_agent_schedule_status(connection, schedule_id, status)

        if action == "schedule_run":
            schedule_id = request.get("id")
            if not isinstance(schedule_id, int) or isinstance(schedule_id, bool):
                raise ValueError("Identificador da agenda inválido.")
            schedule = get_agent_schedule(connection, schedule_id)
            if schedule is None:
                raise ValueError("Agenda não encontrada.")
            if schedule["status"] != "active":
                raise ValueError("A agenda está pausada.")
            policies = get_system_policies(connection)
            if policies["emergencyStop"]:
                raise ValueError("A parada de emergência está ativa.")
            if not AGENT_AUTONOMY_ENABLED or not policies["schedulerEnabled"]:
                raise ValueError("A execução do agendador está desativada por política.")
            task = get_agent_task(connection, int(schedule["task_id"]))
            if task is None:
                raise ValueError("Tarefa da agenda não encontrada.")
            if task["status"] != "active":
                raise ValueError("A tarefa da agenda não está ativa.")
            if int(task["run_count"]) >= int(task["max_runs"]):
                raise ValueError("Limite máximo de execuções da tarefa atingido.")
            provider = OllamaAgentProvider(model=AGENT_MODEL)
            policy = ToolPolicy(
                allowed_tools=("calculadora", "data_hora"),
                allowed_permissions=("read",),
                max_steps=min(6, AGENT_MAX_STEPS),
                timeout_seconds=float(task["timeout_seconds"]),
                require_confirmation=False,
                allow_network=False,
                allow_filesystem=False,
                max_tool_calls=20,
            )
            runner = AgentRunner(TOOL_REGISTRY)
            result = runner.run_persisted(
                str(task["prompt"]),
                provider,
                policy,
                connection,
                preset=str(task["preset"]),
                model=provider.model,
            )
            task_run_status = (
                result.status
                if result.status in {"completed", "failed", "timeout", "cancelled", "blocked"}
                else "failed"
            )
            record_agent_task_run(
                connection,
                int(task["id"]),
                session_id=result.session_id,
                status=task_run_status,
                error=result.error or None,
            )
            mark_agent_schedule_run(
                connection,
                schedule_id,
                status="failed" if result.status != "completed" else "completed",
                error=result.error,
            )
            return _serialize_agent_result(result)

        if action == "scheduler_tick":
            policies = get_system_policies(connection)
            if policies["emergencyStop"] or not AGENT_AUTONOMY_ENABLED or not policies["schedulerEnabled"]:
                return {"enabled": False, "executed": 0, "reason": "scheduler_disabled_or_emergency_stop"}
            due = connection.execute(
                "SELECT id FROM agent_schedules WHERE status='active' AND interval_seconds IS NOT NULL "
                "AND next_run_at <= datetime('now') ORDER BY next_run_at LIMIT 3"
            ).fetchall()
            connection.commit()
            results = []
            for row in due:
                schedule_id = int(row["id"])
                try:
                    result = _run_action({"action": "schedule_run", "id": schedule_id})
                    results.append({"scheduleId": schedule_id, "status": "completed", "result": result})
                except Exception as error:
                    results.append({"scheduleId": schedule_id, "status": "failed", "error": str(error)[:300]})
            return {"enabled": True, "executed": len(results), "results": results}

        if action == "schedule_delete":
            schedule_id = request.get("id")
            if not isinstance(schedule_id, int) or isinstance(schedule_id, bool):
                raise ValueError("Identificador da agenda inválido.")
            if not delete_agent_schedule(connection, schedule_id):
                raise ValueError("Agenda não encontrada.")
            return {"deleted": True}

        if action == "system_policies":
            return get_system_policies(connection)

        if action == "system_policies_update":
            policies = request.get("policies")
            if not isinstance(policies, dict):
                raise ValueError("Políticas inválidas.")
            return set_system_policies(connection, policies)

        if action == "multiagents_list":
            return list_agents(connection)

        if action == "multiagent_create":
            return create_agent(
                connection,
                name=request.get("name"),
                role=request.get("role"),
                preset=str(request.get("preset", "chat")),
                config=request.get("config"),
            )

        if action == "multiagent_status":
            agent_id = request.get("id")
            status = request.get("status")
            if isinstance(agent_id, bool) or not isinstance(agent_id, int) or agent_id < 1:
                raise ValueError("Identificador do agente inválido.")
            if status not in {"active", "paused"}:
                raise ValueError("Status do agente inválido.")
            cursor = connection.execute(
                "UPDATE agent_agents SET status=?, updated_at=CURRENT_TIMESTAMP WHERE id=?",
                (status, agent_id),
            )
            connection.commit()
            if not cursor.rowcount:
                raise ValueError("Agente não encontrado.")
            return dict(connection.execute("SELECT * FROM agent_agents WHERE id=?", (agent_id,)).fetchone())

        if action == "multiagent_orchestrate":
            from concurrent.futures import ThreadPoolExecutor, as_completed
            question = request.get("question")
            if not isinstance(question, str) or not question.strip() or len(question) > 4000:
                raise ValueError("A pergunta para os agentes é inválida.")
            if get_system_policies(connection)["emergencyStop"]:
                raise ValueError("A parada de emergência está ativa.")
            agents = connection.execute(
                "SELECT * FROM agent_agents WHERE status='active' ORDER BY id LIMIT 3"
            ).fetchall()
            if not agents:
                raise ValueError("Não há agentes ativos. Ative ao menos um agente da equipe.")
            policy = ToolPolicy(
                allowed_tools=("calculadora", "data_hora"),
                allowed_permissions=("read",), max_steps=min(8, AGENT_MAX_STEPS),
                timeout_seconds=min(180, AGENT_MAX_DURATION_SECONDS),
                require_confirmation=False, allow_network=False,
                allow_filesystem=False, max_tool_calls=12,
            )
            def execute_agent(agent):
                agent_connection = connect_database()
                try:
                    provider = OllamaAgentProvider(model=AGENT_MODEL, timeout_seconds=min(180, AGENT_MAX_DURATION_SECONDS))
                    role_prompt = (
                        f"Você integra uma equipe de análise. Seu papel é: {agent['role']}. "
                        "Analise a questão apenas sob essa perspectiva. Diferencie fatos, "
                        "inferências e dúvidas. Não alegue ter consultado fontes externas. "
                        f"Questão: {question.strip()}"
                    )
                    result = AgentRunner(TOOL_REGISTRY).run_persisted(
                        role_prompt, provider, policy, agent_connection,
                        preset=str(agent["preset"]), model=provider.model,
                    )
                    return {
                        "agentId": int(agent["id"]), "name": str(agent["name"]),
                        "role": str(agent["role"]), "status": result.status,
                        "sessionId": result.session_id, "answer": result.answer,
                        "steps": len(result.steps), "error": result.error,
                    }
                except Exception as error:
                    return {"agentId":int(agent["id"]),"name":str(agent["name"]),
                            "role":str(agent["role"]),"status":"failed","answer":"",
                            "steps":0,"error":str(error)[:500]}
                finally:
                    agent_connection.close()
            perspectives = []
            with ThreadPoolExecutor(max_workers=min(3, len(agents)), thread_name_prefix="neno-agent") as pool:
                futures = [pool.submit(execute_agent, agent) for agent in agents]
                for future in as_completed(futures):
                    perspectives.append(future.result())
            perspectives.sort(key=lambda item: item["agentId"])
            for item in perspectives:
                if item.get("sessionId"):
                    record_agent_message(
                        connection, parent_session_id=None, target_session_id=item["sessionId"],
                        sender_agent_id=None, receiver_agent_id=item["agentId"],
                        message_type="analysis", content=str(item.get("answer",""))[:4000], depth=1,
                    )
            successful = [item for item in perspectives if item["status"] == "completed" and item["answer"]]
            combined = "\\n\\n".join(
                f"### {item['name']} — {item['role']}\\n{item['answer']}" for item in successful
            )
            word_count = sum(len(str(item["answer"]).split()) for item in successful)
            evaluation = {
                "agentsRequested": len(agents), "agentsCompleted": len(successful),
                "wordCount": word_count, "execution": "parallel",
                "limitations": ["Agentes compartilham o mesmo modelo local e recursos de hardware.",
                                "Paralelismo pode aumentar latência e uso de RAM.",
                                "A avaliação não representa verificação factual independente."]
            }
            record_agent_audit(connection, session_id=None, event_type="multiagent_orchestration",
                status="completed" if successful else "failed",
                details={"agents": len(agents), "completed": len(successful), "evaluation": evaluation})
            return {"question": question.strip(), "perspectives": perspectives,
                    "combinedAnalysis": combined, "evaluation": evaluation}

        if action == "multiagent_delegate":
            return record_agent_message(
                connection,
                parent_session_id=request.get("parentSessionId"),
                target_session_id=request.get("targetSessionId"),
                sender_agent_id=request.get("senderAgentId"),
                receiver_agent_id=request.get("receiverAgentId"),
                message_type="delegation",
                content=request.get("content"),
                depth=request.get("depth", 0),
            )

        if action == "agent_run":
            question = request.get("question")
            if not isinstance(question, str) or not question.strip() or len(question) > 4000:
                raise ValueError("A pergunta do agente deve ter entre 1 e 4.000 caracteres.")
            if get_system_policies(connection)["emergencyStop"]:
                raise ValueError("A parada de emergência está ativa.")
            provider_name = request.get("provider", "ollama")
            if provider_name != "ollama":
                raise ValueError("Na fase atual, o agente suporta somente Ollama.")
            model = request.get("model")
            if model is not None and (not isinstance(model, str) or len(model) > 100):
                raise ValueError("Modelo do agente inválido.")
            conversation_id = request.get("conversationId")
            if conversation_id is not None:
                if isinstance(conversation_id, bool) or not isinstance(conversation_id, int):
                    raise ValueError("Identificador de conversa inválido.")

            max_steps = request.get("maxSteps", AGENT_MAX_STEPS)
            max_duration = request.get("timeoutSeconds", AGENT_MAX_DURATION_SECONDS)
            if (
                isinstance(max_steps, bool)
                or not isinstance(max_steps, int)
                or not 1 <= max_steps <= AGENT_MAX_STEPS
            ):
                raise ValueError("Limite de etapas do agente inválido.")
            if (
                isinstance(max_duration, bool)
                or not isinstance(max_duration, int)
                or not 1 <= max_duration <= AGENT_MAX_DURATION_SECONDS
            ):
                raise ValueError("Timeout do agente inválido.")
            max_tool_calls = request.get("maxToolCalls", AGENT_MAX_TOOL_CALLS)
            if (
                isinstance(max_tool_calls, bool)
                or not isinstance(max_tool_calls, int)
                or not 1 <= max_tool_calls <= AGENT_MAX_TOOL_CALLS
            ):
                raise ValueError("Limite de chamadas de ferramentas inválido.")
            allow_filesystem = request.get("allowFilesystem", False)
            allow_filesystem_write = request.get("allowFilesystemWrite", False)
            allow_filesystem_delete = request.get("allowFilesystemDelete", False)
            if not all(
                isinstance(value, bool)
                for value in (
                    allow_filesystem,
                    allow_filesystem_write,
                    allow_filesystem_delete,
                )
            ):
                raise ValueError("A política de acesso ao sistema de arquivos é inválida.")
            if (allow_filesystem_write or allow_filesystem_delete) and not allow_filesystem:
                raise ValueError(
                    "A escrita ou exclusão exige allowFilesystem habilitado."
                )

            allowed_tools = request.get("allowedTools")
            if allowed_tools is not None:
                if (
                    not isinstance(allowed_tools, list)
                    or len(allowed_tools) > 20
                    or any(not isinstance(name, str) or len(name) > 100 for name in allowed_tools)
                ):
                    raise ValueError("Lista de ferramentas do agente inválida.")
                allowed_tools = tuple(dict.fromkeys(allowed_tools))
            else:
                default_tools = ["calculadora", "data_hora", "web_search", "web_fetch"]
                if allow_filesystem:
                    default_tools.append("filesystem_read")
                if allow_filesystem_write:
                    default_tools.append("filesystem_write")
                    default_tools.append("create_spreadsheet")
                if allow_filesystem_delete:
                    default_tools.append("filesystem_delete")
                allowed_tools = tuple(default_tools)

            allow_network = request.get("allowNetwork", False)
            require_confirmation = request.get("requireConfirmation", True)
            if not isinstance(allow_network, bool) or not isinstance(require_confirmation, bool):
                raise ValueError("A política de rede ou confirmação é inválida.")

            provider = OllamaAgentProvider(model=model or AGENT_MODEL)
            allowed_permissions = ["read"]
            if allow_filesystem_write:
                allowed_permissions.append("write")
            if allow_filesystem_delete:
                allowed_permissions.append("delete")
            policy = ToolPolicy(
                allowed_tools=allowed_tools,
                allowed_permissions=tuple(allowed_permissions),
                max_steps=max_steps,
                timeout_seconds=float(max_duration),
                require_confirmation=require_confirmation,
                allow_network=allow_network,
                allow_filesystem=allow_filesystem,
                allow_filesystem_write=allow_filesystem_write,
                allow_filesystem_delete=allow_filesystem_delete,
                max_tool_calls=max_tool_calls,
            )
            runner = AgentRunner(TOOL_REGISTRY)
            result = runner.run_persisted(
                question.strip(),
                provider,
                policy,
                connection,
                conversation_id=conversation_id,
                preset=request.get("preset", "chat"),
                model=provider.model,
            )
            record_agent_audit(
                connection,
                session_id=result.session_id,
                event_type="agent_run",
                status=result.status,
                details={
                    "stepCount": len(result.steps),
                    "toolCalls": sum(step.action == "tool" for step in result.steps),
                    "provider": provider.name,
                    "model": provider.model,
                },
            )
            return _serialize_agent_result(result)

        if action == "agent_tools":
            return [
                {
                    "name": tool.name,
                    "description": tool.description,
                    "category": tool.category,
                    "origin": tool.origin,
                    "permission": tool.permission,
                    "requiresConfirmation": tool.requires_confirmation,
                    "inputSchema": tool.input_schema,
                    "outputSchema": tool.output_schema,
                    "timeoutSeconds": tool.timeout_seconds,
                    "maxOutputBytes": tool.max_output_bytes,
                    "version": tool.version,
                    "offline": tool.offline,
                    "enabled": True,
                    "aliases": list(tool.aliases),
                }
                for tool in TOOL_REGISTRY.available()
            ]

        if action == "prepare_chat":
            question = request.get("question")
            provider = request.get("provider", "ollama")
            if provider not in {"ollama", "gemini"}:
                raise ValueError("Provedor de conversa inválido.")
            if not isinstance(question, str) or not question.strip():
                raise ValueError("A pergunta não pode estar vazia.")
            use_library = request.get("useLibrary", True)
            if not isinstance(use_library, bool):
                raise ValueError("O modo da biblioteca é inválido.")
            include_private_context = request.get("includePrivateContext", True)
            if not isinstance(include_private_context, bool):
                raise ValueError("A autorização de contexto privado é inválida.")
            conversation_id = _conversation_id(request)
            _conversation_exists(connection, conversation_id)
            prompt = question.strip()
            gmail_message_id = request.get("gmailMessageId")
            if gmail_message_id is not None:
                gmail_intent = GmailIntent(
                    "reply",
                    message_id=validate_gmail_message_id(gmail_message_id),
                    max_results=1,
                )
            else:
                gmail_intent = classify_gmail_intent(prompt)
            search_intent = classify_web_search_intent(prompt, provider=provider)
            if request.get("searchRequested") is True:
                search_intent = WebSearchIntent(
                    required=True,
                    query=prompt,
                    resolved_dates=search_intent.resolved_dates,
                    related_queries=search_intent.related_queries,
                )
            web_search_error = None
            try:
                web_sources = search_web_intent(search_intent, search=web_search)
            except WebSearchError as error:
                # Web search is an optional capability: a local search outage must
                # never prevent an ordinary Ollama/Gemini chat response.
                web_sources = []
                web_search_error = str(error)[:500]
            try:
                web_pages, fetch_errors = fetch_relevant_web_pages(prompt, web_sources)
            except WebFetchError as error:
                web_pages, fetch_errors = [], [str(error)[:500]]
            sources = (
                search_library(connection, prompt)
                if use_library and include_private_context
                else []
            )
            memories = []
            if include_private_context:
                legacy_memories = relevant_memories(connection, prompt)
                ranked_items = retrieve_ranked(connection, prompt, limit=8)
                memories = list(dict.fromkeys(
                    [str(item) for item in legacy_memories]
                    + [str(item["content"]) for item in ranked_items]
                ))[:12]
            history = (
                connection.execute(
                    """
                    SELECT role, content FROM conversation_messages
                    WHERE conversation_id = ? ORDER BY id DESC LIMIT ?
                    """,
                    (conversation_id, MAX_CONTEXT_MESSAGES),
                ).fetchall()
                if include_private_context
                else []
            )
            system_prompt = _build_system_prompt(
                memories,
                sources,
                web_sources,
                search_intent.resolved_dates,
                web_pages,
                fetch_errors,
                search_intent.required,
            )
            if web_search_error:
                system_prompt += (
                    "\\n\\nIMPORTANTE — FALHA DE PESQUISA: a pesquisa na internet não pôde ser "
                    "executada nesta solicitação. Não afirme que pesquisou, não invente fontes "
                    "nem apresente informações como atuais. Responda apenas com conhecimento "
                    "disponível no modelo e informe brevemente que a pesquisa web está "
                    "indisponível no momento."
                )
            messages = [{
                "role": "system",
                "content": system_prompt,
            }]
            history_messages = [
                {"role": row["role"], "content": row["content"]}
                for row in reversed(history)
            ]
            messages.extend(limit_history_messages(history_messages))
            messages.append({"role": "user", "content": prompt})
            return {
                "conversationId": conversation_id,
                "question": prompt,
                "messages": messages,
                "sources": sources,
                "webSources": web_sources,
                "webSearchError": web_search_error,
                "gmailIntent": {
                    "action": gmail_intent.action,
                    "query": gmail_intent.query,
                    "messageId": gmail_intent.message_id,
                    "maxResults": gmail_intent.max_results,
                },
            }

        if action == "record_diagnostic":
            values = _diagnostic_values(request)
            with connection:
                connection.execute(
                    """
                    INSERT INTO diagnostic_events
                        (event_type, provider, duration_ms, success, details)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    values,
                )
            return {"recorded": True}

        if action == "diagnostics":
            limit = request.get("limit", 100)
            if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 1000:
                raise ValueError("Limite de diagnóstico inválido.")
            total = connection.execute(
                "SELECT COUNT(*) AS count FROM diagnostic_events"
            ).fetchone()["count"]
            providers = connection.execute(
                """
                SELECT provider, COUNT(*) AS count
                FROM diagnostic_events
                WHERE provider IS NOT NULL
                GROUP BY provider
                """
            ).fetchall()
            average = connection.execute(
                """
                SELECT AVG(duration_ms) AS average_ms
                FROM diagnostic_events
                WHERE success = 1 AND duration_ms IS NOT NULL
                """
            ).fetchone()["average_ms"]
            recent = connection.execute(
                """
                SELECT event_type, provider, duration_ms, success, details, created_at
                FROM diagnostic_events
                ORDER BY id DESC LIMIT ?
                """,
                (limit,),
            ).fetchall()
            return {
                "requests": total,
                "providers": {row["provider"]: row["count"] for row in providers},
                "averageDurationMs": round(float(average or 0), 2),
                "recent": _serialize_rows(recent),
            }

        if action == "clear_diagnostics":
            cursor = connection.execute("DELETE FROM diagnostic_events")
            connection.commit()
            return {"cleared": cursor.rowcount}

        if action == "save_chat":
            conversation_id = _conversation_id(request)
            conversation = _conversation_exists(connection, conversation_id)
            question = request.get("question")
            answer = request.get("answer")
            provider = request.get("provider", "ollama")
            if not isinstance(question, str) or not isinstance(answer, str) or not answer:
                raise ValueError("A resposta da conversa está incompleta.")
            if not isinstance(provider, str) or provider not in {"ollama", "gemini"}:
                raise ValueError("O provedor da resposta é inválido.")
            diagnostic = request.get("diagnostic")
            diagnostic_values = (
                _diagnostic_values(diagnostic) if diagnostic is not None else None
            )
            with connection:
                connection.executemany(
                    """
                    INSERT INTO conversation_messages
                        (conversation_id, role, content, provider)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        (conversation_id, "user", question, None),
                        (conversation_id, "assistant", answer, provider),
                    ),
                )
                title = conversation["title"]
                if title in {"Nova conversa", "Conversa anterior"} and not conversation["is_default"]:
                    title = question[:64].strip() or "Nova conversa"
                connection.execute(
                    """
                    UPDATE conversations SET title = ?, updated_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                    """,
                    (title, conversation_id),
                )
                if conversation["is_default"]:
                    connection.executemany(
                        "INSERT INTO mensagens (role, content) VALUES (?, ?)",
                        (("user", question), ("assistant", answer)),
                    )
                if diagnostic_values is not None:
                    connection.execute(
                        """
                        INSERT INTO diagnostic_events
                            (event_type, provider, duration_ms, success, details)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        diagnostic_values,
                    )
            return {"saved": True}

        if action == "memories":
            return _serialize_rows(list_memories(connection))

        if action == "add_memory":
            content = request.get("content")
            if not isinstance(content, str):
                raise ValueError("Informe o texto da memória.")
            return {"id": add_memory(connection, content)}

        if action == "delete_memory":
            memory_id = request.get("id")
            if isinstance(memory_id, bool) or not isinstance(memory_id, int) or memory_id < 1:
                raise ValueError("Identificador de memória inválido.")
            if not delete_memory(connection, memory_id):
                raise ValueError("Memória não encontrada.")
            return {"deleted": True}

        if action == "notes":
            return _serialize_rows(list_notes(connection))

        if action == "add_note":
            content = request.get("content")
            if not isinstance(content, str):
                raise ValueError("Informe o texto da nota.")
            return {"id": save_note(connection, content)}

        if action == "delete_note":
            note_id = request.get("id")
            if isinstance(note_id, bool) or not isinstance(note_id, int) or note_id < 1:
                raise ValueError("Identificador de nota inválido.")
            if not delete_note(connection, note_id):
                raise ValueError("Nota não encontrada.")
            return {"deleted": True}

        if action == "documents":
            return [dict(document) for document in list_documents(connection)]

        if action == "index_document":
            filename = extract_authorized_filename(str(request.get("filename", "")))
            enable_ocr = request.get("enableOcr", False)
            if not isinstance(enable_ocr, bool):
                raise ValueError("A opção de OCR é inválida.")
            return index_document(connection, filename, enable_ocr=enable_ocr)

        if action == "reindex_library":
            return index_library(connection, force=True)

        if action == "remove_document":
            document_id = request.get("id")
            if isinstance(document_id, bool) or not isinstance(document_id, int) or document_id < 1:
                raise ValueError("Identificador de documento inválido.")
            if not remove_document(connection, document_id):
                raise ValueError("Documento não encontrado.")
            return {"removed": True}

        if action == "search_providers":
            key_names = {
                "tavily": "TAVILY_API_KEY",
                "you": "YOUDOTCOM_API_KEY",
                "serply": "SERPLY_API_KEY",
                "firecrawl": "FIRECRAWL_API_KEY",
            }
            provider_rows = []
            for provider in ("tavily", "you", "serply", "firecrawl", "duckduckgo"):
                configured = provider in {"you", "duckduckgo"}
                if provider in key_names:
                    configured = bool(os.environ.get(key_names[provider], "").strip())
                provider_rows.append({
                    "id": provider,
                    "configured": configured,
                    "requiresKey": provider not in {"you", "duckduckgo"},
                })
            return {
                "precedence": list(configured_provider_precedence()),
                "providers": provider_rows,
            }

        if action == "browser_fetch":
            url = request.get("url")
            if not isinstance(url, str):
                raise ValueError("Informe a URL para leitura.")
            return web_fetch(url)

        if action == "browser_cache_stats":
            from .browser_engine import cache_stats
            return cache_stats()

        if action == "browser_cache_clear":
            from .browser_engine import clear_cache
            return clear_cache()

        if action == "theology_study":
            passage = request.get("passage")
            question = request.get("question", "")
            if not isinstance(passage, str) or not passage.strip() or len(passage) > 500:
                raise ValueError("Informe a referência bíblica para o estudo.")
            if not isinstance(question, str) or len(question) > 2000:
                raise ValueError("Pergunta de estudo inválida.")
            skill = connection.execute(
                "SELECT manifest_json, status FROM installed_skills WHERE name='estudo-teologico'"
            ).fetchone()
            if not skill or skill["status"] != "enabled":
                raise ValueError("Ative a skill Estudo Teológico antes de utilizá-la.")
            manifest = json.loads(skill["manifest_json"])
            instructions = str(manifest.get("instructions", ""))[:5000]
            study_prompt = (
                f"PASSAGEM PARA ESTUDO: {passage.strip()}\\n"
                f"PERGUNTA DO ESTUDANTE: {question.strip() or 'Conduza uma análise exegética inicial.'}\\n\\n"
                f"INSTRUÇÕES DA SKILL:\\n{instructions}\\n\\n"
                "Produza um estudo didático em português. Não invente o conteúdo da passagem, "
                "versículos, hebraico/grego, variantes, bibliografia ou citações. Se não tiver "
                "certeza do texto bíblico exato, peça que ele seja fornecido. Diferencie "
                "observações textuais de inferências teológicas. Não afirme ter consultado "
                "comentários ou fontes externas. Termine com perguntas para o estudante."
            )
            provider = OllamaAgentProvider(model=AGENT_MODEL)
            policy = ToolPolicy(
                allowed_tools=("calculadora", "data_hora"), allowed_permissions=("read",),
                max_steps=min(6, AGENT_MAX_STEPS), timeout_seconds=180,
                require_confirmation=False, allow_network=False, allow_filesystem=False,
                max_tool_calls=8,
            )
            result = AgentRunner(TOOL_REGISTRY).run_persisted(
                study_prompt, provider, policy, connection, preset="theology",
                model=provider.model,
            )
            return {
                "skill": "estudo-teologico", "passage": passage.strip(),
                "question": question.strip(), "status": result.status,
                "sessionId": result.session_id, "answer": result.answer,
                "error": result.error,
                "studyTemplate": [
                    "Delimitação e contexto", "Estrutura e gênero literário",
                    "Observações do texto", "Palavras-chave e línguas originais",
                    "Interpretação e teologia bíblica", "Leituras históricas e objeções",
                    "Aplicações e perguntas para aprofundamento", "Bibliografia e fontes verificáveis",
                ],
            }

        if action == "deep_research_events":
            job_id = request.get("jobId")
            if not isinstance(job_id, str) or not job_id or len(job_id) > 100:
                raise ValueError("Identificador da pesquisa inválido.")
            rows = connection.execute(
                "SELECT sequence, event_type, status, message, payload_json, created_at "
                "FROM deep_research_events WHERE job_id = ? ORDER BY sequence",
                (job_id,),
            ).fetchall()
            return [{
                "sequence": row["sequence"], "type": row["event_type"],
                "status": row["status"], "message": row["message"],
                "payload": json.loads(row["payload_json"]), "createdAt": row["created_at"],
            } for row in rows]

        if action == "deep_research_event":
            job_id = request.get("jobId")
            event = request.get("event")
            if not isinstance(job_id, str) or not job_id or len(job_id) > 100 or not isinstance(event, dict):
                raise ValueError("Evento de pesquisa inválido.")
            sequence = connection.execute(
                "SELECT COALESCE(MAX(sequence), 0) + 1 FROM deep_research_events WHERE job_id = ?",
                (job_id,),
            ).fetchone()[0]
            connection.execute(
                "INSERT INTO deep_research_events (job_id, sequence, event_type, status, message, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
                (job_id, sequence, str(event.get("type", "event"))[:80],
                 str(event.get("status", "info"))[:40], str(event.get("message", ""))[:1000],
                 json.dumps(event, ensure_ascii=False)),
            )
            connection.commit()
            return {"stored": True, "sequence": sequence}

        if action == "deep_research":
            question = request.get("question")
            conversation_id = request.get("conversationId")
            if not isinstance(question, str):
                raise ValueError("Pergunta de Deep Research inválida.")
            limits = request.get("limits", {})
            if not isinstance(limits, dict):
                raise ValueError("Limites de Deep Research inválidos.")
            job_id = request.get("jobId")
            def persist_research_event(event: dict[str, Any]) -> None:
                if isinstance(job_id, str) and job_id:
                    sequence = connection.execute(
                        "SELECT COALESCE(MAX(sequence), 0) + 1 FROM deep_research_events WHERE job_id = ?",
                        (job_id,),
                    ).fetchone()[0]
                    connection.execute(
                        "INSERT INTO deep_research_events (job_id, sequence, event_type, status, message, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
                        (job_id, sequence, str(event.get("type", "event"))[:80],
                         str(event.get("status", "info"))[:40], str(event.get("message", ""))[:1000],
                         json.dumps(event, ensure_ascii=False)),
                    )
                    connection.commit()
                if callable(on_event):
                    on_event(event)

            result = run_deep_research(
                question,
                max_queries=limits.get("queries", 6),
                max_sources=limits.get("sources", 8),
                max_pages=limits.get("pages", 5),
                timeout_seconds=limits.get("timeoutSeconds", 120),
                on_event=persist_research_event,
            )
            cursor = connection.execute(
                """
                INSERT INTO deep_research_reports
                    (conversation_id, question, report_json, sources_json, timeline_json)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    conversation_id if isinstance(conversation_id, int) else None,
                    question,
                    json.dumps(result.report, ensure_ascii=False),
                    json.dumps(result.sources, ensure_ascii=False),
                    json.dumps(result.timeline, ensure_ascii=False),
                ),
            )
            connection.commit()
            record_agent_audit(
                connection,
                session_id=None,
                event_type="deep_research",
                status="completed",
                details={
                    "reportId": cursor.lastrowid,
                    "sourceCount": len(result.sources),
                    "timelineEvents": len(result.timeline),
                },
            )
            return {
                "reportId": cursor.lastrowid,
                "report": result.report,
                "sources": result.sources,
                "timeline": result.timeline,
            }

        if action == "search_web":
            query = request.get("query")
            provider = request.get("provider")
            max_results = request.get("maxResults", 5)
            if not isinstance(query, str):
                raise ValueError("Consulta de pesquisa inválida.")
            if provider is not None and not isinstance(provider, str):
                raise ValueError("Provedor de pesquisa inválido.")
            if isinstance(max_results, bool) or not isinstance(max_results, int):
                raise ValueError("Quantidade de resultados inválida.")
            try:
                result = web_search_detailed(
                    query,
                    max_results,
                    provider=provider or None,
                )
                record_agent_audit(
                    connection,
                    session_id=None,
                    event_type="web_search",
                    status="completed",
                    details={
                        "provider": result["provider"],
                        "fallback": result["fallback"],
                        "attempted": result["attempted"],
                        "resultCount": len(result["results"]),
                    },
                )
                return result
            except (ToolError, WebSearchError) as error:
                record_agent_audit(
                    connection,
                    session_id=None,
                    event_type="web_search",
                    status="error",
                    details={"error": str(error)},
                )
                raise ValueError(str(error)) from error

        if action == "execute_tool":
            name = request.get("name")
            value = request.get("input", "")
            if not isinstance(name, str) or not isinstance(value, str):
                raise ValueError("Ferramenta desconhecida ou entrada inválida.")
            tool = next(
                (
                    item
                    for item in TOOL_REGISTRY.available()
                    if name == item.name or name in item.aliases
                ),
                None,
            )
            if tool is None:
                raise ValueError("Ferramenta desconhecida.")
            if tool.category not in {"calculation", "time", "web"}:
                raise ValueError("Esta ferramenta só pode ser executada pelo modo Agente autorizado.")
            try:
                return {"result": TOOL_REGISTRY.execute(tool.name, value)}
            except ToolError as error:
                raise ValueError(str(error)) from error

        if action == "analyze_spreadsheet":
            filename = request.get("filename")
            if not isinstance(filename, str):
                raise ValueError("Informe o nome do arquivo enviado.")
            return analyze_spreadsheet(filename)

        if action == "create_spreadsheet":
            filename = request.get("filename")
            columns = request.get("columns")
            rows = request.get("rows")
            sheets = request.get("sheets")
            if not isinstance(filename, str):
                raise ValueError("Informe o nome do arquivo para criar a planilha.")
            if sheets is not None:
                if not isinstance(sheets, list):
                    raise ValueError("As abas da planilha são inválidas.")
                return create_spreadsheet(filename, sheets=sheets)
            if not isinstance(columns, list) or not isinstance(rows, list):
                raise ValueError("Informe nome, colunas e linhas para criar a planilha.")
            return create_spreadsheet(filename, columns, rows)

        if action == "analyze_project":
            directory = request.get("directory")
            if not isinstance(directory, str):
                raise ValueError("Informe o caminho da pasta do projeto.")
            return analyze_project(directory)

        raise ValueError("Ação desconhecida.")
    finally:
        connection.close()


def main() -> None:
    try:
        request = json.loads(sys.stdin.readline())
        if not isinstance(request, dict):
            raise ValueError("Requisição inválida.")
        if request.get("action") == "deep_research_stream":
            request["action"] = "deep_research"
            def emit_event(event: dict[str, Any]) -> None:
                print(json.dumps({"type": "event", "event": event}, ensure_ascii=True), flush=True)
            try:
                result = _run_action(request, on_event=emit_event)
                print(json.dumps({"type": "result", "result": result}, ensure_ascii=True), flush=True)
            except Exception as error:
                print(json.dumps({"type": "error", "error": str(error)}, ensure_ascii=True), flush=True)
            return
        result = _run_action(request)
        print(json.dumps({"ok": True, "result": result}, ensure_ascii=True))
    except (ValueError, DocumentError) as error:
        print(json.dumps({"ok": False, "error": str(error), "status": 400}, ensure_ascii=True))
    except VoiceError as error:
        print(json.dumps({"ok": False, "error": str(error), "status": 503}, ensure_ascii=True))
    except WebSearchError as error:
        print(json.dumps({"ok": False, "error": str(error), "status": 503}, ensure_ascii=True))
    except WebFetchError as error:
        print(json.dumps({"ok": False, "error": str(error), "status": 502}, ensure_ascii=True))
    except AssistantError as error:
        print(json.dumps({"ok": False, "error": str(error), "status": 502}, ensure_ascii=True))
    except Exception as error:
        logger.exception("Falha no worker web.")
        print(json.dumps({"ok": False, "error": str(error), "status": 500}, ensure_ascii=True))


if __name__ == "__main__":
    main()
