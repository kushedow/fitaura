'use strict';

/* Общая проверка паритета: JS-порт против python-эталона.
   Используется и в Node (`web/tools/test-parity.mjs`), и в браузере
   (`web/tests/parity.html`), чтобы самопроверка была ровно одна и та же. */

import { pyRound } from '../js/geometry.js';
import { FigureBook } from '../js/figures.js';
import { FrameProcessor } from '../js/pipeline.js';
import { exerciseUuid } from '../js/db.js';

/** Рекурсивное сравнение: числа — с допуском, структура — строго. */
function makeComparator(problems, limit) {
  let failures = 0;
  const report = (ctx, path, expected, got) => {
    failures += 1;
    if (problems.length < limit) {
      problems.push(`${ctx.scenario} кадр ${ctx.frame} ${path}: `
        + `ожидалось ${JSON.stringify(expected)}, получено ${JSON.stringify(got)}`);
    }
  };
  const compare = (expected, got, ctx, path = '') => {
    if (typeof expected === 'number') {
      if (typeof got !== 'number' || !Number.isFinite(got)) {
        report(ctx, path, expected, got);
        return;
      }
      const tol = Math.max(1e-9, Math.abs(expected) * 1e-9);
      if (Math.abs(expected - got) > tol) report(ctx, path, expected, got);
      return;
    }
    if (expected === null || typeof expected === 'string' || typeof expected === 'boolean') {
      if (got !== expected) report(ctx, path, expected, got);
      return;
    }
    if (Array.isArray(expected)) {
      if (!Array.isArray(got) || got.length !== expected.length) {
        report(ctx, `${path} (длина)`, expected.length,
          Array.isArray(got) ? got.length : typeof got);
        return;
      }
      expected.forEach((v, i) => compare(v, got[i], ctx, `${path}[${i}]`));
      return;
    }
    if (typeof expected === 'object') {
      if (got === null || typeof got !== 'object') {
        report(ctx, path, 'object', got);
        return;
      }
      for (const key of Object.keys(expected)) {
        compare(expected[key], got[key], ctx, path ? `${path}.${key}` : key);
      }
    }
  };
  return { compare, count: () => failures };
}

/**
 * @param {object} data {fixtures, catalog, figures}
 * @returns {Promise<{ok: boolean, failures: number, roundChecks: number,
 *   uuid: {ok: number, total: number}, scenarios: Array, problems: Array}>}
 */
export async function runParity({ fixtures, catalog, figures, problemLimit = 25 }) {
  const problems = [];
  const { compare, count } = makeComparator(problems, problemLimit);

  // --- 1. округление как в Python ------------------------------------------
  let roundChecks = 0;
  for (const row of fixtures.round_samples || []) {
    for (const [value, nd, expected] of row) {
      roundChecks += 1;
      if (pyRound(value, nd) !== expected) {
        problems.push(`pyRound(v=${value}, nd=${nd}): ожидалось ${expected}, `
          + `получено ${pyRound(value, nd)}`);
      }
    }
  }
  const roundFailures = problems.length;

  // --- 2. uuid упражнений (uuid5 как в storage.py) -------------------------
  const uuid = { ok: 0, total: 0 };
  for (const ex of catalog.exercises) {
    if (!ex.uuid) continue;
    uuid.total += 1;
    const got = await exerciseUuid(ex.id);
    if (got === ex.uuid) uuid.ok += 1;
    else problems.push(`uuid(${ex.id}): ожидалось ${ex.uuid}, получено ${got}`);
  }
  const uuidFailures = problems.length - roundFailures;

  // --- 3. кадровый конвейер против эталона --------------------------------
  const book = new FigureBook(figures);
  const exercises = Object.fromEntries(catalog.exercises.map((e) => [e.id, e]));
  const { w: FW, h: FH } = fixtures.frame;
  const scenarios = [];

  for (const sc of fixtures.scenarios) {
    const processor = new FrameProcessor({ exercises, book, db: null });
    processor.setExercise(sc.exercise, { exerciseUuid: exercises[sc.exercise].uuid });
    const before = count();

    for (let i = 0; i < sc.frames.length; i++) {
      const fr = sc.frames[i];
      const got = await processor.processFrame({
        lms: fr.lms, world: fr.world, w: FW, h: FH,
        t: fr.t, inferMs: 12.3, viewOverride: sc.view,
      });
      // angles_3d живёт в state: в ответе сервера отдельного поля не было
      const { angles_3d, ...expected } = sc.expected[i];
      // norm не сравниваем: он выводится из landmarks и проверяется через метрики
      const { norm, ...metricsRest } = got.metrics || {};
      compare({ ...expected, metrics: expected.metrics }, { ...got, metrics: metricsRest },
        { scenario: sc.id, frame: `${i} (t=${fr.t})` });
    }
    scenarios.push({
      id: sc.id,
      frames: sc.frames.length,
      reps: processor.counter.reps,
      ok: count() === before,
    });
  }

  const failures = roundFailures + uuidFailures + count();
  return {
    ok: failures === 0,
    failures,
    roundChecks,
    uuid,
    scenarios,
    problems,
  };
}
