/* Тренировка «Зарядка для спины».
   items — плоский список: упражнения и перерывы в том порядке, в котором их делать.
   У упражнения два поля: uuid (из app/exercises/<id>.json) и количество повторов (reps);
   у статических поз вместо повторов — сколько секунд держать (seconds).
   У перерыва одно поле: сколько секунд отдыхать. */

export default {
  id: 'warmup-back',
  uuid: 'ccc951ef-ebd6-4e39-9545-e5b2655a312e',
  title: 'Зарядка для спины',
  subtitle: 'Спина и осанка: наклоны и растяжка без резких движений',
  level: 'спокойный',
  tags: ['warmup'],
  items: [
    { kind: 'exercise', uuid: '31298eaf-3e52-53a4-af70-c695b2f87f87', reps: 10 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '0127daed-9058-5ad5-aee2-9ff4d4dc38fe', seconds: 25 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '2af85424-856b-5adf-8fd0-a92fa21a8825', seconds: 25 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },
    { kind: 'rest', seconds: 15 },
    { kind: 'exercise', uuid: 'a9b526b2-4185-51a2-b843-77d2d734152d', seconds: 25 },
  ],
};
