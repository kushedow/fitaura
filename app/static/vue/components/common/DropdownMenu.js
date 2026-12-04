/* Кнопка «...» с выпадающим списком.

   Меню общее: ему передают пункты (`{ id, label, danger }`), а он сообщает, какой
   выбрали. Закрывается кликом по пункту, кликом мимо и по Escape — иначе меню
   висит поверх экрана и мешает работать.

   Список всегда в разметке (`v-show`), просто скрыт: так его видно в тестах и
   вспомогательным скриптам, и не нужно монтировать компонент заново на каждый клик. */
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';

export default defineComponent({
  name: 'DropdownMenu',
  props: {
    /** `[{ id, label, danger? }]` — пункты меню по порядку. */
    items: { type: Array, default: () => [] },
    /** Подпись кнопки для скринридеров. */
    label: { type: String, default: 'ещё' },
  },
  emits: ['pick'],
  setup(props, { emit }) {
    const open = ref(false);
    const root = ref(null);

    function toggle() {
      open.value = !open.value;
    }

    function pick(item) {
      open.value = false;
      emit('pick', item.id);
    }

    // клик мимо и Escape закрывают меню
    function onDocumentClick(event) {
      if (open.value && root.value && !root.value.contains(event.target)) open.value = false;
    }

    function onKeydown(event) {
      if (event.key === 'Escape') open.value = false;
    }

    onMounted(() => {
      document.addEventListener('click', onDocumentClick);
      document.addEventListener('keydown', onKeydown);
    });
    onBeforeUnmount(() => {
      document.removeEventListener('click', onDocumentClick);
      document.removeEventListener('keydown', onKeydown);
    });

    return { open, root, toggle, pick };
  },
  template: `
  <div ref="root" class="menu relative">
    <button type="button"
            class="menu__button cursor-pointer grid place-items-center w-9 h-9 rounded-xl bg-slate-800 border border-slate-700
                   text-slate-300 text-lg leading-none hover:border-slate-500 hover:text-slate-100 transition"
            :aria-label="label" aria-haspopup="menu" :aria-expanded="open ? 'true' : 'false'"
            :title="label"
            @click.stop="toggle">...</button>

    <div v-show="open" class="menu__list absolute right-0 top-full mt-1 z-20 min-w-[190px] p-1 rounded-xl
                              border border-slate-700 bg-slate-900/95 backdrop-blur shadow-xl"
         role="menu">
      <button v-for="item in items" :key="item.id"
              type="button"
              role="menuitem"
              class="menu__item w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] font-semibold transition cursor-pointer"
              :class="item.danger ? 'text-red-200 hover:bg-red-950/60' : 'text-slate-200 hover:bg-slate-800'"
              :data-action="item.id"
              @click.stop="pick(item)">{{ item.label }}</button>
    </div>
  </div>`,
});
