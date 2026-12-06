'use strict';

/* fitaura — проверка распознавания.
   Порт `RECOGNITION_PARTS` / `recognition_state` / `missing_parts_message` из
   app/server.py: тело считается распознанным, только если видны все группы точек,
   которые требует упражнение. */

import { pyRound } from './geometry.js';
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

/**
 * Видимость частей тела для рамки по краям видео, 0…1.
 *
 * Верх — голова, низ — ноги, бока — руки. Берём «лучшую» из парных точек: при съёмке
 * сбоку дальняя нога закрыта корпусом, и это нормально. `arm` — та же «лучшая», но для
 * рук: это передняя рука, по ней и красятся бока, когда упражнение снимают сбоку
 * (`frameLevels` в сторе). Без неё дальняя рука светилась бы красным просто за то, что
 * она закрыта телом.
 */
export function bodyVisibility(metrics) {
  if (!metrics) return null;
  const get = (name) => Number(metrics[name] || 0.0);
  const legs = Math.min(Math.max(get('vis_knees'), get('vis_knee')), get('vis_ankles'));
  const armL = get('vis_arm_l');
  const armR = get('vis_arm_r');
  return {
    head: pyRound(get('vis_head'), 3),
    legs: pyRound(legs, 3),
    arm_l: pyRound(armL, 3),
    arm_r: pyRound(armR, 3),
    arm: pyRound(Math.max(armL, armR), 3),
  };
}

export function missingPartsMessage(parts, required) {
  const missing = required.filter((name) => !parts[name]);
  if (!missing.length) return '';
  const what = missing.map((name) => PART_LABELS[name] || name).join(' и ');
  return `Не видно ${what} — поправьте кадр или отойдите`;
}
