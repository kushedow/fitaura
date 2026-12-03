/* Profile store — кто занимается: настройки, рост, калибровка по T- и A-позе. */
import { defineStore } from 'pinia';

const STORAGE_KEY = 'fitaura.profile';

function load() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

/**
 * Снимок тела из метрик сервера: отношения, которые не зависят от расстояния
 * до камеры. По ним потом можно сравнивать сессии между собой и подбирать пороги.
 */
function snapshot(metrics) {
  if (!metrics) return null;
  return {
    at: new Date().toISOString(),
    hipRatio: metrics.hip_ratio,
    torsoPx: metrics.torso_px,
    knee: metrics.knee,
    trunk: metrics.trunk,
    ankleSpan: metrics.ankle_span,
    wristSpan: metrics.wrist_span,
    visMin: metrics.vis_min,
  };
}

export const useProfileStore = defineStore('profile', {
  state: () => {
    const saved = load();
    return {
      id: saved.id || `prf_${Date.now().toString(36)}`,
      name: saved.name || '',
      heightCm: saved.heightCm ?? null,
      calibration: saved.calibration || { tPose: null, aPose: null },
    };
  },

  getters: {
    isCalibrated: (s) => Boolean(s.calibration.tPose && s.calibration.aPose),
    label: (s) => s.name || 'без имени',
  },

  actions: {
    persist() {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        id: this.id, name: this.name, heightCm: this.heightCm, calibration: this.calibration,
      }));
    },
    setName(name) {
      this.name = name;
      this.persist();
    },
    setHeight(cm) {
      this.heightCm = Number(cm) || null;
      this.persist();
    },

    /** Запомнить T-позу (руки в стороны) или A-позу (руки под 45°). */
    capture(kind, metrics) {
      const snap = snapshot(metrics);
      if (!snap) return false;
      if (kind === 't') this.calibration.tPose = snap;
      if (kind === 'a') this.calibration.aPose = snap;
      this.persist();
      return true;
    },

    /** Разница «плечи/таз» между T- и A-позой — грубая база осанки. */
    postureDelta() {
      const t = this.calibration.tPose;
      const a = this.calibration.aPose;
      if (!t || !a) return null;
      return {
        wristSpan: +(t.wristSpan - a.wristSpan).toFixed(3),
        hipRatio: +(a.hipRatio - t.hipRatio).toFixed(3),
      };
    },

    clearCalibration() {
      this.calibration = { tPose: null, aPose: null };
      this.persist();
    },
  },
});
