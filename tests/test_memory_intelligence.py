import unittest
from guilherme_ai.database import connect_database, add_memory_item
from guilherme_ai.memory_intelligence import extract_explicit_memories, retrieve_ranked


class MemoryIntelligenceTests(unittest.TestCase):
    def test_extracts_only_explicit_patterns_and_requires_confirmation(self):
        result = extract_explicit_memories("Meu nome é Guilherme. Prefiro ferramentas locais.")
        self.assertEqual(len(result), 2)
        self.assertTrue(all(item["requiresConfirmation"] for item in result))

    def test_retrieval_ranks_relevant_memory(self):
        connection = connect_database(":memory:")
        try:
            add_memory_item(connection, "O usuário prefere ferramentas locais e privacidade", category="preference")
            add_memory_item(connection, "O usuário gosta de cozinhar", category="interest")
            result = retrieve_ranked(connection, "ferramentas locais privacidade")
            self.assertEqual(result[0]["category"], "preference")
        finally:
            connection.close()

    def test_rejects_empty_query(self):
        connection = connect_database(":memory:")
        try:
            with self.assertRaises(ValueError):
                retrieve_ranked(connection, "")
        finally:
            connection.close()


if __name__ == "__main__":
    unittest.main()
