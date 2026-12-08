"""Браузер для проверок, которым мало headless-дампа DOM.

Свой websocket-клиент к Chrome DevTools Protocol — на стандартной библиотеке, без
зависимостей. Нужен, когда проверять надо не разметку, а поведение: что приложение
сказало голосом, что нарисовано на холсте, куда перемотался таймлайн.

    from cdp import Browser, find_chrome
    browser = Browser(find_chrome())
    try:
        browser.open("http://127.0.0.1:8765/exercise")
        print(browser.js("document.title"))
    finally:
        browser.close()

Проверки, которые этим пользуются: `test_voice.py` (озвучка) и `test_replay.py`
(окно повтора). Запускать из папки `app`: `python3 tests/test_replay.py --url …`.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import tempfile
import time
import urllib.request

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
]


def find_chrome() -> str:
    return next((path for path in CHROME_CANDIDATES if path and os.path.exists(path)), "")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for(fn, timeout: float, step: float = 0.2):
    """Ждать, пока функция вернёт что-то истинное; иначе None по таймауту."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(step)
    return None


class WS:
    """Минимальный websocket: один текстовый кадр, без фрагментации."""

    def __init__(self, url: str):
        host_port, path = url[5:].split("/", 1)          # ws://host:port/path
        host, port = host_port.split(":")
        self.sock = socket.create_connection((host, int(port)), timeout=30)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((
            f"GET /{path} HTTP/1.1\r\nHost: {host_port}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n\r\n"
        ).encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise ConnectionError("браузер закрыл соединение на рукопожатии")
            buf += chunk
        head, self.tail = buf.split(b"\r\n\r\n", 1)
        if b"101" not in head.split(b"\r\n")[0]:
            raise ConnectionError(f"рукопожатие не удалось: {head[:80]!r}")
        self.next_id = 0

    def _read(self, n: int) -> bytes:
        while len(self.tail) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("соединение закрыто")
            self.tail += chunk
        out, self.tail = self.tail[:n], self.tail[n:]
        return out

    def _send(self, payload: dict) -> None:
        data = json.dumps(payload).encode()
        header = bytearray([0x81])
        mask = os.urandom(4)
        size = len(data)
        if size < 126:
            header.append(0x80 | size)
        elif size < 1 << 16:
            header.append(0x80 | 126)
            header += struct.pack(">H", size)
        else:
            header.append(0x80 | 127)
            header += struct.pack(">Q", size)
        masked = bytes(byte ^ mask[i % 4] for i, byte in enumerate(data))
        self.sock.sendall(bytes(header) + mask + masked)

    def _recv(self) -> dict:
        _first, second = self._read(2)
        size = second & 0x7F
        if size == 126:
            size = struct.unpack(">H", self._read(2))[0]
        elif size == 127:
            size = struct.unpack(">Q", self._read(8))[0]
        return json.loads(self._read(size).decode())

    def call(self, method: str, params: dict | None = None, session: str = "") -> dict:
        self.next_id += 1
        message = {"id": self.next_id, "method": method, "params": params or {}}
        if session:
            message["sessionId"] = session
        self._send(message)
        while True:
            reply = self._recv()
            if reply.get("id") == self.next_id:
                return reply


class Browser:
    """Headless Chrome с открытой сессией CDP и необязательным стартовым скриптом."""

    def __init__(self, chrome: str, init_script: str = "", extra_args=None):
        """`extra_args` — дополнительные флаги Chrome (например, программный WebGL,
        без которого MediaPipe в браузере не считает: ему нужен WebGL даже на CPU)."""
        if not chrome:
            raise RuntimeError("Chrome не найден")
        self.port = free_port()
        self.profile = tempfile.mkdtemp(prefix="fitaura-check-")
        self.proc = subprocess.Popen(
            [chrome, "--headless=new", "--no-sandbox", "--disable-gpu",
             "--no-first-run", "--no-default-browser-check", "--mute-audio",
             # окно как у обычного ноутбука: интерфейс крупный и рассчитан на него
             "--window-size=1280,900",
             f"--remote-debugging-port={self.port}", f"--user-data-dir={self.profile}",
             *(extra_args or []), "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        version = wait_for(self._version, 20.0)
        if not version:
            raise RuntimeError("Chrome не поднял отладочный порт")
        self.ws = WS(version["webSocketDebuggerUrl"])
        target = self.ws.call("Target.createTarget", {"url": "about:blank"})["result"]["targetId"]
        self.session = self.ws.call("Target.attachToTarget",
                                    {"targetId": target, "flatten": True})["result"]["sessionId"]
        self.ws.call("Page.enable", {}, self.session)
        self.ws.call("Runtime.enable", {}, self.session)
        if init_script:
            self.ws.call("Page.addScriptToEvaluateOnNewDocument",
                         {"source": init_script}, self.session)

    def _version(self):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/version", timeout=2) as resp:
                return json.loads(resp.read().decode())
        except Exception:
            return None

    def open(self, url: str) -> None:
        """Открыть адрес как новый документ.

        Приложение живёт под решёткой (`/#/init`, `/#/exercise?…`), а переход между
        такими адресами — навигация внутри документа: `Page.navigate` не перезагружает
        страницу, и заглушки (камера, скелет, синтезатор) остаются с прошлого «экрана».
        Тесты рассчитывают на чистый документ, поэтому при смене только хеша
        перезагружаем страницу явно.
        """
        same_document = str(url).split('#')[0] == str(getattr(self, '_url', '')).split('#')[0]
        first_time = not getattr(self, '_url', '')
        if not first_time and same_document and '#' in str(url):
            # Между двумя адресами под решёткой браузер не перезагружает страницу, а тесты
            # рассчитывают на чистый документ (заглушки камеры, скелета, синтезатора живут
            # в документе). Пустой документ в середине гарантирует новую загрузку, в
            # отличие от `Page.reload` сразу после навигации по хешу.
            self.ws.call("Page.navigate", {"url": "about:blank"}, self.session)
            self._wait_ready()
        self.ws.call("Page.navigate", {"url": url}, self.session)
        self._url = url

    def _wait_ready(self, timeout: float = 8.0) -> bool:
        """Дождаться, пока документ загрузится (после навигации по хешу)."""
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                if self.js("document.readyState") in ("complete", "interactive"):
                    return True
            except Exception:
                pass
            time.sleep(0.1)
        return False

    def js(self, expression: str):
        reply = self.ws.call("Runtime.evaluate",
                             {"expression": expression, "returnByValue": True, "awaitPromise": True},
                             self.session)
        result = reply.get("result", {})
        if result.get("exceptionDetails"):
            return None
        return result.get("result", {}).get("value")

    def click(self, x: float, y: float) -> None:
        """Настоящий клик мышью по координатам страницы.

        Событие приходит от браузера, то есть `isTrusted: true` — в отличие от
        `element.click()` из JS, который активацией пользователя не считается
        (именно по этому признаку различаются живая мышь и указатель рукой).
        """
        for kind in ('mousePressed', 'mouseReleased'):
            self.ws.call('Input.dispatchMouseEvent',
                         {'type': kind, 'x': x, 'y': y, 'button': 'left', 'clickCount': 1},
                         self.session)

    def wait_js(self, expression: str, timeout: float = 15.0):
        """Ждать, пока выражение в браузере станет истинным, и вернуть его значение."""
        return wait_for(lambda: self.js(expression), timeout)

    def close(self) -> None:
        try:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()
        shutil.rmtree(self.profile, ignore_errors=True)


def check(report: dict, name: str, ok: bool, extra: str = "") -> None:
    """Печать результата проверки в общем формате тестов (ok/ФЕЙЛ)."""
    print(("  ok    " if ok else "  ФЕЙЛ  ") + name + (f"  → {extra}" if extra else ""))
    if not ok:
        report["fails"].append(name)
