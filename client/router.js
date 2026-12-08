/* Маршруты приложения.

   Клиент живёт в корне сайта: `/init`, `/workouts`, `/workouts/morning`, `/exercise`,
   `/settings`. Отдельного префикса (`/vue/…`) больше нет — старые адреса сервер
   перенаправляет на новые, чтобы ссылки и закладки не ломались. */
import { createRouter, createWebHistory } from 'vue-router';
import OnboardingView from './views/Onboarding.js';
import TrainingsView from './views/Trainings.js';
import SettingsView from './views/Settings.js';
import { firstExerciseIndex, getTraining } from './trainings/index.js';
import ExerciseView from './views/Exercise.js';
import FinishView from './views/Finish.js';

export const router = createRouter({
  history: createWebHistory('/'),
  routes: [
    /* Главная — онбординг: одна карточка с загрузкой зрения и речи и распознаванием
       ладони. Перезагрузил страницу — снова увидел её: к тренировкам ведёт ладонь. */
    { path: '/', redirect: '/init' },
    { path: '/init', name: 'init', component: OnboardingView },

    /* Четырёх шагов знакомства больше нет, но адреса остались в закладках и старых
       ссылках — уводим их на карточку, а не показываем «страница не найдена». */
    { path: '/init/:step(loading|point|circle|select)', redirect: '/init' },

    /* Одна лента тренировок: «В процессе» и разделы по категориям прямо на /workouts.
       Отдельных страниц категорий больше нет — старые адреса (`/workouts/chill` и
       подобные) попадают в правило `/workouts/:trainingId` ниже и уводят в ленту. */
    { path: '/workouts', name: 'workouts', component: TrainingsView },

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

    /* Итоги пройденной тренировки: схема с подсветкой и статистика по упражнениям.
       Адрес привязан к uuid тренировки — он не меняется никогда, поэтому ссылка вечная:
       открывается из закладки и через месяц, когда текущим прогоном давно стала другая
       тренировка. Запись лежит в истории (`history.js`), а не в сторе одного прогона. */
    { path: '/finish/:uuid', name: 'finish', component: FinishView, props: true },
    /* Прежний адрес итогов: он был привязан к текущему прогону и ломался на следующей
       тренировке. Оставляем как перенаправление — старые закладки продолжают работать
       в пределах записанной истории. */
    {
      path: '/workouts/:uuid/finish',
      redirect: (to) => ({ name: 'finish', params: { uuid: String(to.params.uuid) } }),
    },

    // экран упражнения: ?exercise=<uuid> в свободном режиме
    // или ?training=<id>&item=<номер пункта> внутри тренировки
    { path: '/exercise', name: 'exercise', component: ExerciseView },

    { path: '/:pathMatch(.*)*', redirect: '/workouts' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
