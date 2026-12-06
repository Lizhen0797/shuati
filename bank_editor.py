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
    records = csv_records(text)
    try:
        header, header_start, header_end = next(records)
    except StopIteration as error:
        raise ValueError("CSV 题库需要表头。") from error
    columns, _ = csv_columns(header)
    selected = next((record for position, record in enumerate(records) if position == index), None)
    if selected is None:
        raise BankEditError(HTTPStatus.CONFLICT, "原题位置已变更，请重新读取题库。")

    row, start, end = selected
    if any(value.strip(JS_TRIM_CHARACTERS) for value in row[len(header):]):
        raise ValueError("CSV 数据列多于表头。")
    stem_column = columns["stem"]
    stem = row[stem_column] if stem_column < len(row) else ""
    verify_stem(stem.replace("\r\n", "\n").replace("\r", "\n"), question["stem"])

    column = columns.get("explanation", len(header))
    current = row[column] if column < len(header) and column < len(row) else ""
    current = current.replace("\r\n", "\n").replace("\r", "\n")
    if current == explanation:
        return text
    newline = re.search(r"(?:\r\n?|\n)\Z", text[header_start:header_end])
    ending = newline[0] if newline else "\n"
    cell = csv_line([explanation.replace("\n", ending)], "") if explanation else ""
    updated = replace_csv_field(text, start, end, column, cell)
    if column == len(header):
        updated = replace_csv_field(updated, header_start, header_end, column, "解析")
    return updated


def update_json_explanation(text, index, question, explanation):
    try:
        data, records = json_questions(text)
        if index >= len(records):
            raise BankEditError(HTTPStatus.CONFLICT, "原题位置已变更，请重新读取题库。")
        item = records[index]
        stem = next((item[key] for key in ("question", "stem", "题目", "题干", "问题") if key in item), None)
        verify_stem(stem, question["stem"])
        field = next((key for key in ("explanation", "解析", "答案解析") if key in item), "explanation")
        if (item.get(field) or "") == explanation:
            return text
        item[field] = explanation
        newline = re.search(r"\r\n?|\n", text)
        ending = newline[0] if newline else "\n"
        serialized = json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2)
        return serialized.replace("\n", ending) + ending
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

    def rewrite(self, relative, revision, update):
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
        if contents != original:
            self.save(path, contents, original)
        return self.descriptor(path, contents)
