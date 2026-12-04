/* Тренировка «Elektra» — импорт из Freeletics.

   Источник: Freeletics WOD Elektra — открытого состава нет, версия по мотивам. Официальный состав, если найдётся, заменит эти четыре упражнения

   items — плоский список: упражнения и перерывы по порядку; `round` — номер
   раунда, чтобы страница программы рисовала заголовки «Раунд 1», «Раунд 2»… У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'elektra',
  uuid: '0e391a6e-87e2-4fb0-b01d-3eebfcf8b308',
  title: 'Elektra',
  subtitle: '4 раунда: складной нож, берпи, приседания, планка с касанием плеча',
  level: 'средний',
  tags: ['intense'],
  slug: 'elektra',
  origin: 'freeletics',
  rounds: 4,
  items: [
    { round: 1, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 15 },  // складной нож
    { round: 1, kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { round: 1, kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { round: 1, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 1, kind: 'rest', seconds: 60 },
    { round: 2, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 15 },  // складной нож
    { round: 2, kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { round: 2, kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { round: 2, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 2, kind: 'rest', seconds: 60 },
    { round: 3, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 15 },  // складной нож
    { round: 3, kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { round: 3, kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { round: 3, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 3, kind: 'rest', seconds: 60 },
    { round: 4, kind: 'exercise', uuid: '97910dab-45c8-5a03-943b-e72b70c3dabf', reps: 15 },  // складной нож
    { round: 4, kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { round: 4, kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { round: 4, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
  ],
};
