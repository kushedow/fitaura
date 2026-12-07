/* Синтез речи прямо в браузере: модель tiny-voca-ru (4.5 млн параметров, 24 кГц).

   Ассеты — из открытой демонстрации https://huggingface.co/spaces/egnch/tiny-voca-ru-demo
   (лицензия Apache-2.0, словарь ударений и модели accent/omograph — из ruaccent, MIT):

     assets/model.onnx        20 МБ   сама TTS-модель (ONNX, WASM)
     assets/phonemizer.zip   1.5 МБ   питоновский фронтенд tiny_voca_ru + словарь ударений
     assets/accent.onnx      0.8 МБ   ударение в незнакомых словах
     assets/config.json              символы, голоса, частота, пределы

   Тяжёлые части (Pyodide, ONNX Runtime Web) приезжают с CDN, модели — с Hugging Face,
   всё кэшируется в Cache API: второй запуск не качает 35 МБ заново.

   Модель омографов (`omograph.onnx`, 10 МБ) не берём: она выбирает чтение для слов вроде
   «замок», а наши фразы — команды и названия упражнений, где таких двусмысленностей нет.
   Экономия в треть веса ради редкого случая.

   Работает в отдельном потоке: Pyodide и ONNX не должны занимать главный, иначе камера
   и скелет начнут дёргаться. Сообщения внутрь: `load`, `speak`; наружу: `status`, `ready`,
   `sentence`, `done`, `error`. */
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const ASSETS = 'https://huggingface.co/spaces/egnch/tiny-voca-ru-demo/resolve/main/';
const VERSION = 'ru-5';                 // поднимаем, когда меняются файлы в assets/

importScripts(PYODIDE + 'pyodide.js', ORT + 'ort.wasm.min.js');
ort.env.wasm.wasmPaths = ORT;
ort.env.wasm.numThreads = 1;

let pyodide;
let phonemize;
let unknownWords;
let learnStress;
let accentuateSentence;
let session;
let accent;
let config;

const status = (text, progress) => postMessage({ type: 'status', text, progress });

const downloads = new Map();
function reportDownloads(label) {
  let received = 0;
  let total = 0;
  for (const item of downloads.values()) {
    received += item.received;
    total += item.total;
  }
  status(label, total ? received / total : undefined);
}

async function download(path, label) {
  const url = `${ASSETS}${path}?v=${VERSION}`;
  let store = null;
  try {
    store = await caches.open(`fitaura-voice-${VERSION}`);
    const hit = await store.match(url);
    if (hit) return new Uint8Array(await hit.arrayBuffer());
  } catch (error) { store = null; }
  const bytes = await fetchBytes(url, label);
  if (store) store.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

async function fetchBytes(url, label) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body || !total) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  downloads.set(url, { received: 0, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    downloads.set(url, { received, total });
    reportDownloads(label);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/* Фронтенд: Pyodide + tiny_voca_ru из phonemizer.zip. Он же приводит текст к чтению:
   числа, «ё», знаки, ударения по словарю. Без него модель получит не те символы. */
async function loadPhonemizer() {
  status('Загрузка фонетизатора');
  pyodide = await loadPyodide({ indexURL: PYODIDE });
  const source = await download('assets/phonemizer.zip', 'Загрузка фонетизатора и словаря ударений');
  status('Запуск фонетизатора');
  pyodide.unpackArchive(source.buffer, 'zip', { extractDir: '/phonemizer' });
  pyodide.runPython(`
import json, sys
sys.path.insert(0, "/phonemizer")
from tiny_voca_ru import frontend

provider = frontend.stress_provider()

def phonemize_json(sentence, stressed=False):
    try:
        result = frontend.phonemize(sentence, stressed=stressed)
    except frontend.NothingToPronounce:
        return "null"
    return json.dumps(
        {
            "ids": list(result.ids),
            "stress": list(result.stress),
            "text": frontend.transcribe(sentence, stressed=stressed),
        },
        ensure_ascii=False,
    )

def unknown_json(raw):
    return json.dumps(
        [[word, frontend.accent_input_ids(word)] for word in frontend.unknown_words(raw, provider)],
        ensure_ascii=False,
    )

def learn_stress(word, logits):
    provider.extra[word] = frontend.stress_from_logits(word, json.loads(logits))

def accentuate_json(sentence):
    # модель омографов не подключена: читаем по словарю и умолчанию
    return provider.accentuate(frontend.normalize(sentence))

phonemize_json("Разминка.")
`);
  phonemize = pyodide.globals.get('phonemize_json');
  unknownWords = pyodide.globals.get('unknown_json');
  learnStress = pyodide.globals.get('learn_stress');
  accentuateSentence = pyodide.globals.get('accentuate_json');
}

async function loadModel() {
  const response = await fetch(`${ASSETS}assets/config.json?v=${VERSION}`);
  if (!response.ok) throw new Error(`config.json: ${response.status}`);
  config = await response.json();
  const bytes = await download('assets/model.onnx', 'Загрузка голосовой модели');
  status('Запуск модели');
  session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
}

async function loadAccent() {
  const bytes = await download('assets/accent.onnx', 'Загрузка модели ударений');
  accent = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
}

/** Ударение для слов, которых нет в словаре: accent.onnx на уровне символов. */
async function stressUnknownWords(text) {
  for (const [word, ids] of JSON.parse(unknownWords(text))) {
    const integers = (values) => new ort.Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, ids.length]);
    const output = await accent.run({
      input_ids: integers(ids),
      attention_mask: integers(ids.map(() => 1)),
      token_type_ids: integers(ids.map(() => 0)),
    });
    const logits = Array.from(output.logits.data);
    learnStress(word, JSON.stringify(ids.map((_, i) => logits.slice(3 * i, 3 * i + 3))));
  }
}

/* Разбиение на предложения — как в tiny_voca_ru.frontend.tokenize: точка после
   сокращения («см.», «т. е.») предложение не заканчивает. */
const ABBREVIATIONS = /(?<![\p{L}\p{N}_])(?:тыс|млн|млрд|руб|коп|долл|ул|пр|просп|пер|наб|пл|обл|кв|корп|стр|рис|табл|см|ср|напр|проф|акад|доц|им|св|гр|тел|др|т\.\s?е|т\.\s?д|т\.\s?п|т\.\s?к|т\.\s?н|г|д|п|т|ч|р|в|с|н)\.$/iu;

function sentences(text) {
  const parts = [];
  let current = '';
  for (const piece of text.replace(/\s+/g, ' ').trim().split(/(?<=[.!?…]["')\]»“]?)\s+(?=["'(\[«„]?\+?[A-ZА-ЯЁ0-9])/u)) {
    current = current ? `${current} ${piece}` : piece;
    const plain = current.replace(/\+/g, '');
    if (!ABBREVIATIONS.test(plain) && !/(?<![\p{L}\p{N}_])[A-ZА-ЯЁ]\.$/u.test(plain)) {
      parts.push(current);
      current = '';
    }
  }
  if (current) parts.push(current);
  return parts.filter((part) => /[\p{L}\p{N}]/u.test(part));
}

/** В конце фразы должна быть точка: по ней модель понимает, что это конец. */
function finished(text) {
  const body = text.replace(/\s+$/, '');
  if (!body) return text;
  const last = body.split(/\s+/).pop();
  const marked = /[\p{L}\p{N}]/u.test(last)
    ? /[.!?…,;:]["'”’)\]»]*$/.test(last)
    : /[.!?…]/.test(last) || /^[,;:]$/.test(last);
  return marked ? text : `${body}.`;
}

/** Уложить фразу в предел модели: длинную режем по запятым, потом по словам. */
function fit(sentence) {
  const result = JSON.parse(phonemize(sentence, true));
  if (!result) return [];
  if (result.ids.length <= config.model.max_tokens - 12) return [result];
  const pieces = sentence.split(/(?<=[,;:—])\s+/);
  if (pieces.length > 1) return pieces.flatMap(fit);
  const words = sentence.split(' ');
  if (words.length < 2) return [];
  const half = Math.ceil(words.length / 2);
  return [...fit(words.slice(0, half).join(' ')), ...fit(words.slice(half).join(' '))];
}

async function synthesize(phones, voice, speed) {
  const count = phones.ids.length;
  const integers = (values) => new ort.Tensor('int64', BigInt64Array.from(values.map(BigInt)), [1, count]);
  const scalar = (value) => new ort.Tensor('float32', Float32Array.from([value]), [1]);
  const output = await session.run({
    tokens: integers(phones.ids),
    stress: integers(phones.stress),
    voice: new ort.Tensor('int64', BigInt64Array.from([BigInt(voice)]), [1]),
    speed: scalar(speed),
    pitch_shift: scalar(0),
    pitch_range: scalar(1),
  });
  return output.audio.data;
}

const PEAK = 0.99;
function limitPeak(samples) {
  let loudest = 0;
  for (let i = 0; i < samples.length; i += 1) loudest = Math.max(loudest, Math.abs(samples[i]));
  if (loudest > PEAK) {
    for (let i = 0; i < samples.length; i += 1) samples[i] *= PEAK / loudest;
  }
}

async function speak({ id, text, voice = 1, speed = 1 }) {
  const list = sentences(finished(text));
  for (let index = 0; index < list.length; index += 1) {
    const stressed = accentuateSentence(list[index]);
    const utterances = sentences(stressed).flatMap(fit);
    for (const phones of utterances) {
      const audio = await synthesize(phones, voice, speed);
      const heard = audio.slice();
      limitPeak(heard);
      postMessage(
        { type: 'sentence', id, index, total: list.length, phonemes: phones.text,
          audio: heard, sampleRate: config.sample_rate },
        [heard.buffer],
      );
    }
  }
  postMessage({ type: 'done', id });
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      downloads.clear();
      await Promise.all([loadPhonemizer(), loadModel(), loadAccent()]);
      postMessage({ type: 'ready', voices: config.voices, sampleRate: config.sample_rate });
    } else if (data.type === 'speak') {
      await stressUnknownWords(data.text);
      await speak(data);
    }
  } catch (error) {
    postMessage({ type: 'error', id: data && data.id, message: String((error && error.message) || error) });
  }
};
