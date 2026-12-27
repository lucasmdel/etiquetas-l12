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

/** Registra quando cada comando chega; ok = responde ao avanço após okMs. */
function timedPrinter(okMs) {
  const printer = fakePrinter();
  const { write, waitFor } = printer;
  printer.events = [];
  printer.write = async (bytes) => {
    const name = bytes[0] === 0x1d ? (bytes[1] === 0x76 ? 'imagem' : 'avanço') : bytes[3] === 0x45 ? 'fim' : null;
    if (name) printer.events.push([name, performance.now()]);
    await write(bytes);
  };
  printer.waitFor = (accept, ms) => {
    if (accept(Uint8Array.of(0xaa))) return waitFor();
    return new Promise((resolve) => setTimeout(() => resolve(okMs < ms ? Uint8Array.of(0x4f, 0x4b) : null), Math.min(okMs, ms)));
  };
  return printer;
}

test('ritmo rápido: usa o OK da impressora e mantém o descanso do papel', async () => {
  const printer = timedPrinter(100);
  await printLabels(printer, labels(2), { ...settings, imageWaitMs: 2000 });
  const at = printer.events.map(([, t]) => t);
  assert.deepEqual(printer.events.map(([n]) => n), ['imagem', 'avanço', 'fim', 'imagem', 'avanço', 'fim']);
  assert.ok(at[1] - at[0] < 200, 'avanço logo após a imagem');
  assert.ok(at[2] - at[1] >= 95 && at[2] - at[1] < 600, 'fim logo após o OK');
  assert.ok(at[3] - at[2] >= 1650 && at[3] - at[2] < 2300, `descanso de ${at[3] - at[2]} ms`);
});

test('sem OK, ou no ritmo seguro, a espera é a de antes', async () => {
  const [silent, safe] = [timedPrinter(Infinity), timedPrinter(0)];
  const slow = { ...settings, imageWaitMs: 1000 };
  await Promise.all([printLabels(silent, labels(1), slow), printLabels(safe, labels(1), { ...slow, pace: 'safe' })]);
  for (const { events } of [silent, safe]) assert.ok(events[2][1] - events[0][1] >= 1250);
  assert.ok(safe.events[1][1] - safe.events[0][1] >= 950);
});
