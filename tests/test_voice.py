import base64
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from guilherme_ai.voice import PIPER_VOICE_ID, VoiceError, choose_jarvis_voice, synthesize_wav_base64


class VoiceTests(unittest.TestCase):
    def test_jarvis_profile_prefers_masculine_portuguese_voice(self):
        voices = [
            {"id": "pt-female", "name": "Maria", "languages": ["pt-br"]},
            {"id": "pt-male", "name": "Daniel", "languages": ["pt-br"]},
            {"id": "uk-male", "name": "George", "languages": ["en-gb"]},
        ]
        self.assertEqual(choose_jarvis_voice(voices), "pt-male")

    def test_female_identifier_does_not_match_male_marker(self):
        voices = [
            {"id": "pt-female", "name": "Maria", "languages": ["pt-br"]},
            {"id": "pt-male", "name": "Voice", "languages": ["pt-br"]},
        ]
        self.assertEqual(choose_jarvis_voice(voices), "pt-male")

    def test_jarvis_profile_uses_british_voice_when_portuguese_is_unavailable(self):
        voices = [
            {"id": "uk-male", "name": "George", "languages": ["en-gb"]},
            {"id": "en-us", "name": "Alex", "languages": ["en-us"]},
        ]
        self.assertEqual(choose_jarvis_voice(voices), "uk-male")

    def test_local_synthesis_returns_valid_wav_base64(self):
        class FakeVoice:
            id = "pt-male"
            name = "Daniel"
            languages = [b"\x05pt-br"]

        class FakeEngine:
            def __init__(self):
                self.properties = {"voices": [FakeVoice()]}
                self.selected = None

            def getProperty(self, key):
                return self.properties.get(key)

            def setProperty(self, key, value):
                self.properties[key] = value
                if key == "voice":
                    self.selected = value

            def save_to_file(self, text, filename):
                with wave.open(filename, "wb") as output:
                    output.setnchannels(1)
                    output.setsampwidth(2)
                    output.setframerate(16_000)
                    output.writeframes(b"\x00\x00" * 160)

            def runAndWait(self):
                return None

            def stop(self):
                return None

        engine = FakeEngine()
        fake_module = types.SimpleNamespace(init=lambda: engine)
        with patch.dict(sys.modules, {"pyttsx3": fake_module}):
            result = synthesize_wav_base64("Olá, senhor.", "jarvis")

        audio = base64.b64decode(result["audioBase64"])
        self.assertEqual(result["mimeType"], "audio/wav")
        self.assertEqual(result["voiceId"], "pt-male")
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(audio)
        try:
            with wave.open(str(temporary_path), "rb") as decoded:
                self.assertEqual(decoded.getframerate(), 16_000)
        finally:
            temporary_path.unlink(missing_ok=True)

    def test_synthesis_rejects_unknown_installed_voice(self):
        class FakeVoice:
            id = "pt-male"
            name = "Daniel"
            languages = [b"\x05pt-br"]

        class FakeEngine:
            def getProperty(self, key):
                return [FakeVoice()] if key == "voices" else None

            def setProperty(self, key, value):
                return None

            def stop(self):
                return None

        fake_module = types.SimpleNamespace(init=FakeEngine)
        with patch.dict(sys.modules, {"pyttsx3": fake_module}):
            with self.assertRaisesRegex(ValueError, "não está instalada"):
                synthesize_wav_base64("Olá", "unknown-id")

    def test_piper_profile_generates_local_wav_when_model_is_installed(self):
        test_case = self

        class FakePiperVoice:
            @classmethod
            def load(cls, model_path):
                test_case.assertEqual(model_path, str(model))
                return cls()

            def synthesize_wav(self, text, output, syn_config=None):
                test_case.assertEqual(text, "Olá, senhor.")
                test_case.assertAlmostEqual(syn_config.length_scale, 1.05)
                output.setnchannels(1)
                output.setsampwidth(2)
                output.setframerate(22_050)
                output.writeframes(b"\x00\x00" * 220)

        class FakeSynthesisConfig:
            def __init__(self, **settings):
                self.__dict__.update(settings)

        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "pt_BR-cadu-medium.onnx"
            model.write_bytes(b"fake-model")
            Path(f"{model}.json").write_text("{}", encoding="utf-8")
            fake_module = types.SimpleNamespace(
                PiperVoice=FakePiperVoice,
                SynthesisConfig=FakeSynthesisConfig,
            )
            with patch.dict(sys.modules, {"piper_tts": fake_module}):
                with patch("guilherme_ai.voice.PIPER_VOICE_MODEL_PATH", model):
                    result = synthesize_wav_base64("Olá, senhor.", "jarvis")

        audio = base64.b64decode(result["audioBase64"])
        self.assertEqual(result["voiceId"], PIPER_VOICE_ID)
        self.assertEqual(result["mimeType"], "audio/wav")
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as temporary:
            temporary_path = Path(temporary.name)
            temporary.write(audio)
        try:
            with wave.open(str(temporary_path), "rb") as decoded:
                self.assertEqual(decoded.getframerate(), 22_050)
        finally:
            temporary_path.unlink(missing_ok=True)

    def test_explicit_piper_voice_requires_downloaded_model(self):
        with tempfile.TemporaryDirectory() as directory:
            missing_model = Path(directory) / "missing.onnx"
            with patch("guilherme_ai.voice.PIPER_VOICE_MODEL_PATH", missing_model):
                with self.assertRaisesRegex(VoiceError, "Modelo Piper não encontrado"):
                    synthesize_wav_base64("Olá", PIPER_VOICE_ID)

    def test_jarvis_profile_falls_back_to_system_voice_when_piper_runtime_is_missing(self):
        class FakeVoice:
            id = "pt-male"
            name = "Daniel"
            languages = [b"\x05pt-br"]

        class FakeEngine:
            def getProperty(self, key):
                return [FakeVoice()] if key == "voices" else None

            def setProperty(self, key, value):
                return None

            def save_to_file(self, text, filename):
                with wave.open(filename, "wb") as output:
                    output.setnchannels(1)
                    output.setsampwidth(2)
                    output.setframerate(16_000)
                    output.writeframes(b"\x00\x00" * 160)

            def runAndWait(self):
                return None

            def stop(self):
                return None

        fake_module = types.SimpleNamespace(init=FakeEngine)
        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "pt_BR-cadu-medium.onnx"
            model.write_bytes(b"fake-model")
            Path(f"{model}.json").write_text("{}", encoding="utf-8")
            with patch.dict(sys.modules, {"piper_tts": None, "pyttsx3": fake_module}):
                with patch("guilherme_ai.voice.PIPER_VOICE_MODEL_PATH", model):
                    result = synthesize_wav_base64("Olá, senhor.", "jarvis")

        self.assertEqual(result["voiceId"], "pt-male")
        self.assertEqual(result["mimeType"], "audio/wav")


if __name__ == "__main__":
    unittest.main()
