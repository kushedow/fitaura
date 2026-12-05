/* Тренировка «Пять минут бодрости».
   items — плоский список: упражнения и перерывы в том порядке, в котором их делать.
   У упражнения два поля: uuid (из app/exercises/<id>.json) и количество повторов (reps);
   у статических поз вместо повторов — сколько секунд держать (seconds).
   У перерыва одно поле: сколько секунд отдыхать. */

export default {
  id: 'warmup-quick',
  uuid: '6f72f27f-27b4-4354-ba25-189de280ff46',
  title: 'Пять минут бодрости',
  subtitle: 'Пульс и плечи: короткая разминка, когда времени мало',
  level: 'лёгкий',
  tags: ['warmup'],
  items: [
    { kind: 'exercise', uuid: '31298eaf-3e52-53a4-af70-c695b2f87f87', reps: 12 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 20 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 12 },
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 15 },
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: '613eda02-3df7-5f35-bc5b-20fa7ece1127', seconds: 10 },
  ],
};
