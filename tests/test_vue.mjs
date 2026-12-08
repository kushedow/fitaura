/* Тест клиента на Vue: прогон сторов без браузера.
   Запуск: ./tests/test_vue.sh (копирует модули во временную папку и гоняет их в jsc). */
import './shim.mjs';
import { useTrainingStore } from './stores/training.js';
import { useExerciseStore } from './stores/exercise.js';
import { useUiStore } from './stores/ui.js';
import catalog from './catalog.mjs';
import {
  leadPhrase, poseFreq, ruNumber, sayContinue, sayExercise, sayRest,
  stopSpeaking, unlockByButton, voiceReport, warmVoice,
} from './sound.js';
import { VISIBILITY_LINES, viewPhrase, visibilityLine } from './engine/pipeline.js';
import { computeMetrics } from './engine/metrics.js';
import { PoseSequenceCounter } from './engine/counter.js';
import { poseHint } from './engine/figures.js';
import {
  buildRecord, clearRecords, elapsedMsOf, findRecord, forgetRecord, formatDate, formatDateTime,
  formatDayMonth, formatDuration, formatTime, listRecords, rowsAccuracy, runRows, saveRecord,
} from './history.js';
import { armsCrossed, CROSSED_HOLD_MS } from './engine/gestures.js';
import {
  accuracyFill, accuracyLabel, accuracyLevel, accuracyStyle, meanAccuracy, repScoreFromFrames,
} from './accuracy.js';
import { buildSegments, poseLevels, linkLevel, headLevel } from './levels.js';
import {
  TRAINING_TAGS, compositionLabel, isItemComplete,
  planRows, pluralForm, trainingsByTag,
} from './trainings/index.js';
import { MUSCLE_IDS, muscleColor, muscleLoad } from './muscles.js';
import { countLabel, segmentCount, trackedRows } from './tracked.js';
import { downloadJson } from './download.js';
import { trainingJson } from './trainings/index.js';
import { REP_IDLE, REP_UNSCORED, hasRecording, recordedScore, repSegment } from './replays.js';
import {
  CLOSE_DEG as CLOSE_DEG_LIMIT, MID_DEG as MID_DEG_LIMIT, TARGET_LANDMARKS, angleDeg,
  BODY_PARTS, bodyFrame, createOverlayRenderer, figureToSvg, figureViewBox, poseDeviation,
  pointsToLandmarks, rampColour, skeletonColours,
} from './draw.js';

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

// 10. автопереход: пункт тренировки выполнен, когда набраны повторы или удержана асана
const repItem = { kind: 'exercise', reps: 12 };
const holdItem = { kind: 'exercise', seconds: 20 };
const restItem = { kind: 'rest', seconds: 45 };

check('повторы не набраны — рано переходить',
      isItemComplete(repItem, { currentReps: 11 }) === false);
check('повторы набраны — переходим',
      isItemComplete(repItem, { currentReps: 12 }) === true);
check('повторов больше цели — тоже переходим',
      isItemComplete(repItem, { currentReps: 15 }) === true);
check('асана не принята — рано',
      isItemComplete(holdItem, { sequenceStatus: 'running' }) === false);
check('асана принята — переходим',
      isItemComplete(holdItem, { sequenceStatus: 'done' }) === true);
check('перерыв автопереходом не закрывается', isItemComplete(restItem) === false);
check('пустой пункт не закрывается', isItemComplete(null) === false);

// 11. состав тренировки словами: «12 приседаний, 8 берпи, 20 с планки»
const forms = { one: 'приседание', few: 'приседания', many: 'приседаний', of: 'приседания' };
check('1 → приседание', pluralForm(1, forms) === 'приседание', pluralForm(1, forms));
check('3 → приседания', pluralForm(3, forms) === 'приседания', pluralForm(3, forms));
check('12 → приседаний', pluralForm(12, forms) === 'приседаний', pluralForm(12, forms));
check('21 → приседание', pluralForm(21, forms) === 'приседание', pluralForm(21, forms));
check('22 → приседания', pluralForm(22, forms) === 'приседания', pluralForm(22, forms));
check('111 → приседаний', pluralForm(111, forms) === 'приседаний', pluralForm(111, forms));
check('без форм — запасное название', pluralForm(5, {}, 'штука') === 'штука');

const byUuid = new Map(catalog.map((e) => [e.uuid, e]));
const legs = training.trainingById('legs');
const legsLabel = compositionLabel(legs, (uuid) => byUuid.get(uuid));
check('повторы одного упражнения суммируются',
      legsLabel.startsWith('50 приседаний'), legsLabel);
check('удержания — секундами с родительным падежом',
      compositionLabel(training.trainingById('morning'), (uuid) => byUuid.get(uuid)).includes('20 с планки'),
      compositionLabel(training.trainingById('morning'), (uuid) => byUuid.get(uuid)));
check('состав не пустой у всех тренировок',
      training.trainings.every((t) => compositionLabel(t, (uuid) => byUuid.get(uuid)).length > 0));

// 12. запись повтора для окна replay
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'lunge').uuid, true);
const lms = Array.from({ length: 33 }, (_, i) => [i / 33, i / 66, 0, 0.9]);

// подменяем часы, чтобы пройти интервал записи (100 мс)
exercise.recognized = true;
const clockBackup = performance.now;
let clock = 0;
performance.now = () => { clock += 120; return clock; };

exercise._recordFrame(lms, { w: 640, h: 480 });
exercise._recordFrame(lms, { w: 640, h: 480 });
exercise._recordFrame(lms, { w: 640, h: 480 });
performance.now = clockBackup;

check('кадры пишутся с прореживанием', exercise.replayBuffer.length === 3,
      `кадров ${exercise.replayBuffer.length}`);
check('кадр — 33 точки, только x и y', exercise.replayBuffer[0].points.length === 66,
      `чисел в кадре ${exercise.replayBuffer[0].points.length}`);
check('у кадра есть время, поза и точность',
      typeof exercise.replayBuffer[0].t === 'number' && 'step' in exercise.replayBuffer[0]
      && 'alignment' in exercise.replayBuffer[0],
      JSON.stringify({ t: exercise.replayBuffer[0].t, step: exercise.replayBuffer[0].step }));
check('у кадра есть признак удержания позы и эталон',
      'holding' in exercise.replayBuffer[0] && 'target' in exercise.replayBuffer[0],
      JSON.stringify({ holding: exercise.replayBuffer[0].holding }));
check('время кадра растёт', exercise.replayBuffer[2].t > exercise.replayBuffer[0].t,
      `${exercise.replayBuffer[0].t} → ${exercise.replayBuffer[2].t}`);

exercise.saveReplay();
const lungeReps = exercise.replays.lunge;
check('повтор сохранён в записи упражнения',
      Boolean(lungeReps && lungeReps.reps[0] && lungeReps.reps[0].frames.length === 3),
      `записей ${lungeReps ? lungeReps.reps.length : 0}`);
check('у повтора есть время и длительность',
      typeof lungeReps.reps[0].at === 'string' && lungeReps.reps[0].durationMs > 0,
      `${lungeReps.reps[0].at} / ${lungeReps.reps[0].durationMs} мс`);
check('пропорции кадра запомнены', Math.abs(lungeReps.aspect - 4 / 3) < 0.01, `${lungeReps.aspect}`);
check('после сохранения буфер пуст', exercise.replayBuffer.length === 0);

// один-два кадра — не повтор: запись не создаётся
exercise._recordFrame(lms, { w: 640, h: 480 });
exercise.saveReplay();
check('обрезанная запись не попадает в список', exercise.replays.lunge.reps.length === 1,
      `записей ${exercise.replays.lunge.reps.length}`);

// смена упражнения чистит недописанный буфер
exercise._recordFrame(lms, { w: 640, h: 480 });
exercise.selectByUuid(catalog.find((e) => e.id === 'plank').uuid, true);
check('смена упражнения чистит буфер', exercise.replayBuffer.length === 0);

// 13. журнал поз: интервал удержания, а не только момент поимки
exercise.selectByUuid(catalog.find((e) => e.id === 'tree').uuid, true);
training.events = [];
exercise.running = true;
exercise.recognized = true;
exercise.phase = 'pose:1';
exercise.sequence = {
  step: 1, total: 3, progress: [1, 0.4, 0], caught: [true, false, false],
  names: ['Опорная нога', 'Стопа к бедру', 'Руки над головой'], hints: [], holds: [],
};

let poseClock = 1000;
const clockBackup2 = performance.now;
performance.now = () => poseClock;

// поза взята: интервал открывается
exercise._logPoseInterval();
poseClock += 1400;
// поза закрасилась (прогресс ушёл дальше) — интервал закрывается
exercise.sequence = { ...exercise.sequence, step: 2, progress: [1, 1, 0] };
exercise._logPoseInterval();

let holds = training.events.filter((e) => e.kind === 'hold');
check('интервал позы попал в журнал', holds.length === 1, `событий ${holds.length}`);
if (holds.length) {
  check('в записи номер и имя позы', holds[0].text.includes('поза 2/3') && holds[0].text.includes('Стопа к бедру'),
        holds[0].text);
  check('в записи длительность', holds[0].text.includes('1.4 с') && holds[0].ms === 1400,
        `${holds[0].text} / ${holds[0].ms}`);
  check('в записи время начала', typeof holds[0].from === 'string' && holds[0].from.length > 10,
        String(holds[0].from));
}

// дребезг короче порога в журнал не попадает
training.events = [];
exercise.sequence = { ...exercise.sequence, step: 0, progress: [0.2, 1, 0] };
exercise._logPoseInterval();
poseClock += 120;
exercise.sequence = { ...exercise.sequence, progress: [0, 1, 0] };
exercise._logPoseInterval();
check('короткое дёрганье не пишется', training.events.filter((e) => e.kind === 'hold').length === 0,
      `событий ${training.events.filter((e) => e.kind === 'hold').length}`);

// остановка камеры закрывает интервал
exercise.sequence = { ...exercise.sequence, step: 1, progress: [0, 1, 0] };
exercise._logPoseInterval();
poseClock += 900;
exercise.stopCamera();
holds = training.events.filter((e) => e.kind === 'hold');
check('остановка камеры закрывает интервал', holds.length === 1 && holds[0].ms === 900,
      `событий ${holds.length}${holds.length ? ', ' + holds[0].ms + ' мс' : ''}`);
performance.now = clockBackup2;
exercise.running = true;

// 14. таймлайн повтора: сегменты по позам, цвет по качеству, серое — без позы
const repFrames = [
  { t: 0, step: 0, alignment: 90 },
  { t: 100, step: 0, alignment: 80 },
  { t: 200, step: 1, alignment: 40 },
  { t: 300, step: 1, alignment: 30 },
  { t: 400, step: null, alignment: null },
  { t: 500, step: 2, alignment: 70 },
];
const segs = buildSegments(repFrames, ['Стойка', 'Присед', 'Возврат']);
check('четыре сегмента: три позы и кусок без позы', segs.length === 4, `сегментов ${segs.length}`);
check('имена сегментов по порядку',
      segs.map((s) => s.name).join('|') === 'Стойка|Присед|без позы|Возврат',
      segs.map((s) => s.name).join('|'));
check('качество сегмента — среднее по кадрам',
      segs[0].quality === 85 && segs[1].quality === 35, `${segs[0].quality} / ${segs[1].quality}`);
check('у сегмента без позы качества нет', segs[2].step === null && segs[2].quality === null,
      `${segs[2].step} / ${segs[2].quality}`);
check('длительности сегментов посчитаны',
      segs[0].durationMs === 100 && segs[1].durationMs === 100 && segs[3].durationMs === 1,
      segs.map((s) => s.durationMs).join(' / '));
check('цвет сегмента берётся из точности',
      accuracyStyle(segs[0].quality, 'bar') === 'bg-emerald-400'
      && accuracyStyle(segs[1].quality, 'bar') === 'bg-red-500',
      `${accuracyStyle(segs[0].quality, 'bar')} / ${accuracyStyle(segs[1].quality, 'bar')}`);
check('пустая запись — пустой таймлайн', buildSegments([]).length === 0);

// 15. таймлайн: серым остаётся время, когда человек не в позе
const holdFrames = [
  { t: 0, step: 0, holding: false, alignment: null },
  { t: 100, step: 0, holding: true, alignment: 90 },
  { t: 200, step: 0, holding: true, alignment: 80 },
  { t: 300, step: 1, holding: false, alignment: null },
  { t: 400, step: 1, holding: true, alignment: 40 },
];
const holdSegs = buildSegments(holdFrames, ['Стойка', 'Присед']);
check('сегменты: серый, поза, серый, поза', holdSegs.length === 4, `сегментов ${holdSegs.length}`);
check('серые участки без позы', holdSegs[0].step === null && holdSegs[2].step === null,
      `${holdSegs[0].step} / ${holdSegs[2].step}`);
check('позы в своих сегментах', holdSegs[1].step === 0 && holdSegs[3].step === 1,
      `${holdSegs[1].step} / ${holdSegs[3].step}`);
check('качество только у поз', holdSegs[1].quality === 85 && holdSegs[0].quality === null,
      `${holdSegs[1].quality} / ${holdSegs[0].quality}`);

// 15b. оценка повтора по записи: считаются только кадры удержания, позы весят одинаково.
// Данные — как в настоящей записи: 5.7 с, 40 кадров, из них 6 кадров удержания.
const slowRep = [
  ...Array.from({ length: 14 }, () => ({ step: 1, holding: false, alignment: 0 })),
  ...Array.from({ length: 12 }, () => ({ step: 0, holding: false, alignment: 27 })),
  ...Array.from({ length: 8 }, () => ({ step: 2, holding: false, alignment: 44 })),
  { step: 0, holding: true, alignment: 100 },
  { step: 0, holding: true, alignment: 100 },
  { step: 1, holding: true, alignment: 100 },
  { step: 2, holding: true, alignment: 100 },
  { step: 2, holding: true, alignment: 100 },
  { step: 2, holding: true, alignment: 100 },
];
const plainMean = Math.round(
  slowRep.reduce((sum, f) => sum + f.alignment, 0) / slowRep.length,
);
check('оценка «по всем кадрам» занижена переходами', plainMean <= 40, `среднее ${plainMean}%`);
check('оценка повтора — только кадры удержания, по позам', repScoreFromFrames(slowRep) === 100,
      `оценка ${repScoreFromFrames(slowRep)}% при ${plainMean}% по всем кадрам`);
// позы весят одинаково: три кадра по 100 против одного кадра по 40
const unequal = [
  { step: 0, holding: true, alignment: 100 },
  { step: 0, holding: true, alignment: 100 },
  { step: 0, holding: true, alignment: 100 },
  { step: 1, holding: true, alignment: 40 },
];
check('позы в оценке весят одинаково', repScoreFromFrames(unequal) === 70,
      `${repScoreFromFrames(unequal)} (100 и 40 → 70)`);
check('без кадров удержания оценки нет',
      repScoreFromFrames([{ step: 0, holding: false, alignment: 0 }]) === null
      && repScoreFromFrames([]) === null);
check('кадры без поля holding считаются удержанием', repScoreFromFrames(repFrames) === 63,
      `${repScoreFromFrames(repFrames)} (90/80 → 85, 40/30 → 35, 70 → 70)`);

// 15c. поза, пройденная между кадрами записи, всё равно видна в повторе.
// Реальный случай (повтор 3 «подъёма рук»): из 11 кадров фазы «руки в стороны»
// ни один не помечен удержанием, хотя счётчик позу поймал — запись идёт 10 раз
// в секунду, а поза держится 200 мс.
exercise.sequence = { step: 2, total: 3, holds: [400, 200, 700], names: ['Руки внизу', 'Руки в стороны', 'Руки вверх'] };
exercise.replayBuffer = [
  { t: 0, step: 1, holding: false, alignment: 48 },
  { t: 100, step: 1, holding: false, alignment: 52 },
  { t: 500, step: 1, holding: false, alignment: 73 },
  { t: 600, step: 1, holding: false, alignment: 84 },
];
const markedCount = exercise._markCaughtPose(1);
check('пойманная поза отмечается в записи', markedCount === 2, `кадров ${markedCount}`);
check('отмечены кадры последнего окна удержания',
      exercise.replayBuffer.map((f) => f.holding).join(',') === 'false,false,true,true',
      exercise.replayBuffer.map((f) => f.holding).join(','));
check('поза попала в оценку повтора по записи',
      repScoreFromFrames(exercise.replayBuffer) === 79,
      `${repScoreFromFrames(exercise.replayBuffer)} (без отметки было бы null)`);
const markedSegments = buildSegments(exercise.replayBuffer, ['Руки внизу', 'Руки в стороны', 'Руки вверх']);
check('поза попала в таймлайн повтора',
      markedSegments.some((s) => s.step === 1), JSON.stringify(markedSegments.map((s) => s.step)));
// без кадра с той же позой ничего не помечаем
exercise.replayBuffer = [{ t: 0, step: 2, holding: false, alignment: 10 }];
check('чужая поза не помечается', exercise._markCaughtPose(1) === 0);
exercise.replayBuffer = [];
check('пустая запись — нечего помечать', exercise._markCaughtPose(0) === 0);

// 15d. цвет скелета в повторе: точки и линии красятся по близости к эталону
const bodyPoints = new Array(66).fill(0.5);
const put = (i, x, y) => { bodyPoints[i * 2] = x; bodyPoints[i * 2 + 1] = y; };
put(0, 0.5, 0.18);
put(11, 0.44, 0.32); put(12, 0.56, 0.32);
put(13, 0.40, 0.42); put(14, 0.60, 0.42);
put(15, 0.38, 0.52); put(16, 0.62, 0.52);
put(23, 0.46, 0.55); put(24, 0.54, 0.55);
put(25, 0.45, 0.72); put(26, 0.55, 0.72);
put(27, 0.45, 0.90); put(28, 0.55, 0.90);
put(31, 0.44, 0.93); put(32, 0.56, 0.93);
const bodyLms = pointsToLandmarks(bodyPoints);
// эталон, построенный из самого человека: расхождения быть не должно
const bf = bodyFrame(bodyLms, 640, 480);
const sameTarget = TARGET_LANDMARKS.map((i) => bf.toBody([bodyLms[i][0] * 640, bodyLms[i][1] * 480]));
const perfect = poseLevels({ target: sameTarget }, bodyLms, 640, 480);
check('эталон совпал с человеком — все отрезки зелёные',
      [...perfect.links.values()].every((l) => l === 'close'),
      [...new Set(perfect.links.values())].join(','));
check('эталон совпал — все 13 точек зелёные',
      TARGET_LANDMARKS.every((i) => perfect.joints.get(i) === 'close'),
      JSON.stringify([...perfect.joints.entries()].slice(0, 4)));
check('точек вне эталона в карте нет', !perfect.joints.has(1) && !perfect.joints.has(31),
      `${perfect.joints.has(1)} / ${perfect.joints.has(31)}`);

// подняли правое запястье вверх (как в «руки вверх») — рука далеко от эталона,
// ноги и таз при этом остаются зелёными
const raised = bodyPoints.slice();
raised[16 * 2 + 1] = 0.14;      // запястье выше плеча
const raisedLms = pointsToLandmarks(raised);
const off = poseLevels({ target: sameTarget }, raisedLms, 640, 480);
check('ушедшая рука — красная', off.links.get('14-16') === 'far', off.links.get('14-16'));
check('точка запястья — тоже красная', off.joints.get(16) === 'far', off.joints.get(16));
check('ноги остались зелёными',
      off.links.get('23-25') === 'close' && off.links.get('25-27') === 'close',
      `${off.links.get('23-25')} / ${off.links.get('25-27')}`);
check('чужая рука не испортила вторую', off.links.get('13-15') === 'close', off.links.get('13-15'));
check('без эталона карты пустые',
      poseLevels({}, bodyLms, 640, 480).links.size === 0
      && poseLevels({ target: sameTarget }, null, 640, 480).joints.size === 0);

// пороги и углы
const rad = (d) => (d * Math.PI) / 180;
check('угол через 0°: 10° и 350° — это 20°', Math.round(angleDeg(rad(10), rad(350))) === 20,
      `${Math.round(angleDeg(rad(10), rad(350)))}°`);
check('угол 0° и 350° — это 10°', Math.round(angleDeg(0, rad(350))) === 10,
      `${Math.round(angleDeg(0, rad(350)))}°`);
check('угол не больше 180°', Math.round(angleDeg(rad(0), rad(180))) === 180,
      `${Math.round(angleDeg(rad(0), rad(180)))}°`);
check('границы уровней: 20° зелёный, 21° жёлтый, 46° красный',
      linkLevel(20) === 'close' && linkLevel(21) === 'mid' && linkLevel(46) === 'far',
      `${linkLevel(20)}/${linkLevel(21)}/${linkLevel(46)}`);
check('голова: 0.2 торса зелёная, 0.46 — красная',
      headLevel(0.2) === 'close' && headLevel(0.46) === 'far',
      `${headLevel(0.2)}/${headLevel(0.46)}`);

// 15e. живой скелет красится так же: зелёный — верно, жёлтый — неверно
// (переход градиентный), белый — то, что в эталоне не участвует
const liveSame = skeletonColours(sameTarget, bodyLms, 640, 480);
const scoredKeys = [...poseDeviation(sameTarget, bodyLms, 640, 480).links.keys()];
check('живой скелет: совпал с эталоном — все оцениваемые линии зелёные',
      scoredKeys.every((k) => liveSame.links.get(k) === 'rgb(52, 211, 153)'),
      [...new Set(scoredKeys.map((k) => liveSame.links.get(k)))].join(' | '));
check('живой скелет: точки эталона тоже зелёные',
      [...liveSame.joints.values()].every((c) => c === 'rgb(52, 211, 153)'),
      [...new Set(liveSame.joints.values())].join(' | '));
check('живой скелет: стопа→носок — белая (в эталоне такого ребра нет)',
      liveSame.links.get('27-31') === liveSame.irrelevant
      && !liveSame.joints.has(31),
      `${liveSame.links.get('27-31')} / ${liveSame.joints.has(31)}`);

const liveOff = skeletonColours(sameTarget, raisedLms, 640, 480);
check('живой скелет: ушедшая рука — жёлтая',
      liveOff.links.get('14-16') === 'rgb(251, 191, 36)', liveOff.links.get('14-16'));
check('живой скелет: ноги остались зелёными',
      liveOff.links.get('23-25') === 'rgb(52, 211, 153)', liveOff.links.get('23-25'));

// градиент: цвет между зелёным и жёлтым, а не рывком
const midT = rampColour(0.5);
check('градиент зелёный→жёлтый: середина — свой цвет',
      midT !== rampColour(0) && midT !== rampColour(1) && /^rgb\(/.test(midT), midT);
check('градиент: 0 — зелёный, 1 — жёлтый',
      rampColour(0) === 'rgb(52, 211, 153)' && rampColour(1) === 'rgb(251, 191, 36)'
      && rampColour(-3) === rampColour(0) && rampColour(7) === rampColour(1),
      `${rampColour(0)} / ${rampColour(1)}`);

// расхождение считается в градусах и переходит в цвет плавно: согнули руку
// в локте на 30° (это между «совпало» и «разошлось») — цвет промежуточный
function bendWrist(deg) {
  const k = (deg * Math.PI) / 180;
  const ex = bodyLms[14][0] * 640;
  const ey = bodyLms[14][1] * 480;
  const dx = bodyLms[16][0] * 640 - ex;
  const dy = bodyLms[16][1] * 480 - ey;
  const copy = bodyPoints.slice();
  copy[16 * 2] = (ex + dx * Math.cos(k) - dy * Math.sin(k)) / 640;
  copy[16 * 2 + 1] = (ey + dx * Math.sin(k) + dy * Math.cos(k)) / 480;
  return pointsToLandmarks(copy);
}
const bentLms = bendWrist(30);
const bentDeg = poseDeviation(sameTarget, bentLms, 640, 480).links.get('14-16');
const bentColour = skeletonColours(sameTarget, bentLms, 640, 480).links.get('14-16');
check('небольшой промах даёт промежуточный цвет',
      bentDeg > CLOSE_DEG_LIMIT && bentDeg < MID_DEG_LIMIT
      && bentColour !== rampColour(0) && bentColour !== rampColour(1),
      `${Math.round(bentDeg)}° → ${bentColour}`);
const small = poseDeviation(sameTarget, bendWrist(10), 640, 480).links.get('14-16');
check('промах меньше 20° остаётся зелёным',
      skeletonColours(sameTarget, bendWrist(10), 640, 480).links.get('14-16') === rampColour(0),
      `${Math.round(small)}° → зелёный`);

// 15f. рендерер видео действительно красит скелет этими цветами
globalThis.Path2D = class {
  moveTo() {} lineTo() {} arc() {} closePath() {} rect() {}
  quadraticCurveTo() {} bezierCurveTo() {}
};
function recordingCanvas() {
  const ops = [];
  const ctx = {
    strokeStyle: '', fillStyle: '', lineWidth: 1, globalAlpha: 1, lineCap: 'butt',
    beginPath() {}, moveTo() {}, lineTo() {}, arc() {}, closePath() {}, rect() {},
    save() {}, restore() {}, translate() {}, clearRect() {},
    fill() { ops.push(['fill', this.fillStyle]); },
    stroke() { ops.push(['stroke', this.strokeStyle]); },
  };
  return { width: 640, height: 480, ops, getContext: () => ctx };
}
const liveCanvas = recordingCanvas();
const renderer = createOverlayRenderer(liveCanvas);
renderer.frame(bodyLms, { figure: 'stand', joints: sameTarget });
const strokes = liveCanvas.ops.filter(([kind]) => kind === 'stroke').map(([, v]) => v);
const fills = liveCanvas.ops.filter(([kind]) => kind === 'fill').map(([, v]) => v);
check('рендерер видео рисует зелёные линии', strokes.includes('rgb(52, 211, 153)'),
      [...new Set(strokes)].join(' | '));
check('рендерер видео рисует зелёные точки', fills.includes('rgb(52, 211, 153)'),
      [...new Set(fills)].join(' | '));
check('рендерер видео оставляет белыми нерелевантные линии и точки',
      strokes.includes('rgba(255, 255, 255, 0.72)') && fills.includes('rgba(255, 255, 255, 0.85)'),
      `${strokes.includes('rgba(255, 255, 255, 0.72)')} / ${fills.includes('rgba(255, 255, 255, 0.85)')}`);

const offCanvas = recordingCanvas();
createOverlayRenderer(offCanvas).frame(raisedLms, { figure: 'stand', joints: sameTarget });
const offStrokes = offCanvas.ops.filter(([kind]) => kind === 'stroke').map(([, v]) => v);
check('рендерер видео: ушедшая рука жёлтая, ноги зелёные',
      offStrokes.includes('rgb(251, 191, 36)') && offStrokes.includes('rgb(52, 211, 153)'),
      [...new Set(offStrokes)].join(' | '));
// силуэт скрыт, а цвет всё равно считается по эталону
const noGhostCanvas = recordingCanvas();
createOverlayRenderer(noGhostCanvas).frame(bodyLms, { figure: 'stand', joints: sameTarget }, false);
const noGhostStrokes = noGhostCanvas.ops.filter(([kind]) => kind === 'stroke').map(([, v]) => v);
check('без силуэта скелет всё равно цветной', noGhostStrokes.includes('rgb(52, 211, 153)'),
      [...new Set(noGhostStrokes)].join(' | '));

// 15g. иконка упражнения на странице программы: белая фигура во второй позе,
// тренируемые части тела — зелёным
const iconFig = {
  shoulders: [[40, 34], [60, 34]], hip: [50, 58], head: [50, 22], headR: 9,
  elbows: [[34, 46], [66, 46]], wrists: [[30, 58], [70, 58]],
  knees: [[45, 74], [55, 74]], ankles: [[45, 90], [55, 90]], feet: 'front',
};
const plainIcon = figureToSvg(iconFig);
const whiteIcon = figureToSvg(iconFig, { monochrome: '#ffffff' });
const legsIcon = figureToSvg(iconFig, { monochrome: '#ffffff', highlight: ['legs'], accent: '#34d399' });
check('без опций фигура остаётся цветной',
      plainIcon.includes('#2E6B4C') && plainIcon.includes('#5A5FA8'),
      'палитра на месте');
check('иконка белая: палитровых цветов не осталось',
      whiteIcon.includes('#ffffff') && !whiteIcon.includes('#2E6B4C') && !whiteIcon.includes('#5A5FA8'),
      'белый + без палитры');
check('тренируемая часть зелёная, остальное белое',
      legsIcon.includes('#34d399') && legsIcon.includes('#ffffff') && !legsIcon.includes('#2E6B4C'),
      'ноги зелёные, корпус и руки белые');
check('руки тоже можно покрасить',
      figureToSvg(iconFig, { monochrome: '#ffffff', highlight: ['arms'] }).includes('#34d399'), 'акцент есть');

const iconBox = figureViewBox(iconFig).split(' ').map(Number);
check('viewBox иконки — по человечку', iconBox.length === 4 && iconBox[2] > 0 && iconBox[3] > 0,
      figureViewBox(iconFig));
const lyingFig = {
  shoulders: [[70, 55], [74, 58]], hip: [50, 60], head: [84, 54], headR: 8,
  elbows: [[60, 58], [62, 60]], wrists: [[52, 60], [50, 62]],
  knees: [[35, 62], [38, 64]], ankles: [[20, 62], [24, 64]], feet: 'side',
};
const lyingBox = figureViewBox(lyingFig).split(' ').map(Number);
check('лежащая поза: рамка шире, чем выше', lyingBox[2] > lyingBox[3],
      `${Math.round(lyingBox[2])}×${Math.round(lyingBox[3])}`);
check('части тела для акцента объявлены', BODY_PARTS.join(',') === 'legs,torso,arms', BODY_PARTS.join(','));

// 15h. мышцы: нагрузка на группы и цвет зоны
const resolveSpec = (uuid) => catalog.find((e) => e.uuid === uuid) || null;
const byId = (id) => training.trainings.find((t) => t.id === id);

const legsLoad = muscleLoad(byId('legs'), resolveSpec);
check('нагрузка: в «Ноги и ягодицы» сильнее всего квадрицепс',
      legsLoad.intensity.quads === 1 && legsLoad.intensity.glutes > 0.5,
      `quads=${legsLoad.intensity.quads} glutes=${legsLoad.intensity.glutes}`);
check('нагрузка: грудь в этом плане не грузится', legsLoad.intensity.chest === 0,
      `chest=${legsLoad.intensity.chest}`);
check('нагрузка: значения в 0…1',
      MUSCLE_IDS.every((id) => legsLoad.intensity[id] >= 0 && legsLoad.intensity[id] <= 1),
      `пик=${legsLoad.peak}`);

// статика без повторов тоже даёт нагрузку: объём удержания — секунды / 5
const PLANK_UUID = '81943aef-6936-5fa9-9362-96e39b85abb4';
const plankLoad = muscleLoad({ items: [{ kind: 'exercise', uuid: PLANK_UUID, seconds: 40 }] },
                             resolveSpec);
check('нагрузка: у планки сильнее всего пресс', plankLoad.intensity.abs === 1,
      `abs=${plankLoad.intensity.abs}`);
check('нагрузка: группы отсортированы по нагрузке',
      plankLoad.groups.every((g, i, arr) => i === 0 || arr[i - 1].load >= g.load),
      plankLoad.groups.slice(0, 3).map((g) => `${g.id}=${g.load}`).join(' '));

const burpeeLoad = muscleLoad(byId('burpee-ladder'), resolveSpec);
check('нагрузка: «Бёрпи лесенкой» считается по ступеням',
      burpeeLoad.peak > 0 && burpeeLoad.volume === 100,
      `пик=${burpeeLoad.peak}, объём=${burpeeLoad.volume}`);
check('нагрузка: берпи грузят прежде всего ноги', burpeeLoad.intensity.quads === 1,
      `quads=${burpeeLoad.intensity.quads}`);

// метрика «руки у пола»: по ней отличается присед с ладонями на полу от приседа без рук
const armBody = (wristY) => {
  const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.95]);
  lm[0] = [0.5, 0.18, 0, 0.95];                 // нос
  lm[11] = [0.44, 0.32, 0, 0.95]; lm[12] = [0.56, 0.32, 0, 0.95];
  lm[23] = [0.46, 0.60, 0, 0.95]; lm[24] = [0.54, 0.60, 0, 0.95];
  lm[25] = [0.46, 0.76, 0, 0.95]; lm[26] = [0.54, 0.76, 0, 0.95];
  lm[27] = [0.46, 0.92, 0, 0.95]; lm[28] = [0.54, 0.92, 0, 0.95];
  lm[13] = [0.40, 0.50, 0, 0.95]; lm[14] = [0.60, 0.50, 0, 0.95];
  lm[15] = [0.40, wristY, 0, 0.95]; lm[16] = [0.60, wristY, 0, 0.95];
  return lm;
};
const floorMetrics = computeMetrics(armBody(0.90), 640, 480);
check('метрика: ладони на полу — руки у пола',
      Math.abs(floorMetrics.hands_floor) < 0.25, String(floorMetrics.hands_floor));
const downMetrics = computeMetrics(armBody(0.52), 640, 480);
check('метрика: руки вдоль тела — далеко от пола', downMetrics.hands_floor > 0.9,
      String(downMetrics.hands_floor));

const broken = muscleLoad({ items: [{ kind: 'exercise', uuid: 'нет-такого', reps: 5 }] }, resolveSpec);
check('нагрузка: неизвестный uuid не ломает', broken.peak === 0 && broken.volume === 0,
      `пик=${broken.peak}`);
const weird = muscleLoad({ items: [{ kind: 'exercise', uuid: 'x', reps: 10 }] },
                         () => ({ muscles: { martian: 1, quads: 0.5 } }));
check('нагрузка: незнакомая группа игнорируется, известная считается',
      weird.intensity.martian === undefined && weird.intensity.quads === 1,
      `quads=${weird.intensity.quads}`);

check('цвет мышц: 0 — тёмно-серый, 1 — оранжевый',
      muscleColor(0) === 'rgb(71, 85, 105)' && muscleColor(1) === 'rgb(249, 115, 22)',
      `${muscleColor(0)} / ${muscleColor(1)}`);
check('цвет мышц: середина — свой оттенок',
      muscleColor(0.5) !== muscleColor(0) && muscleColor(0.5) !== muscleColor(1),
      muscleColor(0.5));
check('цвет мышц: мусор в пропсе не ломает', muscleColor(undefined) === muscleColor(0),
      muscleColor(undefined));

// 15i. «Отжимания лесенкой»: сто отжиманий ступенями вверх и вниз
const ladder = byId('pushup-ladder');
const rungs = ladder.items.filter((i) => i.kind === 'exercise').map((i) => i.reps);
check('лесенка: 19 ступеней', rungs.length === 19, `ступеней ${rungs.length}`);
check('лесенка: шаги 1→10 и обратно 10→1',
      rungs.join(',') === [...Array(10).keys()].map((i) => i + 1).join(',') + ',9,8,7,6,5,4,3,2,1',
      rungs.join(','));
check('лесенка: в сумме сто отжиманий', rungs.reduce((s, n) => s + n, 0) === 100,
      `сумма ${rungs.reduce((s, n) => s + n, 0)}`);
check('лесенка: все пункты — одно упражнение',
      new Set(ladder.items.filter((i) => i.kind === 'exercise').map((i) => i.uuid)).size === 1,
      ladder.items[0].uuid);

// 15i1b. берпи: руки на полу в приседе и руки над головой в прыжке
const burpeeSpec = catalog.find((e) => e.id === 'burpee');
const burpeePose = (id) => (burpeeSpec.poses || []).find((pose) => pose.id === id) || {};
check('берпи: присед ловится только по согнутым коленям',
      JSON.stringify(burpeePose('squat').when) === JSON.stringify({ knee_max: 120 }),
      JSON.stringify(burpeePose('squat').when));
check('берпи: второй присед — те же условия',
      JSON.stringify(burpeePose('squat2').when) === JSON.stringify({ knee_max: 120 }),
      JSON.stringify(burpeePose('squat2').when));
check('берпи: в приседе не важны ни руки, ни наклон корпуса',
      burpeePose('squat').when?.hands_floor_max === undefined
      && burpeePose('squat').when?.trunk_max === undefined,
      JSON.stringify(burpeePose('squat').when));
check('берпи: прыжок — прямые колени и руки над головой, наклон не важен',
      burpeePose('stand2').when?.knee_min >= 160
      && burpeePose('stand2').when?.hands_overhead_min > 0
      && burpeePose('stand2').when?.trunk_max === undefined,
      JSON.stringify(burpeePose('stand2').when));
// условия проверяются на метриках: присед без рук на полу и «просто поднятые руки» не проходят
const squatPose = burpeePose('squat');
const jumpPose = burpeePose('stand2');
const metricsOf = (extra) => ({ knee: 110, trunk: 40, hands_floor: 1.2, hands_overhead: -1.0, ...extra });
check('берпи: присед засчитывается и с руками вверху, и с ладонями на полу',
      PoseSequenceCounter.poseMatches(squatPose, metricsOf({}))
      && PoseSequenceCounter.poseMatches(squatPose, metricsOf({ hands_floor: 0.15 })),
      'руки не влияют');
check('берпи: присед с недостаточно согнутыми коленями не засчитывается',
      !PoseSequenceCounter.poseMatches(squatPose, metricsOf({ knee: 140 })),
      'knee=140');
const jumpMetrics = { knee: 170, trunk: 10, hands_floor: 1.4, hands_overhead: -1.0 };
check('берпи: стойка с руками вдоль тела — не прыжок',
      !PoseSequenceCounter.poseMatches(jumpPose, jumpMetrics), JSON.stringify(jumpMetrics));
check('берпи: руки над головой и полное выпрямление — прыжок',
      PoseSequenceCounter.poseMatches(jumpPose, { ...jumpMetrics, hands_overhead: 0.6 }),
      'hands_overhead=0.6');
check('берпи: полусогнутые ноги при руках вверху — не прыжок',
      !PoseSequenceCounter.poseMatches(jumpPose, { ...jumpMetrics, knee: 150, hands_overhead: 0.6 }),
      'knee=150');
check('берпи: прыжок с наклоном корпуса всё равно прыжок',
      PoseSequenceCounter.poseMatches(jumpPose, { ...jumpMetrics, trunk: 60, hands_overhead: 0.6 }),
      'trunk=60');

// регрессия: на 6 к/с кадр идёт 166 мс, и удержание 200 мс двумя кадрами не набиралось —
// прыжок терялся, а счётчик решал, что человек вернулся в стойку и сбрасывал повтор
const burpeeCycle = (dt, jumpFrames) => {
  const counter = new PoseSequenceCounter(burpeeSpec, { target: () => null, figures: {} });
  const frames = {
    stand: { knee: 170, trunk: 10, hands_floor: 1.4, hands_overhead: -1.2 },
    squat: { knee: 110, trunk: 45, hands_floor: 0.2, hands_overhead: -1.6 },
    plank: { knee: 160, trunk: 80, hands_floor: 0.1, hands_overhead: -1.8 },
    jump: { knee: 170, trunk: 8, hands_floor: 1.9, hands_overhead: 0.8 },
  };
  const plan = [['stand', 2], ['squat', 2], ['plank', 2], ['squat', 2], ['jump', jumpFrames]];
  let t = 0;
  for (const [name, count] of plan) {
    for (let i = 0; i < count; i += 1) {
      counter.update(t, frames[name]);
      t += dt;
    }
  }
  return counter;
};
const fastFps = burpeeCycle(166, 2);          // 6 к/с: прыжок всего на двух кадрах
check('берпи: прыжок засчитывается на 6 к/с (два кадра)',
      fastFps.reps === 1, `повторов ${fastFps.reps}`);
check('берпи: из-за прыжка повтор не откатывается назад',
      fastFps.step === 0 && fastFps.reps === 1,
      `шаг ${fastFps.step}, повторов ${fastFps.reps}`);
// прыжок засчитывается по одному кадру: hold_ms 0, удержание не нужно
const shortJump = burpeeCycle(166, 1);
check('берпи: одного кадра прыжка хватает для повтора',
      shortJump.reps === 1, `повторов ${shortJump.reps}`);
check('берпи: прыжок не требует удержания', burpeePose('stand2').hold_ms === 0,
      `hold_ms ${burpeePose('stand2').hold_ms}`);
check('берпи: стойка не совпадает с позой прыжка',
      !PoseSequenceCounter.poseMatches(burpeePose('stand'),
        { knee: 170, trunk: 10, hands_floor: 1.9, hands_overhead: 0.8 }),
      'руки над головой — это не стойка');

// фазы берпи быстрые: приседы и планка держат 200 мс, прыжок — один кадр
check('берпи: приседы и планка держат по 200 мс',
      ['stand', 'squat', 'plank', 'squat2']
        .every((id) => burpeePose(id).hold_ms === 200),
      ['stand', 'squat', 'plank', 'squat2']
        .map((id) => burpeePose(id).hold_ms).join('/'));

/* Инвариант счётчика: ожидаемая поза никогда не бывает закрашенной.
   Раньше сброс ставил шаг на вторую позу и оставлял её «выполненной» — счётчик ждал позу,
   которую сам же отменил, и со стороны это выглядело как «поза засчитана и пропущена». */
const counterRun = (plan, dt) => {
  let prevCaught = [];
  const counter = new PoseSequenceCounter(burpeeSpec, { target: () => null, figures: {} });
  const frames = {
    stand: { knee: 170, trunk: 10, hands_floor: 1.4, hands_overhead: -1.2 },
    squat: { knee: 110, trunk: 45, hands_floor: 0.2, hands_overhead: -1.6 },
    plank: { knee: 160, trunk: 80, hands_floor: 0.1, hands_overhead: -1.8 },
    jump: { knee: 170, trunk: 8, hands_floor: 1.9, hands_overhead: 0.8 },
  };
  const violations = [];
  let t = 0;
  let prevStep = 0;
  let prevReps = 0;
  for (const [name, framesCount] of plan) {
    for (let i = 0; i < framesCount; i += 1) {
      counter.update(t, frames[name]);
      if (counter.step > 0 && (counter.progress[counter.step] || 0) >= 1) {
        violations.push(`${name}: шаг ${counter.step} уже закрашен`);
      }
      // назад внутри повтора не ходим: шаг уменьшается только когда повтор засчитан
      const repDone = counter.reps > prevReps;
      if (!repDone && counter.step < prevStep) {
        violations.push(`${name}: шаг откатился ${prevStep}→${counter.step}`);
      }
      // отметка выполненной позы не снимается до конца повтора
      if (!repDone) {
        for (let k = 0; k < counter.caught.length; k += 1) {
          if (prevCaught[k] && !counter.caught[k]) {
            violations.push(`${name}: с позы ${k + 1} снята отметка`);
          }
        }
      }
      // ожидаемая поза отмеченной не бывает
      if (counter.step < counter.caught.length && counter.caught[counter.step]) {
        violations.push(`${name}: ожидаемая поза ${counter.step + 1} отмечена выполненной`);
      }
      prevStep = counter.step;
      prevReps = counter.reps;
      prevCaught = counter.caught.slice();
      t += dt;
    }
  }
  return { counter, violations };
};
const normal = counterRun([['stand', 3], ['squat', 3], ['plank', 3], ['squat', 3], ['jump', 3]], 166);
check('счётчик: за нормальный повтор ожидаемая поза ни разу не была закрашена',
      normal.violations.length === 0 && normal.counter.reps === 1,
      `${normal.counter.reps} повторов, нарушений ${normal.violations.length}`);

/* Вернулись в стойку, не докончив повтор. Раньше здесь срабатывал сброс: шаг ехал назад,
   а отметки снимались. По правилу «внутри повтора назад не ходим» счётчик просто ждёт
   ту позу, до которой дошёл. */
const abandoned = counterRun([['stand', 3], ['squat', 3], ['stand', 3]], 166);
check('счётчик: возврат в стойку не откатывает повтор',
      abandoned.counter.step === 2 && abandoned.counter.reps === 0,
      `шаг ${abandoned.counter.step}, повторов ${abandoned.counter.reps}`);
check('счётчик: выполненное остаётся выполненным',
      abandoned.counter.caught[0] === true && abandoned.counter.caught[1] === true,
      abandoned.counter.caught.map((v) => (v ? 1 : 0)).join(''));
check('счётчик: ожидаемая поза не отмечена выполненной',
      abandoned.counter.caught[2] === false,
      abandoned.counter.caught.map((v) => (v ? 1 : 0)).join(''));
check('счётчик: инварианты шага и отметок не нарушены',
      abandoned.violations.length === 0, `нарушений ${abandoned.violations.length}`);

// фаза пропущена и человек продолжает двигаться: ждём её, не перескакивая вперёд
const stuck = counterRun([['stand', 3], ['squat', 3], ['jump', 4]], 166);
check('счётчик: неотловленную позу не пропускает вперёд',
      stuck.counter.step === 2 && stuck.counter.reps === 0,
      `шаг ${stuck.counter.step} (${stuck.counter.poses[stuck.counter.step]?.name}), повторов ${stuck.counter.reps}`);

/* Стартовая поза может повторяться в цикле: планка → касание правой → планка → касание
   левой → планка. Возврат в неё — фаза повтора, а не срыв: иначе упражнение не засчитать. */
const tapSpec = catalog.find((e) => e.id === 'plank_tap');
const tapRun = (() => {
  const counter = new PoseSequenceCounter(tapSpec, { target: () => null, figures: {} });
  const pl = { trunk: 80, knee: 160, elbow: 160, elbow_l: 160, elbow_r: 160, wrist_span: 0.6 };
  const tapR = { ...pl, elbow_r: 100, wrist_span: 0.2 };
  const tapL = { ...pl, elbow_l: 100, wrist_span: 0.2 };
  const plan = [[pl, 3], [tapR, 3], [pl, 3], [tapL, 3], [pl, 3]];
  let t = 0;
  let maxCaught = 0;
  for (const [m, frames] of plan) {
    for (let i = 0; i < frames; i += 1) {
      counter.update(t, m);
      t += 100;
      maxCaught = Math.max(maxCaught, counter.caught.filter(Boolean).length);
    }
  }
  counter.maxCaught = maxCaught;
  return counter;
})();
check('стартовая поза в середине цикла: повтор засчитывается',
      tapRun.reps === 1, `повторов ${tapRun.reps}`);
check('стартовая поза в середине цикла: все позы дошли отмеченными',
      tapRun.maxCaught === tapRun.poses.length - 1 && tapRun.reps === 1,
      `максимум отмечено ${tapRun.maxCaught} из ${tapRun.poses.length}`);

// таймаута на шаг нет: неотловленная поза просто ждётся, круг сам не сбрасывается
const waiting = (() => {
  const counter = new PoseSequenceCounter(burpeeSpec, { target: () => null, figures: {} });
  const stand = { knee: 170, trunk: 10, hands_floor: 1.4, hands_overhead: -1.2 };
  const squat = { knee: 110, trunk: 45, hands_floor: 0.2, hands_overhead: -1.6 };
  const stend = { knee: 170, trunk: 60, hands_floor: 1.0, hands_overhead: -1.0 };
  let t = 0;
  let warned = null;
  for (const [m, frames] of [[stand, 3], [squat, 3], [stend, 90]]) {   // 90 кадров ≈ 15 с
    for (let i = 0; i < frames; i += 1) {
      const [events] = counter.update(t, m);
      for (const e of events) if (e.type === 'warn' && e.code === 'timeout') warned = e;
      t += 166;
    }
  }
  return { warned, step: counter.step, reps: counter.reps };
})();
check('счётчик: «слишком долго» больше не появляется',
      waiting.warned === null, String(waiting.warned && waiting.warned.msg));
check('счётчик: без отловленной позы повтор не сбрасывается',
      waiting.reps === 0 && waiting.step === 2,
      `повторов ${waiting.reps}, шаг ${waiting.step}`);

// 15i2. «Бёрпи лесенкой»: сто берпи ступенями 1 → 10 → 1
const burpeeLadder = byId('burpee-ladder');
const burpeeRungs = burpeeLadder.items.filter((i) => i.kind === 'exercise').map((i) => i.reps);
check('бёрпи-лесенка: девятнадцать ступеней', burpeeRungs.length === 19,
      `ступеней ${burpeeRungs.length}`);
check('бёрпи-лесенка: шаги 1→10 и обратно 10→1',
      burpeeRungs.join(',') === '1,2,3,4,5,6,7,8,9,10,9,8,7,6,5,4,3,2,1',
      burpeeRungs.join(','));
check('бёрпи-лесенка: в сумме сто берпи',
      burpeeRungs.reduce((s, n) => s + n, 0) === 100,
      `сумма ${burpeeRungs.reduce((s, n) => s + n, 0)}`);
check('бёрпи-лесенка: все пункты — одно упражнение (mono)',
      new Set(burpeeLadder.items.filter((i) => i.kind === 'exercise').map((i) => i.uuid)).size === 1 &&
        burpeeLadder.tags.includes('mono'),
      burpeeLadder.tags.join(','));

const ladderLoad = muscleLoad(ladder, resolveSpec);
check('лесенка: нагрузка уходит в грудь и трицепс',
      ladderLoad.intensity.chest === 1 && ladderLoad.intensity.triceps > 0.7,
      `chest=${ladderLoad.intensity.chest} triceps=${ladderLoad.intensity.triceps}`);

// 15j. теги тренировок: подписи фильтра и отбор
check('категории: три подписи в порядке плиток',
      TRAINING_TAGS.map((t) => t.label).join(',') === 'Зарядка,Силовые,Моно',
      TRAINING_TAGS.map((t) => t.label).join(','));
check('категории: у каждой есть адрес и она не пустая',
      TRAINING_TAGS.every((t) => t.slug && t.id) &&
        TRAINING_TAGS.every((t) => trainingsByTag(training.trainings, t.id).length > 0),
      TRAINING_TAGS.map((t) => `${t.slug}:${trainingsByTag(training.trainings, t.id).length}`).join(' '));
check('теги: у каждой тренировки есть известный тег',
      training.trainings.every((t) => (t.tags || []).length
        && t.tags.every((x) => TRAINING_TAGS.some((tag) => tag.id === x))),
      training.trainings.filter((t) => !(t.tags || []).length).map((t) => t.id).join(',') || 'все с тегами');
check('теги: пустой фильтр показывает всё',
      trainingsByTag(training.trainings, '').length === training.trainings.length,
      `${trainingsByTag(training.trainings, '').length}`);
check('теги: «Зарядка» — утренняя и суставы',
      trainingsByTag(training.trainings, 'warmup').map((t) => t.id).sort().join(',')
        === 'morning,warmup-joints',
      trainingsByTag(training.trainings, 'warmup').map((t) => t.id).join(','));
check('теги: «Силовые» — круговая и ноги',
      trainingsByTag(training.trainings, 'strength').map((t) => t.id).sort().join(',')
        === 'full-body,legs',
      trainingsByTag(training.trainings, 'strength').map((t) => t.id).join(','));
check('теги: «Моно» — две лесенки',
      trainingsByTag(training.trainings, 'mono').map((t) => t.id).sort().join(',')
        === 'burpee-ladder,pushup-ladder',
      trainingsByTag(training.trainings, 'mono').map((t) => t.id).join(','));
check('теги: неизвестный тег даёт пусто', trainingsByTag(training.trainings, 'нет-такого').length === 0);

// 15k. план по пунктам: ступени лесенки — отдельные строки
const ladderRun = { id: 'pushup-ladder', index: 0, done: { 0: 1, 2: 2 }, finishedAt: null };
const steps = planRows(ladder, ladderRun, resolveSpec, 1);
const stepRows = steps.filter((r) => r.kind === 'exercise');
check('план: девятнадцать ступеней отдельными строками', stepRows.length === 19,
      `строк ${stepRows.length}`);
check('план: дозы ступеней 1…10…1',
      stepRows.map((r) => r.amount).join(',') === '1,2,3,4,5,6,7,8,9,10,9,8,7,6,5,4,3,2,1',
      stepRows.map((r) => r.amount).join(','));
check('план: сделанные ступени помечены',
      stepRows[0].done && stepRows[1].done && !stepRows[2].done,
      stepRows.slice(0, 3).map((r) => `${r.amount}:${r.done}`).join(' '));
check('план: текущий пункт подсвечен', stepRows[0].current && !stepRows[1].current,
      `current у ${stepRows[0].index}`);
check('план: смещение повторов растёт по ступеням',
      stepRows.slice(0, 3).map((r) => r.repOffset).join(',') === '0,1,3',
      stepRows.slice(0, 3).map((r) => r.repOffset).join(','));
check('план: номер повтора для записи = смещение + номер',
      stepRows[2].repOffset === 3 && stepRows[0].repOffset === 0,
      `offset=${stepRows[2].repOffset}`);

// раунды: в каталоге таких тренировок нет, поэтому собираем программу на месте —
// проверяем сам обход плана, а не конкретный файл тренировки
const SQUAT_UUID = '38e233f3-b32c-5fc1-8ac0-87b2ef9165bb';
const PUSHUP_UUID = 'e26dc99e-1a50-593b-9233-eae252661938';
const roundTraining = {
  id: 'rounds-demo',
  uuid: 'rounds-demo',
  title: 'Раунды (проверка)',
  tags: ['strength'],
  rounds: 3,
  items: [
    { kind: 'exercise', uuid: SQUAT_UUID, reps: 15, round: 1 },
    { kind: 'exercise', uuid: PUSHUP_UUID, reps: 10, round: 1 },
    { kind: 'rest', seconds: 90, round: 1 },
    { kind: 'exercise', uuid: SQUAT_UUID, reps: 15, round: 2 },
    { kind: 'rest', seconds: 90, round: 2 },
    { kind: 'exercise', uuid: SQUAT_UUID, reps: 15, round: 3 },
  ],
};

const roundRows = planRows(roundTraining, { index: 0, done: {}, finishedAt: null }, resolveSpec, 0);
check('план: у программ с раундами есть заголовки',
      roundRows.filter((r) => r.kind === 'round').length === 3
      && roundRows[0].number === 1,
      JSON.stringify(roundRows.filter((r) => r.kind === 'round').map((r) => r.number)));

// один обход плана на два экрана: опции меняют только строки перерывов и счёт текущего пункта
const roundFull = planRows(roundTraining, { index: 1, done: { 0: 15 }, finishedAt: null },
  resolveSpec, { withRests: true, currentReps: 7 });
const rests = roundFull.filter((r) => r.kind === 'rest');
check('план: опция withRests добавляет перерывы', rests.length === 2
      && rests[0].seconds === 90, rests.map((r) => r.seconds).join(','));
check('план: перерыв стоит после упражнений своего раунда',
      roundFull.findIndex((r) => r.kind === 'rest') > roundFull.findIndex((r) => r.kind === 'exercise'),
      roundFull.slice(0, 5).map((r) => r.kind).join(' '));
const current = roundFull.find((r) => r.kind === 'exercise' && r.current);
check('план: опция currentReps считает текущий подход',
      current && current.doneReps === 7 && current.filled === 7,
      current ? `doneReps=${current.doneReps}` : 'нет текущего пункта');
check('план: карточка получает spec для иконки и описания',
      roundFull.filter((r) => r.kind === 'exercise').every((r) => r.spec && r.spec.name),
      'ок');

// 15m. строки «упражнения с прогрессом» и записи повторов — чистые модули
const freeRows = trackedRows({ exercises: catalog, tracked: [], planItems: [], activeId: 'squat' });
check('каталог: строка на каждое упражнение', freeRows.length === catalog.length,
      `${freeRows.length} из ${catalog.length}`);
check('каталог: открытое упражнение помечено', freeRows.find((r) => r.exerciseId === 'squat')?.active === true,
      freeRows.filter((r) => r.active).map((r) => r.exerciseId).join(','));

const presetPlan = [
  { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 3 },
  { kind: 'rest', seconds: 20 },
  { kind: 'exercise', uuid: 'e26dc99e-1a50-593b-9233-eae252661938', reps: 5 },
];
const planTracked = [{ exerciseId: 'pushup', exerciseUuid: '', timeMs: 90000, timeLabel: '1:30',
  accuracy: 74, reps: 4, repScores: [70, 80], sets: 1, uuid: 'e26dc99e-1a50-593b-9233-eae252661938' }];
const planAgg = trackedRows({ exercises: catalog, tracked: planTracked, planItems: presetPlan, resolve: resolveSpec });
check('тренировка: два пункта одного упражнения — одна строка', planAgg.length === 1,
      `${planAgg.length}`);
check('тренировка: цель складывается по пунктам', planAgg[0].targetReps === 8,
      `targetReps=${planAgg[0].targetReps}`);
check('тренировка: прогресс приходит из трекинга', planAgg[0].reps === 4 && planAgg[0].timeLabel === '1:30',
      `${planAgg[0].reps} / ${planAgg[0].timeLabel}`);
check('полоска: сегмент на повтор цели', segmentCount({ targetReps: 8 }) === 8
      && segmentCount({ reps: 0 }) === 1 && segmentCount({ targetReps: 100 }) === 40,
      `${segmentCount({ targetReps: 8 })} / ${segmentCount({ reps: 0 })} / ${segmentCount({ targetReps: 100 })}`);
check('полоска: счётчик «сделано/цель»', countLabel({ reps: 4, targetReps: 8 }) === '4/8'
      && countLabel({ reps: 4, targetReps: 0 }) === '4',
      `${countLabel({ reps: 4, targetReps: 8 })} / ${countLabel({ reps: 4, targetReps: 0 })}`);

const frames = [
  { t: 0, step: 0, holding: true, alignment: 90 },
  { t: 100, step: 0, holding: true, alignment: 80 },
  { t: 200, step: 1, holding: true, alignment: 60 },
  { t: 300, step: 1, holding: false, alignment: 5 },
];
const replaysMap = { pushup: { reps: [{ frames, aspect: 4 / 3 }] } };
check('запись: оценка считается по кадрам удержания', recordedScore(replaysMap, 'pushup', 0) === 73,
      `${recordedScore(replaysMap, 'pushup', 0)}`);
check('запись: кадры повтора находятся', hasRecording(replaysMap, 'pushup', 0)
      && !hasRecording(replaysMap, 'pushup', 1), 'ок');
check('сегмент: не сделано — тёмный и не открывается',
      repSegment(replaysMap, 'pushup', 0, false).class === REP_IDLE
      && repSegment(replaysMap, 'pushup', 0, false).has === false, 'ок');
check('сегмент: сделан без записи — светлый', repSegment(replaysMap, 'squat', 0, true).class === REP_UNSCORED,
      repSegment(replaysMap, 'squat', 0, true).class);
check('сегмент: сделано с записью — цвет по точности и запись открывается',
      repSegment(replaysMap, 'pushup', 0, true).class === accuracyStyle(73, 'bar')
      && repSegment(replaysMap, 'pushup', 0, true).has === true,
      repSegment(replaysMap, 'pushup', 0, true).class);
check('сегмент: без кадров берётся сохранённая оценка',
      repSegment({}, 'squat', 0, true, 42).class === accuracyStyle(42, 'bar'),
      repSegment({}, 'squat', 0, true, 42).class);

// 15n. меню тренировки: JSON-выгрузка, «Забыть» и «Начать заново» работают в сторе
const morningJson = trainingJson(byId('morning'), resolveSpec);
check('JSON: схема и заголовок', morningJson.schema === 'fitaura.training/v1'
      && morningJson.id === 'morning' && morningJson.title === 'Утренняя зарядка',
      `${morningJson.schema} / ${morningJson.title}`);
check('JSON: пункт на каждое упражнение и перерыв',
      morningJson.items.filter((i) => i.kind === 'exercise').length === 4
      && morningJson.items.filter((i) => i.kind === 'rest').length === 3,
      `${morningJson.items.filter((i) => i.kind === 'exercise').length} упражнений`);
check('JSON: у упражнений есть имена и дозы (повторы или секунды)',
      morningJson.items.filter((i) => i.kind === 'exercise')
        .every((i) => i.name && ((i.reps || 0) > 0 || (i.seconds || 0) > 0)),
      morningJson.items.filter((i) => i.kind === 'exercise')
        .map((i) => `${i.name}×${i.reps || i.seconds + ' с'}`).join(', '));
check('JSON: UUID упражнений на месте', /^[0-9a-f-]{36}$/.test(morningJson.items[0].uuid),
      morningJson.items[0].uuid);
check('JSON: без каталога остаются только uuid',
      trainingJson(byId('burpee-ladder'), null).items[0].name === null,
      String(trainingJson(byId('burpee-ladder'), null).items[0].name));

// скачивание: подменяем браузерные объекты и смотрим, что файл получил имя и JSON внутри
const saved = { Blob: globalThis.Blob, URL: globalThis.URL, document: globalThis.document };
const clicks = [];
globalThis.Blob = class { constructor(parts, options) { this.parts = parts; this.type = options && options.type; } };
globalThis.URL = { createObjectURL: (blob) => { clicks.blob = blob; return 'blob:fitaura'; }, revokeObjectURL: () => {} };
globalThis.document = {
  body: { appendChild: () => {} },
  createElement: () => ({ click() { clicks.push(this); }, remove() {}, href: '', download: '', rel: '' }),
};
const text = downloadJson('fitaura-morning.json', morningJson);
check('скачивание: имя файла с .json', clicks.length === 1 && clicks[0].download === 'fitaura-morning.json',
      clicks.length ? clicks[0].download : 'клика нет');
check('скачивание: в файл ушёл JSON', clicks[0].href === 'blob:fitaura'
      && JSON.parse(text).items.length === morningJson.items.length, `${text.length} символов`);
globalThis.Blob = saved.Blob;
globalThis.URL = saved.URL;
globalThis.document = saved.document;

// «Забыть»: убирает прогон и статистику упражнений плана
training.run = { id: 'morning', uuid: 'u', title: 'Утренняя зарядка', index: 1, done: { 0: 12 }, finishedAt: null };
training.entries = [
  { exerciseId: 'arm_raise', name: 'Подъём рук', sets: [], active: true, tracked: {} },
  { exerciseId: 'squat', name: 'Приседания', sets: [], active: false, tracked: {} },
];
training.forgetTraining('morning', ['arm_raise']);
check('забыть: прогон этой тренировки стёрт', training.run === null, String(training.run));
check('забыть: статистика упражнений плана ушла',
      training.entries.length === 1 && training.entries[0].exerciseId === 'squat',
      training.entries.map((e) => e.exerciseId).join(','));

// «Забыть» чужой тренировки прогон не трогает
training.run = { id: 'legs', uuid: 'l', title: 'Ноги и ягодицы', index: 0, done: {}, finishedAt: null };
training.forgetTraining('morning', []);
check('забыть: чужой прогон остаётся', training.run && training.run.id === 'legs',
      training.run ? training.run.id : 'null');

// «Начать заново»: свежий прогон с первого упражнения, статистика остаётся
const beforeEntries = training.entries.length;
training.run = { id: 'burpee-ladder', uuid: 'b', title: 'Бёрпи лесенкой', index: 5,
  done: { 0: 3, 2: 4 }, finishedAt: null };
training.events = ['старое событие'];
const fresh = training.restartRun(byId('burpee-ladder'));
check('заново: прогон начинается с первого пункта', fresh.index === 0 && Object.keys(fresh.done).length === 0,
      `index=${fresh.index}`);
check('заново: статистика упражнений не пропала', training.entries.length === beforeEntries
      && training.events.length === 2, `entries=${training.entries.length}`);

// 16. запись начинается с появления человека в кадре
exercise.selectByUuid(catalog.find((e) => e.id === 'lunge').uuid, true);
exercise.replayBuffer = [];
exercise.recognized = false;
exercise._recordFrame(Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9]), { w: 640, h: 480 });
check('без человека в кадре кадры не пишутся', exercise.replayBuffer.length === 0,
      `кадров ${exercise.replayBuffer.length}`);

const clockBackup3 = performance.now;
let clock3 = 1e13;  // с запасом: recordAt помнит время из прошлых блоков
performance.now = () => { clock3 += 200; return clock3; };
exercise.recognized = true;          // человек появился
exercise.replayBuffer = [];
exercise._recordFrame(Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9]), { w: 640, h: 480 });
exercise._recordFrame(Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9]), { w: 640, h: 480 });
const afterAppear = exercise.replayBuffer.length;
exercise.recognized = false;         // ушёл из кадра — запись отбрасывается
exercise._recordFrame(Array.from({ length: 33 }, () => [0.5, 0.5, 0, 0.9]), { w: 640, h: 480 });
performance.now = clockBackup3;
check('после появления кадры пишутся', afterAppear === 2, `кадров ${afterAppear}`);
check('ушёл из кадра — буфер очищен', exercise.replayBuffer.length === 0,
      `кадров ${exercise.replayBuffer.length}`);
exercise.recognized = true;

// 17. силуэт эталона: только когда видно голову, колени и руки
exercise.running = true;
exercise.parts = { head: true, knees: true, arms: true, arm: true };
check('голова, колени и руки видны — силуэт показываем', exercise.silhouetteVisible === true);

exercise.parts = { head: true, knees: true, arms: false, arm: true };
check('сбоку видна одна рука — силуэт показываем', exercise.silhouetteVisible === true,
      `parts=${JSON.stringify(exercise.parts)}`);

exercise.parts = { head: false, knees: true, arms: true, arm: true };
check('головы нет — силуэт скрыт', exercise.silhouetteVisible === false);

exercise.parts = { head: true, knees: false, arms: true, arm: true };
check('коленей нет — силуэт скрыт', exercise.silhouetteVisible === false);

exercise.parts = { head: true, knees: true, arms: false, arm: false };
check('рук нет — силуэт скрыт', exercise.silhouetteVisible === false);

exercise.parts = { head: true, knees: true, arms: true, arm: true };
exercise.running = false;
check('камера выключена — силуэт скрыт', exercise.silhouetteVisible === false);
exercise.running = true;
exercise.parts = {};

// 18. точность: среднее, уровни, цвета — в одном модуле accuracy.js
check('среднее по кадрам', meanAccuracy(430, 5) === 86, String(meanAccuracy(430, 5)));
check('среднее округляется', meanAccuracy(172, 2) === 86, String(meanAccuracy(172, 2)));
check('без кадров точности нет', meanAccuracy(0, 0) === null && meanAccuracy(10, 0) === null,
      String(meanAccuracy(10, 0)));
check('мусор вместо счётчика — null', meanAccuracy(10, undefined) === null, String(meanAccuracy(10)));

check('уровни: 80 и выше — high', accuracyLevel(80) === 'high' && accuracyLevel(100) === 'high');
check('уровни: 50…79 — mid', accuracyLevel(50) === 'mid' && accuracyLevel(79) === 'mid');
check('уровни: ниже 50 — low', accuracyLevel(49) === 'low' && accuracyLevel(0) === 'low');
check('нет значения — none', accuracyLevel(null) === 'none' && accuracyLevel(undefined) === 'none');

check('цвет текста по уровню',
      accuracyStyle(90, 'text') === 'text-emerald-400' && accuracyStyle(10, 'text') === 'text-red-400',
      accuracyStyle(90, 'text'));
check('цвет полоски по уровню', accuracyStyle(60, 'bar') === 'bg-amber-400', accuracyStyle(60, 'bar'));
check('цвет обводки (кольцо) по уровню', accuracyStyle(90, 'ring') === '#56d9a0', accuracyStyle(90, 'ring'));
check('без значения — серый', accuracyStyle(null, 'text') === 'text-slate-500' && accuracyStyle(null, 'ring') === '#64748b');
check('заливка полоски ограничена 0…100',
      accuracyFill(150) === 100 && accuracyFill(-10) === 0 && accuracyFill(null) === 0,
      `${accuracyFill(150)} / ${accuracyFill(-10)} / ${accuracyFill(null)}`);
check('подпись «86%» и «—»', accuracyLabel(86) === '86%' && accuracyLabel(null) === '—',
      `${accuracyLabel(86)} / ${accuracyLabel(null)}`);

// варианты авторской подсказки позы: строка или список, список идёт по кругу
check('подсказка позы: строкой тоже работает', poseHint('Выпрямите руки', 2) === 'Выпрямите руки',
      poseHint('Выпрямите руки', 2));
const rotation = [0, 1, 2, 3, 4].map((i) => poseHint(['а', 'б', 'в'], i)).join('');
check('подсказка позы: варианты идут по кругу', rotation === 'абваб', rotation);
check('подсказка позы: пустой список — пусто', poseHint([], 0) === '', poseHint([], 0));
// «вернитесь в кадр»: пять вариантов, выбор случайный
check('фраз «вас не видно» — пять', VISIBILITY_LINES.length === 5, String(VISIBILITY_LINES.length));
check('фраза выбирается по случайному числу',
      [0, 0.2, 0.4, 0.6, 0.8].map((r) => visibilityLine(() => r)).join('|') === VISIBILITY_LINES.join('|'),
      [0, 0.2, 0.4, 0.6, 0.8].map((r) => visibilityLine(() => r)).join('|'));
check('крайнее значение random не выходит за список',
      visibilityLine(() => 0.999) === VISIBILITY_LINES[4], visibilityLine(() => 0.999));
const pushupSpec = catalog.find((e) => e.id === 'pushup');
const pushupHints = (pushupSpec.poses || []).flatMap((pose) => (Array.isArray(pose.hint) ? pose.hint : [pose.hint]));
for (const phrase of ['Примите упор лёжа', 'Выпрямите руки', 'Выпрямите ноги', 'Опуститесь вниз', 'Поднимитесь вверх']) {
  check(`отжимания: подсказка «${phrase}»`, pushupHints.includes(phrase), pushupHints.join(' / '));
}

/* Подсказки — инструкция к текущей позе, а не «сдвиньте точку левого колена левее».
   По координате сустава непонятно, что делать; человеку нужно движение целиком. */
/* Подсказка звучит только после 4 с в текущей позе: раньше человек не успевал принять
   положение, а голос уже начинал поправлять. Отсчёт идёт от момента, когда поза стала
   текущей, и начинается заново на каждой следующей позе. */
const hintMarks = (spec, metricsAt, frames, dt = 166) => {
  const counter = new PoseSequenceCounter(spec, { target: () => null, figures: {} });
  const marks = [];
  let t = 0;
  for (let i = 0; i < frames; i += 1) {
    const [events] = counter.update(t, metricsAt(t, i));
    for (const e of events) if (e.type === 'hint') marks.push({ t, msg: e.msg });
    t += dt;
  }
  return { marks, counter };
};
const mismatch = { knee: 160, trunk: 80, hands_floor: 0.1, hands_overhead: -1.8 };  // человек в планке
const waitFour = hintMarks(burpeeSpec, () => mismatch, 40);      // ≈ 6.6 с
check('подсказка ждёт 4 с в текущей позе',
      waitFour.marks.length >= 1 && waitFour.marks[0].t >= 4000 && waitFour.marks[0].t <= 4200,
      waitFour.marks.map((m) => m.t).join(','));
check('раньше 4 с подсказок нет',
      waitFour.marks.every((m) => m.t >= 4000), waitFour.marks.map((m) => m.t).join(','));

// поза взята — отсчёт подсказки начинается заново для следующей позы
const caughtAt = [];
const sequenceOfPoses = (t) => {
  // первые кадры — стойка (поза 0), дальше человек уходит в планку, а ждут уже «Присед»
  if (caughtAt.length === 0) return { knee: 170, trunk: 10, hands_floor: 1.4, hands_overhead: -1.2 };
  return mismatch;
};
const afterCatch = hintMarks(burpeeSpec, sequenceOfPoses, 60);
const firstPose = afterCatch.counter.poses[0];
check('после пойманной позы подсказка отсчитывается от новой позы',
      afterCatch.marks.length >= 1 && afterCatch.marks[0].t >= 4000,
      afterCatch.marks.map((m) => m.t).join(','));
check('счётчик подсказок начинается заново на новой позе',
      afterCatch.counter.hintCount <= afterCatch.marks.length + 1,
      `подсказок ${afterCatch.counter.hintCount}, событий ${afterCatch.marks.length}`);

const hintRun = (spec, metrics, frames, dt = 166) => {
  const counter = new PoseSequenceCounter(spec, { target: () => null, figures: {} });
  const said = [];
  let t = 0;
  for (let i = 0; i < frames; i += 1) {
    const [events] = counter.update(t, metrics);
    for (const e of events) if (e.type === 'hint') said.push(e.msg);
    t += dt;
  }
  return said;
};
const burpeeHints = burpeeSpec.poses.flatMap((pose) => (Array.isArray(pose.hint) ? pose.hint : [pose.hint]));
const saidBurpee = hintRun(burpeeSpec, { knee: 160, trunk: 80, hands_floor: 0.1, hands_overhead: -1.8 }, 60);
check('подсказка говорит инструкцию к позе',
      saidBurpee.length > 0 && burpeeHints.includes(saidBurpee[0]),
      saidBurpee.join(' / '));
check('подсказок «сдвиньте точку» больше нет',
      saidBurpee.every((line) => !/сдвиньте|точку/i.test(line)),
      saidBurpee.join(' / '));
const pushupSaid = hintRun(pushupSpec, { knee: 170, trunk: 20, elbow: 170 }, 120);
check('варианты инструкции идут по кругу', pushupSaid.length >= 2 && pushupSaid[0] !== pushupSaid[1],
      pushupSaid.join(' / '));
check('варианты инструкции — из файла упражнения',
      pushupSaid.every((line) => pushupHints.includes(line)), pushupSaid.join(' / '));

// инструкция есть у каждой позы: подсказки по отклонению больше не подстрахуют
const silent = catalog.flatMap((spec) => (spec.poses || [])
  .filter((pose) => !(Array.isArray(pose.hint) ? pose.hint.filter(Boolean).length : (pose.hint || '').trim()))
  .map((pose) => `${spec.name}: ${pose.name}`));
check('у каждой позы есть инструкция', silent.length === 0, silent.join(', '));

// 19. счёт повторов голосом — по-русски, как и подсказки
check('1 → один', ruNumber(1) === 'один', ruNumber(1));
check('2 → два', ruNumber(2) === 'два', ruNumber(2));
check('11 → одиннадцать', ruNumber(11) === 'одиннадцать', ruNumber(11));
check('21 → двадцать один', ruNumber(21) === 'двадцать один', ruNumber(21));
check('40 → сорок', ruNumber(40) === 'сорок', ruNumber(40));
check('99 → девяносто девять', ruNumber(99) === 'девяносто девять', ruNumber(99));
check('105 → сто пять', ruNumber(105) === 'сто пять', ruNumber(105));
check('0 → ноль', ruNumber(0) === 'ноль', ruNumber(0));

// 19b. ведение тренировки: название упражнения в начале и «Продолжаем. Отжимания»
check('начало упражнения — просто название', leadPhrase('Отжимания') === 'Отжимания',
      leadPhrase('Отжимания'));
check('после отдыха — «Продолжаем. Отжимания»',
      leadPhrase('Отжимания', true) === 'Продолжаем. Отжимания', leadPhrase('Отжимания', true));
check('без названия — «Продолжаем»', leadPhrase('', true) === 'Продолжаем' && leadPhrase() === '');
check('название не дублирует точку', leadPhrase('Планка.', true) === 'Продолжаем. Планка.');

/* Модель голоса в jsc не запустить (Pyodide и ONNX живут только в браузере), поэтому
   в тесте вместо неё заглушка: она запоминает тексты, которые просят сказать. Здесь
   проверяем ровно то, что принадлежит приложению, — какие фразы уходят в озвучку,
   в каком порядке и что отчёт о голосе честно описывает путь «локальная модель». */
const spoken = globalThis.__said || (globalThis.__said = []);
await warmVoice();
check('голос: модель на месте, путь локальный', voiceReport().path === 'local',
      voiceReport().path);
spoken.length = 0;
sayExercise('Отжимания');
sayContinue('Планка');
sayRest();
sayExercise('');
check('речь: название, «Продолжаем. Планка», «Перерыв»',
      spoken[0] === 'Отжимания' && spoken[1] === 'Продолжаем. Планка' && spoken[2] === 'Перерыв'
      && spoken.length === 3, spoken.join(' | '));

// 19b-жест. Скрещённые руки: узнаём позу, а не «руки где-то есть»
const body = (wrists) => {
  const lm = [];
  for (let i = 0; i < 33; i += 1) lm.push([0.5, 0.5, 0, 0.95]);
  /* Человек стоит лицом к камере, поэтому его левые точки (11, 23) в кадре правее. */
  lm[11] = [0.60, 0.32, 0, 0.95];       // левое плечо
  lm[12] = [0.40, 0.32, 0, 0.95];       // правое плечо
  lm[23] = [0.56, 0.60, 0, 0.95];       // левый таз
  lm[24] = [0.44, 0.60, 0, 0.95];       // правый таз
  lm[15] = wrists[0];
  lm[16] = wrists[1];
  return lm;
};
/* Скрещено = кисти поменялись местами: левая ушла к правому плечу (в кадре — левее),
   правая — к левому. Плечи в этом скелете: левое 0.60, правое 0.40. */
const crossed = [[0.44, 0.44, 0, 0.95], [0.56, 0.44, 0, 0.95]];
check('скрещённые руки узнаются', armsCrossed(body(crossed)) === true);
check('руки вдоль тела — не жест',
      armsCrossed(body([[0.58, 0.55, 0, 0.95], [0.42, 0.55, 0, 0.95]])) === false);
check('руки разведены в стороны — не жест',
      armsCrossed(body([[0.90, 0.45, 0, 0.95], [0.10, 0.45, 0, 0.95]])) === false);
check('одна рука скрещена, вторая нет — не жест',
      armsCrossed(body([[0.44, 0.44, 0, 0.95], [0.42, 0.44, 0, 0.95]])) === false);
check('кисти выше плеч — не жест',
      armsCrossed(body([[0.44, 0.20, 0, 0.95], [0.56, 0.20, 0, 0.95]])) === false);
check('кисти ниже таза — не жест',
      armsCrossed(body([[0.44, 0.70, 0, 0.95], [0.56, 0.70, 0, 0.95]])) === false);
check('невидимая кисть — не жест',
      armsCrossed(body([[0.44, 0.44, 0, 0.1], [0.56, 0.44, 0, 0.95]])) === false);
check('жест держат 3 секунды — это нажатие паузы', CROSSED_HOLD_MS === 3000,
      String(CROSSED_HOLD_MS));

// 19c. ракурс и видимость: голос говорит, что сделать, а не «не тот ракурс»
const squatSpec = catalog.find((s) => s.id === 'squat');
const kneesSpec = catalog.find((s) => s.id === 'high_knees');
check('приседания требуют вид сбоку — «встаньте боком к камере»',
      viewPhrase(squatSpec, { basis: 'hip_line' }) === 'Встаньте боком к камере',
      viewPhrase(squatSpec, { basis: 'hip_line' }));
check('фронтальное упражнение и человек боком — «встаньте лицом к камере»',
      viewPhrase(kneesSpec, { basis: 'image' }) === 'Встаньте лицом к камере',
      viewPhrase(kneesSpec, { basis: 'image' }));
check('ракурс верный — подсказки нет',
      viewPhrase(squatSpec, { basis: 'image' }) === squatSpec.view_hint
      && viewPhrase(kneesSpec, { basis: 'hip_line' }) === kneesSpec.view_hint);
check('направление не угадывается — общая фраза про кадр',
      viewPhrase({ requires_basis: 'image' }, null) === 'Встаньте так, чтобы вас было видно целиком',
      viewPhrase({ requires_basis: 'image' }, null));

// подсказка про кадр приходит на каждом кадре, а говорится один раз
exercise.running = true;
exercise.recognized = false;
exercise.warn = { code: 'view', msg: 'Встаньте боком, чтобы были видны оба колена и стопы',
  say: 'Встаньте боком к камере' };
check('подсказка про кадр видна на экране', exercise.frameHint.startsWith('Встаньте боком'),
      exercise.frameHint);
spoken.length = 0;
for (let i = 0; i < 5; i += 1) {
  exercise._warnSpoken({ code: 'view', say: 'Встаньте боком к камере' });
}
check('подсказка про кадр не говорится на каждом кадре',
      spoken.filter((line) => line === 'Встаньте боком к камере').length === 1,
      spoken.join(' | '));
spoken.length = 0;
exercise.warn = null;                        // кадр в порядке — состояние сброшено
exercise._apply({ detected: false, recognized: false, state: { warn: null }, events: [] });
exercise._warnSpoken({ code: 'view', say: 'Встаньте лицом к камере' });
check('после хорошего кадра новый сбой звучит сразу',
      spoken.filter((line) => line === 'Встаньте лицом к камере').length === 1, spoken.join(' | '));
check('пустой кадр: подсказка не про технику',
      exercise.frameHint === '' || exercise.frameHint.startsWith('Встаньте'),
      exercise.frameHint);

// 19d. речь: отмена — не поломка, а своё решение экрана
spoken.length = 0;
sayExercise('Отжимания');
stopSpeaking();                          // ушли с экрана: фразу сняли мы сами
check('отмена фразы проговаривается через stopSpeaking', spoken.length === 1, spoken.join(' | '));
check('отмена не считается поломкой звука', voiceReport().problem === '',
      `problem=${voiceReport().problem}`);
const report = voiceReport();
check('отчёт о голосе: путь, выбранный голос и состояние',
      report.path === 'local' && ['F', 'M'].includes(report.voice) && report.voiceLabel
      && typeof report.worked === 'boolean' && report.stage === 'ready',
      JSON.stringify(report));

// 19e. фраза, которая действительно дошла до динамиков, помечает звук рабочим
spoken.length = 0;
sayExercise('Проверка звука');
await null;
await null;
check('после фразы звук считается рабочим', voiceReport().worked === true,
      JSON.stringify(voiceReport()));
check('фраза ушла в модель', spoken.includes('Проверка звука'), spoken.join(' | '));

// 19f. нажатие указателем рукой звук не открывает — и это не молчание, а подсказка
globalThis.navigator = { userActivation: { isActive: false, hasBeenActive: false } };
spoken.length = 0;
const handClick = unlockByButton();
check('клик рукой не считается жестом', handClick === false, String(handClick));
check('после клика рукой экран знает причину', voiceReport().problem === 'no-gesture',
      voiceReport().problem);
check('после клика рукой фраза не отправляется в синтезатор', spoken.length === 0,
      spoken.join(' | '));
globalThis.navigator.userActivation.hasBeenActive = true;
const mouseClick = unlockByButton();
check('настоящий клик открывает звук', mouseClick === true && spoken.includes('Звук включён'),
      spoken.join(' | '));
check('после настоящего клика причина снята', voiceReport().problem === '',
      voiceReport().problem);

// 20. звук: высота тона растёт с номером позы, тон звучит только пока поза закрашивается
const freqs = [0, 1, 2, 3, 4].map((step) => poseFreq(step));
check('тон позы растёт: 2 выше 1, 3 выше 2 и так далее',
      freqs.every((f, i) => i === 0 || f > freqs[i - 1]),
      freqs.join(' < '));
check('за пределами гаммы высота не улетает',
      poseFreq(99) === poseFreq(5) && poseFreq(-3) === poseFreq(0),
      `${poseFreq(-3)} / ${poseFreq(99)}`);

exercise.running = true;
exercise.recognized = true;
exercise.phase = 'pose:1';
exercise.sequence = { step: 1, progress: [1, 0.4, 0], total: 3, caught: [true, false, false] };
check('поза закрашивается — тон звучит на её ноте', exercise.holdingStep === 1,
      `поза=${exercise.holdingStep}`);

exercise.sequence = { step: 1, progress: [1, 0, 0], total: 3, caught: [true, false, false] };
check('поза не взята — тишина', exercise.holdingStep === null, `поза=${exercise.holdingStep}`);

exercise.sequence = { step: 2, progress: [1, 1, 1], total: 3, caught: [true, true, true] };
exercise.phase = 'done:2';
check('окно после повтора — тишина', exercise.holdingStep === null, `поза=${exercise.holdingStep}`);

exercise.phase = 'pose:2';
exercise.sequence = { step: 2, progress: [1, 1, 0.7], total: 3, caught: [true, true, false] };
check('дошли до третьей позы — тон её ноты', exercise.holdingStep === 2,
      `поза=${exercise.holdingStep}`);

exercise.recognized = false;
check('тело не распознано — тишина', exercise.holdingStep === null, `поза=${exercise.holdingStep}`);
exercise.recognized = true;
exercise.running = false;
check('камера выключена — тишина', exercise.holdingStep === null, `поза=${exercise.holdingStep}`);
exercise.running = true;

// асана принята: все позы закрашены, статус done — тон гаснет
exercise.phase = 'done';
exercise.sequence = { step: 0, progress: [1, 1, 1], total: 3, caught: [true, true, true], status: 'done' };
check('асана принята — тишина', exercise.holdingStep === null, `поза=${exercise.holdingStep}`);

// 21. трекинг: время выполнения и точность по упражнениям.
// Точность считается только по кадрам, где человек держит позу (третий аргумент —
// номер позы). Кадры перехода в среднее не попадают: там сервер честно отдаёт 0,
// и раньше эти нули разбавляли оценку до ~30% у правильно сделанного упражнения.
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'squat').uuid, true);
training.track(90, 500, 0);
training.track(70, 500, 0);
let rows = training.trackedExercises;
check('время выполнения копится по кадрам', rows[0].timeMs === 1000, `timeMs=${rows[0].timeMs}`);
check('точность позы — среднее по кадрам удержания', rows[0].accuracy === 80, `accuracy=${rows[0].accuracy}`);
check('время подписано как м:сс', rows[0].timeLabel === '0:01', rows[0].timeLabel);

// кадры между позами (poseStep = null) время копят, а точность — нет
training.track(0, 500, null);
const noPose = training.trackedExercises[0];
check('переход между позами не портит точность', noPose.accuracy === 80, `accuracy=${noPose.accuracy}`);
check('переход между позами добавляет время', noPose.timeMs === 1500, `timeMs=${noPose.timeMs}`);

// переключились на другое упражнение — у него своя строка
exercise.selectByUuid(catalog.find((e) => e.id === 'pushup').uuid, true);
training.track(50, 1000, 1);
rows = training.trackedExercises;
check('два упражнения — две строки', rows.length === 2, `строк ${rows.length}`);
check('активное упражнение сверху', rows[0].exerciseId === 'pushup' && rows[0].active,
      `${rows[0].exerciseId}/${rows[0].active}`);
check('у прошлого упражнения свои цифры', rows[1].exerciseId === 'squat' && rows[1].timeMs === 1500,
      `${rows[1].exerciseId}/${rows[1].timeMs}`);
check('точность второго упражнения', rows[0].accuracy === 50, `accuracy=${rows[0].accuracy}`);

// мусорные dt не ломают счётчики: отрицательное не уменьшает, огромное режется секундой
const beforeMs = rows[0].timeMs;
training.track(null, -5000, null);
check('отрицательный dt не уменьшает время', training.trackedExercises[0].timeMs === beforeMs,
      `${training.trackedExercises[0].timeMs}`);
training.track(null, 60000, null);
check('слишком большой dt режется секундой', training.trackedExercises[0].timeMs === beforeMs + 1000,
      `${training.trackedExercises[0].timeMs}`);

const total = training.trackedTotal;
check('итог: общее время', total.timeMs === 3500 && total.timeLabel === '0:04',
      `${total.timeMs}/${total.timeLabel}`);
check('итог: средняя по упражнениям', total.accuracy === 65, `accuracy=${total.accuracy}`);
check('итог: число строк', total.rows === 2, `rows=${total.rows}`);

// сброс тренировки очищает и трекинг
training.reset();
check('после сброса список пуст', training.trackedExercises.length === 0,
      `строк ${training.trackedExercises.length}`);

// 22. качество каждого повтора: среднее по позам этого повтора
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'squat').uuid, true);
training.track(90, 100, 0);
training.track(90, 100, 0);
training.recordRep(1);
training.track(60, 100, 1);
training.recordRep(2);
let squatRow = training.trackedExercises.find((r) => r.exerciseId === 'squat');
check('оценка повтора — средняя по его позам',
      JSON.stringify(squatRow.repScores) === JSON.stringify([90, 60]),
      JSON.stringify(squatRow.repScores));
check('счётчик повторов не меняется от трекинга', squatRow.reps === 2, `reps=${squatRow.reps}`);

// позы в повторе весят одинаково: 3 кадра в лёгкой позе не перебивают 1 кадр в трудной
training.track(100, 100, 0);
training.track(100, 100, 0);
training.track(100, 100, 0);
training.track(40, 100, 1);
training.track(40, 100, 1);
training.track(40, 100, 1);
training.track(0, 100, null);       // переход — не в счёт
training.recordRep(3);
squatRow = training.trackedExercises.find((r) => r.exerciseId === 'squat');
check('позы в повторе весят одинаково (100 и 40 → 70)', squatRow.repScores[2] === 70,
      `оценка=${squatRow.repScores[2]}`);

// точность упражнения — тоже среднее по позам, а не по кадрам:
// поза 0 = (90+90+100+100+100)/5 = 96, поза 1 = (60+40+40+40)/4 = 45 → 71
check('точность упражнения — среднее по позам', squatRow.accuracy === 71,
      `accuracy=${squatRow.accuracy}`);

// точность по позам для плиток: [поза 0, поза 1]
const perPose = training.poseAccuracy;
check('точность по позам отдаётся плиткам', JSON.stringify(perPose) === JSON.stringify([96, 45]),
      JSON.stringify(perPose));

// повтор без кадров удержания — оценка null, а не ложный ноль
training.track(0, 100, null);
training.recordRep(4);
squatRow = training.trackedExercises.find((r) => r.exerciseId === 'squat');
check('повтор без оценки даёт null', squatRow.repScores[3] === null, JSON.stringify(squatRow.repScores));

// оценки живут в записи упражнения и переживают переключение
exercise.selectByUuid(catalog.find((e) => e.id === 'pushup').uuid, true);
training.track(70, 100, 0);
training.recordRep(5);
const squatAgain = training.trackedExercises.find((r) => r.exerciseId === 'squat');
check('оценки прошлого упражнения сохранились',
      JSON.stringify(squatAgain.repScores) === JSON.stringify([90, 60, 70, null]),
      JSON.stringify(squatAgain.repScores));

// 22b. кадры перехода не портят точность: _apply передаёт в трекинг номер позы,
// которую человек держит (или null, если он между позами)
training.reset();          // чистая запись: оценки предыдущего блока не мешают
training.leaveRun();
exercise.selectByUuid(catalog.find((e) => e.id === 'squat').uuid, true);
exercise.running = true;
exercise.recognized = true;
const frameReply = (alignment, step, progress, phase) => ({
  detected: true,
  recognized: true,
  parts: { head: true, knees: true, arms: true },
  body: { head: 0.9, legs: 0.9, arm_l: 0.9, arm_r: 0.9 },
  metrics: {},
  state: {
    alignment,
    phase: phase || `pose:${step}`,
    reps: 0,
    sequence: {
      step,
      total: 3,
      caught: [false, false, false],
      progress: [0, 0, 0].map((_, i) => (i === step ? progress : 0)),
      names: ['Стойка', 'Присед', 'Возврат'],
      hints: ['', '', ''],
      holds: [400, 2500, 400],
      status: 'running',
    },
  },
});
exercise._apply(frameReply(93, 0, 0.7));
check('кадр в позе — точность в кольце есть', exercise.liveAccuracy === 93, `live=${exercise.liveAccuracy}`);
check('кадр в позе — точность легла в позу 0',
      JSON.stringify(training.poseAccuracy) === JSON.stringify([93]),
      JSON.stringify(training.poseAccuracy));
// в списке строки появляются после первого кадра с ненулевым dt — здесь его нет
training.currentEntry.tracked.timeMs = 300;
exercise._apply(frameReply(93, 0, 0.8));
const heldRow = () => training.trackedExercises.find((r) => r.exerciseId === 'squat');
check('кадр в позе — точность попала в упражнение', heldRow().accuracy === 93,
      `accuracy=${heldRow().accuracy}`);
exercise._apply(frameReply(0, 1, 0));
check('кадр между позами — кольцо молчит', exercise.liveAccuracy === null, `live=${exercise.liveAccuracy}`);
check('кадр между позами не портит точность', heldRow().accuracy === 93,
      `accuracy=${heldRow().accuracy}`);
exercise._apply(frameReply(0, 1, 0, 'done:0'));
check('окно после повтора не считается удержанием', exercise.liveAccuracy === null,
      `live=${exercise.liveAccuracy}`);

/* Поза взята — подсказка к ней обрывается: и голос, и плашка. Договаривать команду
   человеку, который её уже выполнил, нельзя: он слышит инструкцию к тому, что сделал.
   Кадр берём без удержания (progress 0), чтобы не портить накопленную точность. */
const hintUi = useUiStore();
hintUi.showHint('Поднимите руки вверх');
exercise.hint = 'Поднимите руки вверх';
exercise._apply({
  ...frameReply(0, 0, 0),
  events: [{ type: 'pose', index: 0, name: 'Стойка', of: 3, rep: 1 }],
});
check('пойманная поза гасит подсказку на экране', hintUi.hintText === '', hintUi.hintText);
check('пойманная поза гасит подсказку в сторе', exercise.hint === '', exercise.hint);
check('после пойманной позы подсказка больше не «активна»',
      hintUi.hintActive() === false, String(hintUi.hintActive()));

// 22c. Рамка по краям: при съёмке сбоку дальняя рука закрыта корпусом, и её «не видно» —
// норма. Бока красятся по одной, передней руке; у фронтальных — каждый за свою.
const levelsOf = (body) => {
  exercise.body = body;
  return JSON.stringify(exercise.frameLevels);
};
const hiddenFarArm = { head: 0.92, legs: 0.9, arm_l: 0.16, arm_r: 0.93, arm: 0.93 };
check('рамка: боком — обе стороны по передней руке',
      levelsOf(hiddenFarArm) === '{"top":"high","bottom":"high","left":"high","right":"high"}',
      levelsOf(hiddenFarArm));
exercise.selectByUuid(catalog.find((e) => e.id === 'arm_raise').uuid, true);
check('рамка: фронтально — закрытая рука краснеет',
      levelsOf(hiddenFarArm) === '{"top":"high","bottom":"high","left":"bad","right":"high"}',
      levelsOf(hiddenFarArm));
check('рамка: без поля «передняя рука» считаем по лучшей из пары',
      levelsOf({ head: 0.92, legs: 0.9, arm_l: 0.16, arm_r: 0.93 })
        === '{"top":"high","bottom":"high","left":"bad","right":"high"}',
      levelsOf({ head: 0.92, legs: 0.9, arm_l: 0.16, arm_r: 0.93 }));

const failing = results.filter((r) => !r.ok);

// 23. каждый файл тренировки проходится по шагам целиком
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

// 24. история прошедших тренировок: вечная ссылка по uuid и снимок итогов
clearRecords();
check('история: дата по-русски', formatDate('2026-06-12T18:40:00') === '12 июня 2026',
      formatDate('2026-06-12T18:40:00'));
check('история: день и месяц без года',
      formatDayMonth('2026-06-12T18:40:00') === '12 июня', formatDayMonth('2026-06-12T18:40:00'));
check('история: время с ведущим нулём', formatTime('2026-06-12T08:05:00') === '08:05',
      formatTime('2026-06-12T08:05:00'));
check('история: дата и время одной строкой',
      formatDateTime('2026-06-12T18:40:00') === '12 июня 2026 в 18:40',
      formatDateTime('2026-06-12T18:40:00'));
check('история: битая дата — прочерк, а не «Invalid Date»',
      formatDate('не дата') === '—' && formatDate(null) === '—', formatDate('не дата'));
check('история: длительность словами', formatDuration(23 * 60 * 1000 + 5000) === '23 мин 5 сек',
      formatDuration(23 * 60 * 1000 + 5000));
check('история: нулевая длительность — прочерк', formatDuration(0) === '—', formatDuration(0));

const ladderSpec = training.trainings.find((t) => t.id === 'pushup-ladder');
const ladderDone = {};
ladderSpec.items.forEach((item, i) => { if (item.kind === 'exercise') ladderDone[i] = item.reps || 1; });
const historyRun = {
  id: ladderSpec.id, uuid: ladderSpec.uuid, title: ladderSpec.title, index: 0,
  startedAt: '2026-06-12T18:40:00', finishedAt: '2026-06-12T19:03:00', done: ladderDone,
};
training.entries = [{
  exerciseId: 'pushup', name: 'Отжимания', unit: 'reps', active: false,
  sets: [{ reps: 100 }],
  tracked: { timeMs: 614000, poses: { 0: { sum: 91, count: 1 } }, repPoses: {},
    repScores: [91], repTimes: [1800, 2600] },
}];
const ladderRecord = buildRecord({ training: ladderSpec, run: historyRun, store: training,
  resolve: resolveSpec });
check('история: снимок помнит uuid тренировки',
      ladderRecord.uuid === ladderSpec.uuid, ladderRecord.uuid);
check('история: снимок помнит дни начала и конца',
      ladderRecord.startedAt === historyRun.startedAt && ladderRecord.finishedAt === historyRun.finishedAt,
      `${ladderRecord.startedAt} → ${ladderRecord.finishedAt}`);
check('история: длительность считается по датам',
      Math.round(elapsedMsOf(ladderRecord) / 60000) === 23,
      String(Math.round(elapsedMsOf(ladderRecord) / 60000)));
check('история: в снимке одна строка на упражнение с суммой повторов',
      ladderRecord.rows.length === 1 && ladderRecord.rows[0].done === 100,
      `${ladderRecord.rows.length} строк, ${ladderRecord.rows[0] && ladderRecord.rows[0].done} повторов`);
check('история: точность и нагрузка попали в снимок',
      ladderRecord.accuracy === 91 && (ladderRecord.load.chest || 0) > 0,
      `точность ${ladderRecord.accuracy}, грудь ${ladderRecord.load.chest}`);

saveRecord(ladderRecord);
check('история: ссылка находится по uuid',
      Boolean(findRecord(ladderSpec.uuid)), 'uuid');
check('история: ссылка находится и по id тренировки',
      Boolean(findRecord(ladderSpec.id)), 'id');

// повторный проход той же тренировки заменяет снимок: в списке одна карточка
const secondRecord = { ...ladderRecord, finishedAt: '2026-06-13T09:00:00' };
saveRecord(secondRecord);
check('история: повторный проход заменяет прошлый снимок',
      listRecords().filter((r) => r.uuid === ladderSpec.uuid).length === 1,
      String(listRecords().length));
check('история: свежий снимок первый в списке',
      findRecord(ladderSpec.uuid).finishedAt === secondRecord.finishedAt,
      findRecord(ladderSpec.uuid).finishedAt);

const otherSpec = training.trainings.find((t) => t.id === 'morning');
const otherRecord = buildRecord({
  training: otherSpec,
  run: { id: otherSpec.id, uuid: otherSpec.uuid, title: otherSpec.title,
    startedAt: '2026-06-14T07:00:00', finishedAt: '2026-06-14T07:20:00', done: {} },
  store: { trackedExercises: [] },
  resolve: resolveSpec,
});
saveRecord(otherRecord);
check('история: свежая тренировка стоит первой', listRecords()[0].uuid === otherSpec.uuid,
      listRecords().map((r) => r.id).join(','));
forgetRecord(otherSpec.uuid);
check('история: забытая тренировка уходит из списка', findRecord(otherSpec.uuid) === null,
      String(listRecords().length));
check('история: пустая история не ломает список', (clearRecords(), listRecords().length === 0),
      String(listRecords().length));

const failed = results.filter((r) => !r.ok);
print(`\nитог: ${results.length - failed.length} из ${results.length} проверок пройдено`);
if (failed.length) throw new Error('есть провалившиеся проверки');
