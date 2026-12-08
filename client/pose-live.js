/* Живое распознавание скелета в браузере: MediaPipe Tasks Vision — единственный путь.

   Стартовому экрану сервер не нужен: модель считается здесь же, кадр никуда не уходит —
   ни трафика, ни очереди на сервер, ни задержки сети. Это тот же Pose Landmarker, что
   обёрнут питоном на сервере, только в WebAssembly; формат точек совпадает, поэтому
   дальше всё общее: `HandPointer` получает те же 33 точки `[x, y, z, visibility]`
   (нормализованные) и работает как обычно.

   И модель, и WASM — с CDN: у сервера своей копии модели больше нет (маршрут `/models/…`
   удалён вместе с файлом). Lite, а не full: в браузере на CPU разница в скорости заметна, а
   указателю нужны запястье и плечи, а не точность мелких суставов. WASM берём из того же
   пакета, что и JS: версия обязана совпадать с import map. Без сети модель не загрузится —
   экран честно скажет об этом, вместо того чтобы тянуть 5.7 МБ с самого сервера.

   Тестовая подмена: перед камерой в headless-браузере человека нет, поэтому тест кладёт
   в `window.__livePose` свой детектор с тем же интерфейсом. */

const VISION = '0.10.21';   // версия JS-пакета и WASM должна совпадать
const WASM_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION}/wasm`;
/* Модель — только с CDN MediaPipe: своей копии у сервера нет. */
const MODEL_URLS = [
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
];

/**
 * Скачать модель самим, а не отдавать это MediaPipe.
 *
 * Так видно прогресс: у встроенного загрузчика обратной связи нет, а на медленной сети
 * несколько секунд пустого экрана — плохой ответ. Качаем потоком, считаем проценты по
 * `content-length`, отдаём MediaPipe уже готовый `blob:`-адрес.
 */
async function downloadModel(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`модель не отдалась: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body || !total) {                       // нет потокового чтения — просто ждём
    const blob = await res.blob();
    onProgress(1);
    return blob;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return new Blob(chunks, { type: 'application/octet-stream' });
}

/* Один Landmarker на страницу: указатель и экран упражнения не работают одновременно,
   но перезагружать модель при переходе между экранами незачем — это десятки мегабайт
   в памяти и повторная загрузка с CDN. */
let shared = null;

/** На каком делегате поднялась модель: 'GPU' — быстро, 'CPU' — в разы медленнее. */
export let delegate = '';

/** Собрать Landmarker: сначала на GPU, если не вышло — на CPU. */
async function load(PoseLandmarker, fileset, modelUrl) {
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: modelUrl, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    const landmarker = await PoseLandmarker.createFromOptions(fileset, options('GPU'));
    delegate = 'GPU';
    return landmarker;
  } catch {
    const landmarker = await PoseLandmarker.createFromOptions(fileset, options('CPU'));
    delegate = 'CPU';
    return landmarker;
  }
}

/**
 * Поднять распознавание в браузере.
 * `detect(video, now)` → `{detected, landmarks, width, height}`: указатель получает те же
 * поля, что раньше приходили с сервера, только считаются они здесь.
 */
export async function createLivePose({ onProgress } = {}) {
  const report = (stage, progress = 0) => {
    try { if (onProgress) onProgress(stage, progress); } catch { /* не наше дело */ }
  };
  if (window.__livePose) return window.__livePose;      // подмена из теста
  if (shared) return shared;
  shared = open(report);
  try {
    return await shared;
  } catch (err) {
    shared = null;                                      // не запоминаем неудачу
    throw err;
  }
}

async function open(report) {
  report('model', 0);
  let blob = null;
  let failure = null;
  for (const url of MODEL_URLS) {
    try {
      blob = await downloadModel(url, (v) => report('model', v));
      break;
    } catch (err) {
      failure = err;                                     // CDN не ответил — пробуем свою копию
    }
  }
  if (!blob) throw failure || new Error('модель не скачалась');
  const modelUrl = URL.createObjectURL(blob);
  report('init');
  let landmarker;
  try {
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
    landmarker = await load(PoseLandmarker, fileset, modelUrl);
  } finally {
    URL.revokeObjectURL(modelUrl);                       // байты уже в модели
  }
  let stamp = 0;

  return {
    detect(video, now) {
      // Отказ различаем: «кадр не готов» и «модель упала» — разные вещи, и молчать
      // о втором нельзя: снаружи это выглядело бы как «человека не видно».
      if (!video || !video.videoWidth) {
        return { detected: false, landmarks: null, error: 'кадр ещё не готов' };
      }
      // режим VIDEO требует монотонных отметок времени
      stamp = Math.max(Math.round(now), stamp + 1);
      let result = null;
      try {
        result = landmarker.detectForVideo(video, stamp);
      } catch (err) {
        return { detected: false, landmarks: null, error: String((err && err.message) || err) };
      }
      const points = result && result.landmarks && result.landmarks[0];
      if (!points) return { detected: false, landmarks: null };
      // world — те же точки в метрах: по ним сервер считает 3D-углы (angles_3d)
      const world = result.worldLandmarks && result.worldLandmarks[0];
      return {
        detected: true,
        landmarks: points.map((p) => [p.x, p.y, p.z, p.visibility == null ? 1 : p.visibility]),
        world: world ? world.map((p) => [p.x, p.y, p.z]) : null,
        width: video.videoWidth,
        height: video.videoHeight,
      };
    },
    close() {
      // Модель общая на страницу: закрывать её при уходе с экрана незачем —
      // следующий экран взял бы ту же, а загрузка стоит секунд.
    },
  };
}
