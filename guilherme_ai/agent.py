import json
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeoutError
from dataclasses import dataclass, field
from typing import Callable, Protocol

from .tools import ToolError, ToolRegistry


class AgentError(RuntimeError):
    pass


class AgentCancelled(AgentError):
    pass


class ModelProvider(Protocol):
    name: str

    def decide(self, messages: list[dict[str, str]], tools: list[dict[str, object]]) -> "AgentAction":
        ...


@dataclass(frozen=True)
class ToolPolicy:
    allowed_tools: tuple[str, ...] = ()
    allowed_permissions: tuple[str, ...] = ("read",)
    max_steps: int = 6
    timeout_seconds: float = 60.0
    require_confirmation: bool = True
    allow_network: bool = False
    allow_filesystem: bool = False


@dataclass(frozen=True)
class AgentAction:
    kind: str
    answer: str = ""
    tool: str = ""
    arguments: dict[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class ConfirmationRequest:
    action: str
    tool: str
    arguments: dict[str, object]


@dataclass(frozen=True)
class AgentStep:
    step: int
    action: str
    tool: str = ""
    result_summary: str = ""
    confirmed: bool | None = None


@dataclass(frozen=True)
class AgentResult:
    answer: str
    steps: tuple[AgentStep, ...]
    status: str
    error: str = ""


_SECRET_PATTERNS = (
    re.compile(r"(?i)(api[_ -]?key|token|password|secret)\s*[:=]\s*[^\s,;]+"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]+"),
)


def sanitize_agent_value(value: object, max_bytes: int = 32_768) -> str:
    if isinstance(value, str):
        text = value
    else:
        text = json.dumps(value, ensure_ascii=False, default=str)
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub("[redacted]", text)
    encoded = text.encode("utf-8")
    if len(encoded) > max_bytes:
        text = encoded[:max_bytes].decode("utf-8", errors="ignore")
    return text


class AgentRunner:
    def __init__(
        self,
        registry: ToolRegistry,
        confirmation_handler: Callable[[ConfirmationRequest], bool] | None = None,
    ) -> None:
        self.registry = registry
        self.confirmation_handler = confirmation_handler

    def run(
        self,
        request: str,
        provider: ModelProvider,
        policy: ToolPolicy,
        cancel_event: threading.Event | None = None,
    ) -> AgentResult:
        if not isinstance(request, str) or not request.strip():
            return AgentResult("", (), "failed", "A mensagem não pode estar vazia.")
        if policy.max_steps < 1:
            return AgentResult("", (), "failed", "O limite de etapas deve ser positivo.")

        cancel_event = cancel_event or threading.Event()
        started = time.monotonic()
        messages = [{"role": "user", "content": request.strip()}]
        steps: list[AgentStep] = []
        repeated_calls: dict[str, int] = {}

        tool_definitions = [
            {
                "name": tool.name,
                "description": tool.description,
                "category": tool.category,
                "origin": tool.origin,
                "permission": tool.permission,
                "inputSchema": tool.input_schema,
                "requiresConfirmation": tool.requires_confirmation,
                "offline": tool.offline,
            }
            for tool in self.registry.available()
            if not policy.allowed_tools or tool.name in policy.allowed_tools
        ]

        for step_number in range(1, policy.max_steps + 1):
            if cancel_event.is_set():
                return AgentResult(
                    "Execução cancelada pelo usuário.",
                    tuple(steps),
                    "cancelled",
                    "Cancelado.",
                )
            elapsed = time.monotonic() - started
            remaining = policy.timeout_seconds - elapsed
            if remaining <= 0:
                return AgentResult(
                    "Execução interrompida por atingir o tempo limite.",
                    tuple(steps),
                    "timeout",
                    "Tempo limite excedido.",
                )

            try:
                action = self._run_decision(
                    provider,
                    messages,
                    tool_definitions,
                    remaining,
                    cancel_event,
                )
            except FutureTimeoutError:
                return AgentResult(
                    "Execução interrompida por atingir o tempo limite.",
                    tuple(steps),
                    "timeout",
                    "Tempo limite excedido.",
                )
            except AgentCancelled:
                return AgentResult(
                    "Execução cancelada pelo usuário.",
                    tuple(steps),
                    "cancelled",
                    "Cancelado.",
                )
            except Exception as error:
                message = sanitize_agent_value(error)
                return AgentResult(
                    "Não foi possível concluir esta etapa.",
                    tuple(steps),
                    "failed",
                    message,
                )

            if not isinstance(action, AgentAction):
                return AgentResult(
                    "O modelo retornou uma ação inválida.",
                    tuple(steps),
                    "failed",
                    "A decisão do modelo é inválida.",
                )
            if action.kind == "final":
                answer = sanitize_agent_value(action.answer)
                steps.append(AgentStep(step_number, "final"))
                return AgentResult(answer, tuple(steps), "completed")
            if action.kind != "tool":
                return AgentResult(
                    "O modelo retornou uma ação não reconhecida.",
                    tuple(steps),
                    "failed",
                    "Tipo de ação inválido.",
                )

            try:
                tool = next(
                    item for item in self.registry.available()
                    if item.name == action.tool or action.tool in item.aliases
                )
            except StopIteration:
                message = f"Ferramenta desconhecida: {sanitize_agent_value(action.tool)}"
                steps.append(AgentStep(step_number, "invalid_tool", action.tool))
                return AgentResult(
                    "A ação solicitada não está disponível.",
                    tuple(steps),
                    "failed",
                    message,
                )

            if policy.allowed_tools and tool.name not in policy.allowed_tools:
                return AgentResult(
                    "A ferramenta não está autorizada pela política.",
                    tuple(steps),
                    "failed",
                    f"Permissão negada: {tool.name}",
                )
            if tool.permission not in policy.allowed_permissions:
                return AgentResult(
                    "A operação não está autorizada pela política.",
                    tuple(steps),
                    "failed",
                    f"Permissão negada: {tool.permission}",
                )
            if tool.origin == "internet" and not policy.allow_network:
                return AgentResult(
                    "O uso da internet não está autorizado.",
                    tuple(steps),
                    "failed",
                    "Acesso de rede bloqueado pela política.",
                )
            if tool.category == "filesystem" and not policy.allow_filesystem:
                return AgentResult(
                    "O acesso ao sistema de arquivos não está autorizado.",
                    tuple(steps),
                    "failed",
                    "Acesso ao sistema de arquivos bloqueado pela política.",
                )

            try:
                arguments = self.registry.validate_arguments(tool.name, action.arguments)
            except ToolError as error:
                steps.append(AgentStep(step_number, "invalid_arguments", tool.name))
                return AgentResult(
                    "Os argumentos da ferramenta são inválidos.",
                    tuple(steps),
                    "failed",
                    sanitize_agent_value(error),
                )

            call_key = json.dumps(
                {"tool": tool.name, "arguments": arguments},
                ensure_ascii=False,
                sort_keys=True,
            )
            repeated_calls[call_key] = repeated_calls.get(call_key, 0) + 1
            if repeated_calls[call_key] > 2:
                steps.append(AgentStep(step_number, "repeated_call", tool.name))
                return AgentResult(
                    "Uma chamada repetida foi interrompida.",
                    tuple(steps),
                    "failed",
                    "Loop repetitivo detectado.",
                )

            confirmed: bool | None = None
            if tool.requires_confirmation or policy.require_confirmation:
                if self.confirmation_handler is None:
                    steps.append(AgentStep(step_number, "confirmation_required", tool.name))
                    return AgentResult(
                        "Esta ação requer confirmação antes da execução.",
                        tuple(steps),
                        "confirmation_required",
                        "Confirmação necessária.",
                    )
                else:
                    confirmed = self.confirmation_handler(
                        ConfirmationRequest(
                            action=f"executar_{tool.name}",
                            tool=tool.name,
                            arguments={
                                key: sanitize_agent_value(value, 1_024)
                                for key, value in arguments.items()
                            },
                        )
                    )
                    if not confirmed:
                        steps.append(
                            AgentStep(step_number, "confirmation_denied", tool.name)
                        )
                        return AgentResult(
                            "A ação foi recusada pelo usuário.",
                            tuple(steps),
                            "cancelled",
                            "Confirmação recusada.",
                        )

            try:
                elapsed = time.monotonic() - started
                remaining = policy.timeout_seconds - elapsed
                if remaining <= 0:
                    return AgentResult(
                        "Execução interrompida por atingir o tempo limite.",
                        tuple(steps),
                        "timeout",
                        "Tempo limite excedido.",
                    )
                result = self._run_tool(
                    tool.name,
                    arguments,
                    cancel_event,
                    min(tool.timeout_seconds, remaining),
                )
            except FutureTimeoutError:
                steps.append(AgentStep(step_number, "timeout", tool.name))
                return AgentResult(
                    "A ferramenta excedeu o tempo limite.",
                    tuple(steps),
                    "timeout",
                    f"Timeout da ferramenta: {tool.name}",
                )
            except AgentCancelled:
                return AgentResult(
                    "Execução cancelada pelo usuário.",
                    tuple(steps),
                    "cancelled",
                    "Cancelado.",
                )
            except Exception as error:
                steps.append(AgentStep(step_number, "tool_error", tool.name))
                return AgentResult(
                    "A ferramenta falhou.",
                    tuple(steps),
                    "failed",
                    sanitize_agent_value(error),
                )

            summary = sanitize_agent_value(result, tool.max_output_bytes)
            steps.append(
                AgentStep(step_number, "tool", tool.name, summary[:1_024], confirmed)
            )
            messages.append({
                "role": "tool",
                "content": summary[:tool.max_output_bytes],
            })

        return AgentResult(
            "O limite de etapas foi atingido.",
            tuple(steps),
            "step_limit",
            "Limite de etapas excedido.",
        )

    def _run_decision(
        self,
        provider: ModelProvider,
        messages: list[dict[str, str]],
        tools: list[dict[str, object]],
        timeout_seconds: float,
        cancel_event: threading.Event,
    ) -> AgentAction:
        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(provider.decide, messages, tools)
        try:
            deadline = time.monotonic() + timeout_seconds
            while True:
                if cancel_event.is_set():
                    raise AgentCancelled("Cancelado.")
                try:
                    return future.result(timeout=0.05)
                except FutureTimeoutError:
                    if time.monotonic() >= deadline:
                        raise
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

    def _run_tool(
        self,
        name: str,
        arguments: dict[str, object],
        cancel_event: threading.Event,
        timeout_seconds: float,
    ) -> object:
        if cancel_event.is_set():
            raise AgentCancelled("Cancelado.")
        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(self.registry.execute_payload, name, arguments)
        try:
            deadline = time.monotonic() + timeout_seconds
            while True:
                if cancel_event.is_set():
                    raise AgentCancelled("Cancelado.")
                try:
                    result = future.result(timeout=0.05)
                    if cancel_event.is_set():
                        raise AgentCancelled("Cancelado.")
                    return result
                except FutureTimeoutError:
                    if time.monotonic() >= deadline:
                        raise
        finally:
            executor.shutdown(wait=False, cancel_futures=True)
