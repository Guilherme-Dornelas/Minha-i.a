import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATABASE = Path(os.environ.get("GUILHERME_AI_DATABASE", PROJECT_ROOT / "memory.db"))
KNOWLEDGE_DIR = Path(os.environ.get("GUILHERME_AI_LIBRARY", PROJECT_ROOT / "biblioteca"))
VOICE_MODEL_DIR = Path(os.environ.get(
    "GUILHERME_AI_VOICE_MODEL",
    PROJECT_ROOT / "models" / "vosk-model-small-pt-0.3",
))
PIPER_VOICE_MODEL_PATH = Path(
    os.environ.get("GUILHERME_AI_PIPER_MODEL")
    or PROJECT_ROOT / "models" / "voices" / "pt_BR-cadu-medium.onnx"
)

OLLAMA_BASE_URL = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
CHAT_URL = f"{OLLAMA_BASE_URL}/api/chat"
EMBED_URL = f"{OLLAMA_BASE_URL}/api/embed"
SEARXNG_SEARCH_URL = os.environ.get(
    "SEARXNG_URL",
    "http://127.0.0.1:8080/search",
).rstrip("/")
MODEL = os.environ.get("GUILHERME_AI_MODEL", "guilherme-ai")
EMBED_MODEL = os.environ.get("GUILHERME_AI_EMBED_MODEL", "nomic-embed-text")
WEB_SEARCH_TIMEOUT_SECONDS = 8
WEB_SEARCH_MAX_RESULTS = 5
WEB_SEARCH_MAX_ALLOWED_RESULTS = 10
WEB_FETCH_TIMEOUT_SECONDS = 8
WEB_FETCH_MAX_BYTES = 1_000_000
WEB_FETCH_MAX_CHARS = 12_000
WEB_FETCH_MAX_REDIRECTS = 3

MAX_CONTEXT_MESSAGES = 6
MAX_CONTEXT_MEMORIES = 5
MAX_MEMORIES = 10
MODEL_KEEP_ALIVE = os.environ.get("GUILHERME_AI_MODEL_KEEP_ALIVE", "2m")
AGENT_MODEL = os.environ.get("GUILHERME_AI_AGENT_MODEL", MODEL)
def _positive_environment_integer(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, str(default)))
    except ValueError as error:
        raise ValueError(f"{name} deve ser um inteiro positivo.") from error
    if value < 1:
        raise ValueError(f"{name} deve ser um inteiro positivo.")
    return value


AGENT_MAX_STEPS = _positive_environment_integer("AGENT_MAX_STEPS", 50)
AGENT_MAX_DURATION_SECONDS = _positive_environment_integer("AGENT_MAX_DURATION_SECONDS", 900)
AGENT_MAX_TOOL_CALLS = _positive_environment_integer("AGENT_MAX_TOOL_CALLS", 100)
AGENT_MAX_PARALLEL_AGENTS = _positive_environment_integer("AGENT_MAX_PARALLEL_AGENTS", 4)
AGENT_AUTONOMY_ENABLED = os.environ.get("AGENT_AUTONOMY_ENABLED", "false").casefold() == "true"
MEMORY_MAX_ITEMS = _positive_environment_integer("MEMORY_MAX_ITEMS", 10000)
MEMORY_RETENTION_DAYS = _positive_environment_integer("MEMORY_RETENTION_DAYS", 365)
MEMORY_AUTO_SAVE = os.environ.get("MEMORY_AUTO_SAVE", "false").casefold() == "true"
AGENT_GMAIL_AUTO_SEND = os.environ.get("AGENT_GMAIL_AUTO_SEND", "false").casefold() == "true"
AGENT_GMAIL_DAILY_SEND_LIMIT = _positive_environment_integer("AGENT_GMAIL_DAILY_SEND_LIMIT", 10)
AGENT_GMAIL_ALLOWED_RECIPIENTS = tuple(
    value.strip().lower()
    for value in os.environ.get("AGENT_GMAIL_ALLOWED_RECIPIENTS", "").split(",")
    if value.strip()
)


MAX_MODEL_CONTEXT_TOKENS = _positive_environment_integer(
    "GUILHERME_AI_MAX_CONTEXT_TOKENS",
    4096,
)
MAX_CLASSIFIER_CONTEXT_TOKENS = _positive_environment_integer(
    "GUILHERME_AI_MAX_CLASSIFIER_CONTEXT_TOKENS",
    2048,
)
MAX_CONTEXT_HISTORY_CHARS = _positive_environment_integer(
    "GUILHERME_AI_MAX_HISTORY_CHARS",
    1600,
)
MAX_RESOURCE_HISTORY_ROWS = _positive_environment_integer(
    "GUILHERME_AI_MAX_RESOURCE_HISTORY_ROWS",
    1000,
)
CHUNK_SIZE = 900
CHUNK_OVERLAP = 120
TOP_K = 4
try:
    MIN_SIMILARITY = float(os.environ.get("GUILHERME_AI_MIN_SIMILARITY", "0.60"))
except ValueError as error:
    raise ValueError("GUILHERME_AI_MIN_SIMILARITY deve ser um número entre -1 e 1.") from error
if not -1 <= MIN_SIMILARITY <= 1:
    raise ValueError("GUILHERME_AI_MIN_SIMILARITY deve estar entre -1 e 1.")
EMBED_BATCH_SIZE = 16
