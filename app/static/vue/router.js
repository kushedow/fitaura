/* Маршруты приложения.
   База берётся из адреса самого модуля, поэтому клиент работает и на /vue/,
   и на любом другом префиксе, куда его положат. */
import { createRouter, createWebHistory } from 'vue-router';
import TrainingsView from './views/Trainings.js';
import TrainingView from './views/Training.js';
import ExerciseView from './views/Exercise.js';

export const router = createRouter({
  history: createWebHistory(new URL('./', import.meta.url).pathname),
  routes: [
    { path: '/', redirect: '/trainings' },

    // список тренировок
    { path: '/trainings', name: 'trainings', component: TrainingsView },

    // одна тренировка: упражнения и перерывы
    { path: '/trainings/:trainingId', name: 'training', component: TrainingView, props: true },

    // экран упражнения: ?exercise=<uuid> в свободном режиме
    // или ?training=<id>&item=<номер пункта> внутри тренировки
    { path: '/exercise', name: 'exercise', component: ExerciseView },

    { path: '/:pathMatch(.*)*', redirect: '/trainings' },
  ],
  scrollBehavior: () => ({ top: 0 }),
});
