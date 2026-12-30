"""The turns compare_builds.py takes. Usage: python3 tests/perf/test_compare_builds.py"""

import collections
import unittest

from compare_builds import full_rounds, order, settled


class Turns(unittest.TestCase):
    def test_every_build_is_timed_in_every_position_equally_often(self):
        for labels in (["before", "after"], ["before", "same", "after"]):
            seen = collections.Counter()
            rounds = full_rounds(5, len(labels))
            for number in range(1, rounds + 1):
                seen.update(enumerate(order(labels, number)))
            self.assertEqual({rounds // len(labels)}, set(seen.values()), labels)

    def test_the_order_runs_backwards_after_a_full_turn(self):
        self.assertEqual(["a", "b", "c"], order(["a", "b", "c"], 1))
        self.assertEqual(["c", "b", "a"], order(["a", "b", "c"], 4))

    def test_rounds_are_rounded_up_to_whole_turns(self):
        self.assertEqual([6, 6, 12, 4], [full_rounds(1, 3), full_rounds(6, 3), full_rounds(7, 3), full_rounds(3, 2)])

    def test_the_slide_is_on_the_screen_from_the_first_capture_like_the_last(self):
        self.assertEqual(30, settled([(10, 1), (20, 2), (30, 3), (40, 3)]))
        self.assertEqual(40, settled([(10, 3), (20, 2), (30, 1), (40, 3)]))
        self.assertIsNone(settled([(10, 3), (20, 3)]))
        self.assertIsNone(settled([]))


if __name__ == "__main__":
    unittest.main()
