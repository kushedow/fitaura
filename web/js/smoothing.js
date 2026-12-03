'use strict';

/* fitaura web — сглаживание метрик (One-Euro).
   Порт `OneEuro` / `MetricSmoother` из app/server.py. Фильтр адаптивный: сильно
   сглаживает в покое, слабо — на быстром движении, поэтому автомат повторов не
   дёргается на шуме угла у самого порога. */

import { pyRound } from './geometry.js';

class LowPass {
  constructor() {
    this.y = null;
  }

  call(x, alpha) {
    this.y = this.y === null ? x : alpha * x + (1.0 - alpha) * this.y;
    return this.y;
  }
}

function alphaFor(cutoffHz, dt) {
  const tau = 1.0 / (2.0 * Math.PI * cutoffHz);
  return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
}

export class OneEuro {
  constructor(minCutoff = 0.8, beta = 0.02, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.xf = new LowPass();
    this.dxf = new LowPass();
  }

  call(x, dt) {
    if (this.xPrev === null) this.xPrev = x;
    const dx = (x - this.xPrev) / Math.max(dt, 1e-4);
    this.xPrev = x;
    const dxHat = this.dxf.call(dx, alphaFor(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    return this.xf.call(x, alphaFor(cutoff, dt));
  }
}

export const SMOOTHED_KEYS = [
  'knee_l', 'knee_r', 'knee', 'trunk', 'hip_l', 'hip_r', 'elbow_l', 'elbow_r',
  'foot_lift', 'foot_reach', 'hands_overhead', 'wrist_span', 'ankle_span', 'hip_height',
];

export class MetricSmoother {
  constructor(keys = SMOOTHED_KEYS) {
    this.filters = new Map(keys.map((k) => [k, new OneEuro()]));
    this.lastT = null;
  }

  apply(metrics, tMs) {
    const dt = this.lastT === null
      ? 1.0 / 15.0
      : Math.max(1e-3, Math.min((tMs - this.lastT) / 1000.0, 0.5));
    this.lastT = tMs;
    const out = { ...metrics };
    for (const [k, f] of this.filters) {
      if (k in out && typeof out[k] === 'number') {
        out[k] = pyRound(f.call(out[k], dt), 3);
      }
    }
    return out;
  }
}
