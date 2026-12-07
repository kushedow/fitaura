'use strict';

/* fitaura — кадровый конвейер без сервера.
   Порт обработчика `/api/frame` из app/server.py: метрики -> 3D-углы -> сглаживание ->
   проверка распознавания -> ракурс -> счётчик повторов -> журнал в IndexedDB.
   Возвращает ровно тот же объект, который раньше присылал сервер, поэтому отрисовка
   (app.js -> render) осталась без изменений. */

import { compute3dAngles, computeMetrics } from './metrics.js';
import { MetricSmoother } from './smoothing.js';
import {
  bodyVisibility, DEFAULT_RECOGNITION, missingPartsMessage, RECOGNITION_PARTS, recognitionState,
} from './recognition.js';
import { PoseSequenceCounter } from './counter.js';
import { orientationFromRatio } from './db.js';
import { pyRound } from './geometry.js';

/* Куда встать: короткая фраза для голоса.

   Ракурс проверяется по ширине таза: сбоку линия таза схлопывается в точку (базис
   `image`), фронтально — видна целиком (`hip_line`). Этого достаточно, чтобы сказать
   человеку не «не тот ракурс», а что именно сделать: упражнению нужен вид сбоку —
   значит «встаньте боком», нужен фронт — «встаньте лицом». Если направление не
   угадывается (ручной выбор ракурса, странная поза), остаётся подсказка из спеки. */
export function viewPhrase(spec, metrics) {
  const need = (spec && spec.requires_basis) || 'any';
  const basis = metrics ? metrics.basis : null;
  if (need === 'image' && basis === 'hip_line') return 'Встаньте боком к камере';
  if (need === 'hip_line' && basis === 'image') return 'Встаньте лицом к камере';
  return (spec && spec.view_hint) || 'Встаньте так, чтобы вас было видно целиком';
}

/** Набор точек для записи в журнал: нормализованные координаты + видимость. */
export function shotDots(metrics, lms) {
  if (!metrics) return null;
  const points = (metrics.norm || []).map((p, i) => {
    const vis = lms && i < lms.length ? lms[i][3] : null;
    return [p[0], p[1], vis != null ? pyRound(Number(vis), 2) : null];
  });
  return {
    keypoints: 'mp33',
    basis: metrics.basis,
    origin_px: metrics.origin_px,
    scale_px: metrics.scale_px,
    points: points,
  };
}

/* Голос о пропавшем человеке. Одна и та же фраза «Встаньте, чтобы вас было видно»
   приедается за тренировку, поэтому их несколько и берётся случайная. Смысл у всех
   один: человек вышел из кадра или его не видно целиком — надо вернуться.
   `random` — параметр для тестов: с подменой можно проверить все варианты. */
export const VISIBILITY_LINES = [
  'Вы потерялись, вернитесь в камеру',
  'Ой-ой, вас не видно',
  'Не понимаю, где вы, встаньте в кадр',
  'Камера вас не видит, возвращайтесь обратно',
  'Пиу-пиу, вы потерялись',
];

export function visibilityLine(random = Math.random) {
  const index = Math.floor(random() * VISIBILITY_LINES.length);
  return VISIBILITY_LINES[Math.min(VISIBILITY_LINES.length - 1, Math.max(0, index))];
}

export class FrameProcessor {
  /**
   * @param {object} opts
   * @param {Record<string, object>} opts.exercises  каталог упражнений (exercises.json)
   * @param {import('./figures.js').FigureBook} opts.book  книга эталонных скелетов
   * @param {object|null} opts.db  ShotDB или null (журнал выключен)
   */
  constructor({ exercises, book, db = null }) {
    this.exercises = exercises || {};
    this.book = book;
    this.db = db;
    this.exerciseId = null;
    this.counter = null;
    this.smoother = new MetricSmoother();
    this.frames = 0;
    this.t0 = null;
    this.trainingId = null;
    this.exerciseUuid = null;
    this.lastViewOverride = 'auto';
  }

  /** Каталог упражнений (exercises.json) — заменяет серверный /api/exercises. */
  setCatalog(exercises) {
    this.exercises = exercises || {};
    if (this.exerciseId && !this.exercises[this.exerciseId]) {
      this.exerciseId = null;
      this.counter = null;
    }
    return this;
  }

  /** Сменить упражнение: счётчик и сглаживание начинаются заново. */
  setExercise(exerciseId, { exerciseUuid = null } = {}) {
    const spec = this.exercises[exerciseId];
    if (!spec) throw new Error(`неизвестное упражнение: ${exerciseId}`);
    if (this.exerciseId !== exerciseId || this.counter === null) {
      this.exerciseId = exerciseId;
      this.counter = new PoseSequenceCounter(spec, this.book);
      this.smoother = new MetricSmoother();
      this.t0 = null;
    }
    if (exerciseUuid) this.exerciseUuid = exerciseUuid;
    return this.counter;
  }

  reset() {
    if (this.counter) this.counter.reset();
    this.smoother = new MetricSmoother();
  }

  /** Одна тренировка = одна сессия браузера: uuid один на все кадры. */
  _ensureTraining() {
    if (this.trainingId === null) {
      this.trainingId = (crypto.randomUUID ? crypto.randomUUID() : `t-${Date.now()}`);
    }
  }

  /**
   * Кадр -> ответ.
   * @param {object} frame {lms, world, w, h, t, inferMs, viewOverride}
   */
  async processFrame({ lms, world = null, w, h, t, inferMs = 0, viewOverride = 'auto' }) {
    const exerciseId = this.exerciseId;
    const spec = this.exercises[exerciseId];
    if (!spec) throw new Error(`неизвестное упражнение: ${exerciseId}`);
    const counter = this.setExercise(exerciseId);

    this._ensureTraining();
    const exerciseUuid = this.exerciseUuid || spec.uuid || exerciseId;
    this.frames += 1;

    const view = ['auto', 'front', 'side'].includes(viewOverride) ? viewOverride : 'auto';
    this.lastViewOverride = view;

    const required = (spec.recognition && spec.recognition.length
      ? spec.recognition : DEFAULT_RECOGNITION).slice();

    // --- человека в кадре нет ---
    if (!lms) {
      if (this.db) {
        await this.db.addShot({
          exerciseId: exerciseUuid,
          trainingId: this.trainingId,
          hasFullbody: false,
          orientation: 'unknown',
          dots: null,
        });
      }
      // Не просто «человека нет», а что сделать: голос скажет коротко, на экране —
      // то же самое. Раньше этот кадр вообще не порождал событий, поэтому в пустой
      // комнате приложение молчало, хотя человек ждал подсказки.
      const warn = {
        code: 'no_person',
        msg: 'Не вижу вас в кадре',
        say: visibilityLine(),
      };
      const state = counter.state(null, warn);
      state.phase = 'no_person';
      return {
        t, detected: false, recognized: false, infer_ms: pyRound(inferMs, 1),
        landmarks: null, metrics: null,
        parts: Object.fromEntries(Object.keys(RECOGNITION_PARTS).map((k) => [k, false])),
        body: null,
        required: required,
        state: state,
        events: [{ type: 'warn', ...warn }],
      };
    }

    let metrics = computeMetrics(lms, w, h, view);

    // 3D-углы из world-landmarks: фронтально 2D «съедает» сгибание колена, в 3D видно.
    const angles3d = compute3dAngles(world);
    let used3d = false;
    if (angles3d) {
      Object.assign(metrics, angles3d);
      const mode3d = spec.angles_3d || 'off';
      if (mode3d === 'on' || (mode3d === 'auto' && metrics.basis === 'hip_line')) {
        metrics.knee_l = angles3d.knee3d_l;
        metrics.knee_r = angles3d.knee3d_r;
        metrics.knee = Math.min(angles3d.knee3d_l, angles3d.knee3d_r);
        used3d = true;
      }
    }

    metrics = this.smoother.apply(metrics, t);

    const [parts, recognized] = recognitionState(metrics, required);

    // журнал кадров: одна строка на кадр
    if (this.db) {
      await this.db.addShot({
        exerciseId: exerciseUuid,
        trainingId: this.trainingId,
        hasFullbody: recognized,
        orientation: orientationFromRatio(metrics.hip_ratio),
        dots: shotDots(metrics, lms),
      });
    }

    const need = spec.requires_basis || 'any';
    const viewOk = need === 'any' || (metrics.basis === 'hip_line') === (need === 'hip_line');

    let events;
    let state;
    if (!recognized) {
      // Голос говорит коротко и по делу, на экране — подробности (чего именно не видно).
      const warn = {
        code: 'not_recognized',
        msg: missingPartsMessage(parts, required) || 'Вас не видно в кадре',
        say: visibilityLine(),
      };
      events = [{ type: 'warn', ...warn }];
      state = counter.state(null, warn);
      state.phase = 'not_recognized';
    } else if (!viewOk) {
      // не тот ракурс: метрика физически ненаблюдаема -> не считаем вовсе
      const warn = { code: 'view', msg: spec.view_hint || viewPhrase(spec, metrics),
        say: viewPhrase(spec, metrics) };
      events = [{ type: 'warn', ...warn }];
      state = counter.state(null, warn);
      state.phase = 'wrong_view';
    } else {
      [events, state] = counter.update(t, metrics);
    }

    state.view = spec.view;
    state.view_ok = viewOk;
    state.recognized = recognized;
    state.view_override = view;
    state.angles_3d = used3d;

    return {
      t, detected: true, recognized: recognized, infer_ms: pyRound(inferMs, 1),
      mode: 'video',
      frame: { w: w, h: h },
      parts: parts, required: required,
      body: bodyVisibility(metrics),
      landmarks: lms.map((p) => p.map((v) => pyRound(v, 5))),
      metrics: metrics,
      state: state,
      events: events,
    };
  }
}
