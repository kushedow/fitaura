/* Настройки: голос тренера и история в браузере.

   Сервера здесь нет: приложение считается и говорит само, кадры никуда не уходят, а
   распознавание идёт в браузере. Осталось то, что человек действительно выбирает:
   каким голосом говорит модель tiny-voca-ru (мужской или женский) и хранить ли записи
   повторов в браузере.

   Экран длиннее окна, а жеста скролла у указателя рукой нет: листаем кнопками
   «↑ выше» / «↓ ниже». */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSettingsStore, VOICES } from '../stores/settings.js';
import { useUiStore } from '../stores/ui.js';
import * as localDb from '../db.js';
import { testSpeech, voiceReport } from '../sound.js';
import HandPointer from '../components/common/HandPointer.js';

const SCROLL_STEP = 0.8;  // на сколько прокручивать окно кнопкой

export default defineComponent({
  name: 'SettingsView',
  components: { HandPointer },
  setup() {
    const router = useRouter();
    const settings = useSettingsStore();
    const ui = useUiStore();

    const stats = ref({ shots: 0, reps: 0 });
    /* Звук проверяется не на глаз: тестовая фраза выбранным голосом показывает, доходит
       ли речь до колонок, а строка состояния говорит, загрузилась ли модель. */
    const voice = ref(voiceReport());
    const voiceTried = ref(false);

    function refreshVoice() {
      voice.value = voiceReport();
    }

    async function refreshStats() {
      try {
        stats.value = await localDb.stats();
      } catch {
        stats.value = { shots: 0, reps: 0 };
      }
    }

    /** Выбрать голос: меняется сразу, без кнопки «Сохранить». */
    function chooseVoice(id) {
      settings.setVoice(id);
      refreshVoice();
      testSpeech();               // сразу слышно, как звучит новый голос
      setTimeout(refreshVoice, 2500);
    }

    /** Очистить локальную историю: кадры и повторы. */
    async function clearHistory() {
      try {
        await localDb.clearAll();
        await refreshStats();
      } catch { /* база могла не открыться — сказать нечего */ }
    }

    const back = () => router.push({ name: 'workouts' });

    /* Листание кнопками: рукой окно не прокрутить. */
    const scrolled = ref(0);
    const canDown = ref(false);
    function scrollPage(direction) {
      window.scrollBy({ top: direction * window.innerHeight * SCROLL_STEP, behavior: 'smooth' });
    }
    function trackScroll() {
      scrolled.value = window.scrollY || 0;
      canDown.value = window.scrollY + window.innerHeight
        < document.documentElement.scrollHeight - 8;
    }

    onMounted(() => {
      refreshStats();
      refreshVoice();
      trackScroll();
      window.addEventListener('scroll', trackScroll, { passive: true });
    });
    onBeforeUnmount(() => {
      window.removeEventListener('scroll', trackScroll);
    });

    const voiceLine = computed(() => {
      const v = voice.value;
      if (v.stage === 'ready') {
        return `модель загружена · выбран ${v.voiceLabel} голос`;
      }
      if (v.stage === 'loading') {
        const percent = typeof v.progress === 'number' ? ` · ${Math.round(v.progress * 100)} %` : '';
        return `${(v.text || 'загрузка модели').toLowerCase()}${percent}`;
      }
      if (v.stage === 'error') return `модель не загрузилась: ${v.text || 'нет сети?'}`;
      return 'модель ещё не загружали';
    });

    const voiceResult = computed(() => {
      const v = voice.value;
      if (v.worked) return 'речь звучит';
      if (v.problem === 'no-gesture') return 'нажали рукой — браузер так звук не включает: нажмите мышью или клавишей';
      if (v.problem === 'model') return 'голос не загрузился — проверьте сеть и нажмите «Проверить голос»';
      if (!voiceTried.value) return 'ещё не проверяли';
      return 'проверяем…';
    });

    /* Подробности для разбора: путь озвучки и состояние модели. */
    const voiceDetails = computed(() => {
      const v = voice.value;
      const path = v.path === 'local' ? 'локальная модель (браузер)' : 'модель не загружена';
      const parts = [`речь: ${path}`];
      if (v.voices && v.voices.length) parts.push(`голоса модели: ${v.voices.join(', ')}`);
      return parts.join(', ');
    });

    function checkVoiceAgain() {
      voiceTried.value = true;
      testSpeech();
      setTimeout(refreshVoice, 400);
      setTimeout(refreshVoice, 2500);
      setTimeout(refreshVoice, 6000);         // синтез первой фразы занимает секунды
    }

    return {
      stats, settings, ui, VOICES,
      clearHistory, back, chooseVoice,
      voice, voiceTried, voiceLine, voiceResult, voiceDetails,
      checkVoice: checkVoiceAgain,
      scrolled, canDown, scrollPage,
    };
  },
  template: `
  <div class="settings max-w-[900px] mx-auto px-6 py-8 grid gap-6">

    <button class="settings__back cursor-pointer justify-self-start rounded-2xl bg-slate-800/80 px-7 py-3
                   font-semibold tracking-tight text-slate-100 transition
                   hover:bg-emerald-500/20 ring-1 ring-slate-700 hover:ring-emerald-400/60"
            data-pointer-click
            @click="back">← Назад</button>

    <h1 class="settings__title tracking-tight">Настройки</h1>

    <!-- голос тренера: модель tiny-voca-ru считает в браузере, голосов у неё два -->
    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">Голос</h2>
      <p class="settings__hint text-slate-400">
        Подсказки читает модель tiny-voca-ru прямо в браузере: {{ voiceLine }}.
      </p>

      <div class="settings__voices-list flex flex-wrap items-center gap-3">
        <button v-for="option in VOICES" :key="option.id"
                class="settings__voice-choice cursor-pointer rounded-2xl px-7 py-3 font-semibold transition"
                :class="settings.voice === option.id
                  ? 'bg-emerald-500/85 text-slate-900'
                  : 'bg-slate-900/70 text-slate-200 ring-1 ring-slate-700 hover:ring-slate-500'"
                :aria-pressed="settings.voice === option.id ? 'true' : 'false'"
                :data-voice="option.id"
                data-pointer-click
                @click="chooseVoice(option.id)">{{ option.label }}</button>
      </div>

      <p class="settings__note t-caption text-slate-500">
        «Проверить голос» играет звон, потом фразу выбранным голосом: звон без голоса —
        модель ещё не готова, тишина вовсе — звук выключен у сайта или в системе.
        {{ voiceDetails }}
      </p>
      <div class="settings__actions flex flex-wrap items-center gap-3">
        <button class="settings__voice cursor-pointer rounded-2xl bg-emerald-500/85 px-7 py-3
                       font-semibold text-slate-900 transition hover:bg-emerald-400"
                data-pointer-click
                @click="checkVoice">Проверить голос</button>
      </div>
      <p class="settings__voice-result text-slate-300">Проверка: {{ voiceResult }}</p>
    </section>

    <!-- управление жестами руки: по умолчанию выключено, камера при этом работает -->
    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">Управление жестами</h2>
      <p class="settings__hint text-slate-400">
        Сейчас жесты {{ settings.gesturesLabel }}. Включённые жесты дают курсор в воздухе:
        наведение, нажатие удержанием, автолистание у краёв и пауза «скрещённые руки».
        Камера и распознавание упражнений работают в любом случае.
      </p>

      <label class="settings__gestures flex items-center gap-3 px-1 text-slate-300 select-none cursor-pointer">
        <input type="checkbox" class="settings__gestures-checkbox w-6 h-6 accent-emerald-500 cursor-pointer"
               :checked="settings.gestures" @change="settings.toggleGestures($event.target.checked)"
               data-pointer-click>
        <span>управлять курсором жестами руки</span>
      </label>
    </section>

    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">История в браузере</h2>
      <p class="settings__hint text-slate-400">
        Кадры журнала и записи повторов лежат в IndexedDB этой машины: {{ stats.shots }} кадров,
        {{ stats.reps }} повторов. Дальше этой машины они не уходят.
      </p>

      <label class="settings__replays flex items-center gap-3 px-1 text-slate-300 select-none cursor-pointer">
        <input type="checkbox" class="settings__replays-checkbox w-6 h-6 accent-emerald-500 cursor-pointer"
               :checked="ui.saveReplays" @change="ui.toggleSaveReplays($event.target.checked)"
               data-pointer-click>
        <span>сохранять записи повторов</span>
      </label>
      <button class="settings__clear cursor-pointer justify-self-start rounded-2xl bg-slate-900/70 px-7 py-3
                     font-semibold text-red-200 ring-1 ring-red-400/40 transition hover:ring-red-400"
              data-pointer-click
              @click="clearHistory">Очистить историю</button>
    </section>

    <!-- листать экран рукой: жест скролла указателю недоступен -->
    <div class="settings__scroll flex items-center justify-center gap-4">
      <button v-if="scrolled > 8"
              class="settings__scroll-button cursor-pointer rounded-2xl bg-slate-800/80 px-8 py-3
                     font-semibold text-slate-100 ring-1 ring-slate-700 transition hover:ring-emerald-400/60"
              data-pointer-click
              @click="scrollPage(-1)">↑ выше</button>
      <button v-if="canDown"
              class="settings__scroll-button cursor-pointer rounded-2xl bg-slate-800/80 px-8 py-3
                     font-semibold text-slate-100 ring-1 ring-slate-700 transition hover:ring-emerald-400/60"
              data-pointer-click
              @click="scrollPage(1)">↓ ниже</button>
    </div>

    <hand-pointer v-if="settings.gestures" />
  </div>`,
});
