/* Тренировка «Разминка суставов».
   items — плоский список: упражнения и перерывы в том порядке, в котором их делать.
   У упражнения два поля: uuid (из app/exercises/<id>.json) и количество повторов (reps);
   у статических поз вместо повторов — сколько секунд держать (seconds).
   У перерыва одно поле: сколько секунд отдыхать. */

export default {
  id: 'warmup-joints',
  uuid: 'ecace286-1f6a-4365-abf8-d7746260d925',
  title: 'Разминка суставов',
  subtitle: 'Плечи, бёдра и колени: мягкая разработка перед нагрузкой',
  level: 'лёгкий',
  tags: ['warmup'],
  items: [
    { kind: 'exercise', uuid: '31298eaf-3e52-53a4-af70-c695b2f87f87', reps: 15 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 15 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 6 },
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 8 },
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: '613eda02-3df7-5f35-bc5b-20fa7ece1127', seconds: 10 },
  ],
};
