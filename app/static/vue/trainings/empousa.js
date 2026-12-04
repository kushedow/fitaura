/* Тренировка «Empousa» — импорт из Freeletics.

   Источник: Freeletics WOD Empousa — 5 rounds: 20 plank shoulder taps, 10 knee jumps, 20 squat jumps, 10 jackknives (Intermediate, 12–17 мин)

   items — плоский список: упражнения и перерывы по порядку; `round` — номер
   раунда, чтобы страница программы рисовала заголовки «Раунд 1», «Раунд 2»… У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'empousa',
  uuid: '62796c85-7bcc-4802-b2f9-12c526274b72',
  title: 'Empousa',
  subtitle: '5 раундов: 20 касаний плеча, 10 высоких коленей, 20 выпрыгиваний, 10 складок',
  level: 'средний',
  tags: ['intense'],
  slug: 'empousa',
  origin: 'freeletics',
  rounds: 5,
  items: [
    { round: 1, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 1, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { round: 1, kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { round: 1, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { round: 1, kind: 'rest', seconds: 60 },
    { round: 2, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 2, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { round: 2, kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { round: 2, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { round: 2, kind: 'rest', seconds: 60 },
    { round: 3, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 3, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { round: 3, kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { round: 3, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { round: 3, kind: 'rest', seconds: 60 },
    { round: 4, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 4, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { round: 4, kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { round: 4, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
    { round: 4, kind: 'rest', seconds: 60 },
    { round: 5, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 5, kind: 'exercise', uuid: '751b659e-9a9c-5c1d-9d1c-c383257268d0', reps: 10 },  // высокие колени
    { round: 5, kind: 'exercise', uuid: 'deee0ea5-0472-580a-803c-1437af6bc968', reps: 20 },  // выпрыгивания из приседа
    { round: 5, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 10 },  // складной нож
  ],
};
