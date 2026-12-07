/* Мышцы: какие группы знает приложение и как из тренировки получается нагрузка.

   У каждого упражнения в `app/exercises/<id>.json` есть поле `muscles` — словарь
   «группа → вес 0…1»: насколько эта группа участвует в движении. Секунды удержания
   и повторы дают объём, отсюда нагрузка группы в тренировке.

   Список групп — часть контракта: имена совпадают с ключами в спеках упражнений и с
   зонами на схеме (`MuscularAnatomy`). Порядок — сверху вниз, как на картинке. */

export const MUSCLE_GROUPS = [
  { id: 'traps', label: 'Трапеции', side: 'back' },
  { id: 'shoulders', label: 'Плечи', side: 'front' },
  { id: 'chest', label: 'Грудь', side: 'front' },
  { id: 'lats', label: 'Широчайшие', side: 'back' },
  { id: 'triceps', label: 'Трицепс', side: 'back' },
  { id: 'biceps', label: 'Бицепс', side: 'front' },
  { id: 'forearms', label: 'Предплечья', side: 'front' },
  { id: 'abs', label: 'Пресс', side: 'front' },
  { id: 'obliques', label: 'Косые', side: 'front' },
  { id: 'lower_back', label: 'Поясница', side: 'back' },
  { id: 'glutes', label: 'Ягодицы', side: 'back' },
  { id: 'quads', label: 'Квадрицепс', side: 'front' },
  { id: 'hamstrings', label: 'Бицепс бедра', side: 'back' },
  { id: 'calves', label: 'Икры', side: 'back' },
];

/** Только идентификаторы — для проверок и подсветки. */
export const MUSCLE_IDS = MUSCLE_GROUPS.map((group) => group.id);

/* Цвета нагрузки: неактивная мышца — тёмно-серая (чуть светлее тела, но не белая),
   самая нагруженная — оранжевая. Считаем плавный переход, чтобы уровни читались
   градиентом, а не флагами. */
const IDLE = [71, 85, 105];        // slate-600 — «почти не работает»
const ORANGE = [249, 115, 22];     // orange-500 — «грузится сильнее всех»

/** Цвет зоны по нагрузке 0…1: тёмно-серый → оранжевый. */
export function muscleColor(intensity) {
  const t = Math.max(0, Math.min(1, Number(intensity) || 0));
  const mix = IDLE.map((c, i) => Math.round(c + (ORANGE[i] - c) * t));
  return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

/**
 * Нагрузка на группы мышц в тренировке.
 *
 * `resolve(uuid)` — как в `compositionLabel`: найти упражнение по uuid в каталоге.
 * Объём пункта: повторы как есть, удержания — секунды / 5 (грубая, но честная
 * соразмерность «сколько усилия»). Нагрузка группы — сумма вес × объём по пунктам.
 * Возвращает и сырые числа, и нормированную нагрузку 0…1 относительно самой
 * нагруженной группы — её и подсвечивает схема.
 */
export function muscleLoad(training, resolve) {
  const load = {};
  for (const id of MUSCLE_IDS) load[id] = 0;
  let volume = 0;

  for (const item of (training?.items || [])) {
    if (item.kind !== 'exercise') continue;
    const spec = resolve ? resolve(item.uuid) : null;
    if (!spec) continue;                     // пункт без упражнения в каталоге не считаем
    const muscles = spec.muscles || {};
    const reps = Number(item.reps) || 0;
    const seconds = Number(item.seconds) || 0;
    const measure = reps || (seconds ? seconds / 5 : 0);
    if (!measure) continue;
    volume += measure;
    for (const [group, weight] of Object.entries(muscles)) {
      if (!(group in load)) continue;                    // незнакомая группа — пропускаем
      load[group] += (Number(weight) || 0) * measure;
    }
  }

  const peak = Math.max(0, ...Object.values(load));
  const intensity = {};
  for (const id of MUSCLE_IDS) {
    // относительно пика: самая нагруженная группа всегда максимально тёмная
    intensity[id] = peak > 0 ? Math.round((load[id] / peak) * 100) / 100 : 0;
  }

  const groups = MUSCLE_GROUPS
    .map((group) => ({ ...group, load: Math.round(load[group.id] * 10) / 10, intensity: intensity[group.id] }))
    .sort((a, b) => b.load - a.load);

  return { load, intensity, groups, peak: Math.round(peak * 10) / 10, volume: Math.round(volume) };
}
