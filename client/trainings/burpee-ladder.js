/* Тренировка «Бёрпи лесенкой»: сто берпи ступенями.

   items — плоский список: упражнения и перерывы по порядку. Ступени идут вверх на один
   повтор до десяти и обратно вниз до одного: 1+2+…+10+9+…+1 = 100 берпи, ровно сто.
   Между ступенями 30 секунд отдыха — их можно пропустить кнопкой в плашке.

   Одно и то же движение от первой ступени до последней, поэтому тег «Моно». */

export default {
  id: 'burpee-ladder',
  uuid: '5d1b7c2a-4e83-4f60-9a17-2c8de5b40f71',
  title: 'Бёрпи лесенкой',
  subtitle: 'Выносливость всего тела: сто берпи ступенями 1 → 10',
  level: 'сложный',
  tags: ['mono'],
  items: [
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 1 },   // ступень 1: 1 (всего 1)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 2 },   // ступень 2: 2 (всего 3)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 3 },   // ступень 3: 3 (всего 6)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 4 },   // ступень 4: 4 (всего 10)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 5 },   // ступень 5: 5 (всего 15)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 6 },   // ступень 6: 6 (всего 21)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 7 },   // ступень 7: 7 (всего 28)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 8 },   // ступень 8: 8 (всего 36)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 9 },   // ступень 9: 9 (всего 45)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 10 },  // ступень 10: 10 (всего 55)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 9 },   // ступень 11: 9 (всего 64)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 8 },   // ступень 12: 8 (всего 72)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 7 },   // ступень 13: 7 (всего 79)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 6 },   // ступень 14: 6 (всего 85)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 5 },   // ступень 15: 5 (всего 90)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 4 },   // ступень 16: 4 (всего 94)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 3 },   // ступень 17: 3 (всего 97)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 2 },   // ступень 18: 2 (всего 99)
    { kind: 'rest', seconds: 30 },
    { kind: 'exercise', uuid: '33c7ebbe-4085-563e-a9bc-761dd47fe58d', reps: 1 },   // ступень 19: 1 (всего 100)
  ],
};
