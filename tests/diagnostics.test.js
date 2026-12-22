import test from 'node:test';
import assert from 'node:assert/strict';
import { createBitmap } from '../src/bitmap.js';
import { diagnosticStages } from '../src/diagnostics.js';
import { buildPrintJob } from '../src/protocol.js';

const stages = diagnosticStages(createBitmap(96, 240));
const ink = ({ bytes }) => [...bytes].reduce((n, b) => n + b.toString(2).replaceAll('0', '').length, 0);

test('a primeira etapa só move o papel', () => {
  const names = buildPrintJob(stages[0].raster, stages[0].options).map((s) => s.name);
  assert.deepEqual(names, ['iniciar', 'acordar', 'avançar papel', 'finalizar']);
});

test('o aquecimento cresce: nenhum, 6 pontos por linha, linha inteira', () => {
  assert.equal(ink(stages[1].raster), 0);
  assert.equal(ink(stages[2].raster) / 40, 6);
  assert.equal(ink(stages[3].raster) / 16, 96);
});

test('todas as etapas geram trabalhos válidos', () => {
  for (const { raster, options } of stages) assert.ok(buildPrintJob(raster, options).length >= 4);
});
