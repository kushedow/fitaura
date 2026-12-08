/* Настройки: голос тренера, жесты руки и история в браузере.

   Сервера здесь нет: приложение считается и говорит само, кадры никуда не уходят, а
   распознавание идёт в браузере. Осталось то, что человек действительно выбирает.

   Оформление — как у знакомства (`/init`): тот же фон страницы (`.page-backdrop`),
   карточка-шейп со скосом и тем же цветом, слева название, описание и строки настроек
   (точка состояния, имя, значение), справа — действия пилюлями. Строка настройки — это
   и есть контроль: значение в ней нажимается, поэтому «выключено» и «включено» видно
   цветом точки, а не отдельным чекбоксом.

   Экран может быть длиннее окна, а жеста скролла у указателя рукой нет: листаем
   кнопками «↑ выше» / «↓ ниже» в правой колонке. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSettingsStore, VOICES } from '../stores/settings.js';
import { useUiStore } from '../stores/ui.js';
import * as localDb from '../db.js';
import { testSpeech, voiceReport } from '../sound.js';
import HandPointer from '../components/common/HandPointer.js';
import CardShape from '../components/common/CardShape.js';

const SCROLL_STEP = 0.8;  // на сколько прокручивать окно кнопкой

export default defineComponent({
  name: 'SettingsView',
  components: { HandPointer, CardShape },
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

    /* Кнопки «↑ выше» / «↓ ниже» нужны только тому, кто листает рукой, и только пока
       экран длиннее окна. Пересчитываем не только на скролл, но и на изменение размеров:
       иначе кнопка «↓ ниже» висела на коротком экране, где листать нечего. */
    let observer = null;
    onMounted(() => {
      refreshStats();
      refreshVoice();
      trackScroll();
      window.addEventListener('scroll', trackScroll, { passive: true });
      if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(trackScroll);
        observer.observe(document.body);
      }
      setTimeout(trackScroll, 300);       // шрифты и карточка успевают изменить высоту
    });
    onBeforeUnmount(() => {
      window.removeEventListener('scroll', trackScroll);
      if (observer) observer.disconnect();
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

    /* Строки настроек: точка горит, когда настройка включена. Так состояние видно
       боковым зрением, без чтения подписей. */
    const rows = computed(() => ([
      { id: 'voice', name: 'Голос тренера', state: settings.voice ? 'on' : 'off' },
      { id: 'gestures', name: 'Управление жестами', state: settings.gestures ? 'on' : 'off' },
      { id: 'replays', name: 'Записи повторов', state: ui.saveReplays ? 'on' : 'off' },
      { id: 'overlay', name: 'Затемнение видео', state: settings.overlay > 0 ? 'on' : 'off' },
      { id: 'history', name: 'История в браузере', state: stats.value.shots || stats.value.reps ? 'on' : 'off' },
    ]));

    return {
      stats, settings, ui, VOICES, rows,
      clearHistory, back, chooseVoice,
      voice, voiceTried, voiceLine, voiceResult, voiceDetails,
      checkVoice: checkVoiceAgain,
      scrolled, canDown, scrollPage,
    };
  },
  template: `
  <div class="settings page-backdrop min-h-screen w-full">

    <!-- карточка как на знакомстве: слева настройки, справа действия -->
    <div class="settings__card">
      <card-shape class="settings__shape" :bevel="56" :radius="20" />

      <!-- назад — в левом верхнем углу карточки, как «выход» в её же рамке -->
      <button class="settings__start settings__back t-small" data-pointer-click
              @click="back">← Назад</button>

      <div class="settings__about">
        <h1 class="settings__title">Настройки</h1>
        <p class="settings__subtitle">
          Тренер считает и говорит в браузере: кадры и повторы остаются на этой машине
        </p>

        <ul class="settings__list">
          <!-- голос: два варианта модели tiny-voca-ru, выбранный подсвечен -->
          <li class="settings__item" data-state="on" data-setting="voice">
            <span class="settings__dot"></span>
            <span class="settings__item-name">Голос тренера</span>
            <span class="settings__voices">
              <button v-for="option in VOICES" :key="option.id"
                      class="settings__pill settings__voice-choice"
                      :class="{ 'settings__pill--on': settings.voice === option.id }"
                      :aria-pressed="settings.voice === option.id ? 'true' : 'false'"
                      :data-voice="option.id" data-pointer-click
                      @click="chooseVoice(option.id)">{{ option.label }}</button>
            </span>
          </li>

          <!-- жесты: по умолчанию выключены, камера при этом работает -->
          <li class="settings__item" :data-state="settings.gestures ? 'on' : 'off'" data-setting="gestures">
            <span class="settings__dot"></span>
            <span class="settings__item-name">Управление жестами</span>
            <button class="settings__pill settings__gestures"
                    :class="{ 'settings__pill--on': settings.gestures }"
                    data-pointer-click
                    @click="settings.toggleGestures()">{{ settings.gesturesLabel }}</button>
          </li>

          <!-- записи повторов в IndexedDB -->
          <li class="settings__item" :data-state="ui.saveReplays ? 'on' : 'off'" data-setting="replays">
            <span class="settings__dot"></span>
            <span class="settings__item-name">Записи повторов</span>
            <button class="settings__pill settings__replays"
                    :class="{ 'settings__pill--on': ui.saveReplays }"
                    data-pointer-click
                    @click="ui.toggleSaveReplays()">
              {{ ui.saveReplays ? 'сохраняются' : 'не сохраняются' }}
            </button>
          </li>

          <!-- затемнение кадра камеры: чёрный слой поверх видео, 0…100 % -->
          <li class="settings__item" :data-state="settings.overlay > 0 ? 'on' : 'off'" data-setting="overlay">
            <span class="settings__dot"></span>
            <span class="settings__item-name">Затемнение видео</span>
            <span class="settings__overlay">
              <input type="range" class="settings__range" min="0" max="100" step="5"
                     :value="settings.overlayPercent"
                     aria-label="Затемнение видео, проценты"
                     data-pointer-click
                     @input="settings.setOverlay($event.target.value / 100)">
              <span class="settings__item-state tabular-nums">{{ settings.overlayPercent }} %</span>
            </span>
          </li>

          <!-- история: сколько уже лежит на этой машине -->
          <li class="settings__item" data-state="on" data-setting="history">
            <span class="settings__dot"></span>
            <span class="settings__item-name">История в браузере</span>
            <span class="settings__item-state tabular-nums">
              {{ stats.shots }} кадров, {{ stats.reps }} повторов
            </span>
          </li>
        </ul>

        <p class="settings__note">
          Включённые жесты дают курсор в воздухе: наведение, нажатие удержанием, автолистание
          у краёв и пауза «скрещённые руки». Камера и распознавание упражнений работают в
          любом случае.
        </p>
      </div>

      <div class="settings__side">
        <button class="settings__action settings__voice t-small" data-pointer-click
                @click="checkVoice">Проверить голос</button>
        <p class="settings__hint">{{ voiceLine }}</p>
        <p class="settings__result">Проверка: {{ voiceResult }}</p>
        <button class="settings__action settings__clear t-small" data-pointer-click
                @click="clearHistory">Очистить историю</button>

        <!-- листать экран рукой: жест скролла указателю недоступен -->
        <button v-if="scrolled > 8" class="settings__action t-small" data-pointer-click
                @click="scrollPage(-1)">↑ выше</button>
        <button v-if="canDown" class="settings__action t-small" data-pointer-click
                @click="scrollPage(1)">↓ ниже</button>
      </div>
    </div>

    <hand-pointer v-if="settings.gestures" />
  </div>`,
});
