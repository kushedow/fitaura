/* Каталог тренировок: одна тренировка — один js-файл в этой папке.
   Чтобы добавить новую, положите файл рядом и допишите его в TRAININGS. */
import morning from './morning.js';
/* Зарядки: короткая, суставная и две спокойные (спина, баланс) — под разное утро. */
import warmupQuick from './warmup-quick.js';
import warmupJoints from './warmup-joints.js';
import warmupBack from './warmup-back.js';
import warmupBalance from './warmup-balance.js';
import fullBody from './full-body.js';
import legs from './legs.js';
import core from './core.js';
import pushupLadder from './pushup-ladder.js';
/* Импорт из Freeletics: боги-тренировки. Состав — из открытых описаний WOD,
   упражнения, которых у нас нет, заменены ближайшими из каталога (см. шапку
   каждого файла). */
import echo from './echo.js';
import elektra from './elektra.js';
import empousa from './empousa.js';
import enyo from './enyo.js';
import erebos from './erebos.js';
import eris from './eris.js';
import eros from './eros.js';

export const TRAININGS = [
  morning, warmupQuick, warmupJoints, warmupBack, warmupBalance,
  fullBody, legs, core, pushupLadder,
  echo, elektra, empousa, enyo, erebos, eris, eros,
];

/* Категории тренировок: это же и теги в файлах тренировок (поле `tags`).
   Порядок — как на экране «Тренировки»: плитки 3×2, крупные.
   «Силовые» — программы на силу и мышцы; «Моно» — где одно движение повторяется
   ступенями (лесенка отжиманий, Eris); «Зарядка» — короткие разогревы; «Спокойные» —
   растяжка, пресс и баланс; «Интенсивные» — WOD из Freeletics и всё, что на пульс. */
/* `slug` — адрес страницы категории: спокойные живут на /workouts/chill, остальные
   совпадают с id. Имена маршрутов — по id (`category-<id>`), чтобы не зависеть от адреса. */
export const TRAINING_TAGS = [
  { id: 'warmup', slug: 'warmup', label: 'Зарядка', icon: '☀️', note: 'размяться' },
  { id: 'calm', slug: 'chill', label: 'Спокойные', icon: '🌙', note: 'растяжка и пресс' },
  { id: 'strength', slug: 'strength', label: 'Силовые', icon: '🏋️', note: 'сила и мышцы' },
  { id: 'intense', slug: 'intense', label: 'Интенсивные', icon: '🔥', note: 'на пульс' },
  { id: 'mono', slug: 'mono', label: 'Моно', icon: '🔁', note: 'одно движение' },
];

export const TAG_IDS = TRAINING_TAGS.map((tag) => tag.id);

/** Плитки категорий: сколько тренировок в каждой — считаем здесь, а не на экране. */
export function categoryTiles(trainings) {
  const list = trainings || [];
  return TRAINING_TAGS.map((tag) => ({
    ...tag,
    count: list.filter((training) => (training.tags || []).includes(tag.id)).length,
  }));
}

/**
 * Сколько кругов в программе (у Freeletics-программ это поле `rounds`).
 * У программ без раундов — 0; карточка тогда показывает число упражнений.
 */
export function trainingRounds(training) {
  const value = Number(training && training.rounds);
  return Number.isFinite(value) && value > 1 ? Math.round(value) : 0;
}

/* Оценка расхода: MET по уровню программы × масса 70 кг × время. Это не измерение,
   а порядок величины — чтобы в карточке было с чем сравнивать программы между собой.
   MET (метаболический эквивалент) взят из таблицы для бытовой активности: спокойная
   гимнастика 3.5, лёгкая 4.5, средняя 6, сложная 9. */
const LEVEL_MET = { 'спокойный': 3.5, 'лёгкий': 4.5, 'средний': 6, 'сложный': 9 };
const BODY_KG = 70;

/** Килокалории за тренировку (оценка): MET × 70 кг × часы. */
export function trainingKcal(training) {
  const stats = trainingStats(training);
  const met = LEVEL_MET[training && training.level] || 5;
  return Math.max(1, Math.round((met * BODY_KG * stats.minutes) / 60));
}

/** Тренировки с тегом; пустой тег — все. */
export function trainingsByTag(trainings, tag) {
  const list = trainings || [];
  if (!tag) return list;
  return list.filter((training) => (training.tags || []).includes(tag));
}

export function getTraining(id) {
  return TRAININGS.find((t) => t.id === id) || null;
}

/** Тренировка → её упражнения и перерывы без изменения порядка. */
export function itemsOf(training) {
  return training?.items || [];
}

/**
 * Сводка по тренировке: сколько упражнений, перерывов, повторов и секунд удержаний,
 * и сколько это примерно займёт минут. Повтор считаем за 3 секунды, плюс по 8 секунд
 * на «встать в позу» перед каждым упражнением.
 */
export function trainingStats(training) {
  const items = itemsOf(training);
  const exercises = items.filter((i) => i.kind === 'exercise');
  const rests = items.filter((i) => i.kind === 'rest');
  const reps = exercises.reduce((sum, i) => sum + (i.reps || 0), 0);
  const holdSec = exercises.reduce((sum, i) => sum + (i.seconds || 0), 0);
  const restSec = rests.reduce((sum, i) => sum + (i.seconds || 0), 0);
  const workSec = exercises.reduce((sum, i) => sum + (i.seconds || (i.reps || 0) * 3) + 8, 0);
  return {
    exercises: exercises.length,
    rests: rests.length,
    reps,
    holdSec,
    restSec,
    minutes: Math.max(1, Math.round((workSec + restSec) / 60)),
  };
}

/** «12 повторов» / «20 секунд» — что именно требуется в этом пункте. */
export function itemTarget(item) {
  if (!item) return '';
  if (item.seconds) return `${item.seconds} с`;
  if (item.reps) return `${item.reps} ${item.reps === 1 ? 'повтор' : item.reps < 5 ? 'повтора' : 'повторов'}`;
  return '';
}

/**
 * Доза пункта без слова «повторов» — её подставляют к названию: «Приседания × 12».
 * У статики доза в секундах: «Поза дерева × 20 с».
 */
export function itemAmount(item) {
  if (!item) return '';
  if (item.seconds) return `${item.seconds} с`;
  if (item.reps) return String(item.reps);
  return '';
}

/** Номер упражнения (1…N) по индексу пункта — перерывы не считаются. */
export function exerciseNumber(training, index) {
  const items = itemsOf(training);
  let n = 0;
  for (let i = 0; i <= index && i < items.length; i += 1) {
    if (items[i].kind === 'exercise') n += 1;
  }
  return n;
}

/**
 * Русская форма слова после числа: 1 приседание, 3 приседания, 12 приседаний.
 * Формы лежат в файле упражнения (`forms`), потому что «поза дерева» по общим
 * правилам не склоняется.
 */
export function pluralForm(count, forms, fallback = '') {
  const n = Math.abs(Number(count) || 0);
  const tail = n % 100;
  if (tail >= 11 && tail <= 14) return forms?.many || fallback;
  const last = n % 10;
  if (last === 1) return forms?.one || fallback;
  if (last >= 2 && last <= 4) return forms?.few || fallback;
  return forms?.many || fallback;
}

/**
 * Короткое описание состава тренировки: «12 приседаний, 8 берпи, 20 с планки».
 * Повторы одного упражнения суммируются, удержания показываются секундами.
 * `resolve` — поиск упражнения по uuid (каталог есть только у клиента).
 */
/**
 * Состав тренировки строками: та же сводка, что `compositionLabel`, но число и название
 * отдельно — в карточке число выделяется, а каждое упражнение идёт своей строкой.
 * Повторы одного упражнения из разных раундов складываются: это «сколько всего».
 */
export function compositionRows(training, resolve) {
  const groups = new Map();
  for (const item of itemsOf(training)) {
    if (item.kind !== 'exercise') continue;
    const group = groups.get(item.uuid) || { reps: 0, seconds: 0 };
    group.reps += item.reps || 0;
    group.seconds += item.seconds || 0;
    groups.set(item.uuid, group);
  }
  const rows = [];
  for (const [uuid, group] of groups) {
    const spec = resolve(uuid);
    if (!spec) continue;
    const forms = spec.forms || {};
    const name = (spec.name || '').toLowerCase();
    if (group.seconds) {
      rows.push({ key: `${uuid}-s`, amount: `${group.seconds} с`, name: forms.of || name });
    } else if (group.reps) {
      rows.push({ key: `${uuid}-r`, amount: `${group.reps}`, name: pluralForm(group.reps, forms, name) });
    }
  }
  return rows;
}

/** «12 приседаний, 8 берпи, 20 с планки» — одной строкой: для выгрузки и проверок. */
export function compositionLabel(training, resolve) {
  return compositionRows(training, resolve).map((row) => `${row.amount} ${row.name}`).join(', ');
}

/**
 * Пункт тренировки выполнен? Повторы набраны или асана удержана нужное время.
 * По этому правилу экран упражнения сам открывает следующий пункт.
 */
export function isItemComplete(item, { currentReps = 0, sequenceStatus = '' } = {}) {
  if (!item || item.kind !== 'exercise') return false;
  if (item.reps) return currentReps >= item.reps;
  if (item.seconds) return sequenceStatus === 'done';
  return false;
}

/**
 * План тренировки построчно: одна строка на пункт, а не на упражнение.
 *
 * Так видно, что программа — это последовательность шагов: в «Отжиманиях лесенкой»
 * девятнадцать отдельных ступеней (×1, ×2, … ×10, ×9, … ×1), а не одно «Отжимания»
 * на сто повторов. Если у пунктов есть `round`, между раундами вставляется заголовок.
 *
 * `repOffset` — сколько повторов этого упражнения уже было в плане до этого пункта:
 * по нему считается номер повтора в записях окна повтора.
 *
 * Экранов, которым нужен план, два — программа (карточки с иконками и перерывами)
 * и правая колонка живого экрана (только упражнения). Поэтому обход один, а различия —
 * в опциях: `withRests` добавляет строки перерывов, `currentReps` — счёт текущего
 * подхода для незакрытого пункта. Иконку и описание карточка берёт из `spec`.
 *
 *     planRows(training, run, resolve, { currentReps, withRests })
 *     planRows(training, run, resolve, currentReps)      // старый вызов, то же самое
 */
export function planRows(training, run, resolve, options = {}) {
  const opts = typeof options === 'number' ? { currentReps: options } : options;
  const currentReps = opts.currentReps || 0;
  const withRests = Boolean(opts.withRests);
  const rows = [];
  const offsets = new Map();
  let roundNow = null;

  itemsOf(training).forEach((item, index) => {
    const spec = resolve ? resolve(item.uuid) : null;
    if (item.round != null && item.round !== roundNow) {
      roundNow = item.round;
      rows.push({ kind: 'round', number: item.round, key: `h${index}` });
    }

    // перерыв стоит в конце раунда — заголовок к этому моменту уже выведен
    if (item.kind === 'rest') {
      if (withRests) {
        rows.push({ kind: 'rest', key: `r${index}`, index, seconds: Number(item.seconds) || 0 });
      }
      return;
    }

    const exerciseId = spec ? spec.id : item.uuid;
    const targetReps = Number(item.reps) || 0;
    const targetHold = Number(item.seconds) || 0;
    const done = run?.done?.[index];
    const isCurrent = Boolean(run && run.index === index);
    const doneReps = done !== undefined
      ? Number(done) || 0
      : (isCurrent ? Math.max(0, Number(currentReps) || 0) : 0);
    const segments = targetReps ? Math.max(1, Math.min(targetReps, 40)) : 1;
    const filled = Math.max(0, Math.min(segments, doneReps));

    rows.push({
      kind: 'exercise',
      key: `e${index}`,
      index,
      uuid: item.uuid,
      exerciseId,
      spec,                                   // карточке нужны about, trains, poses
      name: spec ? spec.name : 'упражнение не найдено',
      missing: !spec,
      amount: itemAmount(item),
      targetReps,
      targetHold,
      repOffset: offsets.get(exerciseId) || 0,
      done: done !== undefined,
      doneReps,
      current: isCurrent,
      segments: Array.from({ length: segments }, (_, k) => k),
      filled,
      progressLabel: `сделано ${filled} из ${segments}`,
    });
    offsets.set(exerciseId, (offsets.get(exerciseId) || 0) + (Number(done) || 0));
  });

  return rows;
}

export function firstExerciseIndex(training) {
  const items = itemsOf(training);
  for (let i = 0; i < items.length; i += 1) if (items[i].kind === 'exercise') return i;
  return -1;
}

/**
 * Разработческая проверка: все ли uuid из тренировок есть в каталоге упражнений.
 * Возвращает список жалоб — экран тренировки показывает их, чтобы опечатка в uuid
 * не выглядела как «упражнение пропало».
 */
export function validateTrainings(exercises) {
  const known = new Set((exercises || []).map((e) => e.uuid));
  const problems = [];
  for (const training of TRAININGS) {
    itemsOf(training).forEach((item, index) => {
      if (item.kind !== 'exercise') return;
      if (!known.has(item.uuid)) {
        problems.push(`${training.id}[${index}]: упражнения ${item.uuid} нет в каталоге`);
      }
      if (!item.reps && !item.seconds) {
        problems.push(`${training.id}[${index}]: не указаны ни повторы, ни секунды`);
      }
    });
  }
  return problems;
}

/**
 * Тренировка как JSON-файл: то же, что лежит в `trainings/*.js`, плюс имена
 * упражнений — файл читают люди, а не только приложение.
 *
 * `resolve` — uuid пункта → упражнение каталога; без него в выгрузке останутся
 * только uuid.
 */
export function trainingJson(training, resolve = null) {
  if (!training) return null;
  return {
    schema: 'fitaura.training/v1',
    id: training.id,
    uuid: training.uuid,
    title: training.title,
    subtitle: training.subtitle || '',
    level: training.level || '',
    tags: training.tags || [],
    rounds: training.rounds ?? null,
    items: itemsOf(training).map((item) => {
      const round = item.round != null ? { round: item.round } : {};
      if (item.kind === 'rest') {
        return { kind: 'rest', seconds: Number(item.seconds) || 0, ...round };
      }
      const spec = resolve ? resolve(item.uuid) : null;
      return {
        kind: 'exercise',
        uuid: item.uuid,
        name: spec ? spec.name : null,
        ...(item.reps ? { reps: item.reps } : {}),
        ...(item.seconds ? { seconds: item.seconds } : {}),
        ...round,
      };
    }),
  };
}
