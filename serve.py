import argparse
import errno
import json
import os
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from bank_editor import BankEditError, BankEditor, revision_for
from mistake_book import MistakeBook, MistakeStorageError


APP_ROOT = Path(__file__).resolve().parent
CONFIG_PATH = APP_ROOT / "config.json"
DATA_ROOT_ENV = "ZHUTI_DATA_ROOT"
BANK_EXTENSIONS = {".csv", ".json"}
STATIC_ROUTES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/question-bank.js": ("question-bank.js", "text/javascript; charset=utf-8"),
    "/bank-editor.js": ("bank-editor.js", "text/javascript; charset=utf-8"),
}
LOOPBACK = "127.0.0.1"
MAX_ATTEMPT_BYTES = 4 * 1024 * 1024


def load_data_root():
    value = os.environ.get(DATA_ROOT_ENV)
    if value is None:
        try:
            config = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
        except FileNotFoundError as error:
            raise ValueError(f"找不到 {CONFIG_PATH}，请配置 data_root。") from error
        except (OSError, ValueError, RecursionError) as error:
            raise ValueError(f"无法读取 {CONFIG_PATH}，请检查 JSON 格式和文件权限。") from error
        value = config.get("data_root") if isinstance(config, dict) else None
        source = "config.json 中的 data_root"
        base = CONFIG_PATH.parent
    else:
        source = DATA_ROOT_ENV
        base = Path.cwd()

    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{source} 须填写数据根目录。")
    try:
        root = (base / Path(value).expanduser()).resolve()
    except (OSError, RuntimeError, ValueError) as error:
        raise ValueError(f"{source} 的目录路径无效。") from error
    if not root.is_dir():
        raise ValueError(f"数据根目录不可用。请检查 {root}。")
    for name in ("题库", "错题本"):
        path = root / name
        if not path.is_dir() or path.is_symlink():
            raise ValueError(f"数据根目录需要实际的「{name}」文件夹。请检查 {path}。")
    return root


def bank_file(relative_path, bank_root):
    parts = relative_path.split("/")
    if any(not part or part.startswith(".") for part in parts):
        return None
    if bank_root.is_symlink() or Path(parts[-1]).suffix.lower() not in BANK_EXTENSIONS:
        return None

    root = bank_root.resolve()
    candidate = root.joinpath(*parts)
    try:
        resolved = candidate.resolve(strict=True)
        resolved.relative_to(root)
        if candidate != resolved or not resolved.is_file():
            return None
    except (OSError, RuntimeError, ValueError):
        return None
    return resolved


def list_banks(bank_root):
    if bank_root.is_symlink():
        return []

    banks = []
    for directory, subdirectories, files in os.walk(bank_root):
        subdirectories[:] = [name for name in subdirectories if not name.startswith(".")]
        for name in files:
            path = (Path(directory) / name).relative_to(bank_root).as_posix()
            if bank_file(path, bank_root) is not None:
                banks.append({"name": name, "path": path})
    return sorted(banks, key=lambda bank: (bank["path"].casefold(), bank["path"]))


class AppHandler(BaseHTTPRequestHandler):
    def local_host(self):
        port = self.server.server_port
        hosts = self.headers.get_all("Host")
        if hosts not in ([f"{LOOPBACK}:{port}"], [f"localhost:{port}"]):
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "请通过本机访问逐题。"})
            return None
        return hosts[0]

    def do_GET(self):
        if self.local_host() is None:
            return

        try:
            target = urlsplit(self.path)
        except ValueError:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "请求地址无效。"})
            return
        if target.path == "/api/banks":
            self.send_json(HTTPStatus.OK, {"banks": list_banks(self.server.bank_root)})
        elif target.path == "/api/bank":
            self.send_bank(target.query)
        elif target.path == "/api/mistakes":
            try:
                params = parse_qs(target.query, keep_blank_values=True, strict_parsing=True, max_num_fields=1)
                if params and "scope" not in params:
                    raise ValueError
                data = self.server.mistake_book.list(params.get("scope", ["pending"])[0])
            except ValueError:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "错题复习范围无效。"})
                return
            except MistakeStorageError as error:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
                return
            except OSError:
                self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "无法读取本地错题本。"})
                return
            self.send_json(HTTPStatus.OK, data)
        elif target.path in STATIC_ROUTES:
            filename, content_type = STATIC_ROUTES[target.path]
            try:
                contents = (APP_ROOT / filename).read_bytes()
            except OSError:
                self.send_json(HTTPStatus.NOT_FOUND, {"error": "页面文件不可用。"})
                return
            self.send_contents(HTTPStatus.OK, content_type, contents)
        else:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "找不到页面。"})

    def do_POST(self):
        host = self.local_host()
        if host is None:
            return
        operations = {
            "/api/mistakes/attempt": (self.server.mistake_book.record, HTTPStatus.OK),
            "/api/banks": (self.server.bank_editor.create, HTTPStatus.CREATED),
            "/api/banks/question": (self.server.bank_editor.append, HTTPStatus.CREATED),
            "/api/banks/explanation": (self.server.update_explanation, HTTPStatus.OK),
            "/api/banks/answer": (self.server.correct_answer, HTTPStatus.OK),
        }
        route = operations.get(self.path)
        if route is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "找不到页面。"})
            return
        operation, status = route
        is_attempt = self.path == "/api/mistakes/attempt"
        subject = "答题记录" if is_attempt else "题库写入请求"

        origins = self.headers.get_all("Origin")
        if origins is not None and origins != [f"http://{host}"]:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": f"请从逐题页面提交{subject}。"})
            return
        if self.headers.get_content_type() != "application/json":
            self.send_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": f"{subject}须为 JSON。"})
            return

        lengths = self.headers.get_all("Content-Length", [])
        try:
            size = int(lengths[0]) if len(lengths) == 1 else 0
        except ValueError:
            size = 0
        if size <= 0:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": f"请提供{subject}。"})
            return
        if size > MAX_ATTEMPT_BYTES:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": f"{subject}过大。"})
            return

        try:
            data = json.loads(self.rfile.read(size).decode("utf-8"))
        except (ValueError, RecursionError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": f"{subject}格式无效。"})
            return

        try:
            result = operation(data)
        except BankEditError as error:
            self.send_json(error.status, {"error": str(error)})
            return
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return
        except MistakeStorageError as error:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
            return
        except OSError:
            message = "无法保存本地错题记录。" if is_attempt else "无法保存本地题库。"
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": message})
            return
        self.send_json(status, result)

    def send_bank(self, query):
        try:
            values = parse_qs(query, strict_parsing=True, max_num_fields=1).get("path", [])
        except ValueError:
            values = []
        if len(values) != 1:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "请指定要打开的题库。"})
            return

        path = self.server.find_bank(values[0])
        if path is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "题库已移动或删除，请刷新题库列表。"})
            return
        try:
            contents = path.read_bytes()
        except OSError:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "无法读取题库，请确认文件仍可访问。"})
            return

        try:
            contents.decode("utf-8")
        except UnicodeDecodeError:
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"error": "请将题库保存为 UTF-8 编码。"})
            return
        self.send_contents(
            HTTPStatus.OK, "text/plain; charset=utf-8", contents, extra_headers=(("ETag", revision_for(contents)),)
        )

    def send_json(self, status, contents):
        body = json.dumps(contents, ensure_ascii=False).encode("utf-8")
        self.send_contents(status, "application/json; charset=utf-8", body)

    def send_contents(self, status, content_type, body, extra_headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in extra_headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)


class AppServer(ThreadingHTTPServer):
    def __init__(self, port, data_root):
        self.bank_root = data_root / "题库"
        self.bank_editor = BankEditor(self.bank_root, self.find_bank)
        self.mistake_book = MistakeBook(
            data_root / "错题本", legacy_path=data_root / ".zhuti" / "mistakes.sqlite3", bank_file=self.find_bank
        )
        super().__init__((LOOPBACK, port), AppHandler)

    def find_bank(self, relative_path):
        return bank_file(relative_path, self.bank_root)

    def update_explanation(self, data):
        return self.bank_editor.update_explanation(data, self.mistake_book.update_explanation)

    def correct_answer(self, data):
        return self.bank_editor.correct_answer(data, self.mistake_book.correct_answer)


def create_server(port, data_root):
    try:
        return AppServer(port, data_root)
    except OSError as error:
        if port == 0 or error.errno != errno.EADDRINUSE:
            raise
        return AppServer(0, data_root)


def main():
    parser = argparse.ArgumentParser(description="启动逐题本地网页。")
    parser.add_argument("--port", type=int, default=8765, help="本机访问端口，0 表示自动分配。")
    parser.add_argument("--no-browser", action="store_true", help="启动后由你自行打开网页。")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("端口须在 0 到 65535 之间。")
    try:
        data_root = load_data_root()
    except ValueError as error:
        parser.error(str(error))

    with create_server(args.port, data_root) as server:
        url = f"http://{LOOPBACK}:{server.server_port}/"
        print(f"数据目录 {data_root}", flush=True)
        print(f"逐题已启动 {url}", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
