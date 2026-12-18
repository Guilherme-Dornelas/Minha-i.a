"""Optional local speaker enrollment and verification using Resemblyzer embeddings.

The package/model weights are optional and must be installed explicitly by the user.
Voice identity is a convenience signal, never an authentication factor.
"""
from __future__ import annotations

import json
import math
import os
import sqlite3
import tempfile
import wave
from pathlib import Path
from typing import Any

from .config import DATABASE


def _encoder():
    try:
        from resemblyzer import VoiceEncoder
    except ImportError as error:
        raise RuntimeError("Identificação vocal opcional ausente. Instale requirements-speaker.txt e os pesos locais do Resemblyzer.") from error
    return VoiceEncoder(device="cpu")


def _embedding(audio_path: str) -> list[float]:
    import numpy as np
    from resemblyzer import preprocess_wav
    wav = preprocess_wav(Path(audio_path))
    if len(wav) < 16000:
        raise ValueError("A amostra de voz precisa ter ao menos um segundo.")
    vector = _encoder().embed_utterance(wav)
    norm = float(np.linalg.norm(vector))
    if not norm:
        raise ValueError("Não foi possível extrair características da voz.")
    return [float(value / norm) for value in vector]


def _connection():
    connection = sqlite3.connect(str(DATABASE), timeout=30)
    connection.execute("""CREATE TABLE IF NOT EXISTS speaker_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL UNIQUE,
        embedding_json TEXT NOT NULL,
        samples INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )""")
    connection.commit()
    return connection


def enroll(label: str, audio_path: str) -> dict[str, Any]:
    clean = " ".join(label.split())[:80] if isinstance(label, str) else ""
    if not clean:
        raise ValueError("Informe o nome do perfil vocal.")
    vector = _embedding(audio_path)
    connection = _connection()
    try:
        row = connection.execute("SELECT embedding_json,samples FROM speaker_profiles WHERE label=?", (clean,)).fetchone()
        if row:
            old = json.loads(row[0])
            merged = [((float(a) * int(row[1])) + float(b)) / (int(row[1]) + 1) for a,b in zip(old, vector)]
            norm = math.sqrt(sum(value * value for value in merged)) or 1.0
            merged = [value / norm for value in merged]
            connection.execute("UPDATE speaker_profiles SET embedding_json=?,samples=samples+1,updated_at=CURRENT_TIMESTAMP WHERE label=?", (json.dumps(merged),clean))
            samples = int(row[1]) + 1
        else:
            connection.execute("INSERT INTO speaker_profiles(label,embedding_json) VALUES(?,?)", (clean,json.dumps(vector)))
            samples = 1
        connection.commit()
        return {"label":clean,"samples":samples,"status":"enrolled"}
    finally:
        connection.close()


def identify(audio_path: str, threshold: float = 0.78) -> dict[str, Any]:
    if not 0.5 <= threshold <= 0.99:
        raise ValueError("Limiar de identificação inválido.")
    vector = _embedding(audio_path)
    connection = _connection()
    try:
        rows = connection.execute("SELECT label,embedding_json,samples FROM speaker_profiles").fetchall()
    finally:
        connection.close()
    if not rows:
        return {"identified":False,"label":None,"score":0.0,"reason":"no_profiles"}
    scored=[]
    for label, encoded, samples in rows:
        profile=json.loads(encoded)
        score=sum(float(a)*float(b) for a,b in zip(vector,profile))
        scored.append((score,label,samples))
    score,label,samples=max(scored)
    return {"identified":score >= threshold,"label":label if score >= threshold else None,"score":round(score,4),"threshold":threshold,"samples":samples,"warning":"Identificação aproximada; não use para autenticação ou autorização."}


def list_profiles() -> list[dict[str, Any]]:
    connection=_connection()
    try:
        return [{"label":row[0],"samples":row[1],"created_at":row[2],"updated_at":row[3]} for row in connection.execute("SELECT label,samples,created_at,updated_at FROM speaker_profiles ORDER BY label")]
    finally:
        connection.close()


def delete_profile(label: str) -> bool:
    connection=_connection()
    try:
        cursor=connection.execute("DELETE FROM speaker_profiles WHERE label=?",(label,))
        connection.commit()
        return cursor.rowcount > 0
    finally:
        connection.close()
