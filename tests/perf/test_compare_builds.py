"""The turns compare_builds.py takes. Usage: python3 tests/perf/test_compare_builds.py"""

import collections
import unittest

from compare_builds import alike, full_rounds, order, settled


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

    def test_letters_smoothed_in_another_way_are_the_same_picture_and_moved_ones_are_not(self):
        def picture(columns):
            return b"".join(bytes(columns.get(x, (0, 0, 0))) + b"\0" for _ in range(16) for x in range(32))
        grey = picture({4: (90, 90, 90), 5: (200, 200, 200)})
        self.assertTrue(alike(grey, picture({4: (30, 90, 150), 5: (250, 200, 150)}), 32))
        self.assertFalse(alike(grey, picture({20: (90, 90, 90), 21: (200, 200, 200)}), 32))


if __name__ == "__main__":
    unittest.main()
