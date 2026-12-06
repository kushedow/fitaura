/* Маршруты приложения.

   Клиент живёт в корне сайта: `/init/loading`, `/workouts`, `/workouts/morning`,
   `/exercise`, `/settings`. Отдельного префикса (`/vue/…`) больше нет — старые адреса
   сервер перенаправляет на новые, чтобы ссылки и закладки не ломались. */
import { createRouter, createWebHistory } from 'vue-router';
import InitView from './views/Init.js';
import InitLoading from './components/init/Loading.js';
import InitPoint from './components/init/Point.js';
import InitCircle from './components/init/Circle.js';
import InitSelect from './components/init/Select.js';
import TrainingsView from './views/Trainings.js';
import CategoryView from './views/Category.js';
import SettingsView from './views/Settings.js';
import { TRAINING_TAGS, firstExerciseIndex, getTraining } from './trainings/index.js';
import ExerciseView from './views/Exercise.js';
import FinishView from './views/Finish.js';

export const router = createRouter({
  history: createWebHistory('/'),
  routes: [
    // главная — всегда знакомство с камерой: перезагрузил страницу, снова увидел камеру
    // и шаги. К тренировкам ведёт последний шаг знакомства.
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

    // настройки: адрес сервера и токен (пусто — работаем локально)
    { path: '/settings', name: 'settings', component: SettingsView },

    /* Отдельной страницы программы больше нет: выбранная тренировка сразу открывает
       экран упражнения с её первым пунктом. Старая ссылка на программу ведёт туда же —
       закладки и адреса из тестов продолжают работать. */
    {
      path: '/workouts/:trainingId',
      name: 'training',
      redirect: (to) => {
        const data = getTraining(String(to.params.trainingId));
        const index = data ? firstExerciseIndex(data) : -1;
        return index >= 0
          ? { name: 'exercise', query: { training: data.id, item: String(index) } }
          : { name: 'workouts' };
      },
    },

    // итоги пройденной тренировки: схема с подсветкой и статистика по упражнениям
    { path: '/workouts/:trainingId/finish', name: 'finish', component: FinishView, props: true },

    // экран упражнения: ?exercise=<uuid> в свободном режиме
    // или ?training=<id>&item=<номер пункта> внутри тренировки
    { path: '/exercise', name: 'exercise', component: ExerciseView },

    { path: '/:pathMatch(.*)*', redirect: '/workouts' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
