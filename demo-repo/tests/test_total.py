import unittest
from ledger import effects


class Totals(unittest.TestCase):
    def test_total(self):
        self.assertEqual(30 * len(effects("AAB")), 60)
