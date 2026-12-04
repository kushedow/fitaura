"""Голос ведёт тренировку: название упражнения в начале и «Продолжаем. …» после отдыха.

Проверка идёт в настоящем браузере: синтезатор речи подменяется до загрузки приложения
(`Page.addScriptToEvaluateOnNewDocument`), а всё сказанное складывается в `window.__said`.
Так видно не текст исходников, а то, что человек реально услышит: «Отжимания» на старте
пункта, «Перерыв» в карточке отдыха и «Продолжаем. Отжимания» после пропуска отдыха.

    python3 tests/test_voice.py --url http://127.0.0.1:8791
    python3 tests/test_voice.py --url http://127.0.0.1:8791 --chrome "/Applications/…"

Chrome и сервер запускает сам тест или получает адрес готового (как `tests/test_web.sh`).
Общение с браузером — по Chrome DevTools Protocol: своего websocket-клиента хватает,
поэтому зависимостей нет.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    shutil.which("google-chrome") or "",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
]

# Подмена синтезатора: приложение говорит через window.speechSynthesis.speak.
STUB = """
window.__said = [];
const voiceStub = {
  speaking: false,
  pending: false,
  getVoices: () => [],
  cancel() {},
  speak(utterance) { window.__said.push(String(utterance.text)); },
  addEventListener() {},
  removeEventListener() {},
};
Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => voiceStub });
"""


# --- минимальный websocket: CDP не отдаёт ничего проще ---
class WS:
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


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_for(fn, timeout: float, step: float = 0.2):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = fn()
        if value:
            return value
        time.sleep(step)
    return None


class Browser:
    """Headless Chrome с открытой сессией CDP."""

    def __init__(self, chrome: str):
        self.port = free_port()
        self.profile = tempfile.mkdtemp(prefix="fitaura-voice-")
        self.proc = subprocess.Popen(
            [chrome, "--headless=new", "--no-sandbox", "--disable-gpu",
             "--no-first-run", "--no-default-browser-check", "--mute-audio",
             f"--remote-debugging-port={self.port}", f"--user-data-dir={self.profile}",
             "about:blank"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        version = wait_for(lambda: self._version(), 20.0)
        if not version:
            raise RuntimeError("Chrome не поднял отладочный порт")
        self.ws = WS(version["webSocketDebuggerUrl"])
        target = self.ws.call("Target.createTarget", {"url": "about:blank"})["result"]["targetId"]
        self.session = self.ws.call("Target.attachToTarget",
                                    {"targetId": target, "flatten": True})["result"]["sessionId"]
        self.ws.call("Page.enable", {}, self.session)
        self.ws.call("Runtime.enable", {}, self.session)
        self.ws.call("Page.addScriptToEvaluateOnNewDocument", {"source": STUB}, self.session)

    def _version(self):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/version", timeout=2) as r:
                return json.loads(r.read().decode())
        except Exception:
            return None

    def open(self, url: str) -> None:
        self.ws.call("Page.navigate", {"url": url}, self.session)

    def js(self, expression: str):
        reply = self.ws.call("Runtime.evaluate",
                             {"expression": expression, "returnByValue": True, "awaitPromise": True},
                             self.session)
        result = reply.get("result", {})
        if result.get("exceptionDetails"):
            return None
        return result.get("result", {}).get("value")

    def said(self) -> list[str]:
        value = self.js("JSON.stringify(window.__said || [])")
        return json.loads(value) if isinstance(value, str) else []

    def spoken(self, phrase: str, timeout: float = 10.0) -> bool:
        return bool(wait_for(lambda: phrase in self.said(), timeout))

    def title(self) -> str:
        value = self.js("(document.querySelector('.exercise__title') || {}).textContent || ''")
        return (value or "").strip()

    def close(self) -> None:
        try:
            self.proc.terminate()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()
        shutil.rmtree(self.profile, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8791",
                        help="адрес запущенного сервера fitaura")
    parser.add_argument("--chrome", default="", help="путь к Chrome")
    args = parser.parse_args()

    chrome = args.chrome or next((c for c in CHROME_CANDIDATES if c and os.path.exists(c)), "")
    if not chrome:
        print("Chrome не найден — тест голоса пропущен")
        return 0

    base = args.url.rstrip("/") + "/vue/exercise"
    music = "?training=pushup-ladder&item=0"          # ступень 1: отжимания
    rest = "?training=pushup-ladder&item=1"           # перерыв 20 с после неё

    fails: list[str] = []
    browser = Browser(chrome)

    def check(name: str, ok: bool, extra: str = "") -> None:
        print(("  ok    " if ok else "  ФЕЙЛ  ") + name + (f"  → {extra}" if extra else ""))
        if not ok:
            fails.append(name)

    try:
        print("проверяю голос:")

        # 1. начало упражнения — его название
        browser.open(base + music)
        name = wait_for(lambda: browser.title() if browser.title() not in ("", "—") else "", 15.0) or ""
        said = wait_for(lambda: browser.said() or None, 15.0) or []
        check("в начале упражнения звучит его название",
              bool(name) and said[:1] == [name], f"{said} / заголовок «{name}»")

        # 2. перерыв — «Перерыв»
        browser.open(base + rest)
        check("на перерыве звучит «Перерыв»", browser.spoken("Перерыв"), str(browser.said()))

        # 3. пропуск перерыва кнопкой — «Продолжаем. <упражнение>»
        before = len(browser.said())
        clicked = browser.js(
            "(() => { const b = document.querySelector('.rest__skip');"
            " if (!b) return 'нет кнопки'; b.click(); return 'ok'; })()")
        check("карточка перерыва закрывается кнопкой", clicked == "ok", str(clicked))
        name = wait_for(lambda: browser.title() if browser.title() not in ("", "—") else "", 10.0) or name
        phrase = f"Продолжаем. {name}"
        said = wait_for(lambda: [p for p in browser.said()[before:] if p], 15.0) or []
        check("после отдыха звучит «Продолжаем. Отжимания»", phrase in said, str(said))
        check("название не звучит вторым отдельным словом", said == [phrase], str(said))

        # 4. окно повтора молчит: это не начало упражнения
        browser.open(base + "?training=pushup-ladder&item=0&replay="
                     "e26dc99e-1a50-593b-9233-eae252661938&rep=1")
        time.sleep(3.0)
        check("окно повтора ничего не объявляет", browser.said() == [], str(browser.said()))
    finally:
        browser.close()

    print()
    if fails:
        print(f"провалено проверок голоса: {len(fails)}")
        return 1
    print("голос ведёт тренировку как задумано")
    return 0


if __name__ == "__main__":
    sys.exit(main())
