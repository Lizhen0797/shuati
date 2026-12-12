import json
import sqlite3
import unittest
from contextlib import closing, nullcontext
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from mistake_book import MistakeBook, MistakeStorageError, TEXT_VERSION


BANK = "数学/练习.csv"
QUESTION = {
    "stem": "1. 哪个数是偶数？",
    "options": ["1", "2", "3"],
    "type": "single",
    "correct": [1],
    "explanation": "2 能被 2 整除。",
}


def attempt(correct=False, *, review=True, bank=BANK, question=QUESTION):
    return {
        "attemptId": str(uuid4()), "bankPath": bank, "question": question,
        "isCorrect": correct, "review": review,
    }


class MistakeBookTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.book = MistakeBook(self.root / "错题本")
        self.file = self.book.suite_path(BANK)

    def assert_counts(self, today, frequent, pending, mastered):
        counts = dict(today=today, frequent=frequent, pending=pending, mastered=mastered, history=pending + mastered)
        for scope, count in counts.items():
            result = self.book.list(scope)
            self.assertEqual(result["counts"], counts)
            self.assertEqual(len(result["items"]), count, scope)
        self.assertEqual(self.book.list(), self.book.list("pending"))

    def test_review_dates_and_overdue(self):
        with patch("mistake_book.date", wraps=date) as clock:
            clock.today.return_value = date(2026, 12, 31)
            self.book.record(attempt(review=False))
            self.assert_counts(1, 0, 1, 0)
            self.book.record(attempt(True, review=False))
            self.assertEqual(self.book.list()["items"][0]["streak"], 0)
            self.book.record(attempt(True))
            self.assert_counts(0, 0, 1, 0)
            self.assertEqual(self.book.list()["items"][0]["nextReviewDate"], "2027-01-01")
            clock.today.return_value = date(2027, 1, 1)
            self.assert_counts(1, 0, 1, 0)
            clock.today.return_value = date(2027, 1, 4)
            self.assert_counts(1, 0, 1, 0)

    def test_mastery_restart_retry_and_relapse(self):
        self.assert_counts(0, 0, 0, 0)
        for correct, status in [(False, "added"), (True, "progress"), (True, "removed"), (True, "unchanged")]:
            data = attempt(correct)
            result = self.book.record(data)
            self.assertEqual(result["status"], status)
            self.book = MistakeBook(self.book.directory)
            self.assertEqual(self.book.record(data), result)
        self.assert_counts(0, 0, 0, 1)
        [item] = self.book.list("mastered")["items"]
        self.assertEqual(item["streak"], 2)
        self.assertIsNone(item["nextReviewDate"])
        self.book.update_explanation(BANK, QUESTION, "新解析")
        self.assertEqual(self.book.list("history")["items"][0]["question"]["explanation"], "新解析")
        retry = attempt(review=False)
        self.assertEqual(self.book.record(retry), self.book.record(retry))
        self.assert_counts(1, 1, 1, 0)
        [item] = self.book.list("today")["items"]
        self.assertEqual((item["wrongCount"], item["streak"]), (2, 0))

    def test_frequency_is_per_bank_and_includes_mastered(self):
        other = "英语/练习.csv"
        reordered = {**QUESTION, "stem": "2、哪个数是偶数？", "options": ["2", "1", "3"], "correct": [0]}
        self.book.record(attempt())
        self.book.record(attempt(question=reordered))
        self.book.record(attempt(True))
        self.book.record(attempt(True))
        for _ in range(3):
            self.book.record(attempt(bank=other))
        self.assert_counts(1, 2, 1, 1)
        result = self.book.list("frequent")["items"]
        self.assertEqual([(i["bankPath"], i["wrongCount"]) for i in result], [(other, 3), (BANK, 2)])
        with self.assertRaises(ValueError):
            self.book.list("other")

    def test_correction_counts_the_same_attempt_once(self):
        self.book.record(attempt())
        corrected = {**QUESTION, "correct": [2]}
        self.book.correct_answer(BANK, QUESTION, corrected, False, False, nullcontext)
        [item] = self.book.list("history")["items"]
        self.assertEqual(item["wrongCount"], 1)
        self.assertEqual(item["question"], corrected)
        self.book.correct_answer(BANK, corrected, QUESTION, False, True, nullcontext)
        self.assert_counts(0, 0, 0, 0)
        self.book.correct_answer(BANK, QUESTION, corrected, True, False, nullcontext)
        self.assert_counts(1, 0, 1, 0)

    def test_legacy_suite_upgrade_preserves_receipts_and_progress(self):
        data = attempt(True)
        receipt = {"status": "progress", "streak": 1, "threshold": 2}
        original = {
            "version": 1, "bankPath": BANK, "receipts": {data["attemptId"]: receipt},
            "items": [{"bankPath": BANK, "question": QUESTION, "streak": 1}],
        }
        self.file.parent.mkdir(parents=True)
        self.file.write_text(json.dumps(original), encoding="utf-8")
        self.book.migration_path.write_text('{"version": 1, "receipts": {}}', encoding="utf-8")
        self.assert_counts(1, 0, 1, 0)
        self.assertEqual(self.book.record(data), receipt)
        self.assertEqual(json.loads(self.file.read_text(encoding="utf-8")), original)
        self.book.record(attempt(True))
        self.assert_counts(0, 0, 0, 1)
        saved = json.loads(self.file.read_text(encoding="utf-8"))
        self.assertEqual(saved["version"], TEXT_VERSION)
        self.assertEqual(saved["items"][0]["wrongCount"], 1)
        self.assertEqual(self.book.record(data), receipt)

    def test_aggregate_migration(self):
        source = self.book.directory / "错题本.json"
        source.parent.mkdir()
        original = {"version": 1, "items": [{"bankPath": BANK, "question": QUESTION, "streak": 1}], "receipts": {}}
        source.write_text(json.dumps(original), encoding="utf-8")
        self.assert_counts(1, 0, 1, 0)
        self.book.record(attempt(True))
        self.assert_counts(0, 0, 0, 1)
        self.assertEqual(json.loads(source.read_text(encoding="utf-8")), original)

    def test_sqlite_migration(self):
        legacy = self.root / "legacy.sqlite3"
        with closing(sqlite3.connect(legacy)) as db:
            db.execute("CREATE TABLE mistakes(bank_path, question, streak)")
            db.execute("CREATE TABLE attempt_receipts(attempt_id, result)")
            db.execute("INSERT INTO mistakes VALUES (?, ?, 1)", (BANK, json.dumps(QUESTION)))
            db.commit()
        self.book = MistakeBook(self.book.directory, legacy)
        self.assert_counts(1, 0, 1, 0)
        self.assertEqual(self.book.list()["items"][0]["streak"], 1)

    def test_invalid_metadata_does_not_overwrite_history(self):
        self.book.record(attempt())
        saved = json.loads(self.file.read_text(encoding="utf-8"))
        for key, value in [("wrongCount", 0), ("wrongCount", True), ("nextReviewDate", "2026-02-30")]:
            with self.subTest(field=key, value=value):
                broken = {**saved, "items": [{**saved["items"][0], key: value}]}
                self.file.write_text(json.dumps(broken), encoding="utf-8")
                with self.assertRaises(MistakeStorageError):
                    self.book.record(attempt())
                self.assertEqual(json.loads(self.file.read_text(encoding="utf-8")), broken)


if __name__ == "__main__":
    unittest.main()
