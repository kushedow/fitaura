/* Тренировка «Утренняя зарядка».
   items — плоский список: упражнения и перерывы в том порядке, в котором их делать.
   У упражнения два поля: uuid (из app/exercises/<id>.json) и количество повторов (reps);
   у статических поз вместо повторов — сколько секунд держать (seconds).
   У перерыва одно поле: сколько секунд отдыхать. */

export default {
  id: 'morning',
  uuid: 'c91884b9-78c4-4dea-bbdb-7b7697e4233d',
  title: 'Утренняя зарядка',
  subtitle: 'Разбудить тело и разогнать кровь',
  level: 'лёгкий',
  tags: ['warmup'],
  items: [
    // Подъём рук через стороны — фронтально
    { kind: 'exercise', uuid: '31298eaf-3e52-53a4-af70-c695b2f87f87', reps: 12 },
    { kind: 'rest', seconds: 20 },
    // Прыжки на месте — фронтально
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },
    { kind: 'rest', seconds: 30 },
    // Приседания — сбоку
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 12 },
    { kind: 'rest', seconds: 30 },
    // Планка — сбоку
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },
  ],
};
