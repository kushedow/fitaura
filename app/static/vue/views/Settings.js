/* Настройки: адрес сервера и токен доступа, звук, история в браузере.

   По умолчанию оба поля пустые — и это рабочий режим: приложение считается само,
   журнал кадров и повторы лежат в браузере (`db.js`), в сеть ничего не уходит.
   Адрес сервера нужен, если хочется складывать те же данные не только локально.

   Крупно, как всё в приложении: подпись, поле, подсказка — и проверка связи,
   чтобы не гадать, тот ли адрес вписан. Плюс проверка звука: браузер сам говорит,
   сколько голосов видит, и по кнопке произносит тестовую фразу — так «звука нет»
   перестаёт быть загадкой.

   Экран длиннее окна, а жеста скролла у указателя рукой нет: листаем кнопками
   «↑ выше» / «↓ ниже», как на странице категории. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useSettingsStore, normalizeUrl } from '../stores/settings.js';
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

    const serverUrl = ref(settings.serverUrl);
    const token = ref(settings.token);
    const stats = ref({ shots: 0, reps: 0 });
    const probe = ref('');            // '' | 'идёт' | 'ok: …' | 'ошибка: …'
    /* Звук проверяется не на глаз: браузер сообщает, сколько голосов видит (первую
       секунду-две список пуст — он приходит событием `voiceschanged`), а тестовая фраза
       показывает, доходит ли речь до колонок. Это и есть ответ на «звука нет». */
    const voice = ref(voiceReport());
    const voiceTried = ref(false);

    function refreshVoice() {
      voice.value = voiceReport();
    }

    function checkVoice() {
      voiceTried.value = true;
      testSpeech();
      setTimeout(refreshVoice, 300);
      setTimeout(refreshVoice, 1600);
      setTimeout(refreshVoice, 3200);       // с повторами речь доходит и с третьей попытки
    }

    const hasServer = computed(() => Boolean(normalizeUrl(serverUrl.value)));

    async function refreshStats() {
      try {
        stats.value = await localDb.stats();
      } catch {
        stats.value = { shots: 0, reps: 0 };
      }
    }

    function save() {
      settings.save({ serverUrl: serverUrl.value, token: token.value });
      serverUrl.value = settings.serverUrl;   // нормализовали: без хвостовых слэшей
      probe.value = '';
    }

    /** Проверить, что по адресу действительно наш сервер. */
    async function checkServer() {
      const base = normalizeUrl(serverUrl.value);
      if (!base) {
        probe.value = 'адрес пустой — работаем локально';
        return;
      }
      probe.value = 'идёт';
      try {
        const res = await fetch(`${base}/api/health`, {
          headers: token.value ? { Authorization: `Bearer ${token.value.trim()}` } : {},
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        probe.value = `ok: распознавание ${data.recognition || '—'}, упражнений ${(data.exercises || []).length}`;
      } catch (err) {
        probe.value = `ошибка: ${err.message}`;
      }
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

    /* Список голосов приходит событием `voiceschanged`: на свежей странице он пуст
       первую секунду-две, и без подписки страница так и осталась бы с «голосов 0». */
    function watchVoices(on) {
      const synth = window.speechSynthesis;
      if (!synth) return;
      if (on && typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', refreshVoice);
      } else if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', refreshVoice);
      }
    }

    onMounted(() => {
      refreshStats();
      refreshVoice();
      watchVoices(true);
      setTimeout(refreshVoice, 1200);        // голоса подгружаются не сразу
      trackScroll();
      window.addEventListener('scroll', trackScroll, { passive: true });
    });
    onBeforeUnmount(() => {
      watchVoices(false);
      window.removeEventListener('scroll', trackScroll);
    });

    const voiceLine = computed(() => {
      const v = voice.value;
      if (!v.total) return 'браузер пока не показал ни одного голоса';
      if (!v.russian) return `голосов ${v.total}, русского среди них нет`;
      const where = v.local ? 'локальный' : 'сетевой — без интернета может молчать';
      return `голосов ${v.total}, русский — ${v.name} (${v.lang}), ${where}`;
    });

    const voiceResult = computed(() => {
      const v = voice.value;
      if (v.worked) return 'речь звучит';
      if (!voiceTried.value) return 'ещё не проверяли';
      if (v.problem === 'no-gesture') return 'нажали рукой — браузер так звук не включает: нажмите мышью или клавишей';
      if (v.problem === 'no-voice') return 'нет русского голоса — добавьте его в системе';
      if (v.problem === 'silent') return 'браузер молчит — попробуйте ещё раз';
      return 'проверяем…';
    });

    /* Подробности для разбора: пауза и занятость синтезатора — самые частые причины
       тишины, а по ним видно, залип ли движок. */
    const voiceDetails = computed(() => {
      const v = voice.value;
      // какой путь выбран: серверный синтез (системный голос) или браузерный
      const path = v.path === 'server' ? 'голос сервера (системный)'
        : (v.path === 'browser' ? 'браузерный синтезатор' : 'путь ещё не выбран');
      const parts = [`речь: ${path}`];
      if (v.path !== 'server') {
        parts.push(`синтезатор: ${v.paused ? 'на паузе' : 'готов'}`);
        if (v.speaking) parts.push('говорит');
        if (v.pending) parts.push('очередь занята');
      }
      return parts.join(', ');
    });

    function openVoices() {
      // подсказка, где искать: macOS → Универсальный доступ → Устная речь → Управление голосами
      window.open('x-apple.systempreferences:com.apple.preference.universalaccess?Speech',
        '_blank');
    }

    return {
      serverUrl, token, stats, probe, hasServer, settings, ui,
      save, checkServer, clearHistory, back,
      voice, voiceTried, voiceLine, voiceResult, voiceDetails, checkVoice, openVoices,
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

    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">Сервер</h2>
      <p class="settings__hint text-slate-400">
        Пусто — приложение работает само: кадры и повторы лежат в браузере, в сеть ничего не уходит.
      </p>

      <label class="settings__field grid gap-1" for="settings-url">
        <span class="settings__label text-slate-300">Адрес сервера</span>
        <input id="settings-url" v-model="serverUrl" type="url" inputmode="url"
               class="settings__input rounded-2xl bg-slate-950/70 px-5 py-3 text-slate-100
                      ring-1 ring-slate-700 focus:ring-emerald-400/70 outline-none"
               placeholder="https://fitaura.local:8765" data-pointer-click>
      </label>

      <label class="settings__field grid gap-1" for="settings-token">
        <span class="settings__label text-slate-300">Токен доступа</span>
        <input id="settings-token" v-model="token" type="text" autocomplete="off"
               class="settings__input rounded-2xl bg-slate-950/70 px-5 py-3 text-slate-100
                      ring-1 ring-slate-700 focus:ring-emerald-400/70 outline-none"
               placeholder="если сервер его спрашивает" data-pointer-click>
      </label>

      <div class="settings__actions flex flex-wrap items-center gap-3">
        <button class="settings__save cursor-pointer rounded-2xl bg-emerald-500/85 px-7 py-3 font-semibold
                       text-slate-900 transition hover:bg-emerald-400"
                data-pointer-click
                @click="save">{{ settings.saved ? 'сохранено' : 'Сохранить' }}</button>
        <button class="settings__check cursor-pointer rounded-2xl bg-slate-900/70 px-7 py-3 font-semibold
                       text-slate-200 ring-1 ring-slate-700 transition hover:ring-slate-500"
                data-pointer-click
                @click="checkServer">Проверить связь</button>
      </div>

      <!-- Раньше эта галочка жила в правой колонке экрана упражнения. Здесь ей место:
           это настройка приложения, а не текущей тренировки. Без сервера она ничего
           не делает — повторы и так лежат в браузере. -->
      <label class="settings__replays flex items-center gap-3 px-1 text-slate-300 select-none cursor-pointer">
        <input type="checkbox" class="settings__replays-checkbox w-6 h-6 accent-emerald-500 cursor-pointer"
               :checked="ui.saveReplays" @change="ui.toggleSaveReplays($event.target.checked)"
               data-pointer-click>
        <span>сохранять повторы на сервере</span>
      </label>

      <p v-if="probe" class="settings__probe text-slate-300">Связь: {{ probe }}</p>
      <p v-else class="settings__mode text-slate-400">
        Режим: {{ hasServer ? 'сервер ' + settings.summary : 'локально, без сервера' }}
      </p>
    </section>

    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">Звук и голос</h2>
      <p class="settings__hint text-slate-400">
        Подсказки читает голос системы. Браузер сообщает: {{ voiceLine }}.
      </p>
      <p class="settings__note t-caption text-slate-500">
        «Проверить звук» играет сначала звон, потом фразу: звон без голоса — дело в
        синтезаторе, тишина вовсе — звук выключен у сайта или в системе. {{ voiceDetails }}
      </p>
      <div class="settings__actions flex flex-wrap items-center gap-3">
        <button class="settings__voice cursor-pointer rounded-2xl bg-emerald-500/85 px-7 py-3
                       font-semibold text-slate-900 transition hover:bg-emerald-400"
                data-pointer-click
                @click="checkVoice">Проверить звук</button>
        <button class="settings__voices cursor-pointer rounded-2xl bg-slate-900/70 px-7 py-3
                       font-semibold text-slate-200 ring-1 ring-slate-700 transition hover:ring-slate-500"
                data-pointer-click
                @click="openVoices">Открыть голоса системы</button>
      </div>
      <p class="settings__voice-result text-slate-300">Проверка: {{ voiceResult }}</p>
    </section>

    <section class="settings__block grid gap-3 rounded-3xl bg-slate-800/70 px-7 py-6 ring-1 ring-slate-700/60">
      <h2 class="settings__block-title tracking-tight text-slate-100">История в браузере</h2>
      <p class="settings__hint text-slate-400">
        Кадры журнала и записи повторов лежат в IndexedDB этой машины: {{ stats.shots }} кадров,
        {{ stats.reps }} повторов.
      </p>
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

    <hand-pointer />
  </div>`,
});
