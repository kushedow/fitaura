/* Тренировка «Erebos» — импорт из Freeletics.

   Источник: Freeletics WOD: 4 rounds — 60 s passive hang, 10 strict toes-to-bar, 40 split lunges, 25 burpees (Advanced, 21–27 мин)
   Замены под наш каталог: вис на турнике → планка на время, toes-to-bar → наклоны корпуса, split lunges → выпады (40 на две ноги = 20)

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'erebos',
  uuid: '27918924-e759-4f1d-9e85-195d829c63e3',
  title: 'Erebos',
  subtitle: '4 длинных раунда: планка, наклон корпуса, выпады и 25 берпи',
  level: 'сложный',
  slug: 'erebos',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 30 },  // планка — удержание
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 20 },  // выпады
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 30 },  // планка — удержание
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 20 },  // выпады
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 30 },  // планка — удержание
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 20 },  // выпады
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
    { kind: 'rest', seconds: 90 },
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 30 },  // планка — удержание
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },  // наклон в сторону сидя — удержание
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 20 },  // выпады
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 25 },  // берпи
  ],
};
