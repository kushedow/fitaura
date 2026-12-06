/* Строка карточки тренировки: всё, что нужно карточке, в одном месте.

   Карточка (`components/workouts/TrainingCard.js`) — чистая: она рисует готовую строку.
   Собирает строку этот модуль, поэтому одинаковые числа и иконки появляются и в ленте,
   и в блоке «В процессе», без второго обхода плана.

   Что внутри: числа для левой и правой колонок (минуты, ккал ‖ круги/упражнения,
   повторы/секунды), нагрузка на группы мышц для схемы, иконки упражнений (вторая поза,
   белое тело, зелёные тренируемые части) и группы мышц каждой иконки — по ним карточка
   подсвечивает схему при наведении. */
import { figureToSvg, figureViewBox } from '../draw.js';
import { muscleLoad } from '../muscles.js';
import { itemsOf, trainingKcal, trainingRounds } from './index.js';

const ICON_POSE = 1;      // вторая поза упражнения — самая выразительная для иконки
const MAX_ICONS = 4;      // столько плиток упражнений в карточке

/** Иконка упражнения: силуэт из спрайтов поз и группы мышц для подсветки. */
function iconOf(spec, figures) {
  const poses = spec?.poses || [];
  const pose = poses[ICON_POSE] || poses[0] || null;
  const muscles = Object.entries(spec?.muscles || {})
    .filter(([, weight]) => Number(weight) > 0.15)
    .map(([id]) => id);
  return {
    muscles,
    name: spec?.name || '',
    svg: figureToSvg(figures?.[pose?.figure], {
      monochrome: '#ffffff',
      highlight: spec?.trains || [],
      accent: '#34d399',
    }),
    box: figureViewBox(figures?.[pose?.figure]),
  };
}

/**
 * Собрать строку карточки.
 *
 * @param {object} training  тренировка из `trainings/*.js`
 * @param {object} opts
 * @param {(t: object) => object} opts.statsOf   статистика тренировки (стор)
 * @param {(uuid: string) => object} opts.resolve  упражнение по uuid
 * @param {object} opts.figures   спрайты поз из `figures.js`
 * @param {object} [opts.run]     текущий прогон: нужен, чтобы отметить активную
 */
export function buildCard(training, { statsOf, resolve, figures, run = null } = {}) {
  const stats = statsOf ? statsOf(training) : { minutes: 0, exercises: 0, reps: 0, holdSec: 0 };
  const rounds = trainingRounds(training);

  // уникальные упражнения по порядку — их имена и иконки
  const seen = new Set();
  const specs = [];
  for (const item of itemsOf(training)) {
    if (item.kind !== 'exercise' || !item.uuid || seen.has(item.uuid)) continue;
    seen.add(item.uuid);
    const spec = resolve ? resolve(item.uuid) : null;
    if (spec) specs.push(spec);
  }

  const holdInsteadOfReps = stats.holdSec > stats.reps;

  return {
    id: training.id,
    title: training.title,
    level: training.level || '',
    active: Boolean(run && run.id === training.id && !run.finishedAt),
    names: specs.map((spec) => spec.name).join(', '),
    icons: specs.slice(0, MAX_ICONS).map((spec) => iconOf(spec, figures)),
    muscles: muscleLoad(training, resolve).intensity,
    numbers: [
      { value: stats.minutes, label: 'минут', side: 'left' },
      { value: rounds || stats.exercises, label: rounds ? 'круга' : 'упражнений', side: 'right' },
      { value: trainingKcal(training), label: 'ккал', side: 'left' },
      {
        value: holdInsteadOfReps ? stats.holdSec : stats.reps,
        label: holdInsteadOfReps ? 'секунд' : 'повторов',
        side: 'right',
      },
    ],
  };
}
