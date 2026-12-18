import threading
import unittest
from unittest.mock import patch

from guilherme_ai.deep_research import run_deep_research


class DeepResearchTests(unittest.TestCase):
    def test_rejects_invalid_question_and_limits(self):
        with self.assertRaises(ValueError):
            run_deep_research(" ")
        with self.assertRaises(ValueError):
            run_deep_research("pergunta", max_hops=9)

    @patch("guilherme_ai.deep_research._model_json")
    @patch("guilherme_ai.deep_research._next_hop", return_value=[])
    @patch("guilherme_ai.deep_research.web_fetch")
    @patch("guilherme_ai.deep_research.web_search_detailed")
    @patch("guilherme_ai.deep_research._plan_queries", return_value=["consulta A", "consulta B"])
    def test_runs_queries_in_parallel_and_emits_events(
        self, _planner, search, fetch, _next, model_json
    ):
        search.side_effect = lambda query, limit: {
            "provider": "duckduckgo", "fallback": False,
            "results": [{
                "title": query, "url": f"https://example.com/{query[-1]}",
                "description": "resultado",
            }],
        }
        fetch.side_effect = lambda url: {
            "title": "Fonte " + url[-1], "url": url,
            "publishedAt": "", "content": "Evidência verificável.",
        }
        model_json.return_value = {
            "resumoExecutivo": "Resumo", "desenvolvimento": "Desenvolvimento",
            "evidencias": [], "divergencias": [], "limitacoes": "",
            "conclusoes": ["Conclusão"],
        }
        events = []
        result = run_deep_research(
            "Pergunta de teste", max_queries=2, max_sources=4, max_pages=2,
            on_event=events.append,
        )
        self.assertEqual(search.call_count, 2)
        self.assertEqual(len(result.report["metodologia"]["consultas"]), 2)
        self.assertEqual(result.report["resumoExecutivo"], "Resumo")
        self.assertTrue(any(event["type"] == "search_batch" for event in events))
        self.assertEqual(events[-1]["type"], "completed")

    @patch("guilherme_ai.deep_research._model_json")
    @patch("guilherme_ai.deep_research._next_hop", side_effect=[["consulta nova"], []])
    @patch("guilherme_ai.deep_research.web_fetch")
    @patch("guilherme_ai.deep_research.web_search_detailed")
    @patch("guilherme_ai.deep_research._plan_queries", return_value=["consulta inicial"])
    def test_investigates_a_second_hop(
        self, _planner, search, fetch, next_hop, model_json
    ):
        search.return_value = {
            "provider": "duckduckgo", "fallback": False,
            "results": [{
                "title": "Fonte", "url": "https://example.com/source",
                "description": "resultado",
            }],
        }
        fetch.return_value = {
            "title": "Fonte", "url": "https://example.com/source",
            "publishedAt": "", "content": "Evidência.",
        }
        model_json.return_value = {
            "resumoExecutivo": "Resumo", "desenvolvimento": "",
            "evidencias": [], "divergencias": [], "limitacoes": "",
            "conclusoes": [],
        }
        result = run_deep_research(
            "Pergunta", max_queries=2, max_sources=4, max_pages=2, max_hops=1,
        )
        self.assertEqual(search.call_count, 2)
        self.assertEqual(result.report["metodologia"]["rodadas"], 2)

    def test_honors_cancellation_before_network_work(self):
        cancellation = threading.Event()
        cancellation.set()
        with self.assertRaises(InterruptedError):
            run_deep_research("Pergunta", cancel_event=cancellation)


if __name__ == "__main__":
    unittest.main()
