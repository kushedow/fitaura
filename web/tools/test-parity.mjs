#!/usr/bin/env node
/**
 * Проверка паритета: JS-порт против python-эталона (запуск в Node).
 *
 * Фикстуры (`web/tests/fixtures/parity.json`) сгенерированы `gen_fixtures.py` прогоном
 * синтетических кадров через `app/server.py`. Здесь тот же вход идёт через `web/js/*`,
 * и каждый кадр сравнивается с эталоном поле за полем.
 *
 *   node web/tools/test-parity.mjs            # из корня репозитория
 *   python3 web/tools/gen_fixtures.py && node web/tools/test-parity.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { runParity } from '../tests/parity.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = join(HERE, '..');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

const data = {
  fixtures: readJson(join(WEB, 'tests', 'fixtures', 'parity.json')),
  catalog: readJson(join(WEB, 'exercises.json')),
  figures: readJson(join(WEB, 'figures.json')),
};

const res = await runParity(data);

console.log(`паритет fitaura: JS против python (${data.fixtures.generated_by})\n`);
console.log(`  pyRound:         ${res.roundChecks} проверок`);
console.log(`  uuid упражнений:  ${res.uuid.ok}/${res.uuid.total}`);
for (const s of res.scenarios) {
  console.log(`  ${s.ok ? '✓' : '✗'} ${s.id.padEnd(16)} ${String(s.frames).padStart(3)} кадров,`
    + ` повторов ${s.reps}`);
}
if (!res.ok) {
  console.log(`\nрасхождений: ${res.failures}`);
  for (const p of res.problems) console.log(`  · ${p}`);
  if (res.failures > res.problems.length) {
    console.log(`  … и ещё ${res.failures - res.problems.length}`);
  }
  process.exit(1);
}
console.log('\nвсё совпало: порт ведёт себя как серверный оригинал');
