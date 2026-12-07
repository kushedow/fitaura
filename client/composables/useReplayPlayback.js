/* Воспроизведение записи повтора: положение по времени, текущий кадр и пауза.

   Смысл отдельного хука в том, чтобы «где мы сейчас в записи» не было зашито в
   рисование: окно повтора зациклено, время идёт по `requestAnimationFrame`, а холст
   всего лишь рисует выбранный кадр. Перемотка и пауза проверяются без canvas. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * @param {import('vue').Ref<Array>} frames  кадры записи (`t`, `step`, `points`, …)
 * @param {import('vue').Ref<number>} duration  длительность записи, мс
 * @param {import('vue').Ref<number>} startT  время первого кадра, мс
 */
export function useReplayPlayback(frames, duration, startT) {
  const position = ref(0);          // мс от первого кадра записи
  const frameIndex = ref(0);
  const playing = ref(true);
  let raf = 0;
  let last = 0;

  /** Индекс кадра по времени от начала записи. */
  function indexAt(ms) {
    const list = frames.value;
    const target = startT.value + ms;
    let index = 0;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].t <= target) index = i;
      else break;
    }
    return index;
  }

  /** Перемотка долей длительности (0…1) — так клик по таймлайну не зависит от геометрии. */
  function seekTo(fraction) {
    if (!duration.value) return;
    const clamped = Math.min(1, Math.max(0, Number(fraction) || 0));
    position.value = clamped * duration.value;
    frameIndex.value = indexAt(position.value);
  }

  /** Пауза / продолжить — клик по картинке. */
  function toggle() {
    playing.value = !playing.value;
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = last ? Math.min(200, now - last) : 0;
    last = now;
    if (!playing.value || !duration.value) return;
    position.value = (position.value + dt) % duration.value;
    const index = indexAt(position.value);
    if (index !== frameIndex.value) frameIndex.value = index;
  }

  onMounted(() => {
    last = 0;
    raf = requestAnimationFrame(tick);
  });
  onBeforeUnmount(() => cancelAnimationFrame(raf));

  const positionLabel = computed(() => `${(position.value / 1000).toFixed(1)} с`);
  const playheadLeft = computed(() => (
    duration.value ? `${(position.value / duration.value) * 100}%` : '0%'
  ));

  return {
    position, frameIndex, playing, indexAt, seekTo, toggle, positionLabel, playheadLeft,
  };
}
