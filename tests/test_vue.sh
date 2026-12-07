#!/bin/sh
# Тест клиента на Vue без браузера: собираем временное дерево с заглушками
# vue/pinia/vue-router и окружения, затем прогоняем сторы в jsc.

# Тесты отключены по умолчанию: см. README.md, раздел «Тесты отключены».
if [ "${FITAURA_TESTS:-}" != "1" ]; then
  echo "тесты отключены — запустите с FITAURA_TESTS=1 (см. README.md)"
  exit 0
fi
set -e
APP_DIR=$(cd "$(dirname "$0")/.." && pwd)
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
[ -x "$JSC" ] || { echo "нет jsc — тест работает только на macOS"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp -R "$APP_DIR/client" "$TMP/app"
rm -f "$TMP/app/index.html"
cp "$APP_DIR/tests/test_vue.mjs" "$TMP/app/"

# каталог упражнений из exercises/ — как ответ /api/exercises
python3 - "$APP_DIR/exercises" "$TMP/app/catalog.mjs" <<'PY'
import json, pathlib, sys
folder = pathlib.Path(sys.argv[1])
found = []
for path in sorted(folder.glob("*.json")):
    spec = json.loads(path.read_text(encoding="utf-8"))
    spec.pop("schema", None)
    order = spec.pop("order", 0)
    found.append((order, spec))
found.sort(key=lambda item: item[0])          # порядок каталога — как у сервера
specs = [spec for _, spec in found]
open(sys.argv[2], "w").write("export default " + json.dumps(specs, ensure_ascii=False) + ";\n")
PY

cat > "$TMP/app/shim.mjs" <<'JS'
/* Окружение браузера, которого нет в jsc. */
globalThis.localStorage = {
  _d: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
};
globalThis.crypto = { randomUUID: () => 'uuid-' + Math.random().toString(36).slice(2, 10) };
globalThis.performance = { now: () => Date.now() };
globalThis.window = {};
globalThis.document = {};
// URL и Worker нужны голосу: адрес воркера собирается из import.meta.url
class UrlShim {
  constructor(path, base) {
    this.href = base ? String(base).replace(/[^/]*$/, '') + String(path) : String(path);
  }
  toString() { return this.href; }
}
UrlShim.createObjectURL = () => 'blob:fitaura';
UrlShim.revokeObjectURL = () => {};
globalThis.URL = UrlShim;
globalThis.Worker = class {
  constructor(url) { this.url = url; this.onmessage = null; }
  postMessage() {}
  terminate() {}
};
// Web Audio: звук в тесте не нужен, нужны только объекты, на которые опирается sound.js
class FakeNode {
  constructor() { this.onended = null; }
  connect(target) { return target; }
  disconnect() {}
  start() { if (this.onended) this.onended(); }
  stop() {}
  setValueAtTime() { return this; }
  exponentialRampToValueAtTime() { return this; }
  setTargetAtTime() { return this; }
}
globalThis.AudioContext = class {
  constructor() {
    this.state = 'running';
    this.currentTime = 0;
    this.destination = new FakeNode();
  }
  resume() { this.state = 'running'; }
  createBuffer(channels, length, rate) {
    const data = new Float32Array(length);
    return { duration: length / rate, getChannelData: () => data };
  }
  createBufferSource() { return new FakeNode(); }
  createGain() { return Object.assign(new FakeNode(), { gain: new FakeNode() }); }
  createOscillator() { return Object.assign(new FakeNode(), { frequency: new FakeNode(), type: 'sine' }); }
};
globalThis.window.AudioContext = globalThis.AudioContext;
globalThis.fetch = () => Promise.reject(new Error('нет сети в тесте'));
// таймеры: в jsc есть setTimeout, но нет clearTimeout/setInterval — нужны заглушки
globalThis.clearTimeout = globalThis.clearTimeout || (() => {});
globalThis.setInterval = globalThis.setInterval || (() => 0);
globalThis.clearInterval = globalThis.clearInterval || (() => {});
globalThis.requestAnimationFrame = globalThis.requestAnimationFrame || (() => 0);
globalThis.cancelAnimationFrame = globalThis.cancelAnimationFrame || (() => {});
JS

mkdir -p "$TMP/stubs"
cat > "$TMP/stubs/voice.mjs" <<'JS'
/* Заглушка модели голоса: синтеза не делает, но запоминает, что у неё попросили
   сказать, и отдаёт один «сэмпл» — этого хватает, чтобы проверить, какие фразы
   уходят в озвучку и в каком порядке. */
let state = { stage: 'ready', text: '', progress: null, voices: [] };
export const voiceState = { get value() { return state; } };
export const DEFAULT_VOICE = 'M';
// тексты, отправленные на синтез: массив общий с тестом (globalThis.__said)
export const said = globalThis.__said || (globalThis.__said = []);
export function loadVoice() { return Promise.resolve('local'); }
export function speakSentences(text, { onSentence } = {}) {
  said.push(text);
  if (onSentence) onSentence({ audio: new Float32Array(48), sampleRate: 24000, total: 1, index: 0 });
  return Promise.resolve();
}
JS
cat > "$TMP/stubs/vue.mjs" <<'JS'
export const defineComponent = (o) => o;
export const onMounted = () => {};
export const onBeforeUnmount = () => {};
export const ref = (v) => ({ value: v });
export const computed = (f) => ({ get value() { return f(); } });
export const watch = () => {};
export const nextTick = (f) => f && f();
export const createApp = () => ({ use() { return this; }, mount() {} });
export const markRaw = (v) => v;          // MediaStream не должен становиться реактивным
JS
cat > "$TMP/stubs/pinia.mjs" <<'JS'
/* Мини-реализация Pinia: стейт, геттеры, экшены. */
const registry = new Map();
export const createPinia = () => ({ install() {} });
export const defineStore = (id, options) => function useStore() {
  if (!registry.has(id)) {
    const store = { $id: id };
    Object.assign(store, options.state ? options.state() : {});
    for (const name of Object.keys(options.getters || {})) {
      const fn = options.getters[name];
      Object.defineProperty(store, name, { get() { return fn.call(store, store); }, enumerable: true });
    }
    for (const [name, fn] of Object.entries(options.actions || {})) store[name] = fn.bind(store);
    registry.set(id, store);
  }
  return registry.get(id);
};
JS
cat > "$TMP/stubs/vue-router.mjs" <<'JS'
export const createRouter = (o) => o;
export const createWebHistory = (b) => b;
export const useRouter = () => ({ push() {} });
export const useRoute = () => ({ query: {}, fullPath: '/' });
JS

# подменяем голые импорты на пути к заглушкам
python3 - "$TMP/app" <<'PY'
import pathlib, re, sys
root = pathlib.Path(sys.argv[1])
for p in root.rglob('*.js'):
    s = p.read_text()
    depth = len(p.relative_to(root).parts) - 1
    stub = '../' * (depth + 1) + 'stubs'
    s2 = re.sub(r"from 'vue'", f"from '{stub}/vue.mjs'", s)
    s2 = re.sub(r"from 'pinia'", f"from '{stub}/pinia.mjs'", s2)
    s2 = re.sub(r"from 'vue-router'", f"from '{stub}/vue-router.mjs'", s2)
    # голос: модель в jsc не запустить, вместо неё — заглушка, которая помнит фразы
    s2 = re.sub(r"from '\./voice/index\.js'", f"from '{stub}/voice.mjs'", s2)
    if s2 != s:
        p.write_text(s2)
PY

cd "$TMP/app"
"$JSC" -m test_vue.mjs
