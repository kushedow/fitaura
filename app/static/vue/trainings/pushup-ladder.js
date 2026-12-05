/* Тренировка «Отжимания лесенкой»: сто отжиманий ступенями.

   items — плоский список: упражнения и перерывы по порядку. Ступени идут вверх до 10
   повторов и обратно вниз до 1: 1+2+…+10+9+…+1 = 100 отжиманий. Между ступенями 20
   секунд отдыха — их можно пропустить кнопкой в карточке перерыва. */

export default {
  id: 'pushup-ladder',
  uuid: '3389bccb-d925-4ca2-b973-109e327ddd9b',
  title: 'Отжимания лесенкой',
  subtitle: 'Выносливость рук и груди: сто отжиманий ступенями',
  level: 'сложный',
  tags: ['strength', 'mono'],
  items: [
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 1 },  // ступень 1
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 2 },  // ступень 2
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 3 },  // ступень 3
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 4 },  // ступень 4
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // ступень 5
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 6 },  // ступень 6
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 7 },  // ступень 7
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 8 },  // ступень 8
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 9 },  // ступень 9
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 10 },  // ступень 10
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 9 },  // ступень 11
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 8 },  // ступень 12
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 7 },  // ступень 13
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 6 },  // ступень 14
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },  // ступень 15
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 4 },  // ступень 16
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 3 },  // ступень 17
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 2 },  // ступень 18
    { kind: 'rest', seconds: 20 },
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 1 },  // ступень 19
  ],
};
