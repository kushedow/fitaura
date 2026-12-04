/* Тренировка «Enyo» — импорт из Freeletics.

   Источник: Freeletics WOD: 4 rounds — alternating legs with jump rope, cossack squats, shoulder taps (Advanced)
   Замены под наш каталог: прыжки со скакалкой → прыжки на месте, cossack squats → приседания, shoulder taps → планка

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'enyo',
  uuid: '66ba7a06-d55c-480c-9142-0b1addd62991',
  title: 'Enyo',
  subtitle: '4 раунда: прыжки, выпады-приседания и планка',
  level: 'сложный',
  slug: 'enyo',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 30 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 30 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 30 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 30 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
  ],
};
