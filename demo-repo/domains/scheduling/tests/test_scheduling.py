import unittest
from scheduling import schedule_appointments


class RecurringSchedule(unittest.TestCase):
    def test_spring_dst_preserves_local_wall_clock(self):
        self.assertEqual(schedule_appointments(["D1", "SP"]), ["D1@09:00", "SP@09:00"])

    def test_fall_dst_preserves_local_wall_clock(self):
        self.assertEqual(schedule_appointments(["D1", "FL"]), ["D1@09:00", "FL@09:00"])

    def test_dst_retry_does_not_duplicate(self):
        self.assertEqual(schedule_appointments(["D1", "SP", "SP"]), ["D1@09:00", "SP@09:00"])
