/* Отрисовка скелета и эталонной позы на холсте поверх видео.
   Плавность: точки «догоняют» цель каждый кадр отрисовки (60 fps),
   поэтому между посылками сервера (~15 в секунду) движение непрерывное. */

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [28, 30], [30, 32], [27, 31], [28, 32],
  [0, 11], [0, 12],
];

// ключевые суставы рисуем крупнее
const BIG_JOINTS = new Set([0, 11, 12, 23, 24, 25, 26, 27, 28]);

/* Силуэт эталонной позы.
   Порядок точек — как в server.py (TARGET_JOINTS): 0 голова, 1-2 плечи, 3-4 локти,
   5-6 запястья, 7-8 таз, 9-10 колени, 11-12 стопы. Единица — длина торса. */
const TARGET = {
  shoulder: 0.23,  // половина ширины плеч
  waist: 0.15,     // половина ширины талии
  hip: 0.20,       // половина ширины таза
  neck: 0.13,
  head: 0.34,      // диаметр головы
  upperArm: 0.13,
  foreArm: 0.11,
  hand: 0.12,
  thigh: 0.18,
  shin: 0.14,
  foot: 0.16,
};


/** Плоский массив [x0,y0,x1,y1,…] (как в записи повтора) → точки landmark-ов. */
export function pointsToLandmarks(points) {
  if (!points || points.length < 66) return null;
  const out = [];
  for (let i = 0; i < 33; i += 1) out.push([points[i * 2], points[i * 2 + 1]]);
  return out;
}

/**
 * Система тела человека: начало в центре таза, `u` — по линии таза,
 * `v` — поперёк неё вверх по торсу, `scale` — длина торса в тех же единицах.
 *
 * В ней живут и эталонный силуэт, и сравнение с ним: `toBody` переводит точку
 * холста в единицы торса, `toCanvas` — точку эталона обратно на холст. Одной
 * системой пользуются и живое видео, и окно повтора, поэтому силуэт с картинки
 * и цвет скелета всегда про одно и то же.
 */
export function bodyFrame(landmarks, w = 1, h = 1) {
  if (!landmarks || landmarks.length < 25) return null;
  const P = (i) => [landmarks[i][0] * w, landmarks[i][1] * h];
  const lhip = P(23), rhip = P(24), lsho = P(11), rsho = P(12);
  const hip = mid(lhip, rhip);
  const sho = mid(lsho, rsho);
  const scale = Math.hypot(sho[0] - hip[0], sho[1] - hip[1]);
  if (!(scale > 0)) return null;

  let ux = rhip[0] - lhip[0];
  let uy = rhip[1] - lhip[1];
  const un = Math.hypot(ux, uy) || 1;
  ux /= un; uy /= un;
  let vx = -uy, vy = ux;
  if ((sho[0] - hip[0]) * vx + (sho[1] - hip[1]) * vy < 0) { vx = -vx; vy = -vy; }

  return {
    hip,
    sho,
    scale,
    u: [ux, uy],
    v: [vx, vy],
    toBody: (p) => [
      ((p[0] - hip[0]) * ux + (p[1] - hip[1]) * uy) / scale,
      ((p[0] - hip[0]) * vx + (p[1] - hip[1]) * vy) / scale,
    ],
    toCanvas: (t) => [
      hip[0] + scale * (t[0] * ux + t[1] * vx),
      hip[1] + scale * (t[0] * uy + t[1] * vy),
    ],
  };
}

/**
 * Белый полупрозрачный силуэт эталонной позы.
 *
 * `joints` — 13 точек эталона в единицах торса (порядок как в server.py),
 * `landmarks` — точки человека: по ним строится система тела (см. `bodyFrame`),
 * поэтому силуэт «прилипает» к человеку.
 * Рисуется одним путём и заливается один раз, иначе перекрытия капсул давали бы
 * тёмные пятна. Этой же функцией пользуется окно повтора.
 */
export function drawReferenceSilhouette(ctx, joints, landmarks, w, h) {
  if (!ctx || !joints || !joints.length || !landmarks || landmarks.length < 25) return;
  const frame = bodyFrame(landmarks, w, h);
  if (!frame || !(frame.scale > 4)) return;
  const scale = frame.scale;

  const pts = joints.map((t) => frame.toCanvas(t));
  if (pts.length < 13) return;

  const body = new Path2D();
  const shoMid = mid(pts[1], pts[2]);
  const hipMid = mid(pts[7], pts[8]);
  const up = unit(hipMid, shoMid);              // ось тела: таз → плечи
  const right = [-up[1], up[0]];                // поперёк тела
  // насколько человек развёрнут к камере: фронтально плечи широкие, сбоку узкие
  const span = Math.abs((pts[2][0] - pts[1][0]) * right[0] + (pts[2][1] - pts[1][1]) * right[1]);
  const slim = Math.min(1.1, Math.max(0.32, span / (TARGET.shoulder * 2 * scale)));

  const waist = lerp(shoMid, hipMid, 0.58);
  const half = (width) => width * scale * slim;
  const at = (p, width) => [p[0] + right[0] * width, p[1] + right[1] * width];
  roundedShape(body, [
    at(shoMid, half(TARGET.shoulder)), at(waist, half(TARGET.waist)),
    at(hipMid, half(TARGET.hip)), at(hipMid, -half(TARGET.hip)),
    at(waist, -half(TARGET.waist)), at(shoMid, -half(TARGET.shoulder)),
  ], Math.min(half(TARGET.shoulder), 14));

  // шея и голова
  capsule(body, shoMid, lerp(shoMid, pts[0], 0.3), TARGET.neck * scale / 2);
  circle(body, pts[0], TARGET.head * scale / 2);
  for (const [shoI, elbI, wriI] of [[1, 3, 5], [2, 4, 6]]) {
    capsule(body, pts[shoI], pts[elbI], TARGET.upperArm * scale / 2);
    capsule(body, pts[elbI], pts[wriI], TARGET.foreArm * scale / 2);
    circle(body, pts[wriI], TARGET.hand * scale / 2);
  }
  for (const [hipI, kneI, ankI] of [[7, 9, 11], [8, 10, 12]]) {
    capsule(body, pts[hipI], pts[kneI], TARGET.thigh * scale / 2);
    capsule(body, pts[kneI], pts[ankI], TARGET.shin * scale / 2);
    circle(body, pts[ankI], TARGET.foot * scale / 2);
  }

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.fill(body);
  // тонкая светлая кромка: силуэт читается и на светлом фоне
  ctx.lineWidth = Math.max(1.5, scale / 60);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.stroke(body);
  ctx.restore();
}

const EASE = 0.28;

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

/** Единичный вектор a→b (нулевой, если точки совпали). */
function unit(a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1e-6;
  return [dx / len, dy / len];
}

/** Скруглённый многоугольник: у каждого угла — дуга радиуса r. */
function roundedShape(path, points, r) {
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i + n - 1) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const a = lerp(cur, prev, Math.min(0.5, r / (Math.hypot(prev[0] - cur[0], prev[1] - cur[1]) || 1)));
    const b = lerp(cur, next, Math.min(0.5, r / (Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1)));
    if (i === 0) path.moveTo(a[0], a[1]);
    else path.lineTo(a[0], a[1]);
    path.quadraticCurveTo(cur[0], cur[1], b[0], b[1]);
  }
  path.closePath();
}

/** Капсула (толстая линия с круглыми торцами) как часть общего пути силуэта. */
function capsule(path, a, b, r) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 0.5) {
    circle(path, a, r);
    return;
  }
  const nx = (-dy / len) * r;
  const ny = (dx / len) * r;
  path.moveTo(a[0] + nx, a[1] + ny);
  path.lineTo(b[0] + nx, b[1] + ny);
  path.lineTo(b[0] - nx, b[1] - ny);
  path.lineTo(a[0] - nx, a[1] - ny);
  path.closePath();
  circle(path, a, r);
  circle(path, b, r);
}

function circle(path, p, r) {
  path.moveTo(p[0] + r, p[1]);
  path.arc(p[0], p[1], r, 0, Math.PI * 2);
}

export function createOverlayRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let shown = null;

  function drawSkeleton(landmarks, w, h) {
    const rBig = Math.max(4.5, w / 105);
    const rSmall = Math.max(2.2, w / 280);
    const px = (i) => [landmarks[i][0] * w, landmarks[i][1] * h];
    const vis = (i) => landmarks[i][3];

    ctx.lineCap = 'round';
    for (const [a, b] of POSE_CONNECTIONS) {
      if (vis(a) < 0.35 || vis(b) < 0.35) continue;
      const [ax, ay] = px(a);
      const [bx, by] = px(b);
      ctx.strokeStyle = 'rgba(86, 217, 160, 0.85)';
      ctx.lineWidth = Math.max(2, w / 220);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    for (let i = 0; i < landmarks.length; i++) {
      if (vis(i) < 0.3) continue;
      const [x, y] = px(i);
      const big = BIG_JOINTS.has(i);
      ctx.beginPath();
      ctx.fillStyle = vis(i) > 0.6 ? '#eafff6' : 'rgba(234, 255, 246, 0.45)';
      ctx.arc(x, y, big ? rBig : rSmall, 0, Math.PI * 2);
      ctx.fill();
      if (big && vis(i) > 0.5) {
        ctx.lineWidth = Math.max(1.5, w / 420);
        ctx.strokeStyle = 'rgba(26, 60, 46, 0.55)';
        ctx.stroke();
      }
    }
  }

  function drawTarget(target, landmarks, w, h) {
    drawReferenceSilhouette(ctx, target && target.joints, landmarks, w, h);
  }

  /** Один кадр отрисовки: target — последние точки от сервера (или null). */
  function frame(target, ghost) {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!target) {
      shown = null;
      return;
    }
    if (!shown || shown.length !== target.length) {
      shown = target.map((p) => [p[0], p[1], p[2], p[3]]);
    } else {
      for (let i = 0; i < target.length; i++) {
        shown[i][0] += (target[i][0] - shown[i][0]) * EASE;
        shown[i][1] += (target[i][1] - shown[i][1]) * EASE;
        shown[i][2] += (target[i][2] - shown[i][2]) * EASE;
        shown[i][3] += (target[i][3] - shown[i][3]) * EASE;
      }
    }
    drawTarget(ghost, shown, w, h);
    drawSkeleton(shown, w, h);
  }

  function reset() {
    shown = null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  return { frame, reset };
}

/* Схема человечка из figures.json для плиток поз: статичный SVG. */
export function figureToSvg(fig) {
  if (!fig) return '';
  const n = (v) => Math.round(v * 10) / 10;
  const P = (p) => `${n(p[0])} ${n(p[1])}`;
  const line = (a, b, color, w) =>
    `<path d="M${P(a)}L${P(b)}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;

  const sho = fig.shoulders;
  const shoC = [(sho[0][0] + sho[1][0]) / 2, (sho[0][1] + sho[1][1]) / 2];
  const hip = fig.hip;
  const out = [];

  for (let i = 0; i < 2; i++) {
    out.push(line(hip, fig.knees[i], '#2E6B4C', 12.5));
    out.push(line(fig.knees[i], fig.ankles[i], '#2E6B4C', 11));
    const a = fig.ankles[i];
    const rx = (fig.feet || 'front') === 'side' ? 6.3 : 5;
    out.push(`<ellipse cx="${n(a[0] + (rx === 6.3 ? 3 : 0.4))}" cy="${n(a[1])}" rx="${rx}" ry="3.2" fill="#D79E6F"/>`);
  }

  const tw = fig.torsoWidth || 19;
  if (fig.chest) {
    out.push(line(hip, fig.chest, '#5A5FA8', tw - 1));
    out.push(line(fig.chest, shoC, '#5A5FA8', tw));
  } else {
    const dx = hip[0] - shoC[0];
    const dy = hip[1] - shoC[1];
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    const hipL = [hip[0] + px * 7.6, hip[1] + py * 7.6];
    const hipR = [hip[0] - px * 7.6, hip[1] - py * 7.6];
    out.push(`<path d="M${P(sho[0])}L${P(sho[1])}L${P(hipR)}L${P(hipL)}Z" fill="#5A5FA8" stroke="#5A5FA8" stroke-width="7" stroke-linejoin="round"/>`);
  }

  for (let i = 0; i < 2; i++) {
    out.push(line(sho[i], fig.elbows[i], '#5A5FA8', 8.4));
    out.push(line(fig.elbows[i], fig.wrists[i], '#E9B489', 7.2));
    out.push(`<circle cx="${n(fig.wrists[i][0])}" cy="${n(fig.wrists[i][1])}" r="3.6" fill="#E9B489"/>`);
  }

  out.push(line(shoC, [(shoC[0] + fig.head[0]) / 2, (shoC[1] + fig.head[1]) / 2], '#E9B489', 7.5));
  out.push(`<circle cx="${n(fig.head[0])}" cy="${n(fig.head[1])}" r="${n(fig.headR)}" fill="#E9B489"/>`);
  out.push(`<path d="M${n(fig.head[0] - fig.headR)} ${n(fig.head[1] + 2)} a ${n(fig.headR)} ${n(fig.headR)} 0 0 0 ${n(fig.headR * 2)} 0 z" fill="#2C2721"/>`);
  return `<g>${out.join('')}</g>`;
}
