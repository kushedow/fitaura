/* Тренировка «Корпус и осанка»: спокойная, много статики и удержаний. */

export default {
  id: 'core',
  uuid: '5d0d894c-91af-461f-832c-d492628c1fb5',
  title: 'Корпус и осанка',
  subtitle: 'Статика и удержания: спина, пресс, баланс',
  level: 'спокойный',
  tags: ['calm', 'strength'],
  items: [
    // Наклон в сторону сидя — фронтально
    { kind: 'exercise', uuid: '5c20a865-56f7-5ba5-b714-5ed429f39095', seconds: 20 },
    // Поза дерева — фронтально
    { kind: 'exercise', uuid: '613eda02-3df7-5f35-bc5b-20fa7ece1127', seconds: 25 },
    { kind: 'rest', seconds: 20 },
    // Планка — сбоку
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 25 },
    { kind: 'rest', seconds: 20 },
    // Отжимания — сбоку
    { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 8 },
    { kind: 'rest', seconds: 30 },
    // Планка — сбоку, финальное удержание
    { kind: 'exercise', uuid: '81943aef-6936-5fa9-9362-96e39b85abb4', seconds: 30 },
  ],
};
