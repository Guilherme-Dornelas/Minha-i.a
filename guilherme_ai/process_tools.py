import subprocess
from pathlib import Path
from typing import Callable


class ProcessToolError(ValueError):
    pass


ALLOWED_PROCESSES = {
    "git-status": {
        "executable": "git",
        "args": ["status", "--short", "--branch"],
    },
    "git-diff-stat": {
        "executable": "git",
        "args": ["diff", "--stat"],
    },
    "python-version": {
        "executable": "python",
        "args": ["--version"],
    },
}
MAX_OUTPUT_CHARS = 20_000


def process_run(
    argument: object,
    root: Path,
    *,
    run: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> dict[str, object]:
    if not isinstance(argument, dict):
        raise ProcessToolError("Argumentos do processo inválidos.")
    command = argument.get("command")
    dry_run = argument.get("dryRun", True)
    timeout = argument.get("timeout", 10)
    if command not in ALLOWED_PROCESSES:
        raise ProcessToolError("Comando não permitido.")
    if not isinstance(dry_run, bool) or not isinstance(timeout, int) or not 1 <= timeout <= 30:
        raise ProcessToolError("Parâmetros do processo inválidos.")
    spec = ALLOWED_PROCESSES[command]
    if dry_run:
        return {
            "dryRun": True,
            "command": command,
            "argv": [spec["executable"], *spec["args"]],
        }
    try:
        result = run(
            [spec["executable"], *spec["args"]],
            cwd=str(root),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            shell=False,
            env={
                "SYSTEMROOT": __import__("os").environ.get("SYSTEMROOT", ""),
                "PATH": __import__("os").environ.get("PATH", ""),
                "TEMP": __import__("os").environ.get("TEMP", ""),
            },
        )
    except subprocess.TimeoutExpired as error:
        raise ProcessToolError("O processo excedeu o tempo limite.") from error
    except (OSError, ValueError) as error:
        raise ProcessToolError("Não foi possível iniciar o processo permitido.") from error
    stdout = (result.stdout or "")[:MAX_OUTPUT_CHARS]
    stderr = (result.stderr or "")[:MAX_OUTPUT_CHARS]
    return {
        "dryRun": False,
        "command": command,
        "exitCode": result.returncode,
        "stdout": stdout,
        "stderr": stderr,
    }
