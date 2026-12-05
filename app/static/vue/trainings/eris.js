/* Тренировка «Eris» — импорт из Freeletics.

   Источник: Freeletics WOD Eris — 5 rounds: 5 strict handstand pushups, 10 pushups, 10 pistol squats (Advanced, 7–11 мин). Отжимания в стойке убраны: стойка на руках у стены не распознаётся камерой на полу

   items — плоский список: упражнения и перерывы по порядку; `round` — номер
   раунда, чтобы страница программы рисовала заголовки «Раунд 1», «Раунд 2»… У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'eris',
  uuid: 'e540b740-4f5d-4534-8e54-0bcf346c6436',
  title: 'Eris',
  subtitle: 'Сила без инвентаря: отжимания и присед на одной ноге в паре',
  level: 'сложный',
  tags: ['intense', 'mono'],
  slug: 'eris',
  origin: 'freeletics',
  rounds: 5,
  items: [
    { round: 1, kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { round: 1, kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { round: 1, kind: 'rest', seconds: 60 },
    { round: 2, kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { round: 2, kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { round: 2, kind: 'rest', seconds: 60 },
    { round: 3, kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { round: 3, kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { round: 3, kind: 'rest', seconds: 60 },
    { round: 4, kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { round: 4, kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { round: 4, kind: 'rest', seconds: 60 },
    { round: 5, kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { round: 5, kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
  ],
};
