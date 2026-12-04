/* Зона видео: камера или окно повтора на её месте.

   Камера остаётся смонтированной (v-show), даже когда поверх показан повтор:
   Stage при размонтировании останавливает поток, и после закрытия повтора
   камеру пришлось бы включать заново. */
import { computed, defineComponent } from 'vue';
import CameraStage from './Stage.js';
import ReplayPanel from '../replay/Replay.js';

export default defineComponent({
  name: 'StageArea',
  components: { CameraStage, ReplayPanel },
  props: {
    /** {uuid, index} если в адресе открыт повтор, иначе null */
    replay: { type: Object, default: null },
  },
  setup(props) {
    const replaying = computed(() => Boolean(props.replay));
    return { replaying };
  },
  template: `
  <div class="stage-area grid gap-3 content-start">
    <replay-panel v-if="replaying" class="stage-area__replay"
                  :uuid="replay.uuid" :rep-number="replay.index" />
    <div v-show="!replaying" class="stage-area__camera"><camera-stage /></div>
  </div>`,
});
