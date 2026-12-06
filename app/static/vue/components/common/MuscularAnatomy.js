/* Схема мышц для карточки тренировки: человечек спереди, ноги врозь, стопы развёрнуты
   наружу, руки опущены вдоль тела и чуть отведены — между предплечьем и боком остаётся
   просвет.

   Пропсы:
     intensity — словарь «группа → 0…1» из `muscleLoad` (тренировки или одного упражнения);
     height    — высота схемы в пикселях (по умолчанию 168).

   Геометрия живёт не здесь, а в мастере `person.svg` (корень репозитория): его правят
   в векторном редакторе, а `tools/import_anatomy.sh` пересобирает `anatomy-figure.js` —
   готовые пути в viewBox 100×200. Компонент только раскрашивает зоны по нагрузке,
   поэтому файл и приложение не расходятся.

   Тело — одна замкнутая фигура без обводки: границей служит сама заливка, поэтому
   силуэт читается целиком, а не набором деталей с контуром.

   Проекция только передняя: на ней видно двенадцать групп из четырнадцати — трапеции,
   плечи, грудь, широчайшие, трицепс, бицепс, предплечья, пресс, косые, ягодицы,
   квадрицепс, икры. Поясницу и бицепс бедра не рисуем: спереди их не видно, а
   подделывать анатомию незачем. У плеча трицепс показан наружной половиной, а бицепс —
   внутренней; у ягодиц виден только гребень подвздошной кости и вертел, у голени —
   контур. Широчайших в мастере пока нет — группа считается, но на схеме не светится.

   Цвет зоны считает `muscleColor` из `muscles.js` — тот же модуль, что и нагрузку,
   поэтому картинка и числа не могут разойтись. */
import { computed, defineComponent } from 'vue';
import { muscleColor } from '../../muscles.js';
import { BODY_PATH, ZONE_PATHS } from '../../anatomy-figure.js';

export default defineComponent({
  name: 'MuscularAnatomy',
  props: {
    /** нагрузка по группам: { quads: 0.9, abs: 0.4, … } */
    intensity: { type: Object, default: () => ({}) },
    /** высота схемы в пикселях */
    height: { type: Number, default: 168 },
    /** подсветка нагруженных зон (экран итогов): мягкая пульсация по очереди */
    animated: { type: Boolean, default: false },
    /** группы, которые надо подсветить и заставить пульсировать (наведение на упражнение) */
    highlight: { type: Array, default: () => [] },
  },
  setup(props) {
    const value = (id) => Number(props.intensity?.[id]) || 0;
    /** Группа под курсором: её зоны пульсируют, даже если нагрузка у неё почти нулевая. */
    const lit = (id) => props.highlight.includes(id);

    /** Зоны с готовым цветом: обе половины каждой группы, пересчёт при смене пропса. */
    const shapes = computed(() => Object.entries(ZONE_PATHS).flatMap(([id, paths], group) => (
      paths.map((d, i) => ({
        key: `${id}-${i}`,
        id,
        side: i === 0 ? 'l' : 'r',        // в мастере половина идёт парой: слева, справа
        d,
        fill: muscleColor(value(id)),
        active: value(id) > 0.05,
        hovered: lit(id),
        // задержка по номеру группы: подсветка идёт сверху вниз, половины — вместе
        delay: `${(group % 8) * 160}ms`,
      }))
    )));

    return { body: BODY_PATH, shapes };
  },
  template: `
  <svg class="anatomy" :class="{ 'anatomy--live': animated }"
       :style="{ height: height + 'px' }" viewBox="0 0 100 200" role="img"
       aria-label="Нагрузка на группы мышц: вид спереди, ноги врозь">
    <!-- тело: одна замкнутая фигура, без обводки -->
    <path class="anatomy__body" :d="body" fill="#1f2937"/>

    <!-- зоны мышц: тёмно-серые, сильнее нагруженные — тем более оранжевые -->
    <path v-for="shape in shapes" :key="shape.key" :d="shape.d" :fill="shape.fill"
          :data-muscle="shape.id" :data-side="shape.side"
          :data-active="shape.active ? '1' : '0'"
          :data-hovered="shape.hovered ? '1' : '0'" class="anatomy__zone"
          :class="{ 'anatomy__zone--lit': animated && shape.active,
                    'anatomy__zone--pulse': shape.hovered }"
          :style="animated && shape.active ? { animationDelay: shape.delay } : null"/>
  </svg>`,
});
