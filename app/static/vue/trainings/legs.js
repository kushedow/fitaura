/* Тренировка «Ноги и ягодицы»: приседания, выпады и прыжки, перерыв между заходами. */

export default {
  id: 'legs',
  uuid: '4b87d2bb-c1d0-424d-b036-1d9341a4f204',
  title: 'Ноги и ягодицы',
  subtitle: 'Ноги и ягодицы: приседания, выпады и прыжки',
  level: 'средний',
  tags: ['strength'],
  items: [
    // Приседания — сбоку
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },
    // Выпады — сбоку
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 16 },
    // Прыжки на месте — фронтально
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 25 },
    { kind: 'rest', seconds: 45 },
    // Приседания — сбоку
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 18 },
    // Выпады — сбоку
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 14 },
    { kind: 'rest', seconds: 45 },
    // Приседания — сбоку, на добивание
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 12 },
  ],
};
