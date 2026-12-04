/* Тренировка «Empousa» — импорт из Freeletics.

   Источник: Freeletics WOD: 5 rounds — 20 plank shoulder taps, 10 knee jumps, 20 squat jumps, 10 jackknives (Intermediate)
   Замены под наш каталог: plank shoulder taps → планка на время, knee jumps → прыжки, squat jumps → приседания, jackknives → наклоны корпуса

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'empousa',
  uuid: '62796c85-7bcc-4802-b2f9-12c526274b72',
  title: 'Empousa',
  subtitle: '5 раундов: 20 планок, 10 прыжков, 20 приседаний, 10 наклонов корпуса',
  level: 'средний',
  slug: 'empousa',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 10 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },  // приседания
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 10 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },  // приседания
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 10 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },  // приседания
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 10 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },  // приседания
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'exercise', uuid: '7bf9dae1-dd78-54c8-96ff-a22f9687284f', reps: 10 },  // прыжки на месте
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 20 },  // приседания
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
  ],
};
