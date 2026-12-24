"""Which readings make a launch incomplete in measure-macos.py."""
import importlib.util
import unittest
from pathlib import Path
from unittest import mock

SPEC = importlib.util.spec_from_file_location(
    "measure_macos", Path(__file__).with_name("measure-macos.py"))
MEASURE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MEASURE)

GPU = "com.apple.WebKit.GPU"
CONTENT = "com.apple.WebKit.WebContent"
NETWORKING = "com.apple.WebKit.Networking"
OURS = {10: "LeanSlides", 11: GPU, 12: CONTENT, 13: NETWORKING}
READ = {10: 21.7, 11: 7.8, 12: 19.0, 13: 2.0}


class Unread(unittest.TestCase):
    def test_every_process_read(self):
        self.assertEqual(MEASURE.unread_names(OURS, READ, set()), [])

    def test_another_apps_process_that_exited_is_left_out(self):
        # CI run 51236121184: a second set of WebKit processes, two of them
        # gone before vmmap reached them.
        names = {**OURS, 14: GPU, 15: CONTENT, 16: NETWORKING}
        readings = {**READ, 14: 6.0, 15: None, 16: None}
        self.assertEqual(MEASURE.unread_names(names, readings, {15, 16}), [])

    def test_a_running_process_that_cannot_be_read_counts(self):
        names = {**OURS, 14: CONTENT}
        self.assertEqual(MEASURE.unread_names(names, {**READ, 14: None}, set()), [CONTENT])

    def test_each_kind_must_be_read_once(self):
        for pid, name in OURS.items():
            with self.subTest(name=name):
                self.assertEqual(MEASURE.unread_names(OURS, {**READ, pid: None}, {pid}), [name])


class Exited(unittest.TestCase):
    def check(self, kills):
        """has_exited(15) while os.kill answers KILLS in turn, then the last one."""
        answers = iter(kills)
        last = kills[-1]
        with mock.patch.object(MEASURE.os, "kill", side_effect=lambda *_: self.answer(next(answers, last))), \
                mock.patch.object(MEASURE.time, "sleep") as sleep:
            return MEASURE.has_exited(15), sleep.call_count

    @staticmethod
    def answer(error):
        if error is not None:
            raise error

    def test_a_process_already_gone(self):
        self.assertEqual(self.check([ProcessLookupError()]), (True, 0))

    def test_a_process_on_its_way_out(self):
        # CI run 51242483657: vmmap could not read it, and it was still
        # listed when it was checked.
        self.assertEqual(self.check([None, None, ProcessLookupError()]), (True, 2))

    def test_a_process_that_goes_on_running(self):
        self.assertEqual(self.check([None]), (False, MEASURE.EXIT_CHECKS - 1))

    def test_another_users_process_that_goes_on_running(self):
        self.assertEqual(self.check([PermissionError()]), (False, MEASURE.EXIT_CHECKS - 1))


if __name__ == "__main__":
    unittest.main()
