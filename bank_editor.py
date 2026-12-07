import csv
import fcntl
import hashlib
import io
import json
import os
import re
import stat
import tempfile
import unicodedata
from contextlib import contextmanager
from http import HTTPStatus
from string import ascii_uppercase

from mistake_book import MistakeStorageError, validate_question


EXTENSIONS = {".csv", ".json"}
CSV_HEADER = ("题目", "题型", "A", "B", "C", "D", "答案", "解析")
CSV_ALIASES = {
    "stem": {"question", "stem", "题目", "题干", "问题"},
    "type": {"type", "题型", "类型"},
    "answer": {"answer", "answers", "答案", "正确答案"},
    "explanation": {"explanation", "解析", "答案解析"},
}
CSV_OPTION = re.compile(r"(?:选项\s*|option\s*)?([a-z])")
CSV_FIELD = re.compile(r'(?:"(?P<quoted>(?:""|[^"])*)"[ \t]*|(?P<plain>[^",\r\n]*))(?P<separator>,|\r\n?|\n|\Z)')
UTF8_BOM = b"\xef\xbb\xbf"
JS_TRIM_CHARACTERS = (
    " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005"
    "\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)
TRUE_ANSWERS = {"正确", "对", "真", "是", "√", "✓", "✔", "true", "t"}
FALSE_ANSWERS = {"错误", "错", "假", "否", "×", "✗", "✘", "false", "f"}
CHOICE_TYPES = {"单选", "单选题", "多选", "多选题", "single", "singlechoice", "multiple", "multiplechoice"}
JUDGMENT_TYPES = {"判断", "判断题", "是非题", "truefalse", "boolean", "tf", "judge", "judgment", "judgement"}
JSON_STEM_FIELDS = ("question", "stem", "题目", "题干", "问题")
JSON_ANSWER_FIELDS = ("answer", "answers", "答案", "正确答案")
JSON_TYPE_FIELDS = ("type", "题型", "类型")
JSON_OPTION_FIELDS = ("options", "选项")
ANSWER_SEPARATORS = JS_TRIM_CHARACTERS + ",、;|/"


class BankEditError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def revision_for(contents):
    return f'"{hashlib.sha256(contents).hexdigest()}"'


def valid_segment(segment):
    return segment.strip() and not segment.startswith(".") and not any(
        char in segment for char in ("/", "\\", "\0", "\r", "\n")
    )


def csv_records(text):
    position = start = 0
    fields = []
    while position < len(text) or fields:
        field = CSV_FIELD.match(text, position)
        if field is None:
            line = len(re.findall(r"\r\n?|\n", text[:position])) + 1
            raise ValueError(f"CSV 第 {line} 行的引号格式有误。")
        quoted = field["quoted"]
        fields.append(quoted.replace('""', '"') if quoted is not None else field["plain"])
        position = field.end()
        if field["separator"] != ",":
            if any(value.strip(JS_TRIM_CHARACTERS) for value in fields):
                yield fields, start, position
            fields = []
            start = position


def csv_line(fields, newline="\r\n"):
    output = io.StringIO(newline="")
    csv.writer(output, lineterminator="\r\n").writerow(fields)
    return output.getvalue()[:-2] + newline


def csv_columns(header):
    fields = {}
    options = {}
    for index, label in enumerate(header):
        label = unicodedata.normalize("NFKC", label.strip(JS_TRIM_CHARACTERS)).lower()
        option = CSV_OPTION.fullmatch(label)
        if option:
            letter = option[1].upper()
            if letter in options:
                raise ValueError(f"CSV 选项列 {letter} 重复。")
            options[letter] = index
        for field, aliases in CSV_ALIASES.items():
            if label in aliases:
                if field in fields:
                    raise ValueError("CSV 表头有重复字段。")
                fields[field] = index
    if "stem" not in fields or "answer" not in fields:
        raise ValueError("CSV 表头需要包含题目和答案。")
    if "".join(sorted(options)) != ascii_uppercase[:len(options)]:
        raise ValueError("CSV 选项列必须从 A 开始连续排列。")
    return fields, options


def append_csv(text, question):
    records = csv_records(text)
    try:
        header, start, end = next(records)
    except StopIteration as error:
        raise ValueError("CSV 题库需要表头。") from error
    fields, options = csv_columns(header)
    for row, _, _ in records:
        if any(value.strip(JS_TRIM_CHARACTERS) for value in row[len(header):]):
            raise ValueError("CSV 数据列多于表头。")

    new_headers = []
    if "type" not in fields:
        fields["type"] = len(header)
        new_headers.append("题型")

    judgment = question["type"] == "true-false"
    choices = [] if judgment else question["options"]
    for letter in ascii_uppercase[len(options):len(choices)]:
        options[letter] = len(header) + len(new_headers)
        new_headers.append(letter)
    if question["explanation"] and "explanation" not in fields:
        fields["explanation"] = len(header) + len(new_headers)
        new_headers.append("解析")

    row = [""] * (len(header) + len(new_headers))
    row[fields["stem"]] = question["stem"]
    row[fields["type"]] = {"single": "单选题", "multiple": "多选题", "true-false": "判断题"}[question["type"]]
    if judgment:
        row[fields["answer"]] = question["options"][question["correct"][0]]
    else:
        row[fields["answer"]] = "".join(ascii_uppercase[index] for index in sorted(question["correct"]))
    if "explanation" in fields:
        row[fields["explanation"]] = question["explanation"]
    for letter, choice in zip(ascii_uppercase, choices):
        row[options[letter]] = choice

    raw_header = text[start:end]
    ending = re.search(r"(?:\r\n?|\n)\Z", raw_header)
    newline = ending[0] if ending else "\r\n"
    if new_headers:
        header_body = raw_header[:ending.start()] if ending else raw_header
        text = text[:start] + header_body + "," + csv_line(new_headers, newline) + text[end:]
    if not text.endswith(("\r", "\n")):
        text += newline
    return text + csv_line(row, newline)


def json_questions(text):
    data = json.loads(text)
    records = data.get("questions") if isinstance(data, dict) else data
    if not isinstance(records, list) or any(not isinstance(item, dict) for item in records):
        raise ValueError
    return data, records


def append_json(text, question):
    try:
        data, records = json_questions(text)
        item = {"question": question["stem"], "type": question["type"]}
        if question["type"] == "true-false":
            item["answer"] = question["correct"] == [0]
        else:
            labels = [ascii_uppercase[index] for index in sorted(question["correct"])]
            item.update(options=question["options"], answer=labels[0] if len(labels) == 1 else labels)
        if question["explanation"]:
            item["explanation"] = question["explanation"]
        records.append(item)
        return json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    except (ValueError, RecursionError) as error:
        raise ValueError("JSON 题库格式有误，请检查题目数组。") from error


def verify_stem(stem, expected):
    if not isinstance(stem, str) or stem.strip(JS_TRIM_CHARACTERS) != expected:
        raise BankEditError(HTTPStatus.CONFLICT, "原题位置已变更，请重新读取题库。")


def csv_target(text, index, stem):
    records = csv_records(text)
    try:
        header, header_start, header_end = next(records)
    except StopIteration as error:
        raise ValueError("CSV 题库需要表头。") from error
    columns, options = csv_columns(header)
    selected = next((record for position, record in enumerate(records) if position == index), None)
    if selected is None:
        raise BankEditError(HTTPStatus.CONFLICT, "原题位置已变更，请重新读取题库。")

    row, _, _ = selected
    if any(value.strip(JS_TRIM_CHARACTERS) for value in row[len(header):]):
        raise ValueError("CSV 数据列多于表头。")
    source_stem = csv_value(row, columns["stem"])
    verify_stem(source_stem, stem)
    return (header, header_start, header_end), selected, columns, options


def csv_value(row, column):
    return row[column].replace("\r\n", "\n").replace("\r", "\n") if column < len(row) else ""


def replace_csv_field(text, start, end, column, value):
    for index in range(column + 1):
        field = CSV_FIELD.match(text, start, end)
        separator = field.start("separator")
        if index == column:
            return text[:start] + value + text[separator:]
        if field["separator"] != ",":
            return text[:separator] + "," * (column - index) + value + text[separator:]
        start = field.end()


def update_csv_explanation(text, index, question, explanation):
    (header, header_start, header_end), selected, columns, _ = csv_target(text, index, question["stem"])
    row, start, end = selected
    column = columns.get("explanation", len(header))
    current = csv_value(row, column) if column < len(header) else ""
    if current == explanation:
        return text
    newline = re.search(r"(?:\r\n?|\n)\Z", text[header_start:header_end])
    ending = newline[0] if newline else "\n"
    cell = csv_line([explanation.replace("\n", ending)], "") if explanation else ""
    updated = replace_csv_field(text, start, end, column, cell)
    if column == len(header):
        updated = replace_csv_field(updated, header_start, header_end, column, "解析")
    return updated


def field_name(item, names):
    return next((name for name in names if name in item), names[0])


def json_target(text, index, stem):
    data, records = json_questions(text)
    if index >= len(records):
        raise BankEditError(HTTPStatus.CONFLICT, "原题位置已变更，请重新读取题库。")
    item = records[index]
    verify_stem(item.get(field_name(item, JSON_STEM_FIELDS)), stem)
    return data, item


def json_preserving_newline(data, text):
    newline = re.search(r"\r\n?|\n", text)
    ending = newline[0] if newline else "\n"
    serialized = json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2)
    return serialized.replace("\n", ending) + ending


def update_json_explanation(text, index, question, explanation):
    try:
        data, item = json_target(text, index, question["stem"])
        field = field_name(item, ("explanation", "解析", "答案解析"))
        if (item.get(field) or "") == explanation:
            return text
        item[field] = explanation
        return json_preserving_newline(data, text)
    except (ValueError, RecursionError) as error:
        raise ValueError("JSON 题库格式有误，请检查题目数组。") from error


def normalized_label(value):
    return unicodedata.normalize("NFKC", value.strip(JS_TRIM_CHARACTERS)).lower() if isinstance(value, str) else ""


def truth_value(value):
    if type(value) is bool:
        return value
    text = normalized_label(value)
    if text in TRUE_ANSWERS:
        return True
    if text in FALSE_ANSWERS:
        return False
    return None


def choice_options(values):
    if not isinstance(values, dict):
        return values
    ordered = {}
    for label, value in values.items():
        match = CSV_OPTION.fullmatch(normalized_label(label))
        if match is None or match[1] in ordered:
            raise ValueError("JSON 题库的选项名称无效。")
        ordered[match[1]] = value
    if "".join(sorted(ordered)) != ascii_uppercase.lower()[:len(ordered)]:
        raise ValueError("JSON 题库的选项须从 A 开始连续排列。")
    return [ordered[key] for key in sorted(ordered)]


def verify_source_answer(answer, options, declared_type, question):
    declared_type = re.sub(f"[{re.escape(JS_TRIM_CHARACTERS)}_/-]+", "", normalized_label(declared_type))
    truth_options = [truth_value(option) for option in options] if isinstance(options, list) else []
    truth_pair = len(truth_options) == 2 and set(truth_options) == {True, False}
    single_answer = answer[0] if isinstance(answer, list) and len(answer) == 1 else answer
    truth = truth_value(single_answer)
    letter = normalized_label(single_answer).upper()
    is_judgment = declared_type in JUDGMENT_TYPES or (
        declared_type not in CHOICE_TYPES and (
            (truth is not None and (options is None or options == [] or truth_pair))
            or (truth_pair and letter in {"A", "B"})
        )
    )
    if is_judgment:
        if truth is None and letter in {"A", "B"}:
            position = ascii_uppercase.index(letter)
            truth = truth_options[position] if truth_pair else position == 0
        valid = (
            question["type"] == "true-false"
            and (options is None or options == [] or truth_pair)
            and truth is not None and question["correct"] == [int(not truth)]
        )
    else:
        if isinstance(answer, str):
            labels = [label for label in normalized_label(answer).upper() if label not in ANSWER_SEPARATORS]
        else:
            labels = [normalized_label(label).upper() for label in answer] if isinstance(answer, list) else []
        expected = [ascii_uppercase[index] for index in sorted(question["correct"])]
        valid = (
            question["type"] != "true-false"
            and isinstance(options, list)
            and [value.strip(JS_TRIM_CHARACTERS) if isinstance(value, str) else value for value in options] == question["options"]
            and sorted(labels) == expected
        )
    if not valid:
        raise BankEditError(HTTPStatus.CONFLICT, "原题选项或答案已变更，请重新读取题库。")

    return truth_pair and declared_type not in CHOICE_TYPES


def update_csv_answer(text, index, question, corrected):
    (header, header_start, header_end), selected, columns, option_columns = csv_target(text, index, question["stem"])
    row, start, end = selected
    options = [csv_value(row, option_columns[key]) for key in sorted(option_columns)]
    while options and not options[-1].strip(JS_TRIM_CHARACTERS):
        options.pop()
    answer_column = columns["answer"]
    type_column = columns.get("type", len(header))
    ambiguous_options = verify_source_answer(csv_value(row, answer_column), options, csv_value(row, type_column), question)
    correct = corrected["correct"]
    if correct == sorted(question["correct"]):
        return text
    if corrected["type"] == "true-false":
        answer = corrected["options"][correct[0]]
    else:
        answer = "".join(ascii_uppercase[position] for position in correct)
    # An A/B answer with truth-valued options would otherwise read back as a judgment question.
    needs_choice_type = ambiguous_options and corrected["type"] == "single"
    changes = [(answer_column, answer)]
    if needs_choice_type:
        changes.append((type_column, "单选题"))
    for column, value in sorted(changes, reverse=True):
        text = replace_csv_field(text, start, end, column, value)
    if needs_choice_type and "type" not in columns:
        return replace_csv_field(text, header_start, header_end, type_column, "题型")
    return text


def update_json_answer(text, index, question, corrected):
    try:
        data, item = json_target(text, index, question["stem"])
        answer_field = field_name(item, JSON_ANSWER_FIELDS)
        type_field = field_name(item, JSON_TYPE_FIELDS)
        options = choice_options(item.get(field_name(item, JSON_OPTION_FIELDS)))
        ambiguous_options = verify_source_answer(item.get(answer_field), options, item.get(type_field), question)
        correct = corrected["correct"]
        if correct == sorted(question["correct"]):
            return text
        if corrected["type"] == "true-false":
            item[answer_field] = correct == [0]
        else:
            labels = [ascii_uppercase[position] for position in correct]
            item[answer_field] = labels if isinstance(item[answer_field], list) or len(labels) > 1 else labels[0]
            if ambiguous_options and corrected["type"] == "single":
                item[type_field] = "single"
        return json_preserving_newline(data, text)
    except (ValueError, RecursionError) as error:
        raise ValueError("JSON 题库格式有误，请检查题目数组。") from error


def edit_target(data):
    relative = data.get("path")
    revision = data.get("revision")
    if not isinstance(relative, str) or not all(valid_segment(part) for part in relative.split("/")):
        raise ValueError("请指定题库路径。")
    if not isinstance(revision, str) or not revision:
        raise ValueError("请先读取题库版本。")
    return relative, revision


def validate_indexes(value, count, message):
    if (
        not isinstance(value, list)
        or not value
        or any(type(index) is not int or not 0 <= index < count for index in value)
        or len(set(value)) != len(value)
    ):
        raise ValueError(message)
    return sorted(value)


class BankEditor:
    def __init__(self, root, find_bank):
        self.root = root
        self.find_bank = find_bank

    @contextmanager
    def locked(self):
        if self.root.is_symlink():
            raise BankEditError(HTTPStatus.FORBIDDEN, "题库目录不能使用符号链接。")
        self.root.mkdir(parents=True, exist_ok=True)
        flags = os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW
        with os.fdopen(os.open(self.root / ".题库.lock", flags, 0o600), "r+b") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def save(self, path, contents, original=None):
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".题库编辑-", delete=False) as output:
            staged = output.name
            try:
                if original is not None:
                    os.fchmod(output.fileno(), stat.S_IMODE(path.stat().st_mode))
                output.write(contents)
                output.flush()
                os.fsync(output.fileno())
                if original is None:
                    try:
                        os.link(staged, path)
                    except FileExistsError as error:
                        raise BankEditError(HTTPStatus.CONFLICT, "同名题库已存在。") from error
                else:
                    current_path = self.find_bank(path.relative_to(self.root).as_posix())
                    if current_path is None or current_path.read_bytes() != original:
                        raise BankEditError(HTTPStatus.CONFLICT, "题库已变更，请重新读取后再保存。")
                    os.replace(staged, path)
            finally:
                try:
                    os.unlink(staged)
                except FileNotFoundError:
                    pass

    def descriptor(self, path, contents):
        return {"name": path.name, "path": path.relative_to(self.root).as_posix(), "revision": revision_for(contents)}

    def create(self, data):
        if not isinstance(data, dict):
            raise ValueError("新建题库需要名称、目录和文件格式。")
        name = data.get("name")
        directory = data.get("directory", "")
        format_name = data.get("format")
        if not isinstance(name, str) or not isinstance(directory, str) or format_name not in ("csv", "json"):
            raise ValueError("请填写题库名称、目录及 CSV 或 JSON 格式。")
        name = name.strip()
        if name.lower().endswith(tuple(EXTENSIONS)):
            name = name.rsplit(".", 1)[0]
        parts = directory.strip().split("/") if directory.strip() else []
        if not valid_segment(name) or any(not valid_segment(part) for part in parts):
            raise ValueError("请使用有效的题库名称和相对目录。")
        contents = (csv_line(CSV_HEADER) if format_name == "csv" else '{"questions": []}\n').encode("utf-8")
        with self.locked():
            parent = self.root
            for part in parts:
                parent = parent / part
                if parent.is_symlink():
                    raise BankEditError(HTTPStatus.FORBIDDEN, "题库子目录不能使用符号链接。")
                try:
                    parent.mkdir(exist_ok=True)
                except FileExistsError as error:
                    raise BankEditError(HTTPStatus.CONFLICT, "题库目录与现有文件同名。") from error
            path = parent / f"{name}.{format_name}"
            self.save(path, contents)
        return self.descriptor(path, contents)

    def append(self, data):
        if not isinstance(data, dict):
            raise ValueError("添加题目需要题库路径、版本和题目。")
        relative, revision = edit_target(data)
        question = validate_question(data.get("question"))

        def update(text, is_csv):
            return append_csv(text, question) if is_csv else append_json(text, question)

        with self.locked():
            return self.rewrite(relative, revision, update)

    def update_explanation(self, data, sync_snapshot):
        if not isinstance(data, dict):
            raise ValueError("保存解析需要题库路径、版本、原题位置、题目和解析。")
        relative, revision = edit_target(data)
        index = data.get("index")
        explanation = data.get("explanation")
        if type(index) is not int or index < 0 or not isinstance(explanation, str):
            raise ValueError("请提供有效的原题位置和解析文字。")
        question = validate_question(data.get("question"))
        explanation = explanation.replace("\r\n", "\n").replace("\r", "\n").strip(JS_TRIM_CHARACTERS)

        def update(text, is_csv):
            edit = update_csv_explanation if is_csv else update_json_explanation
            return edit(text, index, question, explanation)

        with self.locked():
            result = self.rewrite(relative, revision, update)
            result["explanation"] = explanation
            try:
                sync_snapshot(relative, question, explanation)
            except (MistakeStorageError, OSError):
                result["warning"] = "解析已保存到题库，错题本中的解析暂未同步。"
            return result

    def correct_answer(self, data, sync_snapshot):
        if not isinstance(data, dict):
            raise ValueError("勘误需要题库路径、版本、原题位置、正确答案和本次提交的选项。")
        relative, revision = edit_target(data)
        index = data.get("index")
        if type(index) is not int or index < 0:
            raise ValueError("请提供有效的原题位置。")
        question = validate_question(data.get("question"))
        count = len(question["options"])
        correct = validate_indexes(data.get("correct"), count, "请提供有效的正确答案。")
        selection = validate_indexes(data.get("selection"), count, "本次提交的选项无效。")
        question_type = question["type"]
        if question_type != "true-false":
            question_type = "single" if len(correct) == 1 else "multiple"
        corrected = validate_question({**question, "type": question_type, "correct": correct})
        is_correct = selection == correct
        was_correct = selection == sorted(question["correct"])

        def update(text, is_csv):
            edit = update_csv_answer if is_csv else update_json_answer
            return edit(text, index, question, corrected)

        with self.locked():
            path, original, contents = self.prepare_rewrite(relative, revision, update)
            status = "unchanged"
            if contents != original:
                @contextmanager
                def save_source():
                    self.save(path, contents, original)
                    try:
                        yield
                    except (MistakeStorageError, OSError, UnicodeError, RecursionError) as error:
                        try:
                            self.save(path, original, contents)
                        except (BankEditError, OSError) as rollback_error:
                            raise MistakeStorageError("勘误保存未完成且无法恢复题库，请核对题库和错题本。") from rollback_error
                        raise MistakeStorageError("错题本未能更新，题库答案已恢复。请重试。") from error

                status = sync_snapshot(relative, question, corrected, was_correct, is_correct, save_source)
            return {
                **self.descriptor(path, contents),
                "correct": correct,
                "type": question_type,
                "isCorrect": is_correct,
                "mistakeStatus": status,
            }

    def rewrite(self, relative, revision, update):
        path, original, contents = self.prepare_rewrite(relative, revision, update)
        if contents != original:
            self.save(path, contents, original)
        return self.descriptor(path, contents)

    def prepare_rewrite(self, relative, revision, update):
        # Callers keep the write lock through any follow-up snapshot synchronization.
        path = self.find_bank(relative)
        if path is None:
            raise BankEditError(HTTPStatus.NOT_FOUND, "题库已移动或删除，请刷新题库列表。")
        try:
            original = path.read_bytes()
        except FileNotFoundError as error:
            raise BankEditError(HTTPStatus.NOT_FOUND, "题库已移动或删除，请刷新题库列表。") from error
        if revision_for(original) != revision:
            raise BankEditError(HTTPStatus.CONFLICT, "题库已变更，请重新读取后再保存。")
        bom = UTF8_BOM if original.startswith(UTF8_BOM) else b""
        try:
            updated = update(original.decode("utf-8-sig"), path.suffix.lower() == ".csv")
            contents = bom + updated.encode("utf-8")
        except UnicodeError as error:
            raise BankEditError(HTTPStatus.UNPROCESSABLE_ENTITY, "题库及提交内容必须为 UTF-8 文本。") from error
        except ValueError as error:
            raise BankEditError(HTTPStatus.UNPROCESSABLE_ENTITY, str(error)) from error
        return path, original, contents
