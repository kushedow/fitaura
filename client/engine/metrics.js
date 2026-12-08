'use strict';

/* fitaura — метрики по скелету.
   Порт `compute_metrics` / `compute_3d_angles` из app/server.py: тело-центрированная
   нормализация (начало в центре таза, масштаб — длина торса) и метрики для условий поз. */

import { angleDeg, clamp, dist, mid, pyRound } from './geometry.js';

// --- индексы точек MediaPipe Pose (33) -------------------------------------
export const NOSE = 0;
export const L_SHO = 11;
export const R_SHO = 12;
export const L_ELB = 13;
export const R_ELB = 14;
export const L_WRI = 15;
export const R_WRI = 16;
export const L_HIP = 23;
export const R_HIP = 24;
export const L_KNE = 25;
export const R_KNE = 26;
export const L_ANK = 27;
export const R_ANK = 28;

export const KEY_POINTS = [L_SHO, R_SHO, L_HIP, R_HIP, L_KNE, R_KNE, L_ANK, R_ANK];
export const HEAD_POINTS = [NOSE, 1, 2, 3, 4, 5, 6, 7, 8];   // нос, глаза, уши
export const MIN_VIS = 0.5;
// hip_width/torso: фронтально ~0.6, под 45° ~0.35, сбоку ~0.1
export const HIP_LINE_MIN_RATIO = 0.30;

const round = pyRound;

/**
 * lms: 33 точки [x, y, z, vis] в долях кадра.
 * viewOverride: 'auto' | 'front' | 'side' — ручной выбор ракурса.
 */
export function computeMetrics(lms, width, height, viewOverride = 'auto') {
  const pts = lms.map((p) => [p[0] * width, p[1] * height]);
  const vis = lms.map((p) => (p.length > 3 && p[3] != null ? p[3] : 1.0));

  const hipC = mid(pts[L_HIP], pts[R_HIP]);
  const shoC = mid(pts[L_SHO], pts[R_SHO]);
  const torsoPx = Math.max(dist(shoC, hipC), 1e-3);
  const hipWidth = Math.abs(pts[R_HIP][0] - pts[L_HIP][0]);
  const hipRatio = hipWidth / torsoPx;

  // по контракту: сбоку линия таза схлопывается -> базис "image"
  let basis = hipRatio >= HIP_LINE_MIN_RATIO ? 'hip_line' : 'image';
  if (viewOverride === 'front') basis = 'hip_line';
  else if (viewOverride === 'side') basis = 'image';

  // базис тела: начало в центре таза, X по линии таза, Y вверх
  let ux, uy;
  if (basis === 'hip_line' && hipRatio > 0.12) {
    ux = pts[R_HIP][0] - pts[L_HIP][0];
    uy = pts[R_HIP][1] - pts[L_HIP][1];
  } else {
    ux = pts[R_SHO][0] - pts[L_SHO][0];
    uy = pts[R_SHO][1] - pts[L_SHO][1];
  }
  const un = Math.hypot(ux, uy) || 1.0;
  ux /= un; uy /= un;
  let vx = -uy, vy = ux;
  if ((shoC[0] - hipC[0]) * vx + (shoC[1] - hipC[1]) * vy < 0) {
    vx = -vx; vy = -vy;
  }

  const bodyXy = (i) => {
    const dx = pts[i][0] - hipC[0];
    const dy = pts[i][1] - hipC[1];
    return [
      round((dx * ux + dy * uy) / torsoPx, 4),
      round((dx * vx + dy * vy) / torsoPx, 4),
    ];
  };
  const norm = pts.map((_, i) => bodyXy(i));

  const trunkVec = [shoC[0] - hipC[0], shoC[1] - hipC[1]];   // y вниз: плечи выше таза
  let trunkDeg = trunkVec[1] ? (Math.atan2(Math.abs(trunkVec[0]), -trunkVec[1]) * 180.0) / Math.PI : 90.0;
  trunkDeg = clamp(trunkDeg, 0.0, 90.0);

  const kneeL = angleDeg(pts[L_HIP], pts[L_KNE], pts[L_ANK]);
  const kneeR = angleDeg(pts[R_HIP], pts[R_KNE], pts[R_ANK]);

  // опорная/поднятая нога (для позы дерева): опорная — стопа ниже в кадре
  let stand, lifted, standKne, liftedKne, standHip;
  if (pts[L_ANK][1] >= pts[R_ANK][1]) {
    stand = L_ANK; lifted = R_ANK;
    standKne = L_KNE; liftedKne = R_KNE;
    standHip = L_HIP;
  } else {
    stand = R_ANK; lifted = L_ANK;
    standKne = R_KNE; liftedKne = L_KNE;
    standHip = R_HIP;
  }

  const footLift = (pts[stand][1] - pts[lifted][1]) / torsoPx;
  const footReach = Math.abs(pts[lifted][0] - pts[standHip][0]) / torsoPx;
  const kneeOfLifted = angleDeg(pts[liftedKne - 2], pts[liftedKne], pts[lifted]);

  const wristsAboveHead = (pts[NOSE][1] - Math.max(pts[L_WRI][1], pts[R_WRI][1])) / torsoPx;
  /* Насколько кисти выше пола. Пол — линия стоп (землю камера не видит), берём нижнюю
     кисть: если одна рука закрыта корпусом, вторая всё равно показывает, где руки.
     ≈ 0 — ладони на полу (берпи, планка), 1.2–1.7 — руки опущены вдоль тела. */
  const handsFloor = (mid(pts[L_ANK], pts[R_ANK])[1] - Math.max(pts[L_WRI][1], pts[R_WRI][1]))
    / torsoPx;
  const wristSpan = Math.abs(pts[L_WRI][0] - pts[R_WRI][0]) / torsoPx;
  const ankleSpan = Math.abs(pts[L_ANK][0] - pts[R_ANK][0]) / torsoPx;

  const elbowL = angleDeg(pts[L_SHO], pts[L_ELB], pts[L_WRI]);
  const elbowR = angleDeg(pts[R_SHO], pts[R_ELB], pts[R_WRI]);

  return {
    basis: basis,
    hip_ratio: round(hipWidth / torsoPx, 3),
    torso_px: round(torsoPx, 1),
    trunk: round(trunkDeg, 1),
    knee_l: round(kneeL, 1),
    knee_r: round(kneeR, 1),
    knee: round(Math.min(kneeL, kneeR), 1),
    elbow_l: round(elbowL, 1),
    elbow_r: round(elbowR, 1),
    elbow: round(Math.min(elbowL, elbowR), 1),
    hip_l: round(angleDeg(pts[L_SHO], pts[L_HIP], pts[L_KNE]), 1),
    hip_r: round(angleDeg(pts[R_SHO], pts[R_HIP], pts[R_KNE]), 1),
    hip_height: round((mid(pts[L_ANK], pts[R_ANK])[1] - hipC[1]) / torsoPx, 3),
    foot_lift: round(footLift, 3),
    foot_reach: round(footReach, 3),
    knee_of_lifted: round(kneeOfLifted, 1),
    hands_overhead: round(wristsAboveHead, 3),
    hands_floor: round(handsFloor, 3),
    wrist_span: round(wristSpan, 3),
    ankle_span: round(ankleSpan, 3),
    vis_min: round(Math.min(...KEY_POINTS.map((i) => vis[i])), 3),
    origin_px: [round(hipC[0], 1), round(hipC[1], 1)],
    scale_px: round(torsoPx, 1),
    vis_head: round(Math.max(...HEAD_POINTS.map((i) => vis[i])), 3),
    vis_knees: round(Math.min(vis[L_KNE], vis[R_KNE]), 3),   // видны оба колена
    vis_knee: round(Math.max(vis[L_KNE], vis[R_KNE]), 3),    // достаточно одного (вид сбоку)
    vis_arm_l: round(Math.min(vis[L_SHO], vis[L_ELB], vis[L_WRI]), 3),
    vis_arm_r: round(Math.min(vis[R_SHO], vis[R_ELB], vis[R_WRI]), 3),
    vis_hips: round(Math.min(vis[L_HIP], vis[R_HIP]), 3),
    vis_ankles: round(Math.min(vis[L_ANK], vis[R_ANK]), 3),
    stand_leg: stand === L_ANK ? 'left' : 'right',
    norm: norm,
  };
}

/**
 * Углы по world-landmarks: 3D в метрах, без проецирования.
 * Нужны там, где 2D-проекция «съедает» движение (сгибание колена фронтально).
 */
export function compute3dAngles(world) {
  if (!world || world.length < 29) return null;
  const p = world.map((w) => [w[0], w[1], w[2]]);

  const ang3 = (a, b, c) => {
    const v1 = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const v2 = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const n1 = Math.sqrt(v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2]);
    const n2 = Math.sqrt(v2[0] * v2[0] + v2[1] * v2[1] + v2[2] * v2[2]);
    if (n1 < 1e-6 || n2 < 1e-6) return 0.0;
    const dot = v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
    const cos = Math.max(-1.0, Math.min(1.0, dot / (n1 * n2)));
    return (Math.acos(cos) * 180.0) / Math.PI;
  };

  try {
    const shoC = [0, 1, 2].map((i) => (p[L_SHO][i] + p[R_SHO][i]) / 2);
    const hipC = [0, 1, 2].map((i) => (p[L_HIP][i] + p[R_HIP][i]) / 2);
    const trunk3d = (Math.atan2(
      Math.hypot(shoC[0] - hipC[0], shoC[2] - hipC[2]), Math.abs(shoC[1] - hipC[1])) * 180.0) / Math.PI;
    return {
      knee3d_l: round(ang3(p[L_HIP], p[L_KNE], p[L_ANK]), 1),
      knee3d_r: round(ang3(p[R_HIP], p[R_KNE], p[R_ANK]), 1),
      elbow3d_l: round(ang3(p[L_SHO], p[L_ELB], p[L_WRI]), 1),
      elbow3d_r: round(ang3(p[R_SHO], p[R_ELB], p[R_WRI]), 1),
      hip3d_l: round(ang3(p[L_SHO], p[L_HIP], p[L_KNE]), 1),
      hip3d_r: round(ang3(p[R_SHO], p[R_HIP], p[R_KNE]), 1),
      trunk3d: round(clamp(trunk3d, 0.0, 90.0), 1),
    };
  } catch (e) {
    return null;
  }
}

// Насколько «широко» каждая метрика: только для оценки alignment — насколько
// уверенно человек внутри условий позы (а не на самой границе).
export const METRIC_SPANS = {
  knee: 25.0, knee_l: 25.0, knee_r: 25.0,
  hip_l: 25.0, hip_r: 25.0,
  elbow: 25.0, elbow_l: 25.0, elbow_r: 25.0,
  trunk: 15.0,
  hip_height: 0.40, foot_lift: 0.30, foot_reach: 0.30,
  hands_overhead: 0.40, wrist_span: 0.50, ankle_span: 0.50,
};

export const DEFAULT_SPAN = 0.25;
