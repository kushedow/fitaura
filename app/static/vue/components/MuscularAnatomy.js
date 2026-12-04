/* Схема мышц для карточки тренировки: два человечка (спереди и сзади), зоны мышц
   бледные, а те, что грузятся сильнее, — оранжевые.

   Пропсы:
     intensity — словарь «группа → 0…1» из `muscleLoad` (тренировки или одного упражнения);
     height    — высота схемы в пикселях (по умолчанию 96).

   Цвет зоны считает `muscleColor` из `muscles.js` — тот же модуль, что и нагрузку,
   поэтому картинка и числа не могут разойтись. Ненагруженная группа остаётся бледной. */
import { computed, defineComponent } from 'vue';
import { muscleColor } from '../muscles.js';

/* Геометрия: viewBox 0 0 120 200. Слева человечек спереди (x 0…56),
   справа со спины (x 64…120). Тени-контуры рисуются одним цветом, зоны — поверх. */
const BODY = {
  front: [
    'M28 4a11 11 0 1 1 0 22a11 11 0 0 1 0-22Z',                    // голова
    'M24 27h8v8h-8z',                                              // шея
    'M14 36h28l4 34-6 22H16l-6-22Z',                               // торс
    'M14 37l-6 12-4 26 6 3 6-24',                                  // левая рука
    'M42 37l6 12 4 26-6 3-6-24',                                   // правая рука
    'M20 92h8l1 40-5 30h-5l1-30Z',                                 // левая нога
    'M28 92h8l3 40-1 30h-5l-5-30Z',                                // правая нога
  ],
  back: [
    'M92 4a11 11 0 1 1 0 22a11 11 0 0 1 0-22Z',
    'M88 27h8v8h-8z',
    'M78 36h28l4 34-6 22H80l-6-22Z',
    'M78 37l-6 12-4 26 6 3 6-24',
    'M106 37l6 12 4 26-6 3-6-24',
    'M84 92h8l1 40-5 30h-5l1-30Z',
    'M92 92h8l3 40-1 30h-5l-5-30Z',
  ],
};

/* Зоны мышц: id группы → фигуры. Координаты подобраны под контур выше. */
const ZONES = {
  // ── спереди
  shoulders: [
    'M13 36a6 6 0 0 1 6 6a6 6 0 0 1-6-6Z', 'M43 36a6 6 0 0 1-6 6a6 6 0 0 1 6-6Z',
    'M12 36a7 7 0 1 0 0 6h4v-6Z', 'M44 36a7 7 0 1 1 0 6h-4v-6Z',
  ],
  chest: ['M19 40h9v10h-9Z', 'M28 40h9v10h-9Z'],
  abs: ['M23 52h10v14h-10Z', 'M23 68h10v10h-10Z'],
  obliques: ['M18 52h5v24h-5Z', 'M33 52h5v24h-5Z'],
  forearms: ['M4 76l6 2 3 12-6 2Z', 'M48 76l-6 2-3 12 6 2Z'],
  quads: ['M19 96h8l1 26h-9Z', 'M29 96h8l-1 26h-9Z'],
  // ── сзади
  traps: ['M82 36h20l-2 8H84Z'],
  lats: ['M79 46h8v18h-8Z', 'M97 46h8v18h-8Z'],
  triceps: ['M72 50l6 2-2 18-6-2Z', 'M112 50l-6 2 2 18 6-2Z'],
  lower_back: ['M88 66h8v10h-8Z'],
  glutes: ['M85 90h7l1 10h-8Z', 'M92 90h7l1 10h-8Z'],
  hamstrings: ['M83 100h8l1 22h-9Z', 'M93 100h8l1 22h-9Z'],
  calves: ['M83 126h6l-1 22h-4Z', 'M95 126h6l1 22h-4Z'],
};

/* Икры на виде спереди тоже видны; если группа не задана на «своём» человечке,
   рисуем её там, где она читается. */
const FRONT_CALVES = ['M21 128h6l-2 20h-4Z', 'M29 128h6l2 20h-4Z'];

export default defineComponent({
  name: 'MuscularAnatomy',
  props: {
    /** нагрузка по группам: { quads: 0.9, abs: 0.4, … } */
    intensity: { type: Object, default: () => ({}) },
    /** высота схемы в пикселях */
    height: { type: Number, default: 96 },
  },
  setup(props) {
    const value = (id) => Number(props.intensity?.[id]) || 0;
    const fill = (id) => muscleColor(value(id));

    /** Зоны в том порядке, что в muscles.js: цвет и прозрачность считаются здесь. */
    const zones = computed(() => Object.entries(ZONES).flatMap(([id, shapes]) => (
      shapes.map((d, i) => ({ key: `${id}-${i}`, id, d, fill: fill(id), active: value(id) > 0.05 }))
    )));

    const calves = computed(() => FRONT_CALVES.map((d, i) => ({ key: `calves-f${i}`, d, fill: fill('calves') })));

    return { zones, calves, BODY, boxWidth: 120, boxHeight: 200 };
  },
  template: `
  <svg class="anatomy" :style="{ height: height + 'px' }" viewBox="0 0 120 200" role="img"
       aria-label="Нагрузка на группы мышц">
    <!-- контуры тела: спереди и со спины -->
    <g class="anatomy__body" fill="#1f2937" stroke="#334155" stroke-width="1.5">
      <path v-for="(d, i) in BODY.front" :key="'bf' + i" :d="d"/>
      <path v-for="(d, i) in BODY.back" :key="'bb' + i" :d="d"/>
    </g>

    <!-- зоны мышц: бледные, нагруженные — оранжевые -->
    <g class="anatomy__zones" stroke="#0f172a" stroke-width="0.4">
      <path v-for="zone in zones" :key="zone.key" :d="zone.d" :fill="zone.fill"
            :data-muscle="zone.id" :data-active="zone.active ? '1' : '0'" class="anatomy__zone"/>
      <path v-for="zone in calves" :key="zone.key" :d="zone.d" :fill="zone.fill"
            data-muscle="calves" class="anatomy__zone"/>
    </g>
  </svg>`,
});
