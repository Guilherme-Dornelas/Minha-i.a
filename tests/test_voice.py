import base64
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from guilherme_ai.voice import choose_jarvis_voice, synthesize_wav_base64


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
        with tempfile.NamedTemporaryFile(suffix=".wav") as temporary:
            Path(temporary.name).write_bytes(audio)
            with wave.open(temporary.name, "rb") as decoded:
                self.assertEqual(decoded.getframerate(), 16_000)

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


if __name__ == "__main__":
    unittest.main()
