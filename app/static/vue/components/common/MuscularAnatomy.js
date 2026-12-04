/* Схема мышц для карточки тренировки: человечек с руками в бока и ноги врозь,
   спереди. Зоны мышц бледные, нагруженные — тем более оранжевые.

   Пропсы:
     intensity — словарь «группа → 0…1» из `muscleLoad` (тренировки или одного упражнения);
     height    — высота схемы в пикселях (по умолчанию 168).

   Проекция только передняя: на ней видно плечи, грудь, широчайшие, пресс, косые,
   квадрицепс, икры, предплечья, трапеции и таз. Трицепс, бицепс бедра и поясница
   остаются в модели нагрузки, но спереди их не видно — рисовать их тут было бы обманом.

   Цвет зоны считает `muscleColor` из `muscles.js` — тот же модуль, что и нагрузку,
   поэтому картинка и числа не могут разойтись. */
import { computed, defineComponent } from 'vue';
import { muscleColor } from '../../muscles.js';

/* Контур тела: viewBox 0 0 100 200. Руки в бока (локти наружу, кисти на талии),
   ноги расставлены. */
const BODY = [
  'M50 6a12 12 0 1 1 0 24a12 12 0 0 1 0-24Z',                       // голова
  'M45 32h10v8H45Z',                                                // шея
  'M30 40h40l4 30-6 22-4 12H36l-4-12-6-22Z',                        // торс
  'M31 42l-9 10-4 22 7 3 6-20 4-9Z',                                // левое плечо → локоть
  'M22 74l7 2 10 12-4 6-11-12Z',                                    // предплечье к талии
  'M69 42l9 10 4 22-7 3-6-20-4-9Z',                                 // правое плечо → локоть
  'M78 74l-7 2-10 12 4 6 11-12Z',                                   // предплечье к талии
  'M36 104h9l-4 40h-8Z',                                            // левое бедро
  'M33 142h8l-6 42h-7Z',                                            // левая голень
  'M55 104h9l4 40h-8Z',                                             // правое бедро
  'M59 142h8l6 42h-7Z',                                             // правая голень
];

/* Зоны мышц: id группы → фигуры. Ничего не выдумываем: только то, что видно спереди. */
const ZONES = {
  traps: ['M42 34h16l-2 8H44Z'],
  shoulders: [
    'M27 40a8 8 0 1 0 0 12a8 8 0 0 0 10-10Z',
    'M73 40a8 8 0 1 1 0 12a8 8 0 0 1-10-10Z',
  ],
  chest: ['M36 46h13v14H36Z', 'M51 46h13v14H51Z'],
  lats: ['M32 62h5v16h-5Z', 'M63 62h5v16h-5Z'],
  triceps: ['M23 50l6 6-3 12-6-3Z', 'M77 50l-6 6 3 12 6-3Z'],
  forearms: ['M28 76l9 10-4 6-9-10Z', 'M72 76l-9 10 4 6 9-10Z'],
  abs: ['M44 64h12v12H44Z', 'M44 78h12v10H44Z'],
  obliques: ['M39 64h4v24h-4Z', 'M57 64h4v24h-4Z'],
  glutes: ['M38 92h24v10H38Z'],
  quads: ['M34 108h10l-3 32h-9Z', 'M56 108h10l2 32h-9Z'],
  calves: ['M28 146h8l-4 34h-6Z', 'M64 146h8l2 34h-6Z'],
};

export default defineComponent({
  name: 'MuscularAnatomy',
  props: {
    /** нагрузка по группам: { quads: 0.9, abs: 0.4, … } */
    intensity: { type: Object, default: () => ({}) },
    /** высота схемы в пикселях */
    height: { type: Number, default: 168 },
  },
  setup(props) {
    const value = (id) => Number(props.intensity?.[id]) || 0;

    /** Зоны с готовым цветом: пересчитываются при смене пропса. */
    const zones = computed(() => Object.entries(ZONES).flatMap(([id, shapes]) => (
      shapes.map((d, i) => ({
        key: `${id}-${i}`,
        id,
        d,
        fill: muscleColor(value(id)),
        active: value(id) > 0.05,
      }))
    )));

    return { zones, BODY };
  },
  template: `
  <svg class="anatomy" :style="{ height: height + 'px' }" viewBox="0 0 100 200" role="img"
       aria-label="Нагрузка на группы мышц: руки в бока, ноги врозь">
    <!-- контур тела -->
    <g class="anatomy__body" fill="#1f2937" stroke="#334155" stroke-width="1.5">
      <path v-for="(d, i) in BODY" :key="'b' + i" :d="d"/>
    </g>

    <!-- зоны мышц: бледные, нагруженные — оранжевые -->
    <g class="anatomy__zones" stroke="#0f172a" stroke-width="0.4">
      <path v-for="zone in zones" :key="zone.key" :d="zone.d" :fill="zone.fill"
            :data-muscle="zone.id" :data-active="zone.active ? '1' : '0'" class="anatomy__zone"/>
    </g>
  </svg>`,
});
