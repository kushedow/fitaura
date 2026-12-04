/* Тренировка «Eris» — импорт из Freeletics.

   Источник: Freeletics WOD Eris — 5 rounds: 5 strict handstand pushups, 10 pushups, 10 pistol squats (Advanced, 7–11 мин). Отжимания в стойке убраны: стойка на руках у стены не распознаётся камерой на полу

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'eris',
  uuid: 'e540b740-4f5d-4534-8e54-0bcf346c6436',
  title: 'Eris',
  subtitle: '5 раундов: 10 отжиманий и 10 приседов на одной ноге',
  level: 'сложный',
  slug: 'eris',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'f02d7c09-3d99-523c-9d79-097a40740e88', reps: 10 },  // присед на одной ноге
  ],
};
