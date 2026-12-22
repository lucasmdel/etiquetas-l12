import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPrintJob, feedDots, isJobDone, mmToDots, parseFlow, parseStatus, rasterImage, setDensity, splitChunks, toHex, toPrintableAscii,
} from '../src/protocol.js';

const raster = { bytesPerRow: 12, height: 240, bytes: new Uint8Array(12 * 240).fill(0xa5) };
const names = (steps) => steps.map((s) => s.name);

test('milímetros para pontos em 203 dpi', () => {
  assert.equal(mmToDots(12), 96);
  assert.equal(mmToDots(30), 240);
});

test('GS v 0 para 96 x 240', () => {
  const out = rasterImage(raster);
  assert.equal(toHex(out.slice(0, 8)), '1D 76 30 00 0C 00 F0 00');
  assert.equal(out.length, 8 + 2880);
  assert.ok(out.slice(8).every((b) => b === 0xa5));
});

test('GS v 0 usa dois bytes na altura e recusa tamanho errado', () => {
  const out = rasterImage({ bytesPerRow: 1, height: 300, bytes: new Uint8Array(300) });
  assert.equal(toHex(out.slice(4, 8)), '01 00 2C 01');
  assert.throws(() => rasterImage({ bytesPerRow: 12, height: 2, bytes: new Uint8Array(23) }), RangeError);
});

test('sequência padrão segue o protocolo Lujiang', () => {
  const steps = buildPrintJob(raster);
  assert.deepEqual(names(steps), ['iniciar', 'acordar', 'imagem', 'próxima etiqueta', 'finalizar']);
  assert.equal(toHex(steps[0].bytes), '10 FF F1 03');
  assert.deepEqual([...steps[1].bytes], Array(12).fill(0));
  assert.equal(toHex(steps[3].bytes), '1D 0C');
  assert.equal(toHex(steps[4].bytes), '10 FF F1 45');
});

test('opções da sequência', () => {
  const steps = buildPrintJob(raster, { density: 0, adjust: true, feed: 'dots', feedAmount: 80, profile: 'aiyin' });
  assert.deepEqual(names(steps),
    ['iniciar', 'acordar', 'densidade', 'ajuste inicial', 'imagem', 'avançar papel', 'ajuste final', 'finalizar']);
  assert.equal(toHex(steps[0].bytes), '10 FF FE 01');
  assert.equal(toHex(steps[2].bytes), '10 FF 10 00 00');
  assert.equal(toHex(steps[5].bytes), '1B 4A 50');
  assert.equal(toHex(steps[7].bytes), '10 FF FE 45');
  assert.deepEqual(names(buildPrintJob(raster, { feed: 'none' })), ['iniciar', 'acordar', 'imagem', 'finalizar']);
});

test('avanço extra vem logo depois de achar a etiqueta, também sem imagem', () => {
  const steps = buildPrintJob(null, { extraFeed: 40 });
  assert.deepEqual(names(steps), ['iniciar', 'acordar', 'próxima etiqueta', 'avanço extra', 'finalizar']);
  assert.equal(toHex(steps[3].bytes), '1B 4A 28');
  assert.ok(!names(buildPrintJob(raster, { feed: 'dots', extraFeed: 40 })).includes('avanço extra'));
});

test('valores inválidos são recusados', () => {
  assert.throws(() => setDensity(3), RangeError);
  assert.throws(() => feedDots(256), RangeError);
  assert.throws(() => buildPrintJob(raster, { profile: 'x' }), RangeError);
  assert.throws(() => buildPrintJob(raster, { feed: 'x' }), RangeError);
  assert.throws(() => splitChunks(raster.bytes, 0), RangeError);
});

test('blocos de 100 bytes preservam a ordem', () => {
  const data = Uint8Array.from({ length: 250 }, (_, i) => i);
  const chunks = splitChunks(data, 100);
  assert.deepEqual(chunks.map((c) => c.length), [100, 100, 50]);
  assert.deepEqual(chunks.flatMap((c) => [...c]), [...data]);
});

test('mensagens de controle de fluxo vistas na L12', () => {
  assert.deepEqual(parseFlow([0x01, 0x07]), { credits: 7 });
  assert.deepEqual(parseFlow([0x02, 0xc8, 0x00]), { mtu: 200 });
  assert.deepEqual(parseFlow([0x03]), {});
});

test('respostas da impressora', () => {
  assert.ok(isJobDone([0xaa]));
  assert.ok(isJobDone([0x4f, 0x4b]));
  assert.ok(!isJobDone([0x00]));
  assert.deepEqual(parseStatus(0), []);
  assert.deepEqual(parseStatus(0x06), ['tampa aberta', 'sem papel']);
  assert.deepEqual(parseStatus(0x50), ['superaquecida']);
  assert.equal(toPrintableAscii([0x4c, 0x31, 0x32, 0]), 'L12');
  assert.equal(toPrintableAscii([0xaa]), '');
});
