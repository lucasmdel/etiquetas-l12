import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCalibration, bitmapToRgba, mergeInto, mirror, packBits, rgbaToBitmap, rotate, shift, toPrintOrientation,
} from '../src/bitmap.js';

const bmp = (...rows) => ({
  width: rows[0].length, height: rows.length, data: Uint8Array.from(rows.join(''), (c) => (c === '#' ? 1 : 0)),
});
const show = ({ width, height, data }) =>
  Array.from({ length: height }, (_, y) => Array.from(data.slice(y * width, (y + 1) * width), (v) => (v ? '#' : '.')).join(''));
const image = (width, ...pixels) => ({
  width, height: pixels.length / width, data: Uint8ClampedArray.from(pixels.flatMap((p) => (Array.isArray(p) ? p : [p, p, p, 255]))),
});

test('limiar: abaixo é preto, igual ou acima é branco', () => {
  assert.deepEqual(show(rgbaToBitmap(image(4, 0, 127, 128, 255))), ['##..']);
  assert.deepEqual(show(rgbaToBitmap(image(4, 0, 127, 128, 255), { threshold: 200 })), ['###.']);
});

test('inverter troca preto e branco', () => {
  assert.deepEqual(show(rgbaToBitmap(image(2, 0, 255), { invert: true })), ['.#']);
});

test('transparente vira branco e cores usam luminância', () => {
  assert.deepEqual(show(rgbaToBitmap(image(3, [0, 0, 0, 0], [255, 255, 0, 255], [0, 0, 255, 255]))), ['..#']);
});

test('dithering preserva a proporção de cinza e os extremos', () => {
  const count = (v) => rgbaToBitmap(image(32, ...Array(1024).fill(v)), { dither: true }).data.reduce((a, b) => a + b, 0);
  assert.equal(count(0), 1024);
  assert.equal(count(255), 0);
  assert.ok(Math.abs(count(128) / 1024 - 0.5) < 0.03);
  assert.ok(Math.abs(count(64) / 1024 - 0.75) < 0.03);
});

test('girar é no sentido horário', () => {
  const b = bmp('#..', '##.');
  assert.deepEqual(show(rotate(b, 0)), ['#..', '##.']);
  assert.deepEqual(show(rotate(b, 90)), ['##', '#.', '..']);
  assert.deepEqual(show(rotate(b, 180)), ['.##', '..#']);
  assert.deepEqual(show(rotate(b, 270)), ['..', '.#', '##']);
  assert.deepEqual(show(rotate(b, -90)), show(rotate(b, 270)));
  assert.throws(() => rotate(b, 45), RangeError);
});

test('espelhar e deslocar', () => {
  assert.deepEqual(show(mirror(bmp('#..', '##.'))), ['..#', '.##']);
  assert.deepEqual(show(shift(bmp('#..', '##.'), 1, 0)), ['.#.', '.##']);
  assert.deepEqual(show(shift(bmp('#..', '##.'), 0, -1)), ['##.', '...']);
});

test('calibração desloca depois de girar e espelhar', () => {
  assert.deepEqual(show(applyCalibration(bmp('#..', '...'), { rotation: 180, offsetY: -1 })), ['..#', '...']);
  assert.deepEqual(show(applyCalibration(bmp('#..'), { mirrored: true, offsetX: -1 })), ['.#.']);
});

test('empacotar: bit mais significativo à esquerda, 1 = preto, sobra em branco', () => {
  const { bytesPerRow, height, bytes } = packBits(bmp('#.......##', '.......#.#'));
  assert.equal(bytesPerRow, 2);
  assert.equal(height, 2);
  assert.deepEqual([...bytes], [0x80, 0xc0, 0x01, 0x40]);
});

test('a prévia mostra os mesmos pontos do bitmap', () => {
  assert.deepEqual([...bitmapToRgba(bmp('#.'))], [0, 0, 0, 255, 255, 255, 255, 255]);
});

test('etiqueta deitada: a ponta esquerda sai primeiro e só a faixa central vai para a cabeça', () => {
  // 4 de comprimento x 4 de fita, cabeça de 2 pontos: as linhas 1 e 2 são imprimíveis.
  const label = bmp('####', '#...', '##..', '####');
  assert.deepEqual(show(toPrintOrientation(label, { headDots: 2 })), ['##', '#.', '..', '..']);
});

test('etiqueta em pé não gira; fita estreita ganha margem', () => {
  assert.deepEqual(show(toPrintOrientation(bmp('#.', '##'), { vertical: true, headDots: 4 })), ['.#..', '.##.']);
});

test('somar camadas não apaga preto', () => {
  const target = bmp('#..');
  mergeInto(target, bmp('.#.'));
  assert.deepEqual(show(target), ['##.']);
});
