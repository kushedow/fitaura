/* Экспорт схемы мышц в SVG: тот же компонент, что рисует карточку, — те же данные,
   поэтому файл и приложение не могут разойтись.

   Пишет два файла:
     docs/anatomy.svg       — как в карточке: тёмное тело и бледные зоны, без обводок;
     docs/anatomy-edit.svg  — лист для правки: сетка 10 ед., ось симметрии, контуры зон
                              и подписи групп.

   Обе половины выгружаются готовой геометрией (без transform), чтобы каждый путь можно
   было править в векторном редакторе по отдельности.

   Запуск — через `tools/export_anatomy.sh` (он готовит заглушки vue и muscles.js).
*/
import component from './anatomy-component.mjs';

const LABEL = {
  traps: 'Трапеции', shoulders: 'Плечи', chest: 'Грудь', lats: 'Широчайшие',
  obliques: 'Косые', abs: 'Пресс', glutes: 'Ягодицы', quads: 'Квадрицепс',
  calves: 'Икры', triceps: 'Трицепс', forearms: 'Предплечья',
};

const num = (v) => {
  const s = String(Math.round(v * 100) / 100);
  return s === '-0' ? '0' : s;
};

/** Разбор `d`: M/L/C/Z с абсолютными координатами → список подконтуров. */
function parse(d) {
  const tokens = d.match(/[MLCZ]|-?\d+(?:\.\d+)?/g) || [];
  const subs = [];
  let cur = null;
  let pos = [0, 0];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    const read = (n) => tokens.slice(i + 1, i + 1 + n).map(Number);
    if (t === 'M') {
      const [x, y] = read(2);
      pos = [x, y];
      cur = { start: pos, segs: [] };
      subs.push(cur);
      i += 3;
    } else if (t === 'L') {
      const [x, y] = read(2);
      cur.segs.push({ cmd: 'L', to: [x, y] });
      pos = [x, y];
      i += 3;
    } else if (t === 'C') {
      const [c1x, c1y, c2x, c2y, x, y] = read(6);
      cur.segs.push({ cmd: 'C', c1: [c1x, c1y], c2: [c2x, c2y], to: [x, y] });
      pos = [x, y];
      i += 7;
    } else {
      i += 1;
    }
  }
  return subs;
}

/** Сборка `d` обратно. */
function emit(subs, flip = false) {
  const f = (p) => (flip ? [100 - p[0], p[1]] : p);
  const parts = [];
  for (const sub of subs) {
    const s = f(sub.start);
    parts.push(`M${num(s[0])} ${num(s[1])}`);
    for (const seg of sub.segs) {
      const to = f(seg.to);
      if (seg.cmd === 'L') {
        parts.push(`L${num(to[0])} ${num(to[1])}`);
      } else {
        const c1 = f(seg.c1);
        const c2 = f(seg.c2);
        parts.push(`C${num(c1[0])} ${num(c1[1])} ${num(c2[0])} ${num(c2[1])} ${num(to[0])} ${num(to[1])}`);
      }
    }
    parts.push('Z');
  }
  return parts.join('');
}

/** Среднее по узлам контура — для этих зон всегда внутри фигуры. */
function centroid(subs) {
  const pts = subs.flatMap((sub) => [sub.start, ...sub.segs.map((s) => s.to)]);
  return [
    pts.reduce((a, p) => a + p[0], 0) / pts.length,
    pts.reduce((a, p) => a + p[1], 0) / pts.length,
  ];
}

const out = component.setup({ intensity: {}, height: 168 });
const body = emit(parse(out.body));
/* Обе половины лежат в данных готовой геометрией (зеркала и transform больше нет). */
const zones = out.shapes.value.map((s) => ({
  id: s.id,
  side: s.side,
  fill: s.fill,
  d: emit(parse(s.d)),
}));

function svg({ grid }) {
  const rows = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200" width="500" height="1000"'
      + ' font-family="-apple-system, Segoe UI, Roboto, sans-serif">',
    '  <!-- fitaura: схема мышц. viewBox 100×200, ось симметрии x = 50, без обводок. -->',
  ];
  if (grid) {
    rows.push('  <g id="grid" stroke="#cbd5e1" stroke-width="0.15" fill="none">');
    for (let x = 10; x < 100; x += 10) rows.push(`    <path d="M${x} 0V200"/>`);
    for (let y = 10; y < 200; y += 10) rows.push(`    <path d="M0 ${y}H100"/>`);
    rows.push('  </g>');
    rows.push('  <g id="axis" stroke="#f43f5e" stroke-width="0.25" stroke-dasharray="1.5 1.5" fill="none">');
    rows.push('    <path d="M50 0V200"/>');
    rows.push('  </g>');
  }
  rows.push('  <g id="body" fill="#1f2937">');
  rows.push(`    <path id="silhouette" d="${body}"/>`);
  rows.push('  </g>');
  rows.push('  <g id="zones">');
  if (grid) {
    rows.push('    <g id="zone-outlines" fill="none" stroke="#64748b" stroke-width="0.25">');
    for (const z of zones) rows.push(`      <path id="outline-${z.id}-${z.side}" d="${z.d}"/>`);
    rows.push('    </g>');
  }
  for (const z of zones) {
    rows.push(`    <path id="zone-${z.id}-${z.side}" data-muscle="${z.id}" fill="${z.fill}" d="${z.d}"/>`);
  }
  rows.push('  </g>');
  if (grid) {
    rows.push('  <g id="labels" fill="#0f172a" font-size="2.6" text-anchor="middle">');
    const done = new Set();
    for (const z of zones) {
      if (done.has(z.id)) continue;
      done.add(z.id);
      const [cx, cy] = centroid(parse(z.d));
      rows.push(`    <text x="${num(cx)}" y="${num(cy)}">${LABEL[z.id]}</text>`);
      rows.push(`    <text x="${num(100 - cx)}" y="${num(cy)}">${LABEL[z.id]}</text>`);
    }
    rows.push('  </g>');
  }
  rows.push('</svg>');
  return `${rows.join('\n')}\n`;
}

writeFile('anatomy.svg', svg({ grid: false }));
writeFile('anatomy-edit.svg', svg({ grid: true }));
print(`собрано: anatomy.svg и anatomy-edit.svg (групп: ${zones.length / 2})`);
