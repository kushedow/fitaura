/* Тренировка «Echo» — импорт из Freeletics.

   Источник: Freeletics WOD Echo — 40-30-20 sprawls, high knees (Beginner, 7–10 мин). Считаем цикл «левое + правое колено» за один повтор, поэтому высоких коленей вдвое меньше спроулзов

   items — плоский список: упражнения и перерывы по порядку; `round` — номер
   раунда, чтобы страница программы рисовала заголовки «Раунд 1», «Раунд 2»… У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'echo',
  uuid: 'bf591574-2f9b-4645-8ac4-3a06322ba048',
  title: 'Echo',
  subtitle: 'Дыхание и ноги: спроулзы с высокими коленями разгоняют пульс',
  level: 'лёгкий',
  tags: ['warmup'],
  slug: 'echo',
  origin: 'freeletics',
  rounds: 3,
  items: [
    { round: 1, kind: 'exercise', uuid: '88f68191-6b93-5dd6-8140-cbcca75602f4', reps: 40 },  // спроулз
    { round: 1, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 20 },  // высокие колени
    { round: 1, kind: 'rest', seconds: 90 },
    { round: 2, kind: 'exercise', uuid: '88f68191-6b93-5dd6-8140-cbcca75602f4', reps: 30 },  // спроулз
    { round: 2, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 15 },  // высокие колени
    { round: 2, kind: 'rest', seconds: 90 },
    { round: 3, kind: 'exercise', uuid: '88f68191-6b93-5dd6-8140-cbcca75602f4', reps: 20 },  // спроулз
    { round: 3, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
  ],
};
