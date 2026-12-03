'use strict';

/* fitaura web — проверка распознавания.
   Порт `RECOGNITION_PARTS` / `recognition_state` / `missing_parts_message` из
   app/server.py: тело считается распознанным, только если видны все группы точек,
   которые требует упражнение. */

import { MIN_VIS } from './metrics.js';

// Какие группы точек умеем проверять. По умолчанию требуем голову и колени,
// но упражнение может переопределить набор (в позе ребёнка колени закрыты корпусом).
export const RECOGNITION_PARTS = {
  head: 'vis_head',
  knees: 'vis_knees',    // нужны оба колена (фронтальные позы)
  knee: 'vis_knee',      // достаточно одного (вид сбоку: дальнее колено закрыто)
  hips: 'vis_hips',
  ankles: 'vis_ankles',
};

export const DEFAULT_RECOGNITION = ['head', 'knees'];

export const PART_LABELS = {
  head: 'головы', knees: 'коленей', knee: 'колена', hips: 'таза', ankles: 'стоп',
};

/** -> [parts, recognized]: видимость каждой группы и итог по требуемым. */
export function recognitionState(metrics, required = DEFAULT_RECOGNITION) {
  const parts = {};
  for (const [name, key] of Object.entries(RECOGNITION_PARTS)) {
    parts[name] = Number((metrics && metrics[key]) || 0.0) >= MIN_VIS;
  }
  const recognized = required.every((name) => parts[name] === true);
  return [parts, recognized];
}

export function missingPartsMessage(parts, required) {
  const missing = required.filter((name) => !parts[name]);
  if (!missing.length) return '';
  const what = missing.map((name) => PART_LABELS[name] || name).join(' и ');
  return `Не видно ${what} — поправьте кадр или отойдите`;
}
