/* Тренировка «Elektra» — импорт из Freeletics.

   Источник: Freeletics WOD Elektra — открытого состава нет, версия по мотивам
   Замены под наш каталог: состав собран из упражнений каталога, порядок и объём — наши

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'elektra',
  uuid: '0e391a6e-87e2-4fb0-b01d-3eebfcf8b308',
  title: 'Elektra',
  subtitle: '4 раунда: наклон, берпи, приседания, планка',
  level: 'средний',
  slug: 'elektra',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 15 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 15 },  // берпи
    { kind: 'exercise', uuid: '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb', reps: 15 },  // приседания
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 20 },  // планка — удержание
  ],
};
