/* Тренировка «Eros» — импорт из Freeletics.

   Источник: Freeletics WOD Eros — 5 rounds: 20 high knees, 10 situps, 5 pushups, 10 squats, 20 burpees (Intermediate, 13–20 мин). Высокие колени считаем циклами: 20 коленей ≈ 10 повторов

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'eros',
  uuid: '8a4ac036-15dd-41b4-ac5c-54bc4937af3a',
  title: 'Eros',
  subtitle: '5 раундов: 20 высоких коленей, 10 подъёмов корпуса, 5 отжиманий, 10 приседаний, 20 берпи',
  level: 'средний',
  slug: 'eros',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: '52cf15ca-9444-5b80-a132-cc9c73f9b362', reps: 10 },  // подъём корпуса
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: '52cf15ca-9444-5b80-a132-cc9c73f9b362', reps: 10 },  // подъём корпуса
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: '52cf15ca-9444-5b80-a132-cc9c73f9b362', reps: 10 },  // подъём корпуса
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: '52cf15ca-9444-5b80-a132-cc9c73f9b362', reps: 10 },  // подъём корпуса
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: '52cf15ca-9444-5b80-a132-cc9c73f9b362', reps: 10 },  // подъём корпуса
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 10 },  // приседания
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 20 },  // берпи
  ],
};
