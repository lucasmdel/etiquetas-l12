// Impressora simulada: cobre a ordem do lote, paradas e erros. Não prova nada sobre a L12 real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBitmap } from '../src/bitmap.js';
import { parseSettings } from '../src/calibration.js';
import { printLabels } from '../src/printing.js';

const settings = { ...parseSettings({}), density: 1, imageWaitMs: 0 };
const labels = (n) => Array.from({ length: n }, () => createBitmap(240, 112));

function fakePrinter({ statuses = [] } = {}) {
  const printer = { state: 'connected', images: 0 };
  printer.write = async (bytes) => { if (bytes[0] === 0x1d && bytes[1] === 0x76) printer.images++; };
  printer.waitFor = async () => Uint8Array.of(0xaa);
  printer.query = async () => Uint8Array.of(statuses.shift() ?? 0);
  return printer;
}

test('imprime todas, em ordem, com progresso', async () => {
  const printer = fakePrinter();
  const seen = [];
  assert.equal(await printLabels(printer, labels(2), settings, { onProgress: (i, n) => seen.push(`${i}/${n}`) }), 2);
  assert.equal(printer.images, 2);
  assert.deepEqual(seen, ['0/2', '1/2']);
});

test('sem papel no meio: para e informa quantas saíram', async () => {
  const printer = fakePrinter({ statuses: [0, 0x04] });
  await assert.rejects(printLabels(printer, labels(3), settings), (e) => /sem papel/.test(e.message) && e.printed === 1);
  assert.equal(printer.images, 1);
});

test('tampa aberta: não envia nada', async () => {
  const printer = fakePrinter({ statuses: [0x02] });
  await assert.rejects(printLabels(printer, labels(1), settings), /tampa aberta/);
  assert.equal(printer.images, 0);
});

test('parar termina a etiqueta atual', async () => {
  const printer = fakePrinter();
  const abort = new AbortController();
  const done = await printLabels(printer, labels(3), settings, { signal: abort.signal, onProgress: () => abort.abort() });
  assert.equal(done, 1);
});
