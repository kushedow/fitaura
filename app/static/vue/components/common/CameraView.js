/* Камера на весь экран: показывает поток указателя, а не снимает свой.

   Поток один на приложение и живёт в `HandPointer` (там же распознавание), поэтому экран
   только подставляет его в `<video>`. Зеркально — как отражение: тогда круг указателя идёт
   за рукой в ту же сторону, куда человек её ведёт. */
import { defineComponent, onMounted, ref, watch } from 'vue';
import { useCameraStore } from '../../stores/camera.js';

export default defineComponent({
  name: 'CameraView',
  setup() {
    const camera = useCameraStore();
    const video = ref(null);

    onMounted(() => camera.attach(video.value));
    watch(() => camera.stream, () => camera.attach(video.value));

    return { video };
  },
  template: `
  <div class="camera-view absolute inset-0 pointer-events-none">
    <video ref="video" muted playsinline autoplay
           class="camera-view__video w-full h-full object-cover bg-slate-950 [transform:scaleX(-1)]"
           aria-hidden="true"></video>
  </div>`,
});
