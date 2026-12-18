"""Guarded Windows UI automation. Only a small allowlist is exposed."""
from __future__ import annotations

import platform
from typing import Any


ALLOWED_APPS = {"notepad.exe", "calc.exe", "explorer.exe"}


def capabilities() -> dict[str, Any]:
    return {"available":platform.system()=="Windows","backend":"pywinauto-uia","allowedApps":sorted(ALLOWED_APPS),"requiresConfirmation":True,"arbitraryShell":False}


def launch_app(app: str, *, confirmed: bool = False) -> dict[str, Any]:
    if platform.system() != "Windows":
        raise RuntimeError("O controle nativo de janelas está disponível somente no Windows.")
    normalized=app.strip().lower() if isinstance(app,str) else ""
    if normalized not in ALLOWED_APPS:
        raise ValueError("Aplicativo fora da lista permitida.")
    if confirmed is not True:
        return {"status":"confirmation_required","app":normalized,"message":"Confirme a abertura deste aplicativo."}
    try:
        from pywinauto import Application
    except ImportError as error:
        raise RuntimeError("Automação opcional ausente. Instale requirements-windows.txt.") from error
    application=Application(backend="uia").start(normalized)
    return {"status":"launched","app":normalized,"pid":application.process}


def list_windows() -> list[dict[str, Any]]:
    if platform.system() != "Windows":
        raise RuntimeError("O controle nativo de janelas está disponível somente no Windows.")
    try:
        from pywinauto import Desktop
    except ImportError as error:
        raise RuntimeError("Automação opcional ausente. Instale requirements-windows.txt.") from error
    result=[]
    for window in Desktop(backend="uia").windows():
        try:
            title=window.window_text().strip()
            if title:
                result.append({"title":title[:200],"processId":window.process_id(),"visible":bool(window.is_visible())})
        except Exception:
            continue
    return result[:100]


def focus_window(title_contains: str, *, confirmed: bool = False) -> dict[str, Any]:
    if platform.system() != "Windows":
        raise RuntimeError("O controle nativo de janelas está disponível somente no Windows.")
    query=title_contains.strip().casefold() if isinstance(title_contains,str) else ""
    if not query or len(query)>100:
        raise ValueError("Informe parte do título da janela.")
    if not confirmed:
        return {"status":"confirmation_required","titleContains":query}
    try:
        from pywinauto import Desktop
    except ImportError as error:
        raise RuntimeError("Automação opcional ausente. Instale requirements-windows.txt.") from error
    matches=[window for window in Desktop(backend="uia").windows() if query in window.window_text().casefold()]
    if not matches:
        raise ValueError("Nenhuma janela corresponde ao título informado.")
    matches[0].set_focus()
    return {"status":"focused","title":matches[0].window_text()[:200]}
