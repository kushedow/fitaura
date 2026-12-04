/* Тренировка «Enyo» — импорт из Freeletics.

   Источник: Freeletics WOD Enyo — 4 rounds: alternating legs with jump rope, cossack squats, shoulder taps (Advanced). Описан в блоге Freeletics

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и число повторов (reps); у перерыва — секунды отдыха. */

export default {
  id: 'enyo',
  uuid: '66ba7a06-d55c-480c-9142-0b1addd62991',
  title: 'Enyo',
  subtitle: '4 раунда: 30 прыжков со скакалкой, 15 казачьих приседов, 20 касаний плеча',
  level: 'сложный',
  slug: 'enyo',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'd705ca82-e825-51e9-b012-040b3122bedb', reps: 30 },  // прыжки со скакалкой
    { kind: 'exercise', uuid: 'b2388cef-20d6-57e4-9950-4c65d057c835', reps: 15 },  // казачий присед
    { kind: 'exercise', uuid: '862d4c1c-3926-5130-b43f-809d127741de', reps: 20 },  // планка с касанием плеча
  ],
};
