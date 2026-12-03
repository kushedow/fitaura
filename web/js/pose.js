'use strict';

/* fitaura web — оценка позы в браузере.
   Замена python-mediapipe: тот же Pose Landmarker (WASM + WebGL/CPU delegate), та же
   модель `pose_landmarker_full.task`, но инференс идёт на устройстве пользователя.
   Кадр никуда не отправляется: video-элемент отдаётся детектору напрямую. */

import { FilesetResolver, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';

// Корень приложения считаем от самого модуля (web/js/pose.js -> web/), поэтому пути
// работают и с index.html, и со страниц из tests/, и при хостинге в подкаталоге.
const APP_ROOT = new URL('../', import.meta.url);
const MODEL_LOCAL = new URL('models/pose_landmarker_full.task', APP_ROOT).href;
const MODEL_CDN = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/'
  + 'pose_landmarker_full/float16/1/pose_landmarker_full.task';
const WASM_LOCAL = new URL('vendor/tasks-vision/wasm/', APP_ROOT).href;
const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';

async function exists(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    return r.ok;
  } catch (e) {
    return false;
  }
}

/**
 * Ассеты ищем локально (офлайн-режим после `tools/fetch-assets.sh`), а если их нет —
 * берём с CDN. Так репозиторий остаётся лёгким, а приложение работает из коробки.
 */
export async function resolveAssets({ modelPath = MODEL_LOCAL, wasmBase = WASM_LOCAL } = {}) {
  const wasmDir = wasmBase.endsWith('/') ? wasmBase : `${wasmBase}/`;
  const useLocalWasm = await exists(`${wasmDir}vision_wasm_internal.js`);
  const useLocalModel = await exists(modelPath);
  return {
    wasmBase: useLocalWasm ? wasmDir : WASM_CDN,
    modelPath: useLocalModel ? modelPath : MODEL_CDN,
    local: { wasm: useLocalWasm, model: useLocalModel },
  };
}

export class PoseEngine {
  constructor({ delegate = 'GPU', numPoses = 1 } = {}) {
    this.delegate = delegate;
    this.numPoses = numPoses;
    this.landmarker = null;
    this.ready = false;
    this.error = null;
    this.assets = null;
    this.durations = [];
    this.lastTs = 0;
  }

  /** Пороги намеренно мягкие: с 0.5 скелет терялся, когда человек поднимал руки. */
  async _create(assets, delegate) {
    const fileset = await FilesetResolver.forVisionTasks(assets.wasmBase);
    return PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: assets.modelPath, delegate },
      runningMode: 'VIDEO',
      numPoses: this.numPoses,
      minPoseDetectionConfidence: 0.35,
      minPosePresenceConfidence: 0.35,
      minTrackingConfidence: 0.4,
      outputSegmentationMasks: false,
    });
  }

  async init({ modelPath, wasmBase, onProgress } = {}) {
    try {
      this.assets = await resolveAssets({ modelPath, wasmBase });
      if (onProgress) onProgress(`модель: ${this.assets.local.model ? 'локально' : 'CDN'} · wasm: ${this.assets.local.wasm ? 'локально' : 'CDN'}`);
      try {
        this.landmarker = await this._create(this.assets, this.delegate);
      } catch (e) {
        // WebGL может быть недоступен (VM, старый драйвер) — падаем на CPU
        this.delegate = 'CPU';
        this.landmarker = await this._create(this.assets, 'CPU');
      }
      this.ready = true;
    } catch (e) {
      this.error = `${e.name || 'Error'}: ${e.message || e}`;
      this.ready = false;
    }
    return this;
  }

  /** Средняя длительность инференса за последние 30 кадров, мс. */
  avgMs() {
    const d = this.durations.slice(-30);
    return d.length ? Math.round((d.reduce((s, v) => s + v, 0) / d.length) * 10) / 10 : null;
  }

  /**
   * Кадр -> скелет. timestamps обязаны строго возрастать (VIDEO-режим держит трек).
   * -> {lms, world, w, h, ms}
   */
  detect(source, tsMs) {
    if (!this.ready) throw new Error(this.error || 'модель не загружена');
    const ts = Math.max(this.lastTs + 1, Math.floor(tsMs));
    this.lastTs = ts;
    const w = source.videoWidth || source.width;
    const h = source.videoHeight || source.height;
    const t0 = performance.now();
    const result = this.landmarker.detectForVideo(source, ts);
    const ms = performance.now() - t0;
    this.durations.push(ms);
    if (this.durations.length > 600) this.durations.splice(0, 300);

    const landmarks = result && result.landmarks;
    if (!landmarks || !landmarks.length) return { lms: null, world: null, w, h, ms };
    const lms = landmarks[0].map((p) => [p.x, p.y, p.z, p.visibility != null ? p.visibility : 1.0]);
    let world = null;
    const wl = result.worldLandmarks;
    if (wl && wl.length) world = wl[0].map((p) => [p.x, p.y, p.z]);
    return { lms, world, w, h, ms };
  }

  close() {
    try {
      if (this.landmarker) this.landmarker.close();
    } catch (e) { /* ignore */ }
    this.landmarker = null;
    this.ready = false;
  }
}
