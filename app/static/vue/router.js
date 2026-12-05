/* Маршруты приложения.
   База берётся из адреса самого модуля, поэтому клиент работает и на /vue/,
   и на любом другом префиксе, куда его положат. */
import { createRouter, createWebHistory } from 'vue-router';
import InitView from './views/Init.js';
import InitLoading from './components/init/Loading.js';
import InitPoint from './components/init/Point.js';
import InitCircle from './components/init/Circle.js';
import InitSelect from './components/init/Select.js';
import TrainingsView from './views/Trainings.js';
import CategoryView from './views/Category.js';
import { TRAINING_TAGS } from './trainings/index.js';
import TrainingView from './views/Training.js';
import ExerciseView from './views/Exercise.js';
import FinishView from './views/Finish.js';

export const router = createRouter({
  history: createWebHistory(new URL('./', import.meta.url).pathname),
  routes: [
    // главная — всегда знакомство с камерой: перезагрузил страницу, снова увидел камеру
    // и шаги. К тренировкам ведёт само знакомство (или ссылка «без проверки»).
    { path: '/', redirect: '/init/loading' },

    // четыре шага знакомства; камера и указатель живут в оболочке и не пересоздаются
    {
      path: '/init',
      component: InitView,
      children: [
        { path: 'loading', name: 'init-loading', component: InitLoading },
        { path: 'point', name: 'init-point', component: InitPoint },
        { path: 'circle', name: 'init-circle', component: InitCircle },
        { path: 'select', name: 'init-select', component: InitSelect },
      ],
    },

    // тренировки: сначала плитки категорий, из каждой — её список
    { path: '/workouts', name: 'workouts', component: TrainingsView },

    // по маршруту на категорию (static путь выигрывает у /workouts/:trainingId)
    ...TRAINING_TAGS.map((tag) => ({
      path: `/workouts/${tag.slug}`,
      name: `category-${tag.id}`,
      component: CategoryView,
      props: { category: tag.id },
    })),

    // одна тренировка: упражнения и перерывы
    { path: '/workouts/:trainingId', name: 'training', component: TrainingView, props: true },

    // итоги пройденной тренировки: схема с подсветкой и статистика по упражнениям
    { path: '/workouts/:trainingId/finish', name: 'finish', component: FinishView, props: true },

    // экран упражнения: ?exercise=<uuid> в свободном режиме
    // или ?training=<id>&item=<номер пункта> внутри тренировки
    { path: '/exercise', name: 'exercise', component: ExerciseView },

    { path: '/:pathMatch(.*)*', redirect: '/workouts' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
