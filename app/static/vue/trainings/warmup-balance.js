/* Тренировка «Баланс и дыхание».
   items — плоский список: упражнения и перерывы в том порядке, в котором их делать.
   У упражнения два поля: uuid (из app/exercises/<id>.json) и количество повторов (reps);
   у статических поз вместо повторов — сколько секунд держать (seconds).
   У перерыва одно поле: сколько секунд отдыхать. */

export default {
  id: 'warmup-balance',
  uuid: 'd0a49753-c8e2-4b49-a302-47a7ed0fe4bc',
  title: 'Баланс и дыхание',
  subtitle: 'Устойчивость и ровный вдох: стойка на одной ноге и спокойные позы',
  level: 'спокойный',
  tags: ['warmup', 'calm'],
  items: [
    { kind: 'exercise', uuid: '613eda02-3df7-5f35-bc5b-20fa7ece1127', seconds: 25 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: 'a9b526b2-4185-51a2-b843-77d2d734152d', seconds: 25 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '2af85424-856b-5adf-8fd0-a92fa21a8825', seconds: 25 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '31298eaf-3e52-53a4-af70-c695b2f87f87', reps: 10 },
  ],
};
