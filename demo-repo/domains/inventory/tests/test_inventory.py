import unittest
from inventory import reserve_stock


class InventoryReservations(unittest.TestCase):
    def test_duplicate_retry_deducts_once(self):
        reserved, remaining = reserve_stock(["R1", "R1"])
        self.assertEqual(reserved, ["R1"])
        self.assertEqual(remaining, 7)

    def test_second_distinct_reservation_allowed(self):
        reserved, remaining = reserve_stock(["R1", "R2"])
        self.assertEqual(reserved, ["R1", "R2"])
        self.assertEqual(remaining, 4)

    def test_retry_then_second_reservation(self):
        reserved, remaining = reserve_stock(["R1", "R1", "R2"])
        self.assertEqual(reserved, ["R1", "R2"])
        self.assertEqual(remaining, 4)
