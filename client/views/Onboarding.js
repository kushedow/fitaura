/* Онбординг: одна карточка вместо четырёх шагов.

   Слева — что это за приложение и что уже загружено: зрение (модель распознавания позы)
   и синтез речи (голосовая модель). Справа — кольцо с ладонью: человек показывает ладонь
   камере, кольцо заполняется две секунды, и приложение уходит в ленту тренировок.

   Почему одним экраном: четыре шага (загрузка → рука в центр → обводка фигуры → кнопка)
   требовали четырёх объяснений и четырёх «а что дальше». Здесь всё сразу: видно, что
   грузится, и единственное действие — показать ладонь. Камера при этом уже работает: её
   поднимает `HandPointer`, он же ищет руку в кадре.

   Ладонь определяется по указателю: `pointer.seen` — кисть видна и годится для управления.
   Держать нужно 2 с; если рука ушла, кольцо гаснет быстрее, чем набиралось (0.6 с), чтобы
   случайное мелькание не засчитывалось, но и не приходилось начинать с нуля. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { usePointerStore } from '../stores/pointer.js';
import { useCameraStore } from '../stores/camera.js';
import { useSettingsStore } from '../stores/settings.js';
import {
  gestureSeen, saySequence, soundUnlocked, speechWorked,
  warmVoice, voiceLabel,
} from '../sound.js';
import { voiceState } from '../voice/index.js';
import CameraView from '../components/common/CameraView.js';
import HandPointer from '../components/common/HandPointer.js';
import PalmRing from '../components/init/PalmRing.js';
import CardShape from '../components/common/CardShape.js';
import { problems } from '../diagnostics.js';

const HOLD_MS = 2000;        // сколько держать ладонь до перехода
const FADE_MS = 600;         // как быстро гаснет кольцо, если рука ушла

export default defineComponent({
  name: 'OnboardingView',
  components: { CameraView, HandPointer, PalmRing, CardShape },
  setup() {
    const router = useRouter();
    const pointer = usePointerStore();
    const camera_ = useCameraStore();
    const settings = useSettingsStore();
    const progress = ref(0);
    const finished = ref(false);
    let raf = 0;
    let previous = 0;

    /* Три пункта загрузки и у каждого — проценты. Числа берутся из живых сторов:
       камера даёт 0 или 100 (у getUserMedia нет промежуточных состояний, показываем
       «запрос доступа» без выдуманных дробей), модель позы и голос — реальный прогресс. */
    const camera = computed(() => {
      if (camera_.error) return { state: 'error', percent: null };
      if (camera_.active) return { state: 'ready', percent: 100 };
      const asking = pointer.loading.stage === 'camera' || Boolean(camera_.pending);
      return { state: asking ? 'busy' : 'idle', percent: null };
    });

    const vision = computed(() => {
      if (pointer.blocked) return { state: 'error', percent: null };
      if (pointer.active) return { state: 'ready', percent: 100 };
      if (pointer.loading.stage === 'camera') return { state: 'idle', percent: null };
      if (pointer.loading.stage) {
        return { state: 'busy', percent: Math.round((pointer.loading.progress || 0) * 100) };
      }
      return { state: 'idle', percent: null };
    });

    const speech = computed(() => {
      const state = voiceState.value.stage;
      if (state === 'ready') return { state: 'ready', percent: 100 };
      if (state === 'error') return { state: 'error', percent: null };
      if (state === 'loading') {
        const value = voiceState.value.progress;
        return { state: 'busy', percent: typeof value === 'number' ? Math.round(value * 100) : null };
      }
      return { state: 'busy', percent: null };
    });

    /* Звук — не загрузка, а разрешение: браузер открывает его только по настоящему
       жесту. Поэтому у пункта не проценты, а «нужен жест», пока звук закрыт. */
    const sound = computed(() => {
      if (speechWorked.value || soundUnlocked.value || gestureSeen.value) {
        return { state: 'ready', percent: 100 };
      }
      return { state: 'idle', percent: null, idle: 'нужен жест' };
    });

    /* Строки чеклиста в порядке загрузки: камера, зрение, речь, звук.
       Справа — проценты: «100 %» у готового, число у загружающегося, «загрузка» до
       первого ответа модели, «нет доступа» у ошибки и «нужен жест» у звука. */
    function line(item) {
      if (item.state === 'error') return 'нет доступа';
      if (item.state === 'ready') return (item.percent === null ? 100 : item.percent) + ' %';
      if (item.state === 'busy') {
        return item.percent === null ? 'загрузка' : item.percent + ' %';
      }
      return item.idle || '—';
    }

    const checklist = computed(() => [
      { id: 'camera', name: 'Включение камеры', ...camera.value },
      { id: 'vision', name: 'Компьютерное зрение', ...vision.value },
      { id: 'speech', name: 'Синтез речи', ...speech.value },
      { id: 'sound', name: 'Включение звука', ...sound.value },
    ].map((item) => ({ ...item, text: line(item) })));

    /** Уйти в ленту тренировок: так делают и удержанная ладонь, и кнопка «Продолжить». */
    function toWorkouts() {
      if (finished.value) return;
      finished.value = true;
      saySequence(['Продолжаем.']);
      router.push({ name: 'workouts' });
    }

    /* Кольцо: пока ладонь видна — набираем, ушла — гасим. Работает только когда
       управление жестами включено: по умолчанию оно выключено, и тогда в ленту ведёт
       обычная кнопка — иначе человек без жестов не смог бы пройти дальше. */
    function tick(now) {
      const dt = previous ? Math.min(120, now - previous) : 16;
      previous = now;
      if (!finished.value) {
        if (settings.gestures && pointer.seen) {
          progress.value = Math.min(1, progress.value + dt / HOLD_MS);
          if (progress.value >= 1) toWorkouts();
        } else {
          progress.value = Math.max(0, progress.value - dt / FADE_MS);
        }
      }
      raf = requestAnimationFrame(tick);
    }

    onMounted(() => {
      warmVoice();                 // чеклист должен показать, что речь уже грузится
      raf = requestAnimationFrame(tick);
    });
    onBeforeUnmount(() => cancelAnimationFrame(raf));

    /* Подсказка меняется по делу: пока модель грузится — «загружаем зрение», иначе —
       «покажите ладонь». Без этого человек машет рукой перед камерой, пока она ещё
       не умеет её видеть. */
    const hint = computed(() => {
      if (pointer.blocked) return pointer.blocked;
      if (!settings.gestures) return 'Нажмите «Продолжить» — жесты выключены в настройках';
      if (vision.value.state !== 'ready') return 'Готовим камеру';
      if (progress.value > 0.02) return 'Держите ладонь';
      return 'Покажите ладонь, чтобы продолжить';
    });

    /* Пойманные сбои — под карточкой мелким серым списком: камера не поднялась, модель
       не скачалась, голос не загрузился, хранилище не открылось. Это диагностика для
       человека и для нас: по ней видно, почему «не работает», без консоли. */
    const errors = computed(() => problems.value);

    return {
      progress, hint, checklist, camera, vision, speech, sound, errors,
      voiceLabel, pointer, settings, toWorkouts,
    };
  },
  template: `
  <div class="onboarding page-backdrop">
    <!-- камера нужна для распознавания ладони, но кадр не показываем: смотрим на кольцо -->
    <camera-view class="onboarding__camera" />
    <hand-pointer :show-cursor="false" :control="settings.gestures" />

    <div class="onboarding__card">
      <card-shape class="onboarding__shape" :bevel="56" :radius="20" />

      <!-- левая колонка: название, описание, чеклист загрузки -->
      <div class="onboarding__about">
        <h1 class="onboarding__title">Fitaura</h1>
        <p class="onboarding__subtitle">
          Fitaura — персональный тренер с распознаванием упражнений
        </p>

        <p v-if="pointer.blocked" class="onboarding__note t-small">{{ pointer.blocked }}</p>

        <ul class="onboarding__list">
          <li v-for="item in checklist" :key="item.id" class="onboarding__item"
              :data-state="item.state" :data-step="item.id">
            <span class="onboarding__dot"></span>
            <span class="onboarding__item-name">{{ item.name }}</span>
            <span class="onboarding__item-state t-small">{{ item.text }}</span>
          </li>
        </ul>
      </div>

      <!-- правая колонка: ладонь и заполняющееся кольцо -->
      <div class="onboarding__palm">
        <palm-ring :progress="progress" :seen="settings.gestures && pointer.seen" />
        <p class="onboarding__hint t-small">{{ hint }}</p>

        <!-- жесты выключены (по умолчанию): дальше ведёт обычная кнопка.
             Кнопки «включить звук» здесь больше нет: звук открывает любое настоящее
             действие — «Продолжить», клик или клавиша. -->
        <button v-if="!settings.gestures" class="onboarding__start t-small" type="button"
                data-pointer-click @click="toWorkouts">Продолжить</button>
      </div>
    </div>

    <!-- пойманные ошибки: мелким серым под карточкой, только если что-то поймали -->
    <ul v-if="errors.length" class="onboarding__errors" aria-live="polite">
      <li v-for="item in errors" :key="item.id" class="onboarding__error">
        <span class="onboarding__error-scope">{{ item.scope }}:</span> {{ item.message }}
      </li>
    </ul>
  </div>`,
});
