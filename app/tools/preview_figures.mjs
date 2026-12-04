/* Превью поз упражнений: один SVG вместо растровой картинки.

   Собирается из тех же данных, что и клиент: человечки — `figureToSvg` из
   `static/vue/draw.js` (той же функцией рисуются плитки поз на экране), позы —
   из `data/exercises/*.json` в их порядке. Поэтому превью и приложение не могут
   разойтись, а сам файл остаётся текстовым: диффится в git и масштабируется.

   Запуск — через `tools/preview_figures.sh` (он готовит список файлов: в jsc нет
   чтения каталога) или вручную:
       cd app && .cache/preview-list.json готов → jsc -m tools/preview_figures.mjs
*/

import { figureToSvg } from '../static/vue/draw.js';

const LIST = '.cache/preview-list.json';

const CELL = 96;          // плитка с человечком
const LABEL = 210;        // колонка с названием упражнения
const PAD = 14;
const CAPTION = 22;       // подпись под плиткой
const HEADER = 46;
const BG = '#faf5e9';
const BORDER = '#e3d6bc';
const INK = '#2c2721';
const MUTED = '#7a6f5c';

const escape = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** Обрезать длинную подпись: в плитке 96 px больше 16 символов не читается. */
const short = (text, limit = 16) => (
  String(text).length > limit ? `${String(text).slice(0, limit - 1)}…` : String(text)
);

const readJson = (path) => JSON.parse(readFile(path));

const list = readJson(LIST);
const figures = readJson('static/figures.json').figures;
// порядок строк — как в каталоге: по полю order (без него — в конец), затем по имени файла
const exercises = (list.exercises || [])
  .map((file) => readJson(`data/exercises/${file}`))
  .sort((a, b) => {
    const left = typeof a.order === 'number' ? a.order : Infinity;
    const right = typeof b.order === 'number' ? b.order : Infinity;
    return left - right || String(a.id).localeCompare(String(b.id));
  });

const used = new Set();
const rows = exercises.map((spec) => {
  const poses = (spec.poses || []).map((pose) => {
    const figure = pose.figure;
    if (figure) used.add(figure);
    return { title: pose.name || '', svg: figureToSvg(figures[figure]) };
  });
  return { title: spec.name || spec.id || '', poses };
});

const unused = Object.keys(figures).filter((name) => !used.has(name));
if (unused.length) {
  rows.push({
    title: 'не используются',
    poses: unused.map((name) => ({ title: name, svg: figureToSvg(figures[name]) })),
  });
}

const columns = Math.max(...rows.map((row) => row.poses.length), 1);
const width = PAD + LABEL + columns * (CELL + PAD) + PAD;
const height = HEADER + rows.length * (CELL + CAPTION + PAD) + PAD;

const parts = [];
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"`
  + ` viewBox="0 0 ${width} ${height}" font-family="-apple-system, Segoe UI, Roboto, sans-serif">`);
parts.push(`<rect width="${width}" height="${height}" fill="${BG}"/>`);
parts.push(`<text x="${PAD}" y="${PAD + 14}" font-size="15" font-weight="700" fill="${INK}">`
  + `fitaura · позы упражнений</text>`);
parts.push(`<text x="${PAD}" y="${PAD + 32}" font-size="11" fill="${MUTED}">`
  + `сгенерировано tools/preview_figures.sh — тем же figureToSvg, что рисует плитки в клиенте`
  + `</text>`);

rows.forEach((row, rowIndex) => {
  const top = HEADER + rowIndex * (CELL + CAPTION + PAD);
  parts.push(`<text x="${PAD}" y="${top + CAPTION}" font-size="12" font-weight="600"`
    + ` fill="${rowIndex === rows.length - 1 && unused.length ? MUTED : INK}">`
    + `${escape(short(row.title, 26))}</text>`);

  row.poses.forEach((pose, columnIndex) => {
    const left = PAD + LABEL + columnIndex * (CELL + PAD);
    parts.push(`<rect x="${left}" y="${top}" width="${CELL}" height="${CELL}" rx="10"`
      + ` fill="#ffffff" stroke="${BORDER}" stroke-width="1.5"/>`);
    if (pose.svg) {
      parts.push(`<svg x="${left}" y="${top}" width="${CELL}" height="${CELL}"`
        + ` viewBox="0 0 100 100">${pose.svg}</svg>`);
    } else {
      parts.push(`<text x="${left + CELL / 2}" y="${top + CELL / 2}" font-size="11"`
        + ` fill="${MUTED}" text-anchor="middle">нет фигуры</text>`);
    }
    if (pose.title) {
      parts.push(`<text x="${left + CELL / 2}" y="${top + CELL + 15}" font-size="10.5"`
        + ` fill="${MUTED}" text-anchor="middle">${escape(short(pose.title))}</text>`);
    }
  });
});

parts.push('</svg>');

const out = list.out || '../docs/figures.svg';
writeFile(out, `${parts.join('\n')}\n`);
print(`сохранено: ${out} (${width}×${height}), упражнений: ${exercises.length}, `
  + `фигур: ${Object.keys(figures).length}, не используется: ${unused.length}`);
