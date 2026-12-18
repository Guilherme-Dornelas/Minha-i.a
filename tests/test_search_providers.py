import os
import unittest
from unittest.mock import Mock, patch

from guilherme_ai.search_providers import (
    SearchProviderError,
    configured_provider_precedence,
    search,
)


class SearchProviderTests(unittest.TestCase):
    def test_precedence_defaults_and_configuration(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("NENO_SEARCH_PROVIDERS", None)
            self.assertEqual(
                configured_provider_precedence(),
                ("tavily", "you", "serply", "firecrawl", "duckduckgo"),
            )
        with patch.dict(os.environ, {"NENO_SEARCH_PROVIDERS": "duckduckgo, tavily, duckduckgo"}, clear=False):
            self.assertEqual(
                configured_provider_precedence(),
                ("duckduckgo", "tavily"),
            )

    def test_manual_provider_fallbacks_to_duckduckgo(self):
        with patch.dict(
            os.environ,
            {
                "TAVILY_API_KEY": "",
                "NENO_SEARCH_PROVIDERS": "tavily,duckduckgo",
            },
            clear=False,
        ), patch(
            "guilherme_ai.search_providers._tavily",
            side_effect=SearchProviderError("sem chave"),
        ), patch(
            "guilherme_ai.search_providers._duckduckgo",
            return_value=[{
                "title": "Resultado",
                "url": "https://example.com/page",
                "description": "Descrição",
            }],
        ):
            result = search("consulta", 5)

        self.assertEqual(result.provider, "duckduckgo")
        self.assertTrue(result.fallback)
        self.assertEqual(result.attempted[0], "tavily")
        self.assertEqual(result.results[0]["url"], "https://example.com/page")

    def test_private_search_urls_are_removed(self):
        from guilherme_ai.search_providers import normalize_results

        result = normalize_results([
            {"title": "Interno", "url": "http://127.0.0.1/private", "description": "x"},
            {"title": "Público", "url": "https://example.com/page", "description": "x"},
            {"title": "Duplicado", "url": "https://example.com/page", "description": "y"},
        ], 10)
        self.assertEqual(result, [{
            "title": "Público",
            "url": "https://example.com/page",
            "description": "x",
        }])

    def test_missing_manual_key_reports_error(self):
        with patch.dict(os.environ, {"TAVILY_API_KEY": ""}, clear=False):
            with self.assertRaisesRegex(SearchProviderError, "Nenhum provedor"):
                search("consulta", 5, provider="tavily")


if __name__ == "__main__":
    unittest.main()
