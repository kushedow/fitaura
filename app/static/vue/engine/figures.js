'use strict';

/* fitaura — эталонный скелет позы и подсказки по расхождению.
   Порт `figure_target` / `compare_with_target` / `build_hint` из app/server.py.
   Скелеты человечков берутся из figures.json — того же файла, из которого
   рисуются плитки поз, поэтому эталон на видео совпадает с иллюстрацией. */

import { pyRound } from './geometry.js';

// Порядок точек одинаков в нормализации и в эталоне: по нему строится скелет.
export const TARGET_JOINTS = ['head', 'l_sho', 'r_sho', 'l_elb', 'r_elb', 'l_wri', 'r_wri',
  'l_hip', 'r_hip', 'l_kne', 'r_kne', 'l_ank', 'r_ank'];

// Как называть точку в голосовой подсказке
export const HINT_JOINTS = {
  0: 'голову',
  1: 'левого плеча', 2: 'правого плеча',
  3: 'левого локтя', 4: 'правого локтя',
  5: 'левого запястья', 6: 'правого запястья',
  7: 'левого бедра', 8: 'правого бедра',
  9: 'левого колена', 10: 'правого колена',
  11: 'левой стопы', 12: 'правой стопы',
};

/** Хранилище figures.json: { figures: {...}, palette: {...} }. */
export class FigureBook {
  constructor(data) {
    this.data = data || {};
    this.figures = (this.data && this.data.figures) || {};
    this._cache = new Map();
  }

  static async load(url = 'figures.json') {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`figures.json: HTTP ${r.status}`);
    return new FigureBook(await r.json());
  }

  get(name) {
    return this.figures[name] || null;
  }

  /**
   * Эталонный скелет позы в единицах торса: начало в центре таза, +y вверх.
   * Координаты иллюстрации (100x100, y вниз) переводятся в систему тела.
   */
  target(figureName) {
    if (this._cache.has(figureName)) return this._cache.get(figureName);
    const fig = this.get(figureName);
    if (!fig) return null;
    const hip = fig.hip;
    const shoMid = [(fig.shoulders[0][0] + fig.shoulders[1][0]) / 2,
      (fig.shoulders[0][1] + fig.shoulders[1][1]) / 2];
    const torso = Math.hypot(shoMid[0] - hip[0], shoMid[1] - hip[1]) || 1.0;
    // полуширина таза: у иллюстраций таз — одна точка, разводим символически
    const hipHalf = 0.22 * torso;
    // «голова» в скелете — точка носа (индекс 0 MediaPipe), ставим её анатомически:
    // над линией плеч, а не там, где нарисован центр головы.
    const headPt = [shoMid[0], shoMid[1] - 0.32 * torso];
    const raw = [
      headPt,
      fig.shoulders[0], fig.shoulders[1],
      fig.elbows[0], fig.elbows[1],
      fig.wrists[0], fig.wrists[1],
      [hip[0] - hipHalf, hip[1]], [hip[0] + hipHalf, hip[1]],
      fig.knees[0], fig.knees[1],
      fig.ankles[0], fig.ankles[1],
    ];
    // x инвертируем: иллюстрация нарисована «как видит наблюдатель», а в системе тела
    // +x — вправо по человеку (зеркально для фронтальной камеры)
    const joints = raw.map((pt) => [pyRound(-(pt[0] - hip[0]) / torso, 3),
      pyRound(-(pt[1] - hip[1]) / torso, 3)]);
    this._cache.set(figureName, joints);
    return joints;
  }
}

/** Точки пользователя в том же порядке и той же системе (единицы торса). */
export function userJoints(metrics) {
  const norm = (metrics || {}).norm;
  if (!norm || norm.length < 33) return null;
  const idx = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  return idx.map((i) => [norm[i][0], norm[i][1]]);
}

/**
 * Сравнение скелета с эталоном -> [target, errors].
 * Пробуем оба варианта — как есть и зеркально по x: иллюстрация нарисована для
 * наблюдателя, а человек может стоять и спиной. Берём тот, где расхождение меньше.
 */
export function compareWithTarget(book, metrics, figureName) {
  const target = book.target(figureName);
  const user = userJoints(metrics);
  if (!target || !user) return [null, null];
  const mirrored = target.map((pt) => [-pt[0], pt[1]]);

  const errorsFor = (cand) => cand.map((t, i) => {
    const dx = user[i][0] - t[0];
    const dy = user[i][1] - t[1];
    return [i, dx, dy, Math.hypot(dx, dy)];
  });

  const errA = errorsFor(target);
  const errB = errorsFor(mirrored);
  const mean = (errs) => errs.reduce((s, e) => s + e[3], 0) / errs.length;
  if (mean(errB) < mean(errA)) return [mirrored, errB];
  return [target, errA];
}

/**
 * Авторская подсказка позы: одна фраза или несколько вариантов.
 *
 * В файле упражнения `hint` может быть строкой или списком строк. Список нужен там, где
 * человеку мало одной формулировки: у отжиманий это «Примите упор лёжа», «Выпрямите руки»,
 * «Выпрямите ноги». Какой вариант звучит, решает счётчик подсказок — каждой следующей
 * берётся другая фраза по кругу, поэтому одно и то же не повторяется дважды подряд.
 */
export function poseHint(hint, index = 0) {
  if (Array.isArray(hint)) {
    const list = hint.filter((line) => typeof line === 'string' && line);
    if (!list.length) return '';
    return list[((index % list.length) + list.length) % list.length];
  }
  return typeof hint === 'string' ? hint : '';
}

/** Какая точка «промахнулась» сильнее всех (с учётом повторов подсказок). */
export function pickHint(errors, rank = 0, minError = 0.18, headMinError = 0.45) {
  if (!errors || !errors.length) return null;
  const candidates = errors
    .filter((e) => e[3] >= (e[0] === 0 ? headMinError : minError))
    .sort((a, b) => b[3] - a[3]);
  if (!candidates.length) return null;
  // повторные подсказки — про следующую по величине промаха точку, а не то же самое
  return candidates[Math.min(rank, candidates.length - 1)];
}

/**
 * Голосовая подсказка по самой «промахнувшейся» точке эталонной позы.
 * Голова проверяется с большим порогом: её положение в иллюстрациях приблизительное.
 */
export function buildHint(errors, minError = 0.18, headMinError = 0.45, rank = 0) {
  const chosen = pickHint(errors, rank, minError, headMinError);
  if (chosen === null) return null;
  const [idx, dx, dy] = chosen;
  const name = HINT_JOINTS[idx] || 'точки';
  const targetObj = idx === 0 ? name : `точку ${name}`;
  // вертикаль важнее: «поднимите/опустите», иначе «сдвиньте вправо/влево»
  if (Math.abs(dy) >= Math.abs(dx) * 0.8) {
    const verb = dy < 0 ? 'Поднимите' : 'Опустите';
    const tail = dy < 0 ? 'выше' : 'ниже';
    return `${verb} ${targetObj} ${tail}`;
  }
  const tail = dx < 0 ? 'правее' : 'левее';
  return `Сдвиньте ${targetObj} ${tail}`;
}
