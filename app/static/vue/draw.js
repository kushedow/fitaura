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

// связи эталонного скелета: порядок точек как в server.py (TARGET_JOINTS)
const TARGET_LINKS = [
  [0, 1], [0, 2], [1, 2],
  [1, 3], [3, 5], [2, 4], [4, 6],
  [1, 7], [2, 8], [7, 8],
  [7, 9], [9, 11], [8, 10], [10, 12],
];

const EASE = 0.28;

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
    if (!target || !target.joints || !landmarks) return;
    const P = (i) => [landmarks[i][0] * w, landmarks[i][1] * h];
    const lhip = P(23), rhip = P(24), lsho = P(11), rsho = P(12);
    const hip = [(lhip[0] + rhip[0]) / 2, (lhip[1] + rhip[1]) / 2];
    const sho = [(lsho[0] + rsho[0]) / 2, (lsho[1] + rsho[1]) / 2];
    const scale = Math.hypot(sho[0] - hip[0], sho[1] - hip[1]);
    if (!(scale > 4)) return;

    let ux = rhip[0] - lhip[0];
    let uy = rhip[1] - lhip[1];
    const un = Math.hypot(ux, uy) || 1;
    ux /= un; uy /= un;
    let vx = -uy, vy = ux;
    if ((sho[0] - hip[0]) * vx + (sho[1] - hip[1]) * vy < 0) { vx = -vx; vy = -vy; }

    const pts = target.joints.map(([tx, ty]) => [
      hip[0] + scale * (tx * ux + ty * vx),
      hip[1] + scale * (tx * uy + ty * vy),
    ]);

    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([Math.max(4, w / 90), Math.max(4, w / 90)]);
    ctx.lineWidth = Math.max(2, w / 260);
    ctx.strokeStyle = 'rgba(120, 190, 255, 0.55)';
    for (const [a, b] of TARGET_LINKS) {
      ctx.beginPath();
      ctx.moveTo(pts[a][0], pts[a][1]);
      ctx.lineTo(pts[b][0], pts[b][1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineWidth = Math.max(1.6, w / 340);
    ctx.strokeStyle = 'rgba(150, 205, 255, 0.85)';
    const r = Math.max(3, w / 190);
    for (const [x, y] of pts) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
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
