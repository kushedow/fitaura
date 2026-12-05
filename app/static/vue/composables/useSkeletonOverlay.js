/* Рисование поверх видео: скелет человека и белый силуэт эталона.

   Холст лежит в `Stage` и тянется за камерой; кадры приходят от сервера несколько
   раз в секунду, а рисунок обновляется каждый кадр анимации — поэтому скелет
   движется плавно, без рывков между посылками (`draw.js` догоняет цель).

   Когда камера гаснет, поток останавливаем здесь же: это часть жизненного цикла
   видео, а не бизнес-логика экрана. */
import { onBeforeUnmount, onMounted, watch } from 'vue';
import { createOverlayRenderer } from '../draw.js';

/**
 * @param {import('vue').Ref<HTMLVideoElement|null>} video
 * @param {import('vue').Ref<HTMLCanvasElement|null>} canvas
 * @param {object} exercise стор живой сессии (точки, эталон, силуэт, поток)
 */
export function useSkeletonOverlay(video, canvas, exercise) {
  let renderer = null;
  let raf = 0;

  function paint() {
    raf = requestAnimationFrame(paint);
    if (!renderer) return;
    const el = canvas.value;
    if (el && video.value && video.value.videoWidth) {
      if (el.width !== video.value.videoWidth) {
        el.width = video.value.videoWidth;
        el.height = video.value.videoHeight;
      }
    }
    // эталон отдаём всегда: по нему красится скелет; силуэт — только когда видно тело
    renderer.frame(exercise.freshLandmarks, exercise.target, exercise.silhouetteVisible);
  }

  onMounted(() => {
    renderer = createOverlayRenderer(canvas.value);
    if (video.value) exercise.attachVideo(video.value);
    // камера общая и уже поднята при старте приложения: подключаемся к ней сразу
    exercise.startCamera();
    raf = requestAnimationFrame(paint);
  });

  onBeforeUnmount(() => {
    cancelAnimationFrame(raf);
    exercise.stopCamera();
  });

  // когда камера запускается — цепляем поток к видео
  watch(() => exercise.running, (on) => {
    if (on && video.value && exercise.stream) {
      video.value.srcObject = exercise.stream;
      video.value.play().catch(() => {});
    }
  });
}
