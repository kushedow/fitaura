/* Импорт фигуры из `person.svg` в клиент.

   person.svg — мастер-файл схемы мышц (его правят в векторном редакторе). Компоненту
   нужны пути в своём viewBox, поэтому этот инструмент:
     1) читает пути и имена фигур из person.svg,
     2) если имена в файле потерялись (Figma выгружает без id) — раскладывает фигуры
        по месту на силуэте и печатает таблицу; имена можно поправить в редакторе,
        повторный импорт их подхватит;
     3) вписывает фигуру в viewBox 100×200: масштаб один по обеим осям (пропорции не
        плывут), ось симметрии — на x = 50, макушка — на y = 11.6;
     4) пишет `static/vue/anatomy-figure.js` — готовые пути для компонента.

   Запуск: `tools/import_anatomy.sh` (из папки app). Руками сгенерированный файл не правят.
*/
import { MUSCLE_IDS } from '../static/vue/muscles.js';

const SRC = '../person.svg';
const OUT = 'static/vue/anatomy-figure.js';

/* Куда вписываем: тот же viewBox, что у компонента. */
const VIEW = { width: 100, height: 200, axis: 50, top: 11.6, bodyHeight: 182 };

const num = (v) => {
  const s = String(Math.round(v * 100) / 100);
  return s === '-0' ? '0' : s;
};

/** Команды пути: [буква, сколько чисел]. Поддерживаем абсолютные M/L/C/H/V/Z. */
const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, Z: 0 };

function parse(d, where) {
  const toks = (d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) || []);
  const out = [];
  let i = 0;
  while (i < toks.length) {
    const cmd = toks[i];
    const need = ARITY[cmd.toUpperCase()];
    if (need === undefined) throw new Error(`${where}: незнакомая команда «${cmd}»`);
    if (cmd !== cmd.toUpperCase()) {
      throw new Error(`${where}: относительные команды (${cmd}) не поддерживаются — выгрузи SVG в абсолютных`);
    }
    const nums = toks.slice(i + 1, i + 1 + need).map(Number);
    if (nums.length !== need) throw new Error(`${where}: мало чисел после «${cmd}»`);
    out.push({ cmd, nums });
    i += 1 + need;
  }
  return out;
}

/** Путь обратно в строку; x → offsetX + scale·x, y → offsetY + scale·y. */
function emit(cmds, tf) {
  return cmds.map(({ cmd, nums }) => {
    const v = nums.slice();
    if (cmd === 'H') v[0] = tf.x(v[0]);
    else if (cmd === 'V') v[0] = tf.y(v[0]);
    else {
      for (let k = 0; k < v.length; k += 2) {
        v[k] = tf.x(v[k]);
        v[k + 1] = tf.y(v[k + 1]);
      }
    }
    return cmd + v.map(num).join(' ');
  }).join('');
}

/**
 * Габариты пути по самой кривой: контрольные точки не считаем, иначе у мелкой фигуры
 * с крутыми дугами рамка раздувается и классификация съезжает.
 */
function bbox(cmds) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  let cx = 0; let cy = 0;
  let cur = [0, 0];
  const add = (x, y) => {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    cx += x; cy += y;
  };
  for (const { cmd, nums } of cmds) {
    if (cmd === 'Z') continue;
    if (cmd === 'M' || cmd === 'L') {
      cur = [nums[0], nums[1]];
      add(cur[0], cur[1]);
    } else if (cmd === 'H') {
      cur = [nums[0], cur[1]];
      add(cur[0], cur[1]);
    } else if (cmd === 'V') {
      cur = [cur[0], nums[0]];
      add(cur[0], cur[1]);
    } else if (cmd === 'C') {
      const [c1x, c1y, c2x, c2y, x, y] = nums;
      for (let k = 0; k <= 8; k += 1) {
        const t = k / 8;
        const u = 1 - t;
        add(u * u * u * cur[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
          u * u * u * cur[1] + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y);
      }
      cur = [x, y];
    }
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/**
 * Разложение фигуры по месту на силуэте — на случай, если в файле нет имён.
 * Пороги подобраны по proportions мастера: расстояния и высоты — в долях фигуры.
 */
function classify(shape, figure, axis) {
  const vTop = (shape.y0 - figure.y0) / figure.h;
  const vBot = (shape.y1 - figure.y0) / figure.h;
  const hRel = shape.h / figure.h;
  const dist = Math.abs(shape.cx - axis) / (figure.w / 2);   // 0 — ось, 1 — край фигуры
  if (vBot < 0.22) return 'traps';                           // полоса на скате плеча
  if (dist > 0.65) {                                         // рука
    if (vTop < 0.20) return 'shoulders';                     // дельтовидная шапка
    if (vTop < 0.30) return dist > 0.85 ? 'triceps' : 'biceps';   // наружная/внутренняя половина
    return 'forearms';                                       // ниже локтя
  }
  if (vTop > 0.70) return 'calves';                          // голень
  if (vTop > 0.45) return hRel > 0.10 ? 'quads' : 'glutes';   // бедро или гребень таза
  if (vTop > 0.30) return dist > 0.35 ? 'obliques' : 'abs';   // бок или прямая мышца
  return 'chest';                                            // грудь
}

// --- читаем мастер
const svg = readFile(SRC);
const paths = [...svg.matchAll(/<path\b([^>]*?)\/?>/g)].map((m, index) => {
  const attrs = m[1];
  const d = (attrs.match(/\sd="([^"]+)"/) || [])[1];
  const id = (attrs.match(/\sid="([^"]+)"/) || [])[1] || '';
  const fill = (attrs.match(/\sfill="(#[0-9A-Fa-f]{6})"/) || [])[1] || '';
  if (!d) throw new Error(`person.svg: у пути №${index} нет d`);
  return { index, id, fill, cmds: parse(d, `путь №${index}`) };
});

/* Силуэт — самая большая фигура (у мастера он ещё и самым тёмным цветом залит). */
const sized = paths.map((p) => ({ p, box: bbox(p.cmds) }));
sized.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
const body = sized[0];
const figure = { ...body.box, y0: body.box.y0, h: body.box.h };
const axis = (body.box.x0 + body.box.x1) / 2;
const zones = sized.slice(1).map((s) => ({ ...s, box: s.box, cx: (s.box.x0 + s.box.x1) / 2 }));

/* Масштаб один по обеим осям: пропорции фигуры сохраняются. */
const scale = VIEW.bodyHeight / figure.h;
const tf = {
  scale,
  x: (x) => VIEW.axis + (x - axis) * scale,
  y: (y) => VIEW.top + (y - figure.y0) * scale,
};

// --- имена: из файла, иначе по месту
const rows = [];
for (const z of zones) {
  let group = null;
  let side = null;
  const m = z.p.id.match(/^zone-([a-z_]+)-(l|r)$/);
  if (m) {
    [, group, side] = m;
    if (!MUSCLE_IDS.includes(group)) throw new Error(`person.svg: id «${z.p.id}» — группа «${group}» неизвестна muscles.js`);
  } else {
    group = classify({ ...z.box, cx: z.cx }, figure, axis);
    side = z.cx < axis ? 'l' : 'r';
  }
  if (!MUSCLE_IDS.includes(group)) throw new Error(`person.svg: группа «${group}» неизвестна muscles.js`);
  rows.push({ ...z, group, side, named: Boolean(m) });
}

/* Проверки: каждая группа — двумя половинами, и ничего не потерялось. */
const byGroup = {};
for (const r of rows) (byGroup[r.group] ||= []).push(r);
const problems = [];
for (const [group, list] of Object.entries(byGroup)) {
  const sides = list.map((r) => r.side).sort().join('');
  if (sides !== 'lr') problems.push(`${group}: стороны «${sides}» вместо «lr»`);
}
if (problems.length) throw new Error(`person.svg: ${problems.join('; ')}`);

// --- пишем модуль для клиента
const groupOrder = MUSCLE_IDS.filter((id) => byGroup[id]);
const lines = [];
lines.push('/* Сгенерировано из person.svg — руками не правим, пересобирается так:');
lines.push('       cd app && ./tools/import_anatomy.sh');
lines.push('');
lines.push('   Фигура вписана в viewBox 100×200: масштаб ' + num(scale) + ' по обеим осям,');
lines.push('   ось симметрии x = 50, макушка y = 11.6. Группы и стороны — из имён фигур');
lines.push('   (id="zone-ГРУППА-l|r"); если имён в мастере нет, инструмент раскладывает');
lines.push('   фигуры по месту на силуэте. */');
lines.push(`export const BODY_PATH = '${emit(body.p.cmds, tf)}';`);
lines.push('');
lines.push('/* id группы → пути её половин (слева и справа). */');
lines.push('export const ZONE_PATHS = {');
for (const group of groupOrder) {
  const left = byGroup[group].find((r) => r.side === 'l');
  const right = byGroup[group].find((r) => r.side === 'r');
  lines.push(`  ${group}: [`);
  lines.push(`    '${emit(left.p.cmds, tf)}',`);
  lines.push(`    '${emit(right.p.cmds, tf)}',`);
  lines.push('  ],');
}
lines.push('};');
lines.push('');
writeFile(OUT, `${lines.join('\n')}`);

print(`импорт: ${SRC} → ${OUT}`);
print(`  масштаб ${num(scale)}, ось x = ${num(axis)}, фигура ${num(figure.w)}×${num(figure.h)} в мастере`);
print(`  групп: ${groupOrder.length}, путей: ${rows.length + 1}`);
print('  группа      стороны   откуда имя');
for (const group of groupOrder) {
  const list = byGroup[group];
  const named = list.every((r) => r.named) ? 'из файла' : 'по месту на фигуре';
  print(`  ${group.padEnd(11)} ${list.map((r) => r.side).sort().join('')}         ${named}`);
}
const missing = MUSCLE_IDS.filter((id) => !byGroup[id]);
if (missing.length) print(`  без зоны в мастере: ${missing.join(', ')}`);
