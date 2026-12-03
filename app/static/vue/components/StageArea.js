/* Зона видео: камера или окно повтора на её месте.

   Камера остаётся смонтированной (v-show), даже когда поверх показан повтор:
   Stage при размонтировании останавливает поток, и после закрытия повтора
   камеру пришлось бы включать заново. */
import { computed, defineComponent } from 'vue';
import CameraStage from './Stage.js';
import ReplayPanel from './Replay.js';
import { useUiStore } from '../stores/ui.js';

export default defineComponent({
  name: 'StageArea',
  components: { CameraStage, ReplayPanel },
  setup() {
    const ui = useUiStore();
    const replaying = computed(() => Boolean(ui.replay));
    return { replaying };
  },
  template: `
  <div class="stage-area grid gap-3 content-start">
    <replay-panel v-if="replaying" class="stage-area__replay" />
    <div v-show="!replaying" class="stage-area__camera"><camera-stage /></div>
  </div>`,
});
