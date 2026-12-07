'use strict';

/* fitaura — счётчик повторов: последовательность поз.
   Порт `PoseSequenceCounter` из app/server.py, поведение один в один: те же события,
   те же допуски, тот же «антидребезг». Повтор = поймать все позы упражнения по порядку.

   Упражнение описано списком поз (`poses`). Каждая поза — набор условий на метрики
   вида {"knee_min": 160, "trunk_max": 25}: все условия должны выполняться одновременно
   и держаться hold_ms, чтобы поза считалась «поймана». Позы ловятся строго по порядку;
   когда поймана последняя — повтор засчитан, последовательность начинается заново.

   Два режима (sequence_mode):
     * repeat — циклические упражнения (присед, берпи): после повтора сразу ждём
       первую позу снова;
     * hold — статика (поза дерева): после поимки всех поз асана считается принятой
       и счётчик ждёт, пока позу не разберут.
*/

import { clamp, pyRound } from './geometry.js';
import { DEFAULT_SPAN, METRIC_SPANS } from './metrics.js';
import { buildHint, compareWithTarget, pickHint, poseHint, TARGET_JOINTS } from './figures.js';

/** Разбор ключа условия: "knee_min" -> ["knee", "min"]. */
function parseCondition(key) {
  if (key.endsWith('_min')) return [key.slice(0, -4), 'min'];
  if (key.endsWith('_max')) return [key.slice(0, -4), 'max'];
  return null;
}

export class PoseSequenceCounter {
  constructor(spec, book) {
    this.spec = spec;
    this.book = book;
    this.poses = spec.poses || [];
    this.mode = spec.sequence_mode || 'repeat';
    this.stepHoldMs = spec.step_hold_ms != null ? spec.step_hold_ms : 130;
    this.maxStepMs = spec.max_step_ms != null ? spec.max_step_ms : 6000;
    this.releaseMs = spec.release_ms != null ? spec.release_ms : 400;
    // допуск на дребезг метрик: короткий сбой не должен обнулять накопленное удержание
    this.matchGraceMs = spec.match_grace_ms != null ? spec.match_grace_ms : 300;
    // если поза не закрашивается — подсказываем голосом, что поправить
    // после засчитанного повтора плитки остаются закрашенными: столько миллисекунд
    // или пока не поймана первая поза нового круга (что наступит раньше)
    this.doneHoldMs = spec.done_hold_ms != null ? spec.done_hold_ms : 1000;
    this.hintAfterMs = spec.hint_after_ms != null ? spec.hint_after_ms : 3000;
    this.hintEveryMs = spec.hint_every_ms != null ? spec.hint_every_ms : 4000;
    this.tHint = null;
    this.reps = 0;
    this.partials = 0;
    this.step = 0;
    this.tOk = null;            // с какого момента условие текущей позы выполняется
    this.tStep = null;          // с какого момента мы ждём текущую позу
    this.tRep = null;           // начало текущего повтора
    this.leftStart = false;     // уходили ли из стартовой позы в этом повторе
    this.status = 'running';    // running | done (только hold-режим)
    this.tDone = null;
    this.lastRepMs = null;
    this.progress = new Array(this.poses.length).fill(0.0);   // 0..1 — насколько поза «закрашена»
    this.tLastOk = null;        // последний кадр, где поза совпала
    this.hintCount = 0;         // сколько подсказок выдали по текущей позе
    this.tRepDone = null;       // когда закончился последний повтор
  }

  // --- условия ---
  static poseMatches(pose, metrics) {
    const when = (pose && pose.when) || {};
    for (const key of Object.keys(when)) {
      const parsed = parseCondition(key);
      if (!parsed) continue;
      const [metric, cmp] = parsed;
      const limit = when[key];
      const value = metrics ? metrics[metric] : null;
      if (value == null) return false;
      if (cmp === 'min' && value < limit) return false;
      if (cmp === 'max' && value > limit) return false;
    }
    return true;
  }

  /** Текущая поза поймана: перейти к следующей или засчитать повтор. */
  _advance(t) {
    const events = [];
    const pose = this.poses[this.step];
    events.push({
      type: 'pose', index: this.step,
      name: pose.name || `поза ${this.step + 1}`,
      of: this.poses.length, rep: this.reps + 1,
    });
    this.progress[this.step] = 1.0;
    this.step += 1;
    this.tOk = null;
    this.tLastOk = null;
    this.tStep = t;
    this.tHint = null;
    this.hintCount = 0;
    if (this.step >= this.poses.length) {
      this.reps += 1;
      const cycle = this.tRep !== null ? t - this.tRep : 0;
      this.lastRepMs = Math.trunc(cycle);
      events.push({ type: 'rep', n: this.reps, tempo_ms: Math.trunc(cycle) });
      this.step = 0;
      this.tRep = t;
      this.leftStart = false;
      this.tRepDone = t;          // открываем окно «все позы закрашены»
      if (this.mode === 'hold') {
        this.status = 'done';
        this.tDone = t;
      }
    }
    return events;
  }

  update(t, m) {
    const events = [];
    let warn = null;
    if (!this.poses.length) return [events, this.state(m, warn)];
    if (this.tRep === null) this.tRep = t;
    if (this.tStep === null) this.tStep = t;

    // hold-режим: асана принята, ждём, пока её разберут
    if (this.status === 'done') {
      if (PoseSequenceCounter.poseMatches(this.poses[0], m)) {
        this.tDone = t;
      } else if (this.tDone !== null && (t - this.tDone) >= this.releaseMs) {
        this.status = 'running'; this.step = 0; this.tOk = null;
        this.tStep = t; this.tRep = t;
        this.leftStart = false;
        this.progress = new Array(this.poses.length).fill(0.0);
        this.tRepDone = null;
      }
      return [events, this.state(m, warn)];
    }

    // окно после повтора: показываем все позы закрашенными, потом чистим прогресс.
    // Если человек уже поймал первую позу нового круга (step ушёл вперёд) — окно
    // больше не нужно, дальше показываем обычный прогресс.
    if (this.tRepDone !== null) {
      if (this.step > 0) {
        // первая поза нового круга уже поймана — чистим хвосты прошлого круга
        this.progress = this.poses.map((_, i) => (i < this.step ? 1.0 : 0.0));
        this.tRepDone = null;
      } else if ((t - this.tRepDone) >= this.doneHoldMs) {
        this.progress = new Array(this.poses.length).fill(0.0);
        this.tRepDone = null;
      }
    }

    const pose = this.poses[this.step];
    const holdMs = pose.hold_ms != null ? pose.hold_ms : this.stepHoldMs;
    const pose0Ok = PoseSequenceCounter.poseMatches(this.poses[0], m);
    // ушли из стартовой позы — значит повтор начался (важно для «недоделанных»)
    if (this.step > 0 && !pose0Ok) this.leftStart = true;

    if (PoseSequenceCounter.poseMatches(pose, m)) {
      if (this.tOk === null) this.tOk = t;
      this.tLastOk = t;
      this.progress[this.step] = pyRound(Math.min(1.0, (t - this.tOk) / Math.max(holdMs, 1)), 3);
      if (t - this.tOk >= holdMs) {
        events.push(...this._advance(t));
        // после последней позы счётчик мог уйти в done — это не ошибка
      }
    } else {
      // короткий сбой метрик не обнуляет удержание
      const inGrace = this.tLastOk !== null && (t - this.tLastOk) <= this.matchGraceMs;
      if (!inGrace) {
        this.tOk = null;
        if (this.step < this.progress.length) this.progress[this.step] = 0.0;
      }
      // вернулись в стартовую позу, не докончив повтор -> недоделанный
      if (!inGrace && this.step > 0 && this.leftStart && pose0Ok) {
        this.partials += 1;
        const missed = this.poses[this.step].name || 'поза';
        warn = { code: 'partial', msg: `Пропущено: ${missed}` };
        events.push({ type: 'warn', ...warn });
        this.step = 1;
        this.tOk = null;
        this.tStep = t;
        this.leftStart = false;
      }
    }

    // поза не закрашивается — подсказываем голосом, какую точку и куда подвинуть
    const poseNow = this.step < this.poses.length ? this.poses[this.step] : null;
    if (poseNow !== null
        && (t - this.tStep) >= this.hintAfterMs
        && (this.tHint === null || (t - this.tHint) >= this.hintEveryMs)
        && (PoseSequenceCounter.alignment(m, poseNow) || 0) < 85) {
      const [, errors] = compareWithTarget(this.book, m, poseNow.figure);
      /* Сначала пробуем сказать, какую точку и куда подвинуть; если расхождений нет —
         берём авторскую фразу позы (у отжиманий их несколько вариантов, они идут по кругу
         от подсказки к подсказке: «Примите упор лёжа», «Выпрямите руки», «Выпрямите ноги»). */
      const chosen = pickHint(errors, this.hintCount);
      const moved = buildHint(errors, 0.18, 0.45, this.hintCount);
      const text = moved || poseHint(poseNow.hint, this.hintCount);
      if (text) {
        this.tHint = t;
        this.hintCount += 1;
        events.push({
          type: 'hint', msg: text,
          pattern: moved ? 'deviation' : 'pose_hint',
          joint: chosen === null ? null : TARGET_JOINTS[chosen[0]],
          dx: chosen === null ? null : pyRound(chosen[1], 2),
          dy: chosen === null ? null : pyRound(chosen[2], 2),
        });
      }
    }

    // защита от «зависания» в промежуточной позе
    if (this.step > 0 && (t - this.tStep) > this.maxStepMs) {
      warn = { code: 'timeout', msg: 'Слишком долго — начните повтор заново' };
      events.push({ type: 'warn', ...warn });
      this.step = 0; this.tOk = null; this.tStep = t;
      this.tRep = t;
      this.leftStart = false;
    }

    return [events, this.state(m, warn)];
  }

  /**
   * Точность соответствия эталонной позе, 0…100.
   * Условия позы — пороги, а не точка: считаем «насколько уверенно внутри порога»
   * (на границе 50, вдали 100, снаружи 0). Итог — среднее геометрическое, поэтому
   * одно проваленное условие тянет оценку вниз сильнее, чем подтягивает идеальное.
   */
  static alignment(m, pose) {
    const conditions = (pose && pose.when) || {};
    if (!m || !Object.keys(conditions).length) return null;
    const scores = [];
    for (const key of Object.keys(conditions)) {
      const parsed = parseCondition(key);
      if (!parsed) continue;
      const [metric, kind] = parsed;
      const limit = conditions[key];
      const actual = m[metric];
      if (typeof actual !== 'number') return null;
      const span = METRIC_SPANS[metric] != null ? METRIC_SPANS[metric] : DEFAULT_SPAN;
      // +0.5 при точном попадании в порог
      const offset = kind === 'min' ? actual - limit : limit - actual;
      scores.push(clamp(offset / span + 0.5, 0.0, 1.0));
    }
    if (!scores.length) return null;
    // геометрическое среднее: 100 только если все условия выполнены с запасом
    let product = 1.0;
    for (const s of scores) product *= Math.max(s, 1e-6);
    return pyRound(100.0 * Math.pow(product, 1.0 / scores.length), 0);
  }

  /** Эталонная поза для наложения на видео (в единицах торса). */
  _targetForState(m) {
    if (!this.poses.length) return null;
    const idx = this.status === 'done' ? this.poses.length - 1
      : Math.min(this.step, this.poses.length - 1);
    const pose = this.poses[idx];
    let target = compareWithTarget(this.book, m, pose.figure)[0];
    if (!target) target = this.book.target(pose.figure);
    if (!target) return null;
    return { figure: pose.figure, joints: target };
  }

  state(m, warn) {
    const total = this.poses.length;
    // окно после повтора: показываем, что круг пройден целиком
    const window = this.tRepDone !== null && this.status !== 'done';
    let caught, phase, alignment;
    if (this.status === 'done' || window) {
      caught = new Array(total).fill(true);
      phase = this.status === 'done' ? 'done' : `done:${this.step}`;
    } else {
      caught = Array.from({ length: total }, (_, i) => i < this.step);
      phase = `pose:${this.step}`;
    }
    if (this.status === 'done') {
      alignment = 100;
    } else {
      alignment = PoseSequenceCounter.alignment(m, this.poses.length ? this.poses[this.step] : null);
    }
    return {
      reps: this.reps,
      partials: this.partials,
      phase: phase,
      tempo_ms: this.lastRepMs,
      warn: warn,
      alignment: alignment,
      target: this._targetForState(m),
      sequence: {
        step: this.status === 'done' || window ? total : this.step,
        total: total,
        caught: caught,
        progress: this.status === 'done' || window
          ? new Array(total).fill(1.0) : this.progress.slice(),
        names: this.poses.map((p, i) => p.name || `поза ${i + 1}`),
        hints: this.poses.map((p) => poseHint(p.hint, this.hintCount)),
        holds: this.poses.map((p) => (p.hold_ms != null ? p.hold_ms : this.stepHoldMs)),
        status: this.status,
      },
    };
  }

  reset() {
    this.reps = 0;
    this.partials = 0;
    this.step = 0; this.tOk = null; this.tStep = null; this.tRep = null;
    this.leftStart = false; this.status = 'running'; this.tDone = null;
    this.lastRepMs = null;
    this.progress = new Array(this.poses.length).fill(0.0);
    this.tLastOk = null;
    this.tHint = null;
    this.hintCount = 0;
    this.tRepDone = null;
  }
}
