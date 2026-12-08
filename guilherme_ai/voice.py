from __future__ import annotations

import base64
import os
import re
import tempfile
import wave
from pathlib import Path
from typing import Any

from .config import PIPER_VOICE_MODEL_PATH, VOICE_MODEL_DIR


class VoiceError(RuntimeError):
    """Raised when local speech input or output is unavailable."""


PIPER_VOICE_ID = "piper:pt_BR-cadu-medium"
PIPER_VOICE_NAME = "Cadu · Piper · português brasileiro"


def listen_once(
    model_path: Path = VOICE_MODEL_DIR,
    duration_seconds: int = 7,
) -> str:
    if not 1 <= duration_seconds <= 30:
        raise ValueError("A duração de gravação deve estar entre 1 e 30 segundos.")
    if not model_path.is_dir():
        raise VoiceError(
            f"Modelo de voz não encontrado em '{model_path}'. "
            "Consulte o README para instalar o modelo Vosk em português."
        )
    try:
        import sounddevice as sd
        from vosk import KaldiRecognizer, Model
    except ImportError as error:
        raise VoiceError(
            "Voz opcional ausente. Instale com "
            "'.venv\\Scripts\\python.exe -m pip install -r requirements-voice.txt'."
        ) from error

    try:
        model = Model(str(model_path))
        sample_rate = 16000
        audio = sd.rec(
            int(duration_seconds * sample_rate),
            samplerate=sample_rate,
            channels=1,
            dtype="int16",
        )
        sd.wait()
        recognizer = KaldiRecognizer(model, sample_rate)
        recognizer.AcceptWaveform(audio.tobytes())
        import json

        text = json.loads(recognizer.FinalResult()).get("text", "").strip()
    except Exception as error:
        raise VoiceError(f"Falha ao capturar ou reconhecer áudio: {error}") from error
    if not text:
        raise VoiceError("Nenhuma fala inteligível foi reconhecida.")
    return text


def _language_tags(voice: Any) -> list[str]:
    tags: list[str] = []
    for value in getattr(voice, "languages", []) or []:
        if isinstance(value, bytes):
            value = value.decode("utf-8", errors="ignore")
        text = str(value).lower().replace("_", "-")
        tags.extend(re.findall(r"[a-z]{2,3}(?:-[a-z]{2,4})?", text))
    return list(dict.fromkeys(tags))


def _voice_record(voice: Any) -> dict[str, Any]:
    return {
        "id": str(getattr(voice, "id", "")),
        "name": str(getattr(voice, "name", "Voz do sistema")),
        "languages": _language_tags(voice),
    }


def choose_jarvis_voice(voices: list[dict[str, Any]]) -> str | None:
    """Prefer an intelligible Brazilian Portuguese voice with a low, calm profile."""
    if not voices:
        return None

    male_cues = ("daniel", "david", "george", "guy", "brian", "antonio", "ricardo")

    def score(voice: dict[str, Any]) -> tuple[int, int, int]:
        languages = [str(tag).lower().replace("_", "-") for tag in voice.get("languages", [])]
        identity = f"{voice.get('name', '')} {voice.get('id', '')}".lower()
        is_masculine = int(
            any(cue in identity for cue in male_cues)
            or re.search(r"(?<![a-z])male(?![a-z])", identity) is not None
        )
        portuguese = int(any(tag.startswith("pt-br") for tag in languages)) * 3
        portuguese += int(not portuguese and any(tag.startswith("pt") for tag in languages)) * 2
        british = int(any(tag.startswith("en-gb") for tag in languages))
        return (portuguese + british, is_masculine, int(bool(voice.get("id"))))

    selected = max(voices, key=score)
    return str(selected.get("id") or "") or None


def _piper_model_ready() -> bool:
    config_path = Path(f"{PIPER_VOICE_MODEL_PATH}.json")
    return PIPER_VOICE_MODEL_PATH.is_file() and config_path.is_file()


def _piper_runtime_ready() -> bool:
    try:
        import piper_tts
    except ImportError:
        return False
    return hasattr(piper_tts, "PiperVoice") and hasattr(piper_tts, "SynthesisConfig")


def _piper_voice_record() -> dict[str, Any]:
    return {
        "id": PIPER_VOICE_ID,
        "name": PIPER_VOICE_NAME,
        "languages": ["pt-br"],
    }


def list_system_voices() -> dict[str, Any]:
    voices: list[dict[str, Any]] = []
    piper_ready = _piper_model_ready() and _piper_runtime_ready()
    if piper_ready:
        voices.append(_piper_voice_record())

    try:
        import pyttsx3
    except ImportError as error:
        if not voices:
            raise VoiceError(
                "Síntese de voz opcional ausente. Instale com "
                "'.venv\\Scripts\\python.exe -m pip install -r requirements-voice.txt'."
            ) from error
    else:
        engine = None
        try:
            engine = pyttsx3.init()
            voices.extend(_voice_record(voice) for voice in (engine.getProperty("voices") or []))
        except Exception as error:
            if not voices:
                raise VoiceError(f"Não foi possível listar as vozes instaladas: {error}") from error
        finally:
            if engine is not None:
                try:
                    engine.stop()
                except Exception:
                    pass

    jarvis_voice_id = PIPER_VOICE_ID if piper_ready else choose_jarvis_voice(voices)
    return {"voices": voices, "jarvisVoiceId": jarvis_voice_id}


def _valid_wav(audio: bytes) -> bool:
    return len(audio) >= 44 and audio.startswith(b"RIFF") and audio[8:12] == b"WAVE"


def _piper_setup_message() -> str:
    return (
        "Modelo Piper não encontrado. Instale piper-tts e baixe pt_BR-cadu-medium; "
        "consulte a seção de voz local no README."
    )


def _synthesize_piper(text: str) -> dict[str, str]:
    if not _piper_model_ready():
        raise VoiceError(_piper_setup_message())
    try:
        from piper_tts import PiperVoice, SynthesisConfig
    except ImportError as error:
        raise VoiceError(
            "Motor Piper ausente. Instale com "
            "'.venv\\Scripts\\python.exe -m pip install -r requirements-piper.txt'."
        ) from error

    descriptor, temporary_path = tempfile.mkstemp(prefix="guilherme-piper-", suffix=".wav")
    os.close(descriptor)
    try:
        voice = PiperVoice.load(str(PIPER_VOICE_MODEL_PATH))
        config = SynthesisConfig(
            length_scale=1.05,
            noise_scale=0.5,
            noise_w_scale=0.333,
            sentence_silence=0.15,
        )
        with wave.open(temporary_path, "wb") as wav_file:
            voice.synthesize_wav(text, wav_file, syn_config=config)
        audio = Path(temporary_path).read_bytes()
        if not _valid_wav(audio):
            raise VoiceError("O Piper não gerou um arquivo WAV válido.")
        return {
            "audioBase64": base64.b64encode(audio).decode("ascii"),
            "mimeType": "audio/wav",
            "voiceId": PIPER_VOICE_ID,
        }
    except VoiceError:
        raise
    except Exception as error:
        raise VoiceError(f"Falha na síntese Piper local: {error}") from error
    finally:
        Path(temporary_path).unlink(missing_ok=True)


def _synthesize_system_voice(text: str, voice_id: str | None) -> dict[str, str]:
    try:
        import pyttsx3
    except ImportError as error:
        raise VoiceError(
            "Síntese de voz opcional ausente. Instale com "
            "'.venv\\Scripts\\python.exe -m pip install -r requirements-voice.txt'."
        ) from error

    engine = None
    temporary_path: str | None = None
    try:
        engine = pyttsx3.init()
        voices = [_voice_record(voice) for voice in (engine.getProperty("voices") or [])]
        selected_id = voice_id if voice_id and voice_id != "jarvis" else choose_jarvis_voice(voices)
        if voice_id and voice_id != "jarvis" and not any(v["id"] == voice_id for v in voices):
            raise ValueError("A voz escolhida não está instalada neste computador.")
        if selected_id:
            engine.setProperty("voice", selected_id)
        engine.setProperty("rate", 175)
        descriptor, temporary_path = tempfile.mkstemp(prefix="guilherme-voice-", suffix=".wav")
        os.close(descriptor)
        engine.save_to_file(text.strip(), temporary_path)
        engine.runAndWait()
        audio = Path(temporary_path).read_bytes()
        if not _valid_wav(audio):
            raise VoiceError("O mecanismo de voz local não gerou um arquivo WAV válido.")
        return {
            "audioBase64": base64.b64encode(audio).decode("ascii"),
            "mimeType": "audio/wav",
            "voiceId": selected_id or "",
        }
    except (ValueError, VoiceError):
        raise
    except Exception as error:
        raise VoiceError(f"Falha na síntese de voz local: {error}") from error
    finally:
        if engine is not None:
            try:
                engine.stop()
            except Exception:
                pass
        if temporary_path:
            Path(temporary_path).unlink(missing_ok=True)


def synthesize_wav_base64(text: str, voice_id: str | None = None) -> dict[str, str]:
    """Synthesize locally and return a WAV payload for browser playback/visualization."""
    if not isinstance(text, str) or not text.strip() or len(text) > 8_000:
        raise ValueError("O texto para síntese deve ter entre 1 e 8.000 caracteres.")
    clean_text = text.strip()
    if voice_id == PIPER_VOICE_ID or (
        voice_id in (None, "jarvis") and _piper_model_ready() and _piper_runtime_ready()
    ):
        return _synthesize_piper(clean_text)
    if voice_id and voice_id.startswith("piper:"):
        raise ValueError("A voz Piper escolhida não está instalada neste computador.")
    return _synthesize_system_voice(clean_text, voice_id)


def speak(text: str) -> None:
    """Speak text immediately using the best matching installed system voice."""
    try:
        import pyttsx3
    except ImportError as error:
        raise VoiceError(
            "Síntese de voz opcional ausente. Instale com "
            "'.venv\\Scripts\\python.exe -m pip install -r requirements-voice.txt'."
        ) from error
    try:
        engine = pyttsx3.init()
        voices = [_voice_record(voice) for voice in (engine.getProperty("voices") or [])]
        selected_id = choose_jarvis_voice(voices)
        if selected_id:
            engine.setProperty("voice", selected_id)
        engine.setProperty("rate", 175)
        engine.say(text)
        engine.runAndWait()
    except Exception as error:
        raise VoiceError(f"Falha na síntese de voz local: {error}") from error
