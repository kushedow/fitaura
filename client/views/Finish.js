/* Экран завершения тренировки: что вышло и по каким группам били.

   Данные берутся из **снимка** в истории (`history.js`) по uuid тренировки, а не из
   живого стора: стор хранит один текущий прогон, а ссылка на итоги должна работать
   вечно — из закладки, из истории браузера, после десятка следующих тренировок.
   Поэтому `/finish/<uuid>` открывается всегда, а снимок помнит строки упражнений,
   время, точность и нагрузку по мышцам.

   Слева — схема мышц крупно, нагруженные зоны пульсируют (`animated` у
   `MuscularAnatomy`). Справа — даты начала и конца, итоги числами и построчно по
   упражнениям («Берпи × 100»). Под кнопкой «К тренировкам» — карточки других
   прошедших тренировок: с того же экрана можно открыть любую из них.

   Фон и подложка карточки — как на знакомстве (`/init`): тёмный градиент страницы и
   карточка-шейп со скошенным углом. */
import { computed, defineComponent, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useCameraStore } from '../stores/camera.js';
import { useExerciseStore } from '../stores/exercise.js';
import { useTrainingStore } from '../stores/training.js';
import { firstExerciseIndex, getTraining } from '../trainings/index.js';
import {
  buildRecord, elapsedMsOf, findRecord, formatDate, formatDayMonth, formatDuration, formatTime,
  listRecords, saveRecord,
} from '../history.js';
import MuscularAnatomy from '../components/common/MuscularAnatomy.js';
import CardShape from '../components/common/CardShape.js';

export default defineComponent({
  name: 'FinishView',
  components: { MuscularAnatomy, CardShape },
  props: { uuid: { type: String, required: true } },
  setup(props) {
    const router = useRouter();
    const exercise = useExerciseStore();
    const training = useTrainingStore();
    const camera = useCameraStore();

    /* Итоги из истории — по uuid из адреса. Считаем через `computed`: по карточкам
       прошлых тренировок ходят внутри того же экрана, компонент живёт, меняется только
       параметр маршрута, и без зависимости от `props.uuid` экран показывал бы прежние
       итоги. Если записи нет, но прямо сейчас закрыт подходящий прогон (старая сессия,
       снимок тогда не сохраняли) — собираем и запоминаем на лету. */
    const record = computed(() => {
      const found = findRecord(props.uuid);
      if (found) return found;
      const run = training.run;
      if (run && run.finishedAt
          && (run.uuid === props.uuid || run.id === props.uuid)) {
        const fresh = buildRecord({
          training: training.trainingById(run.id),
          run,
          store: training,
          resolve: exercise.byUuid,
        });
        return fresh ? saveRecord(fresh) : null;
      }
      return null;
    });

    /* Записи нет и собрать не из чего — ведём к тренировке: страницы программы больше
       нет, поэтому открываем её первый пункт. */
    function fallback() {
      const data = getTraining(props.uuid);
      const index = data ? firstExerciseIndex(data) : -1;
      router.replace(index >= 0
        ? { name: 'exercise', query: { training: data.id, item: String(index) } }
        : { name: 'workouts' });
    }
    watch(record, (value) => { if (!value) fallback(); }, { immediate: true });

    const rows = computed(() => (record.value ? record.value.rows || [] : []));

    /* Когда тренировка шла: «8 декабря 23:28 – 00:12». День берём у начала, время —
       у начала и конца: три отдельные строки с датой в каждой читались как три факта,
       хотя факт один. Год не пишем — он лишний рядом с сегодняшними итогами. */
    const dates = computed(() => (record.value ? {
      line: `${formatDayMonth(record.value.startedAt)} ${formatTime(record.value.startedAt)}`
        + ` – ${formatTime(record.value.finishedAt)}`,
      elapsed: formatDuration(elapsedMsOf(record.value)),
    } : null));

    /* Другие прошедшие тренировки: свежие сверху, без той, что открыта. Ссылка на
       каждую — по её uuid, то есть вечная. */
    const others = computed(() => (record.value
      ? listRecords()
        .filter((item) => item.uuid !== record.value.uuid && item.id !== record.value.id)
        .slice(0, 6)
        .map((item) => ({
          uuid: item.uuid,
          id: item.id,
          title: item.title,
          started: formatDate(item.startedAt),
          time: formatDuration(elapsedMsOf(item)),
          accuracy: typeof item.accuracy === 'number' ? `${item.accuracy}%` : '—',
          reps: (item.rows || []).reduce((sum, row) => sum + (row.hold ? 0 : row.done || 0), 0),
        }))
      : []));

    /* Показатели строки без прочерков: у статики нет ни темпа, ни времени повтора, и
       три подряд «—» выглядят как поломка. Если данных нет вовсе — одна тихая строка. */
    function rowStats(row) {
      return [row.quality, row.tempo, row.repTime].filter((value) => value && value !== '—');
    }

    function openOther(item) {
      router.push({ name: 'finish', params: { uuid: item.uuid || item.id } });
    }

    /* Тренировка пройдена — камера выключается. Основной путь гасит её ещё в
       `views/Exercise.js` (последний пункт → итоги), но ссылку на итоги можно открыть и
       напрямую, из закладки или с другого экрана: там камеру тоже надо отпустить, иначе
       индикатор устройства горит на экране, где считать уже нечего. */
    const stopCamera = () => {
      exercise.stopCamera();
      camera.stop();
    };
    onMounted(stopCamera);
    stopCamera();

    const toTrainings = () => router.push({ name: 'workouts' });

    return {
      record, rows, dates, others, openOther, rowStats, toTrainings,
      load: computed(() => ({ intensity: (record.value && record.value.load) || {} })),
    };
  },
  template: `
  <div class="finish page-backdrop min-h-screen w-full px-4 py-8 grid gap-6 content-start">

    <!-- карточка результатов на подложке знакомства: схема слева (30 %), справа (70 %) —
         шапка (бейдж, название, даты) и итоги. Шапка живёт в правой колонке: над
         карточкой она висела отдельно от чисел, и глаз читал два разных блока вместо
         одного итога. Правая колонка выровнена по левому краю. -->
    <div class="finish__body mx-auto w-full max-w-[900px] grid gap-8
                md:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] items-start p-9">
      <card-shape class="finish__shape" :bevel="56" :radius="20" />

      <!-- схема: нагруженные зоны пульсируют по очереди -->
      <div class="finish__figure grid justify-items-start gap-2">
        <muscular-anatomy :intensity="load.intensity" :height="495" animated class="max-w-full" />
      </div>

      <div class="finish__details grid justify-items-start gap-5 text-left">

        <header class="finish__hero grid justify-items-start gap-2 text-left">
          <p class="finish__eyebrow rounded-full bg-emerald-500 px-4 py-1.5 tracking-wide text-white">
            тренировка пройдена
          </p>
          <h1 class="finish__title font-normal tracking-tight">{{ record ? record.title : '' }}</h1>
          <!-- когда шла тренировка: «8 декабря 23:28 – 00:12» одной строкой -->
          <p v-if="dates" class="finish__date t-caption text-slate-400 tabular-nums">{{ dates.line }}</p>
        </header>

        <!-- сводка одной строкой: время словами и средняя точность -->
        <p class="finish__summary flex flex-wrap items-baseline gap-x-6 gap-y-1">
          <span class="finish__stat-value tabular-nums">{{ dates.elapsed }}</span>
          <span class="finish__stat-accuracy tabular-nums">
            {{ record && record.accuracy !== null ? record.accuracy + '% точность' : '—' }}
          </span>
        </p>

        <ul class="finish__list grid gap-2">
          <!-- строка упражнения: «Берпи × 100» подзаголовком, под ним три показателя -->
          <li v-for="row in rows" :key="row.key" class="finish__row grid gap-1.5 py-2">
            <h3 class="finish__row-name t-subhead truncate font-normal">
              {{ row.name }}<span class="finish__row-x"> × {{ row.done }}</span>
            </h3>
            <ul class="finish__row-stats grid grid-cols-1 gap-0.5">
              <li v-for="stat in rowStats(row)" :key="stat" class="finish__row-stat tabular-nums">
                {{ stat }}
              </li>
              <li v-if="!rowStats(row).length" class="finish__row-stat text-slate-500">
                техника не записана
              </li>
            </ul>
          </li>
        </ul>

      </div>

      <!-- кнопка внутри карточки, последней строкой на всю её ширину -->
      <div class="finish__actions col-span-full">
        <button class="finish__to-list w-full cursor-pointer px-9 py-4 rounded-2xl bg-emerald-500
 hover:bg-emerald-400 text-emerald-950 tracking-tight transition"
                @click="toTrainings">К тренировкам</button>
      </div>
    </div>

    <!-- другие прошедшие тренировки: ссылка на каждую тоже вечная, по uuid -->
    <section v-if="others.length" class="finish__more mx-auto w-full max-w-[900px] grid gap-3">
      <h2 class="finish__more-title t-caption tracking-wide text-slate-400">прошлые тренировки</h2>
      <ul class="finish__more-list grid gap-3 md:grid-cols-2">
        <li v-for="item in others" :key="item.uuid || item.id">
          <button type="button" data-pointer-click
                  class="finish__more-card grid w-full cursor-pointer gap-1 rounded-2xl
 bg-slate-900/60 px-5 py-4 text-left ring-1 ring-slate-700/60
 hover:bg-slate-800/70 hover:ring-emerald-400/40 transition"
                  @click="openOther(item)">
            <span class="finish__more-name text-slate-100">{{ item.title }}</span>
            <span class="finish__more-meta t-caption text-slate-400 tabular-nums">
              {{ item.started }} · {{ item.time }} · {{ item.accuracy }}
            </span>
          </button>
        </li>
      </ul>
    </section>

  </div>`,
});
