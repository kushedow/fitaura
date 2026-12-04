/* Тренировка «Eros» — импорт из Freeletics.

   Источник: Freeletics WOD: 5 rounds — 20 high knees, 10 situps, 5 pushups, 10 squats, 20 burpees (Intermediate, 13–20 мин)
   Замены под наш каталог: high knees → прыжки на месте, situps → наклоны корпуса

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'eros',
  uuid: '8a4ac036-15dd-41b4-ac5c-54bc4937af3a',
  title: 'Eros',
  subtitle: '5 раундов: 20 прыжков, 10 наклонов корпуса, 5 отжиманий, 10 приседаний, 20 берпи',
  level: 'средний',
  slug: 'eros',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 20 },  // прыжки на месте
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
  ],
};
