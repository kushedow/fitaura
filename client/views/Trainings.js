/* Экран «Тренировки»: одна лента вместо плиток категорий и отдельных страниц.

   Сверху — «В процессе»: тренировка, которую начали и не закончили. Дальше идут
   разделы по категориям (`Зарядка`, `Силовые`, `Моно`):
   заголовок, три карточки в ряд и кнопка «показать больше», которая раскрывает
   остальные тренировки раздела. Начатая тренировка стоит и наверху, и на своём месте
   в разделе — карточка не исчезает из ленты. Отдельной страницы категории больше нет —
   всё на одном экране, чтобы рукой не пробираться по трём уровням.

   Все карточки собирает `trainings/cards.js`, сама карточка —
   `components/workouts/TrainingCard.js`: она не знает ни про маршруты, ни про стор.

   Голос на входе подсказывает, что тут делать: человек приходит сюда после знакомства
   с камерой и без подсказки видит только заголовок и карточки. */
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useExerciseStore } from '../stores/exercise.js';
import { useSettingsStore } from '../stores/settings.js';
import GearIcon from '../components/common/GearIcon.js';
import { useTrainingStore } from '../stores/training.js';
import {
  TRAINING_TAGS, firstExerciseIndex, getTraining, trainingsByTag, validateTrainings,
} from '../trainings/index.js';
import { buildCard } from '../trainings/cards.js';
import { ensureFigures, figures } from '../figures.js';
import { saySequence, stopSpeaking } from '../sound.js';
import HandPointer from '../components/common/HandPointer.js';
import TrainingCard from '../components/workouts/TrainingCard.js';
import TabShape from '../components/common/TabShape.js';

const VISIBLE = 3;        // сколько карточек в ряду до «показать больше»

export default defineComponent({
  name: 'TrainingsView',
  components: { GearIcon, HandPointer, TrainingCard, TabShape },
  setup() {
    const router = useRouter();
    const exercise = useExerciseStore();
    const settings = useSettingsStore();
    const training = useTrainingStore();

    /** Что раскрыто: id категории → «показать больше» нажато. */
    const expanded = ref({});
    const toggleSection = (id) => {
      expanded.value = { ...expanded.value, [id]: !expanded.value[id] };
    };

    // опечатки в uuid из trainings/*.js видно сразу, а не «упражнение пропало»
    const problems = computed(() => validateTrainings(exercise.exercises));

    function cardOf(t) {
      return buildCard(t, {
        statsOf: (x) => training.statsOf(x),
        resolve: exercise.byUuid,
        figures: figures.value,
        run: training.run,
      });
    }

    /** Активная незаконченная тренировка — для блока «В процессе». */
    const current = computed(() => {
      const run = training.run;
      if (!run || run.finishedAt) return null;
      const data = getTraining(run.id);
      return data ? cardOf(data) : null;
    });

    /* Разделы ленты: категория и её тренировки, по три в ряд до «показать больше».
       Начатая тренировка остаётся на своём месте: сверху она появляется в «В процессе»,
       но из своего раздела не исчезает — иначе лента «худеет» на глазах и непонятно,
       куда делась карточка, которую только что начали. */
    const sections = computed(() => TRAINING_TAGS.map((tag) => {
      const all = trainingsByTag(training.trainings, tag.id).map(cardOf);
      const open = Boolean(expanded.value[tag.id]);
      return {
        id: tag.id,
        label: tag.label,
        icon: tag.icon,
        total: all.length,
        cards: open ? all : all.slice(0, VISIBLE),
        expanded: open,
      };
    }).filter((section) => section.total > 0));

    /* Выбор тренировки ведёт сразу на экран упражнения, к её первому пункту. */
    const open = (id) => {
      const data = getTraining(id);
      const index = data ? firstExerciseIndex(data) : -1;
      if (index < 0) {
        router.push({ name: 'workouts' });
        return;
      }
      router.push({ name: 'exercise', query: { training: id, item: String(index) } });
    };
    const openSettings = () => router.push({ name: 'settings' });

    /* Подсказка голосом: экран — это выбор, а не список. Фраза одна и короткая, поэтому
       `saySequence` (он же глушит предыдущую инструкцию знакомства, если та ещё звучала).

       Фраза — «Выберите упражнение»: в ленте выбирают не цель тренировки, а саму
       тренировку-упражнение, и подсказка должна называть то, что человек видит перед собой.

       Говорим не сразу, а через мгновение: при переходе с онбординга предыдущий экран
       на размонтировании зовёт `stopSpeaking()`, и без паузы он снимал бы уже нашу фразу.
       Таймер снимается при уходе с экрана. */
    let announce = 0;
    onMounted(() => {
      ensureFigures();
      announce = setTimeout(() => saySequence(['Выберите упражнение.']), 120);
    });
    onBeforeUnmount(() => {
      clearTimeout(announce);
      stopSpeaking();
    });

    return {
      current, sections, problems, open, openSettings, toggleSection, settings,
    };
  },
  template: `
  <div class="workouts page-backdrop w-full min-h-screen px-6 pt-4 pb-6 grid gap-4 content-start">

    <!-- шапка в три колонки: слева пустая распорка, по центру заголовок, справа
         шестерёнка — так название стоит ровно по центру экрана, а не «сколько осталось» -->
    <header class="workouts__head grid grid-cols-[1fr_auto_1fr] items-center gap-4">
      <span class="workouts__head-gap" aria-hidden="true"></span>

      <h1 class="workouts__title t-hero font-bold tracking-tight text-center">Тренировки</h1>

      <div class="workouts__actions flex items-center justify-end gap-3">
        <!-- Справа наверху только шестерёнка: слово «Настройки» живёт в подсказке и для
             скринридера. Кнопка прозрачная — ни фона, ни рамки, ни подчёркивания: на
             тёмном фоне читается сам знак, а плашка вокруг него спорила с заголовком.
             Иконка векторная (GearIcon), размер — вдвое больше текста (72 px). -->
        <button class="workouts__settings cursor-pointer border-0 bg-transparent p-0
                       text-slate-300 no-underline transition hover:text-emerald-300"
                data-pointer-click
                title="Настройки" aria-label="Настройки"
                @click="openSettings">
          <gear-icon class="workouts__gear w-[72px] h-[72px] block" />
        </button>
      </div>
    </header>

    <!-- активная незаконченная тренировка -->
    <!-- активная карточка с ярлыком «Продолжить»: ярлык свисает под карточкой,
         поэтому у раздела есть нижний отступ, иначе он наедет на следующий заголовок -->
    <section v-if="current" class="workouts__section workouts__section--current grid gap-3 pb-20">
      <h2 class="workouts__section-title mx-8 my-6 text-center uppercase tracking-widest text-emerald-400 font-bold">
        В процессе
      </h2>
      <div class="workouts__grid flex flex-wrap justify-center gap-5">
        <training-card :card="current"
                       class="workouts__card w-full md:w-[calc(50%-0.75rem)] lg:w-[calc(33.333%-1rem)]"
                       @open="open" />
      </div>
    </section>

    <!-- разделы по категориям: три карточки в ряд и «показать больше» -->
    <section v-for="section in sections" :key="section.id"
             class="workouts__section grid gap-3" :data-category="section.id">
      <h2 class="workouts__section-title mx-8 my-6 flex items-baseline justify-center gap-3">
        <span class="workouts__section-icon" aria-hidden="true">{{ section.icon }}</span>
        <span class="uppercase tracking-widest text-slate-300 font-bold">{{ section.label }}</span>
      </h2>

      <!-- Сетка на флексах, а не на колонках: карточки одной ширины, а «недобор»
           выравнивается по центру (одна или две карточки стоят посередине, а не
           прижимаются влево). Ширина ступенями: одна колонка → две → три. -->
      <div class="workouts__grid flex flex-wrap justify-center gap-5">
        <training-card v-for="card in section.cards" :key="card.id" :card="card"
                       class="workouts__card w-full md:w-[calc(50%-0.75rem)] lg:w-[calc(33.333%-1rem)]"
                       @open="open" />
      </div>

      <!-- та же трапеция, что у ярлыка «Продолжить»: зелёная, без обводки -->
      <button v-if="section.expanded || section.total > section.cards.length"
              class="workouts__more relative isolate justify-self-center inline-grid place-items-center
                     cursor-pointer px-10 pt-3 pb-3.5 transition"
              data-pointer-click
              @click="toggleSection(section.id)">
        <tab-shape class="workouts__more-shape" base="top" :slant="16" :radius="12" />
        <span class="workouts__more-text relative">{{ section.expanded ? 'свернуть' : 'показать больше' }}</span>
      </button>
    </section>

    <p v-if="problems.length" class="workouts__problems text-amber-300/80">
      {{ problems.join(' · ') }}
    </p>

    <hand-pointer v-if="settings.gestures" />
  </div>`,
});
