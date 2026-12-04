/* Тренировка «Echo» — импорт из Freeletics.

   Источник: Freeletics WOD: 40-30-20 sprawls, high knees (Beginner, 7–10 мин)
   Замены под наш каталог: sprawls → берпи, high knees → прыжки на месте

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'echo',
  uuid: 'bf591574-2f9b-4645-8ac4-3a06322ba048',
  title: 'Echo',
  subtitle: '3 раунда по нисходящей: 40–30–20 берпи и прыжков',
  level: 'лёгкий',
  slug: 'echo',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 40 },  // берпи
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 40 },  // прыжки на месте
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 30 },  // берпи
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 30 },  // прыжки на месте
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
  ],
};
