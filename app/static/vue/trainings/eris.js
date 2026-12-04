/* Тренировка «Eris» — импорт из Freeletics.

   Источник: Freeletics WOD: 5 rounds — 5 strict handstand pushups, 10 pushups, 10 pistol squats (Advanced, 7–11 мин)
   Замены под наш каталог: стойка у стены → отжимания (стойка не поддержана), pistol squats → выпады (10 на две ноги = 5)

   items — плоский список: упражнения и перерывы по порядку. У упражнения uuid
   из app/exercises/<id>.json и либо повторы (reps), либо секунды удержания
   (seconds) для статики; у перерыва — сколько отдыхать. */

export default {
  id: 'eris',
  uuid: 'e540b740-4f5d-4534-8e54-0bcf346c6436',
  title: 'Eris',
  subtitle: '5 раундов: 5 отжиманий в стойке, 10 отжиманий, 5 выпадов на ногу',
  level: 'сложный',
  slug: 'eris',
  origin: 'freeletics',
  items: [
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 5 },  // выпады
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 5 },  // выпады
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 5 },  // выпады
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 5 },  // выпады
    { kind: 'rest', seconds: 60 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // отжимания
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // отжимания
    { kind: 'exercise', uuid: 'a5d141b9-e357-5529-99ca-7553da283945', reps: 5 },  // выпады
  ],
};
