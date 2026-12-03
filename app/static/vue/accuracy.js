/* Точность выполнения — в одном месте.
 *
 * До этого модуля «точность» была размазана по четырём файлам: средние считались
 * выражениями внутри геттеров стора, а цвета и пороги были скопированы в компонентах
 * списка, окна повтора и кольца на видео. Теперь формула, пороги и палитра живут
 * здесь, и менять их можно не оглядываясь по сторонам.
 *
 * Что такое точность: сервер присылает `alignment` — 0…100, «насколько уверенно
 * скелет внутри условий целевой позы» (на самой границе порога 50, с запасом 100,
 * снаружи 0). Клиент складывает её по кадрам (`alignSum` / `alignCount`), а этот
 * модуль превращает накопленное в проценты и в цвет.
 */

/** Пороги уровней: сверху вниз, от лучшего к худшему. */
export const ACCURACY_THRESHOLDS = [
  { level: 'high', min: 80 },
  { level: 'mid', min: 50 },
  { level: 'low', min: 0 },
];

/** Палитра уровней: текстом, полоской и обводкой (кольцо, svg). */
const PALETTE = {
  high: { text: 'text-emerald-400', bar: 'bg-emerald-400', stroke: '#34d399', ring: '#56d9a0' },
  mid: { text: 'text-amber-400', bar: 'bg-amber-400', stroke: '#fbbf24', ring: '#ffb454' },
  low: { text: 'text-red-400', bar: 'bg-red-500', stroke: '#f87171', ring: '#ff6b6b' },
  none: { text: 'text-slate-500', bar: 'bg-slate-600', stroke: 'rgba(148, 163, 184, 0.6)', ring: '#64748b' },
};

/** 0…100, или null если точность не считалась (нечего усреднять). */
export function meanAccuracy(sum, count) {
  const frames = Number(count) || 0;
  if (!frames) return null;
  return Math.round(Number(sum) / frames);
}

/**
 * Среднее по готовым оценкам (поза, повтор): null-ы пропускаем.
 *
 * Нужно там, где складывать «сумму и количество» нельзя: оценка повтора — это
 * среднее по позам, а не по кадрам, иначе долгая лёгкая поза перевесила бы
 * короткую трудную.
 */
export function meanScores(values) {
  const list = (values || []).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (!list.length) return null;
  return Math.round(list.reduce((sum, v) => sum + v, 0) / list.length);
}

/** Уровень точности: high / mid / low, либо none когда значения нет. */
export function accuracyLevel(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'none';
  const hit = ACCURACY_THRESHOLDS.find((t) => value >= t.min);
  return hit ? hit.level : 'low';
}

/** Цвета по точности: text — класс текста, bar — фон полоски, stroke — обводка svg. */
export function accuracyStyle(value, part = 'text') {
  return PALETTE[accuracyLevel(value)][part] || PALETTE.none[part];
}

/** Готовые подписи: «86%» или «—». */
export function accuracyLabel(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value}%` : '—';
}

/** Доля для полоски прогресса, 0…100 (null → 0). */
export function accuracyFill(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}
