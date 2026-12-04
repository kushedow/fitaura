/* Тренировка «Enyo» — импорт из Freeletics.

   Источник: Freeletics WOD Enyo — 4 rounds: alternating legs with jump rope, cossack squats, shoulder taps (Advanced). Описан в блоге Freeletics

   items — плоский список: упражнения и перерывы по порядку; `round` — номер
   раунда, чтобы страница программы рисовала заголовки «Раунд 1», «Раунд 2»… У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'enyo',
  uuid: '66ba7a06-d55c-480c-9142-0b1addd62991',
  title: 'Enyo',
  subtitle: '4 раунда: 30 прыжков со скакалкой, 15 казачьих приседов, 20 касаний плеча',
  level: 'сложный',
  tags: ['intense'],
  slug: 'enyo',
  origin: 'freeletics',
  rounds: 4,
  items: [
    { round: 1, kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { round: 1, kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { round: 1, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 1, kind: 'rest', seconds: 60 },
    { round: 2, kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { round: 2, kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { round: 2, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 2, kind: 'rest', seconds: 60 },
    { round: 3, kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { round: 3, kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { round: 3, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { round: 3, kind: 'rest', seconds: 60 },
    { round: 4, kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { round: 4, kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { round: 4, kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
  ],
};
