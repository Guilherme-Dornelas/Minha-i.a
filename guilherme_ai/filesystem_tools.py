import difflib
import os
import shutil
import tempfile
from uuid import uuid4
from pathlib import Path


SENSITIVE_NAMES = {
    ".env",
    "credentials.json",
    "secrets.json",
    "id_rsa",
    "id_ed25519",
    "memory.db",
}
MAX_FILE_BYTES = 1_000_000


class FilesystemToolError(ValueError):
    pass


def resolve_sandbox_path(argument: object, root: Path) -> Path:
    if not isinstance(argument, str) or not argument.strip():
        raise FilesystemToolError("Caminho inválido.")
    root = root.resolve()
    candidate = (root / argument).resolve() if not Path(argument).is_absolute() else Path(argument).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as error:
        raise FilesystemToolError("O caminho está fora do sandbox permitido.") from error
    if candidate.name.casefold() in SENSITIVE_NAMES or ".env" in candidate.name.casefold():
        raise FilesystemToolError("Arquivos sensíveis são bloqueados.")
    if ".trash" in (part.casefold() for part in candidate.relative_to(root).parts):
        raise FilesystemToolError("A lixeira lógica é reservada.")
    if candidate.exists() and candidate.is_symlink():
        raise FilesystemToolError("Symlinks não são permitidos.")
    return candidate


def filesystem_read(argument: object, root: Path) -> dict[str, object]:
    path = resolve_sandbox_path(argument if isinstance(argument, str) else argument.get("path") if isinstance(argument, dict) else None, root)
    if not path.is_file():
        raise FilesystemToolError("Arquivo não encontrado.")
    if path.stat().st_size > MAX_FILE_BYTES:
        raise FilesystemToolError("Arquivo excede o limite de leitura.")
    return {
        "path": str(path.relative_to(root.resolve())),
        "content": path.read_text(encoding="utf-8", errors="replace")[:MAX_FILE_BYTES],
    }


def filesystem_write_preview(argument: object, root: Path) -> dict[str, object]:
    if not isinstance(argument, dict):
        raise FilesystemToolError("Argumentos de escrita inválidos.")
    path = resolve_sandbox_path(argument.get("path"), root)
    content = argument.get("content")
    dry_run = argument.get("dryRun")
    if not isinstance(content, str) or len(content.encode("utf-8")) > MAX_FILE_BYTES:
        raise FilesystemToolError("Conteúdo inválido ou acima do limite.")
    if not isinstance(dry_run, bool):
        raise FilesystemToolError("O modo dry-run é inválido.")
    if path.exists() and not path.is_file():
        raise FilesystemToolError("O destino não é um arquivo.")
    if path.is_file() and path.stat().st_size > MAX_FILE_BYTES:
        raise FilesystemToolError("Arquivo existente excede o limite.")
    before = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""
    diff = "\n".join(difflib.unified_diff(
        before.splitlines(),
        content.splitlines(),
        fromfile=str(path.relative_to(root.resolve())),
        tofile=str(path.relative_to(root.resolve())),
        lineterm="",
    ))
    if dry_run:
        return {"path": str(path.relative_to(root.resolve())), "dryRun": True, "diff": diff[:MAX_FILE_BYTES]}
    path.parent.mkdir(parents=True, exist_ok=True)
    backup_path: Path | None = None
    if path.is_file():
        trash = root.resolve() / ".trash"
        if trash.is_symlink():
            raise FilesystemToolError("A lixeira lógica não pode ser um symlink.")
        trash.mkdir(parents=True, exist_ok=True)
        try:
            trash.resolve().relative_to(root.resolve())
        except ValueError as error:
            raise FilesystemToolError("A lixeira lógica está fora do sandbox.") from error
        backup_path = trash / f"{path.name}.{uuid4().hex}.backup"
        shutil.copy2(path, backup_path)

    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(content)
            temporary.flush()
            os.fsync(temporary.fileno())
        os.replace(temporary_path, path)
    except OSError:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
        raise

    result: dict[str, object] = {
        "path": str(path.relative_to(root.resolve())),
        "dryRun": False,
        "diff": diff[:MAX_FILE_BYTES],
    }
    if backup_path is not None:
        result["backupPath"] = str(backup_path.relative_to(root.resolve()))
    return result


def filesystem_delete_trash(argument: object, root: Path) -> dict[str, object]:
    path = resolve_sandbox_path(argument if isinstance(argument, str) else argument.get("path") if isinstance(argument, dict) else None, root)
    if not path.is_file():
        raise FilesystemToolError("Arquivo não encontrado.")
    trash = root / ".trash"
    trash.mkdir(parents=True, exist_ok=True)
    target = trash / path.name
    suffix = 1
    while target.exists():
        target = trash / f"{path.stem}.{suffix}{path.suffix}"
        suffix += 1
    os.replace(path, target)
    return {"path": str(path.relative_to(root.resolve())), "trashPath": str(target.relative_to(root.resolve()))}
