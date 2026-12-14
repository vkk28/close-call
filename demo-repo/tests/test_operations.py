import unittest
from ledger import effects


class Operations(unittest.TestCase):
    def test_retry(self):
        self.assertEqual(effects("AA"), "A")

    def test_second(self):
        self.assertEqual(effects("AB"), "AB")

    def test_both(self):
        self.assertEqual(effects("AAB"), "AB")
