/* Тренировка «Erebos» — импорт из Freeletics.

   Источник: Freeletics WOD Erebos — 4 rounds: 60 s passive hang, 10 strict toes-to-bar, 40 split lunges, 25 burpees (Advanced, 21–27 мин). Вис на турнике убран: камера на полу его не видит; подъём ног лёжа — его напольная версия

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'erebos',
  uuid: '27918924-e759-4f1d-9e85-195d829c63e3',
  title: 'Erebos',
  subtitle: '4 длинных раунда: 10 подъёмов ног, 20 выпадов со сменой, 25 берпи',
  level: 'сложный',
  slug: 'erebos',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '66ab032d-3e74-5491-aef4-ac90d58e7ac3', reps: 10 },  // подъём ног лёжа
    { kind: 'exercise', uuid: '7b97dc83-e601-5cdc-b999-dffc54adf6f5', reps: 20 },  // выпады со сменой ног
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '66ab032d-3e74-5491-aef4-ac90d58e7ac3', reps: 10 },  // подъём ног лёжа
    { kind: 'exercise', uuid: '7b97dc83-e601-5cdc-b999-dffc54adf6f5', reps: 20 },  // выпады со сменой ног
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '66ab032d-3e74-5491-aef4-ac90d58e7ac3', reps: 10 },  // подъём ног лёжа
    { kind: 'exercise', uuid: '7b97dc83-e601-5cdc-b999-dffc54adf6f5', reps: 20 },  // выпады со сменой ног
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '66ab032d-3e74-5491-aef4-ac90d58e7ac3', reps: 10 },  // подъём ног лёжа
    { kind: 'exercise', uuid: '7b97dc83-e601-5cdc-b999-dffc54adf6f5', reps: 20 },  // выпады со сменой ног
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
  ],
};
