/* Ярлык-переключатель списка упражнений у правого края кадра.

   Свёрнутый план отдаёт камере всё место, а вернуть его — одно нажатие. Форма — трапеция,
   широкая сторона прижата к краю кадра (`TabShape`, `base="right"`), поэтому скос смотрит
   внутрь и ярлык читается как «язычок» панели.

   Полоски внутри — это ход тренировки, а не украшение:
     · полосок ровно столько, сколько упражнений в программе (перерывы не в счёт);
     · сделанные упражнения закрашены, остальные — тёмные;
     · у программы с раундами полоски идут группами: между раундами отступ больше, поэтому
       «Раунд 2» читается без подписи — по просвету.
   Нет плана (свободный режим) — три нейтральные полоски: значок «здесь список», без смысла
   прогресса.

   Размеры считаются по числу полосок: в длинной программе (25 упражнений у Eros, 19 ступеней
   у лесенки отжиманий) полоски тоньше и прижаты плотнее, иначе ярлык перерос бы кадр. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import TabShape from '../common/TabShape.js';

/* Ширина ярлыка: полосы + поля. 21 + 39 + 16 = 76 px — на 30 % шире прежних 58. */
const BAR_W = 39;
const PAD_L = 21;
const PAD_R = 16;

/* Вертикальные поля и просветы — вдвое больше прежних (было 24 поля, 2/3/4 внутри группы,
   9/11/14 между раундами). С такими просветами длинная программа (25 полосок у Eros,
   19 ступеней у лесенки) на низком окне перестаёт влезать в кадр, поэтому окончательные
   размеры подгоняются под высоту кадра — см. `metrics`. */
const PAD_Y = 48;
const GAP_MIN = 2;        // ниже этого полоски сливаются в одно пятно
const GROUP_MIN = 4;
const BAR_MIN = 3;
const EDGE = 16;          // запас до краёв кадра, px

export default defineComponent({
  name: 'PanelToggle',
  components: { TabShape },
  props: {
    /** Открыт ли список упражнений (состояние для `aria-expanded` и подсказки). */
    open: { type: Boolean, default: true },
    /** Полоски: [{ key, done, round }] — по одной на упражнение плана. */
    items: { type: Array, default: () => [] },
  },
  emits: ['toggle'],
  setup(props) {
    const count = computed(() => props.items.length);
    const doneCount = computed(() => props.items.filter((it) => it.done).length);

    /* Толщина полоски и просветы зависят от длины программы: короткая — толстые и
       воздушные, длинная — тонкие и плотные. Между раундами просвет всё равно крупнее
       внутреннего, иначе группы слились бы. */
    const base = computed(() => {
      const n = count.value;
      if (n > 16) return { bar: 4, gap: 4, group: 18 };
      if (n > 8) return { bar: 5, gap: 6, group: 22 };
      return { bar: 6, gap: 8, group: 28 };
    });

    /* Сколько ярлык займёт по высоте при таких размерах: поля, полоски, просветы внутри
       групп и между ними. */
    const heightOf = (m, pad) => {
      const list = groups.value;
      const bars = list.reduce((sum, g) => sum + g.bars.length, 0);
      const inside = bars - list.length;               // просветы внутри групп
      const between = Math.max(0, list.length - 1);    // просветы между раундами
      return pad * 2 + bars * m.bar + inside * m.gap + between * m.group;
    };

    /* Высота кадра: ярлык стоит по центру и не должен вылезать за края. Меряем родителя
       (`.exercise__stage`) — его высоту задаёт сетка, от ярлыка она не зависит, поэтому
       обратной связи и «ResizeObserver loop» тут не будет. */
    const root = ref(null);
    const avail = ref(0);
    const measure = () => {
      const el = root.value;
      const box = el && el.parentElement;
      if (!box || !box.getBoundingClientRect) return;
      const h = box.getBoundingClientRect().height;
      if (h) avail.value = Math.max(0, h - EDGE * 2);
    };

    /* Итоговые размеры: просили вдвое крупнее, но если программа длинная и окно низкое —
       поджимаем всё вместе (и поля, и просветы), пока ярлык не влезет в кадр. */
    const metrics = computed(() => {
      const m = base.value;
      const need = heightOf(m, PAD_Y);
      const room = avail.value;
      if (!room || need <= room) return { ...m, pad: PAD_Y };
      const k = Math.max(0.4, room / need);
      return {
        bar: Math.max(BAR_MIN, Math.round(m.bar * k)),
        gap: Math.max(GAP_MIN, Math.round(m.gap * k)),
        group: Math.max(GROUP_MIN, Math.round(m.group * k)),
        pad: Math.max(8, Math.round(PAD_Y * k)),
      };
    });

    /* Группы по раундам: раунд меняется — начинается новая группа. Программа без раундов
       (`round: null`) — одна группа, отступов между раундами просто нет. */
    const groups = computed(() => {
      const list = props.items.length
        ? props.items
        : [{ key: 'free-0' }, { key: 'free-1' }, { key: 'free-2' }];   // свободный режим
      const out = [];
      let current = null;
      for (const bar of list) {
        const round = bar.round == null ? null : bar.round;
        if (!current || current.round !== round) {
          current = { key: `g${bar.key}`, round, bars: [] };
          out.push(current);
        }
        current.bars.push(bar);
      }
      return out;
    });

    let observer = null;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };

    onMounted(() => {
      schedule();
      const box = root.value && root.value.parentElement;
      if (typeof ResizeObserver === 'function' && box) {
        observer = new ResizeObserver(schedule);
        observer.observe(box);
      }
      window.addEventListener('resize', schedule);
    });
    onBeforeUnmount(() => {
      if (observer) observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
    });

    const label = computed(() => (count.value
      ? `ход тренировки: сделано ${doneCount.value} из ${count.value} упражнений`
      : 'ход тренировки'));
    const title = computed(() => (props.open
      ? 'свернуть список упражнений'
      : 'показать список упражнений'));

    return { groups, metrics, label, title, root, BAR_W, PAD_L, PAD_R };
  },
  template: `
  <button ref="root" class="panel-toggle absolute right-0 top-1/2 -translate-y-1/2 z-20
                 grid justify-items-center content-center cursor-pointer transition"
          :style="{ paddingLeft: PAD_L + 'px', paddingRight: PAD_R + 'px',
                    paddingTop: metrics.pad + 'px', paddingBottom: metrics.pad + 'px' }"
          :title="title" :aria-label="label"
          :aria-expanded="open ? 'true' : 'false'"
          data-pointer-click
          @click="$emit('toggle')">
    <tab-shape class="panel-toggle__shape" base="right" :slant="16" :radius="14" />

    <span class="panel-toggle__bars flex flex-col items-center"
          :style="{ gap: metrics.group + 'px' }">
      <span v-for="group in groups" :key="group.key"
            class="panel-toggle__group flex flex-col items-center"
            :style="{ gap: metrics.gap + 'px' }"
            :data-round="group.round == null ? '' : group.round">
        <span v-for="bar in group.bars" :key="bar.key"
              class="panel-toggle__bar rounded-sm"
              :class="bar.done ? 'panel-toggle__bar--done' : 'panel-toggle__bar--todo'"
              :style="{ width: BAR_W + 'px', height: metrics.bar + 'px' }"></span>
      </span>
    </span>
  </button>`,
});
