/* Тренировка «Empousa» — импорт из Freeletics.

   Источник: Freeletics WOD Empousa — 5 rounds: 20 plank shoulder taps, 10 knee jumps, 20 squat jumps, 10 jackknives (Intermediate, 12–17 мин)

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'empousa',
  uuid: '62796c85-7bcc-4802-b2f9-12c526274b72',
  title: 'Empousa',
  subtitle: '5 раундов: 20 касаний плеча, 10 высоких коленей, 20 выпрыгиваний, 10 складок',
  level: 'средний',
  slug: 'empousa',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
  ],
};
