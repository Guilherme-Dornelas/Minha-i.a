import unittest
from unittest.mock import patch
from guilherme_ai.windows_control import capabilities, launch_app


class WindowsControlTests(unittest.TestCase):
    def test_capabilities_report_platform_without_claiming_availability(self):
        with patch("guilherme_ai.windows_control.platform.system", return_value="Linux"):
            self.assertFalse(capabilities()["available"])

    def test_rejects_apps_outside_allowlist(self):
        with patch("guilherme_ai.windows_control.platform.system", return_value="Windows"):
            with self.assertRaises(ValueError):
                launch_app("powershell.exe", confirmed=True)

    def test_confirmation_required_before_launch(self):
        with patch("guilherme_ai.windows_control.platform.system", return_value="Windows"):
            result = launch_app("notepad.exe")
            self.assertEqual(result["status"], "confirmation_required")


if __name__ == "__main__":
    unittest.main()
