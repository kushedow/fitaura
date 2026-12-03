'use strict';

/* fitaura web — геометрия.
   Порт `app/server.py` (раздел «геометрия»): те же операции, те же числа.
   Ни одной зависимости: считается в браузере и в Node (для тестов паритета). */

export function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** Угол в вершине b, градусы. */
export function angleDeg(a, b, c) {
  const v1 = [a[0] - b[0], a[1] - b[1]];
  const v2 = [c[0] - b[0], c[1] - b[1]];
  const n1 = Math.hypot(v1[0], v1[1]);
  const n2 = Math.hypot(v2[0], v2[1]);
  if (n1 < 1e-6 || n2 < 1e-6) return 0.0;
  const cos = Math.max(-1.0, Math.min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)));
  return (Math.acos(cos) * 180.0) / Math.PI;
}

export function mid(a, b) {
  return [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0];
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * round() из Python — половина к чётному, а не как Math.round (половина вверх).
 *
 * Разница видна ровно на «ничьих» (2.5, 0.0625 …), а значения метрик идут в пороги
 * упражнений, поэтому округление должно совпадать с сервером до последнего знака.
 * Точная десятичная запись double получается через toFixed с запасом знаков.
 */
export function pyRound(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const sign = x < 0 || Object.is(x, -0) ? -1 : 1;
  const pad = Math.min(100, nd + 45);
  const s = Math.abs(x).toFixed(pad);
  const dot = s.indexOf('.');
  const intPart = dot < 0 ? s : s.slice(0, dot);
  const frac = dot < 0 ? '' : s.slice(dot + 1);
  const keep = frac.slice(0, nd);
  const rest = frac.slice(nd);
  let scaled = Number(intPart + keep);
  const first = rest[0] || '0';
  if (first > '5' || (first === '5' && /[1-9]/.test(rest.slice(1)))) {
    scaled += 1;
  } else if (first === '5' && scaled % 2 !== 0) {
    scaled += 1;      // ровно половина -> к чётному
  }
  const r = scaled / Math.pow(10, nd);
  return sign < 0 ? -r : r;
}
