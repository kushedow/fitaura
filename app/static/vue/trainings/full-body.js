/* Тренировка «Круговая на всё тело»: одно упражнение за другим, перерыв после связки. */

export default {
  id: 'full-body',
  uuid: '8ac57800-5d55-44be-b4f6-ac6f13ab9cec',
  title: 'Круговая на всё тело',
  subtitle: 'Сила и кардио на всё тело за один круг',
  level: 'средний',
  tags: ['strength'],
  items: [
    // Приседания — сбоку
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },
    // Отжимания — сбоку
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },
    // Выпады — сбоку
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 12 },
    { kind: 'rest', seconds: 45 },
    // Берпи — сбоку
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 8 },
    // Планка — сбоку, держим в статике
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 25 },
    { kind: 'rest', seconds: 45 },
    // Прыжки на месте — фронтально
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 25 },
    // Приседания — сбоку, добиваем
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 12 },
    { kind: 'rest', seconds: 60 },
  ],
};
