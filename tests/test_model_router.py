import unittest
from unittest.mock import Mock

from guilherme_ai.model_router import ModelCandidate, discover_models, route_model


class ModelRouterTests(unittest.TestCase):
    def test_fast_task_prefers_smallest_installed_model(self):
        models = [ModelCandidate("small", 2), ModelCandidate("large", 8)]
        route = route_model("chat", models=models, memory_budget_bytes=10)
        self.assertEqual(route.model, "small")

    def test_reasoning_prefers_largest_model_within_budget(self):
        models = [ModelCandidate("small", 2), ModelCandidate("medium", 5), ModelCandidate("large", 9)]
        route = route_model("reasoning", models=models, memory_budget_bytes=6)
        self.assertEqual(route.model, "medium")

    def test_preference_only_used_when_installed(self):
        models = [ModelCandidate("small", 2)]
        self.assertEqual(route_model("coding", models=models, preferred="missing").model, "small")
        self.assertEqual(route_model("coding", models=models, preferred="small").model, "small")

    def test_fallback_when_no_models_are_installed(self):
        self.assertEqual(route_model("chat", models=[], fallback="guilherme-ai").model, "guilherme-ai")

    def test_discovery_parses_ollama_tags(self):
        get = Mock()
        response = Mock()
        response.json.return_value = {"models": [{"name": "llama3.2:3b", "size": 123, "details": {"parameter_size": "3B", "quantization_level": "Q4_K_M"}}]}
        get.return_value = response
        models = discover_models(get=get)
        self.assertEqual(models[0].name, "llama3.2:3b")
        self.assertEqual(models[0].quantization, "Q4_K_M")


if __name__ == "__main__":
    unittest.main()
