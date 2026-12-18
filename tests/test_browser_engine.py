import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from pypdf import PdfWriter

from guilherme_ai import browser_engine
from guilherme_ai import tools


class BrowserEngineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database = Path(self.temp.name) / "browser-test.db"
        self.db_patch = patch.object(browser_engine, "DATABASE", self.database)
        self.db_patch.start()
        self.addCleanup(self.db_patch.stop)
        self.dns_patch = patch.object(tools, "_resolve_public_ips", return_value=["93.184.216.34"])
        self.dns_patch.start()
        self.addCleanup(self.dns_patch.stop)

    def test_rejects_pdf_without_extractable_text(self):
        output = io.BytesIO()
        writer = PdfWriter()
        page = writer.add_blank_page(width=300, height=300)
        # A blank PDF is valid but has no extractable text; the engine must fail safely.
        writer.write(output)
        with self.assertRaises(tools.WebFetchError):
            browser_engine.fetch_page(
                "https://example.com/report.pdf",
                request_page=lambda _url, _timeout: (
                    200, {"content-type": "application/pdf"}, output.getvalue()
                ),
                use_cache=False,
            )

    def test_rejects_non_supported_content_type(self):
        with self.assertRaises(tools.WebFetchError):
            browser_engine.fetch_page(
                "https://example.com/file.bin",
                request_page=lambda _url, _timeout: (
                    200, {"content-type": "application/octet-stream"}, b"binary"
                ),
                use_cache=False,
            )


    def test_caches_successful_page_fetches(self):
        body = b"<html><head><title>Cache test</title></head><body>Texto local</body></html>"
        request = unittest.mock.Mock(return_value=(
            200, {"content-type": "text/html; charset=utf-8"}, body
        ))
        with patch.object(tools, "_request_public_page", request):
            first = browser_engine.fetch_page("https://example.com/cache")
            second = browser_engine.fetch_page("https://example.com/cache")
        self.assertEqual(first, second)
        self.assertEqual(request.call_count, 1)
        self.assertEqual(browser_engine.cache_stats()["entries"], 1)

    def test_cache_stats_and_clear(self):
        self.assertEqual(browser_engine.cache_stats()["entries"], 0)
        self.assertEqual(browser_engine.clear_cache()["cleared"], 0)


if __name__ == "__main__":
    unittest.main()
