import fcntl
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from contextlib import closing, contextmanager
from datetime import date, timedelta
from pathlib import Path, PurePosixPath
from uuid import UUID


MASTERY_THRESHOLD = 2
FREQUENT_THRESHOLD = 2
REVIEW_SCOPES = ("today", "frequent", "pending", "mastered", "history")
TEXT_VERSION = 2
RECEIPT_STATUSES = {"added", "reset", "progress", "removed", "unchanged"}
SUITE_FILENAME = re.compile(r"错题\.(?:csv|json)\.json", re.IGNORECASE)
AGGREGATE_FILENAME = "错题本.json"
QUESTION_NUMBER = re.compile(
    r"^(?:第\s*[0-9]+\s*题\s*(?:[.、:。)]\s*)?|\(\s*[0-9]+\s*\)\s*|"
    r"[0-9]+\s*(?:[、:)]\s*|\.(?![0-9])\s*))"
)


class MistakeStorageError(Exception):
    pass


def normalized_text(text):
    return " ".join(unicodedata.normalize("NFKC", text).split())


def question_key(question):
    stem = normalized_text(question["stem"])
    without_number = QUESTION_NUMBER.sub("", stem)
    correct = set(question["correct"])
    options = sorted(
        (normalized_text(option), index in correct)
        for index, option in enumerate(question["options"])
    )
    identity = [without_number or stem, question["type"], options]
    return hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode("utf-8")).hexdigest()


def validate_question(value):
    if not isinstance(value, dict):
        raise ValueError("请提供完整的题目。")

    stem = value.get("stem")
    options = value.get("options")
    correct = value.get("correct")
    question_type = value.get("type")
    explanation = value.get("explanation", "")
    if not isinstance(stem, str) or not stem.strip() or not isinstance(explanation, str):
        raise ValueError("题干或解析格式无效。")
    if (
        not isinstance(options, list)
        or not 2 <= len(options) <= 26
        or any(not isinstance(option, str) or not option.strip() for option in options)
    ):
        raise ValueError("题目选项无效。")
    if (
        not isinstance(correct, list)
        or not correct
        or any(type(index) is not int or not 0 <= index < len(options) for index in correct)
        or len(set(correct)) != len(correct)
    ):
        raise ValueError("题目答案无效。")
    if question_type == "true-false":
        if options != ["正确", "错误"] or len(correct) != 1:
            raise ValueError("判断题选项或答案无效。")
    elif question_type != ("single" if len(correct) == 1 else "multiple"):
        raise ValueError("题目类型无效。")

    return {
        "stem": stem,
        "options": options,
        "correct": correct,
        "explanation": explanation,
        "type": question_type,
    }


def validate_attempt_id(attempt_id):
    if not isinstance(attempt_id, str):
        raise ValueError("答题记录编号无效。")
    try:
        return str(UUID(attempt_id))
    except ValueError as error:
        raise ValueError("答题记录编号无效。") from error


def validate_bank_path(bank_path):
    if (
        not isinstance(bank_path, str)
        or "\0" in bank_path
        or any(not part or part.startswith(".") for part in bank_path.split("/"))
        or PurePosixPath(bank_path).suffix.lower() not in {".csv", ".json"}
    ):
        raise ValueError("题库路径无效。")
    return bank_path


def validate_attempt(data):
    if not isinstance(data, dict):
        raise ValueError("答题记录格式无效。")

    attempt_id = validate_attempt_id(data.get("attemptId"))
    bank_path = validate_bank_path(data.get("bankPath"))
    correct = data.get("isCorrect")
    review = data.get("review")
    if not isinstance(correct, bool) or not isinstance(review, bool):
        raise ValueError("答题结果或练习模式无效。")

    question = validate_question(data.get("question"))
    return attempt_id, bank_path, question, correct, review


def validate_receipts(receipts):
    if not isinstance(receipts, dict):
        raise ValueError("错题本须包含提交回执。")
    for attempt_id, result in receipts.items():
        if (
            validate_attempt_id(attempt_id) != attempt_id
            or not isinstance(result, dict)
            or result.get("status") not in RECEIPT_STATUSES
            or type(result.get("streak")) is not int
            or result["streak"] < 0
            or type(result.get("threshold")) is not int
            or result["threshold"] < 1
            or ("wrongCount" in result and (type(result["wrongCount"]) is not int or result["wrongCount"] < 1))
        ):
            raise ValueError("提交回执格式无效。")
    return receipts


def validate_version(data):
    if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] not in (1, TEXT_VERSION):
        raise ValueError("错题本版本不受支持。")


def validate_state(data):
    validate_version(data)
    if not isinstance(data.get("items"), list):
        raise ValueError("错题本须包含错题列表。")

    items = {}
    for item in data["items"]:
        if not isinstance(item, dict) or type(item.get("streak")) is not int or item["streak"] < 0:
            raise ValueError("错题记录格式无效。")
        bank_path = validate_bank_path(item.get("bankPath"))
        question = validate_question(item.get("question"))
        key = (bank_path, question_key(question))
        if key in items:
            raise ValueError("同一题库中存在重复的错题。")
        # Version 1 only kept pending snapshots, without counts or review dates.
        wrong_count = 1 if data["version"] == 1 else item.get("wrongCount")
        due = None if data["version"] == 1 else item.get("nextReviewDate")
        if type(wrong_count) is not int or wrong_count < 1:
            raise ValueError("累计答错次数无效。")
        if due is not None and (not isinstance(due, str) or date.fromisoformat(due).isoformat() != due):
            raise ValueError("下次复习日期无效。")
        items[key] = {
            "bankPath": bank_path, "question": question, "streak": item["streak"],
            "wrongCount": wrong_count, "nextReviewDate": due,
        }
    return items, validate_receipts(data.get("receipts"))


def wrong_item(bank_path, question, wrong_count):
    return {
        "bankPath": bank_path, "question": question, "streak": 0,
        "wrongCount": wrong_count, "nextReviewDate": date.today().isoformat(),
    }


def review_scopes(item, today):
    yield "history"
    if item["wrongCount"] >= FREQUENT_THRESHOLD:
        yield "frequent"
    if item["streak"] >= MASTERY_THRESHOLD:
        yield "mastered"
    else:
        yield "pending"
        if item["nextReviewDate"] is None or item["nextReviewDate"] <= today:
            yield "today"


def directory_name(part):
    if part.startswith("~") or part.casefold() == AGGREGATE_FILENAME or SUITE_FILENAME.fullmatch(part):
        return "~" + part
    return part


class MistakeBook:
    def __init__(self, directory, legacy_path=None, *, bank_file=None):
        self.directory = Path(directory)
        self.lock_path = self.directory / ".错题本.lock"
        self.migration_path = self.directory / ".迁移回执.json"
        self.legacy_path = legacy_path
        self.legacy_marker = None if legacy_path is None else legacy_path.with_name(".mistakes-migrated")
        self.bank_file = bank_file

    @contextmanager
    def locked(self):
        self.check_local_path(self.lock_path)
        self.directory.mkdir(parents=True, exist_ok=True)
        with self.lock_path.open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def check_local_path(self, path):
        current = self.directory
        for part in ("", *path.relative_to(self.directory).parts):
            current = current / part
            if current.is_symlink():
                raise MistakeStorageError("错题本路径不能使用符号链接。")

    def suite_path(self, bank_path):
        source = PurePosixPath(bank_path)
        directories = map(directory_name, (*source.parts[:-1], source.stem))
        return self.directory.joinpath(*directories, f"错题{source.suffix}.json")

    def files(self):
        for directory, subdirectories, names in os.walk(self.directory):
            parent = Path(directory)
            subdirectories[:] = sorted(
                name for name in subdirectories if not name.startswith(".") and not (parent / name).is_symlink()
            )
            for name in sorted(names):
                path = parent / name
                if (name == AGGREGATE_FILENAME or SUITE_FILENAME.fullmatch(name)) and not path.is_symlink() and path.is_file():
                    yield path

    def read_legacy(self):
        try:
            import sqlite3
        except ImportError as error:
            raise MistakeStorageError("当前 Python 无法读取旧版错题本。") from error

        try:
            uri = self.legacy_path.resolve().as_uri() + "?mode=ro"
            with closing(sqlite3.connect(uri, uri=True)) as connection:
                connection.execute("BEGIN")
                items = [
                    {"bankPath": path, "question": json.loads(question), "streak": streak}
                    for path, question, streak in connection.execute(
                        "SELECT bank_path, question, streak FROM mistakes ORDER BY rowid"
                    )
                ]
                receipts = {
                    attempt_id: json.loads(result)
                    for attempt_id, result in connection.execute("SELECT attempt_id, result FROM attempt_receipts")
                }
            return validate_state({"version": 1, "items": items, "receipts": receipts})
        except (OSError, sqlite3.Error, ValueError, TypeError, RecursionError) as error:
            raise MistakeStorageError("无法将旧版错题本转换为文本文件。") from error

    def read_json(self, path, validate):
        self.check_local_path(path)
        try:
            return validate(json.loads(path.read_text(encoding="utf-8-sig")))
        except (ValueError, TypeError, RecursionError) as error:
            relative = path.relative_to(self.directory).as_posix()
            raise MistakeStorageError(f"错题本文本格式无效，请检查 {relative}。") from error

    def load_suite(self, path, expected_bank=None):
        def validate(data):
            items, receipts = validate_state(data)
            bank_path = validate_bank_path(data.get("bankPath"))
            if (
                (expected_bank is not None and bank_path != expected_bank)
                or self.suite_path(bank_path) != path
                or any(source != bank_path for source, _ in items)
            ):
                raise ValueError("错题文件与题库路径不一致。")
            return items, receipts

        return self.read_json(path, validate)

    def migrated_bank_path(self, bank_path, aggregate_path):
        if self.bank_file is None or self.bank_file(bank_path):
            return bank_path
        category = aggregate_path.parent.relative_to(self.directory)
        candidate = (category / bank_path).as_posix()
        return candidate if self.bank_file(candidate) else bank_path

    def migration_receipts(self):
        def validate(data):
            validate_version(data)
            return validate_receipts(data.get("receipts"))

        try:
            return self.read_json(self.migration_path, validate)
        except FileNotFoundError:
            pass

        aggregates = sorted(
            (path for path in self.files() if path.name == AGGREGATE_FILENAME),
            key=lambda path: (path.stat().st_mtime_ns, path.as_posix()),
        )
        by_bank = {}
        receipts = {}
        for path in aggregates:
            items, original_receipts = self.read_json(path, validate_state)
            for (bank_path, key), item in items.items():
                source = self.migrated_bank_path(bank_path, path)
                by_bank.setdefault(source, {})[source, key] = {**item, "bankPath": source}
            receipts.update(original_receipts)

        if not aggregates and self.legacy_path is not None and self.legacy_path.is_file() and not self.legacy_marker.exists():
            items, receipts = self.read_legacy()
            for (bank_path, key), item in items.items():
                by_bank.setdefault(bank_path, {})[bank_path, key] = item

        for bank_path, items in by_bank.items():
            path = self.suite_path(bank_path)
            try:
                self.load_suite(path, bank_path)
            except FileNotFoundError:
                self.save_suite(path, bank_path, items, {})
        self.save_json(self.migration_path, {"version": TEXT_VERSION, "receipts": receipts})
        return receipts

    def save_json(self, path, data):
        self.check_local_path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, prefix=f".{path.name}.", suffix=".tmp", delete=False
        )
        temporary_path = Path(temporary.name)
        try:
            with temporary:
                json.dump(data, temporary, ensure_ascii=False, indent=2)
                temporary.write("\n")
                temporary.flush()
                os.fsync(temporary.fileno())
            os.replace(temporary_path, path)
        finally:
            temporary_path.unlink(missing_ok=True)

    def save_suite(self, path, bank_path, items, receipts):
        self.save_json(path, {
            "version": TEXT_VERSION,
            "bankPath": bank_path,
            "items": list(items.values()),
            "receipts": receipts,
        })

    def list(self, scope="pending"):
        if scope not in REVIEW_SCOPES:
            raise ValueError("错题复习范围无效。")
        counts = dict.fromkeys(REVIEW_SCOPES, 0)
        items = []
        with self.locked():
            self.migration_receipts()
            today = date.today().isoformat()
            for path in self.files():
                if SUITE_FILENAME.fullmatch(path.name):
                    suite_items, _ = self.load_suite(path)
                    for item in suite_items.values():
                        for name in review_scopes(item, today):
                            counts[name] += 1
                            if name == scope:
                                items.append(item)
        items.sort(key=lambda item: (item["bankPath"].casefold(), item["bankPath"]))
        if scope == "frequent":
            items.sort(key=lambda item: item["wrongCount"], reverse=True)
        return {
            "threshold": MASTERY_THRESHOLD,
            "frequentThreshold": FREQUENT_THRESHOLD,
            "counts": counts,
            "items": items,
        }

    def update_explanation(self, bank_path, question, explanation):
        path = self.suite_path(bank_path)
        with self.locked():
            self.migration_receipts()
            try:
                items, receipts = self.load_suite(path, bank_path)
            except FileNotFoundError:
                return
            item = items.get((bank_path, question_key(question)))
            if item is not None and item["question"]["explanation"] != explanation:
                item["question"]["explanation"] = explanation
                self.save_suite(path, bank_path, items, receipts)

    def correct_answer(self, bank_path, question, corrected, was_correct, is_correct, save_source):
        path = self.suite_path(bank_path)
        old_key = (bank_path, question_key(question))
        new_key = (bank_path, question_key(corrected))
        with self.locked():
            self.migration_receipts()
            try:
                items, receipts = self.load_suite(path, bank_path)
            except FileNotFoundError:
                items, receipts = {}, {}

            status = "unchanged"
            if is_correct:
                if not was_correct and items.pop(old_key, None) is not None:
                    status = "removed"
            else:
                old_item = items.pop(old_key, None)
                existing = items.get(new_key)
                status = "reset" if old_item is not None or existing is not None else "added"
                # An attempt that was already wrong was counted before the correction.
                wrong_count = sum(item["wrongCount"] for item in (old_item, existing) if item is not None)
                if was_correct or old_item is None:
                    wrong_count += 1
                items[new_key] = wrong_item(bank_path, corrected, wrong_count)

            with save_source():
                if status != "unchanged":
                    self.save_suite(path, bank_path, items, receipts)
            return status

    def record(self, data):
        attempt_id, bank_path, question, correct, review = validate_attempt(data)
        key = (bank_path, question_key(question))
        path = self.suite_path(bank_path)
        with self.locked():
            old_receipt = self.migration_receipts().get(attempt_id)
            if old_receipt is not None:
                return old_receipt
            try:
                items, receipts = self.load_suite(path, bank_path)
            except FileNotFoundError:
                items, receipts = {}, {}
            receipt = receipts.get(attempt_id)
            if receipt is not None:
                return receipt

            previous = items.get(key)
            streak = previous["streak"] if previous is not None else 0
            status = "unchanged"

            if not correct:
                wrong_count = previous["wrongCount"] + 1 if previous else 1
                items[key] = wrong_item(bank_path, question, wrong_count)
                status = "added" if previous is None or streak >= MASTERY_THRESHOLD else "reset"
                streak = 0
            elif review and previous is not None and streak < MASTERY_THRESHOLD:
                streak += 1
                previous["streak"] = streak
                if streak >= MASTERY_THRESHOLD:
                    previous["nextReviewDate"] = None
                    status = "removed"
                else:
                    previous["nextReviewDate"] = (date.today() + timedelta(days=1)).isoformat()
                    status = "progress"

            result = {"status": status, "streak": streak, "threshold": MASTERY_THRESHOLD}
            if key in items:
                result["wrongCount"] = items[key]["wrongCount"]
            receipts[attempt_id] = result
            self.save_suite(path, bank_path, items, receipts)
            return result
