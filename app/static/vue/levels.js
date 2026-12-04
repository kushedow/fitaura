/* Уровни близости кадра к эталону и сегменты таймлайна повтора.

   Геометрию и пороги даёт `draw.js` (`poseDeviation`, `CLOSE_DEG`/`MID_DEG`) — те же,
   что у живого скелета на видео. Здесь только раскладка в три уровня: в повторе,
   в отличие от живого режима, есть ещё красный для «далеко».

   Модуль чистый: ни холста, ни компонентов — поэтому и проверяется без браузера
   (`tests/test_vue.sh`). */
import { CLOSE_DEG, HEAD_CLOSE, HEAD_MID, MID_DEG, poseDeviation } from './draw.js';
import { meanAccuracy } from './accuracy.js';

export const LEVELS = {
  close: { canvas: '#34d399', rank: 0 },
  mid: { canvas: '#fbbf24', rank: 1 },
  far: { canvas: '#f87171', rank: 2 },
  /* не учитывается: точки, которых нет в эталоне (лицо, кисти, носки стоп) */
  idle: { canvas: 'rgba(125, 211, 252, 0.55)', rank: -1 },
};

/** Уровень по расхождению направления отрезка с эталоном. */
export function linkLevel(deg) {
  if (deg <= CLOSE_DEG) return 'close';
  return deg <= MID_DEG ? 'mid' : 'far';
}

/** Уровень по промаху головы (доли торса). */
export function headLevel(offset) {
  if (offset <= HEAD_CLOSE) return 'close';
  return offset <= HEAD_MID ? 'mid' : 'far';
}

/**
 * Уровни близости кадра к эталону: `Map` по точкам и по отрезкам.
 *
 * Точки и отрезки, которых нет в эталоне, в карты не попадают — при отрисовке
 * они берут уровень `idle` (синий). Голова оценивается позицией, остальное —
 * направлением отрезка; у точки берётся худший из её отрезков.
 */
export function poseLevels(frame, landmarks, w, h) {
  const joints = new Map();
  const links = new Map();
  const target = frame && frame.target;
  if (!target || target.length < 13 || !landmarks) return { joints, links };
  const dev = poseDeviation(target, landmarks, w, h);
  if (!dev.links.size) return { joints, links };
  const worse = (a, b) => (LEVELS[a].rank >= LEVELS[b].rank ? a : b);

  for (const [key, deg] of dev.links) {
    const level = linkLevel(deg);
    links.set(key, level);
    const [a, b] = key.split('-').map(Number);
    joints.set(a, worse(joints.get(a) || 'close', level));
    joints.set(b, worse(joints.get(b) || 'close', level));
  }
  // голова: в эталоне это точка над плечами, поэтому сравниваем позицией
  joints.set(0, headLevel(dev.head));
  links.set('0-11', joints.get(0));
  links.set('0-12', joints.get(0));
  return { joints, links };
}

/** Цвет для рисования на холсте: уровень → строка для ctx. */
export const levelColour = (level) => (LEVELS[level] || LEVELS.idle).canvas;

/**
 * Разбить кадры повтора на сегменты поз.
 *
 * Подряд идущие кадры с одинаковым `step` — один сегмент, его качество — средняя
 * точность кадров внутри. Кадры без позы (`step` нет) дают серый сегмент: это
 * и есть «остальное» на таймлайне.
 */
export function buildSegments(frames, poseNames = []) {
  const list = frames || [];
  if (!list.length) return [];
  const out = [];
  let current = null;
  for (const frame of list) {
    // сегмент — только время, когда человек реально держал позу; всё остальное
    // (стоит между позами, переходит, ещё не вошёл) остаётся серым
    const holding = frame.holding !== false;
    const step = holding && typeof frame.step === 'number' ? frame.step : null;
    if (!current || current.step !== step) {
      current = {
        key: out.length,
        step,
        name: step == null ? 'без позы' : poseNames[step] || `поза ${step + 1}`,
        from: frame.t,
        to: frame.t,
        sum: 0,
        count: 0,
      };
      out.push(current);
    }
    current.to = frame.t;
    if (typeof frame.alignment === 'number') {
      current.sum += frame.alignment;
      current.count += 1;
    }
  }
  return out.map((segment) => ({
    key: segment.key,
    step: segment.step,
    name: segment.name,
    from: segment.from,
    to: segment.to,
    durationMs: Math.max(1, segment.to - segment.from),
    quality: meanAccuracy(segment.sum, segment.count),
  }));
}
