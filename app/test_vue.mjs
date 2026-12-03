/* Тест клиента на Vue: прогон сторов без браузера.
   Запуск: ./test_vue.sh (копирует модули во временную папку и гоняет их в jsc). */
import './shim.mjs';
import { useTrainingStore } from './stores/training.js';
import { useExerciseStore } from './stores/exercise.js';
import catalog from './catalog.mjs';

const results = [];
const check = (name, cond, extra = '') => {
  results.push({ name, ok: Boolean(cond), extra });
  print(`${cond ? 'ok  ' : 'ФЕЙЛ'}  ${name}${extra ? '  → ' + extra : ''}`);
};

const training = useTrainingStore();
const exercise = useExerciseStore();
exercise.exercises = catalog;            // каталог как будто пришёл с сервера

const FB = 'full-body';
let currentTrainingId = FB;

// то же, что делает экран упражнения при переходе по адресу
function openItem(index) {
  const item = training.enterItem(currentTrainingId, index);
  if (item?.kind === 'exercise') exercise.selectByUuid(item.uuid, true);
  return item;
}

// 1. старт тренировки из каталога
training.reset();
training.startTraining(training.trainingById(FB));
check('прогон создан', training.run && training.run.id === FB);
check('старт с первого пункта', training.run.index === 0, `index=${training.run.index}`);
check('тренировка найдена по id', training.trainingById(FB)?.title === 'Круговая на всё тело');
check('всего упражнений в прогоне', training.runTotal === 7, `runTotal=${training.runTotal}`);

// 2. вход в пункт
let item = openItem(0);
check('пункт 0 — упражнение', item.kind === 'exercise');
check('упражнение выбрано по uuid', exercise.exerciseId === 'squat', `exerciseId=${exercise.exerciseId}`);
check('цель подхода из файла тренировки', training.plan.reps === 15, `plan.reps=${training.plan.reps}`);
check('номер упражнения', training.runNumber === 1, `runNumber=${training.runNumber}`);

// 3. сервер насчитал 15 повторов и нажали «дальше»
for (let n = 1; n <= 15; n += 1) training.recordRep(n);
check('повторов в подходе', training.currentReps === 15, `currentReps=${training.currentReps}`);
const set = training.finishSet();
training.completeItem(0, 15);
check('подход записан', set && set.reps === 15);
check('пункт отмечен сделанным', training.run.done[0] === 15, JSON.stringify(training.run.done));

// 4. следующий пункт — отжимания, счёт начинается с нуля
openItem(1);
check('пункт 1 — отжимания', exercise.exerciseId === 'pushup', `exerciseId=${exercise.exerciseId}`);
check('счёт обнулился на новом упражнении', training.currentReps === 0, `currentReps=${training.currentReps}`);
check('цель нового упражнения', training.plan.reps === 10, `plan.reps=${training.plan.reps}`);
check('прогресс: сделано 1 из 7', training.runDone === 1 && training.runTotal === 7);

// 5. одно упражнение может стоять в тренировке дважды (пункты 0 и 8)
openItem(0);
training.recordRep(5);
openItem(8);
check('повтор того же упражнения — новый подход с нуля',
      exercise.exerciseId === 'squat' && training.currentReps === 0,
      `currentReps=${training.currentReps}`);

// 6. перерыв
item = openItem(3);
check('пункт 3 — перерыв', item.kind === 'rest', `kind=${item.kind}`);
check('стор понимает, что идёт перерыв', training.isResting === true);
check('во время перерыва упражнение не сменилось', exercise.exerciseId === 'squat', `exerciseId=${exercise.exerciseId}`);
check('длительность перерыва', item.seconds === 45, `seconds=${item.seconds}`);

// 7. завершение
training.finishRun();
check('прогон завершён', Boolean(training.run.finishedAt));
check('сессия закрыта', training.isActive === false);

// 8. после завершения вход в тренировку начинает её заново
openItem(0);
check('завершённый прогон начинается заново',
      !training.run.finishedAt && Object.keys(training.run.done).length === 0,
      `done=${JSON.stringify(training.run.done)}`);

// 9. свободный режим
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'tree').uuid, true);
check('свободный режим: прогона нет', training.run === null);
check('упражнение выбрано по uuid напрямую', exercise.exerciseId === 'tree', `exerciseId=${exercise.exerciseId}`);
check('неизвестный uuid не ломает выбор',
      exercise.selectByUuid('нет-такого') === null && exercise.exerciseId === 'tree');

// 10. трекинг: время выполнения и доля точности по упражнениям
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'squat').uuid, true);
training.track(90, 500);
training.track(70, 500);
let rows = training.trackedExercises;
check('время выполнения копится по кадрам', rows[0].timeMs === 1000, `timeMs=${rows[0].timeMs}`);
check('доля точности — среднее по кадрам', rows[0].accuracy === 80, `accuracy=${rows[0].accuracy}`);
check('время подписано как м:сс', rows[0].timeLabel === '0:01', rows[0].timeLabel);

// переключились на другое упражнение — у него своя строка
exercise.selectByUuid(catalog.find((e) => e.id === 'pushup').uuid, true);
training.track(50, 1000);
rows = training.trackedExercises;
check('два упражнения — две строки', rows.length === 2, `строк ${rows.length}`);
check('активное упражнение сверху', rows[0].exerciseId === 'pushup' && rows[0].active,
      `${rows[0].exerciseId}/${rows[0].active}`);
check('у прошлого упражнения свои цифры', rows[1].exerciseId === 'squat' && rows[1].timeMs === 1000,
      `${rows[1].exerciseId}/${rows[1].timeMs}`);
check('точность второго упражнения', rows[0].accuracy === 50, `accuracy=${rows[0].accuracy}`);

// мусорные dt не ломают счётчики: отрицательное не уменьшает, огромное режется секундой
const beforeMs = rows[0].timeMs;
training.track(null, -5000);
check('отрицательный dt не уменьшает время', training.trackedExercises[0].timeMs === beforeMs,
      `${training.trackedExercises[0].timeMs}`);
training.track(null, 60000);
check('слишком большой dt режется секундой', training.trackedExercises[0].timeMs === beforeMs + 1000,
      `${training.trackedExercises[0].timeMs}`);

const total = training.trackedTotal;
check('итог: общее время', total.timeMs === 3000 && total.timeLabel === '0:03',
      `${total.timeMs}/${total.timeLabel}`);
check('итог: средняя точность по всем кадрам', total.accuracy === 70, `accuracy=${total.accuracy}`);
check('итог: число строк', total.rows === 2, `rows=${total.rows}`);

// сброс тренировки очищает и трекинг
training.reset();
check('после сброса список пуст', training.trackedExercises.length === 0,
      `строк ${training.trackedExercises.length}`);

// 11. каждый файл тренировки проходится по шагам целиком
for (const t of training.trainings) {
  training.leaveRun();
  currentTrainingId = t.id;
  training.startTraining(t);
  const kinds = [];
  for (let i = 0; i < t.items.length; i += 1) {
    const current = openItem(i);
    kinds.push(current ? current.kind : 'нет пункта');
    if (current?.kind === 'exercise') training.completeItem(i, 1);
  }
  const exercises = t.items.filter((x) => x.kind === 'exercise').length;
  check(`«${t.title}»: все ${t.items.length} пунктов открываются`,
        kinds.length === t.items.length && !kinds.includes('нет пункта') && training.runDone === exercises,
        `сделано ${training.runDone} из ${exercises}`);
}

const failed = results.filter((r) => !r.ok);
print(`\nитог: ${results.length - failed.length} из ${results.length} проверок пройдено`);
if (failed.length) throw new Error('есть провалившиеся проверки');
