import unittest
from unittest.mock import Mock

from guilherme_ai.model_evaluation import benchmark_model


class ModelEvaluationTests(unittest.TestCase):
    def test_benchmark_reports_metrics_without_claiming_quality(self):
        post = Mock()
        response = Mock()
        response.json.return_value = {"message": {"content": "resposta"}, "eval_count": 10, "eval_duration": 1_000_000_000}
        post.return_value = response
        result = benchmark_model("local-model", post=post)
        self.assertEqual(result["completed"], 3)
        self.assertEqual(result["total"], 3)
        self.assertIn("não mede verdade factual", result["note"])

    def test_invalid_model_is_rejected(self):
        with self.assertRaises(ValueError):
            benchmark_model("")


if __name__ == "__main__":
    unittest.main()
