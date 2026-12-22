import test from 'node:test';
import assert from 'node:assert/strict';
import { code128, code128Symbols, ean13, ean13Digit, qrMatrix } from '../src/codes.js';

test('Code 128: símbolos e dígito verificador conhecidos', () => {
  assert.deepEqual(code128Symbols('PJJ123C'), [104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  assert.deepEqual(code128Symbols('123456'), [105, 12, 34, 56, 44, 106]);
});

test('Code 128: alterna para pares de números quando compensa', () => {
  assert.deepEqual(code128Symbols('AB123456').slice(0, 7), [104, 33, 34, 99, 12, 34, 56]);
  assert.deepEqual(code128Symbols('1234A').slice(0, 5), [105, 12, 34, 100, 33]);
});

test('Code 128: larguras corretas e erro para acentos', () => {
  const { modules } = code128('A1');
  assert.equal(modules.length, 11 * 4 + 13);
  assert.equal(modules[0], 1);
  assert.equal(modules.at(-1), 1);
  assert.throws(() => code128('ação'), /sem acento/);
  assert.throws(() => code128(''), /vazio/);
});

test('EAN-13: calcula, confere e codifica', () => {
  assert.equal(ean13Digit('590123412345'), 7);
  assert.equal(ean13('590123412345').text, '5901234123457');
  assert.equal(ean13('5901234123457').modules.join(''),
    '10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101');
  assert.throws(() => ean13('5901234123450'), /deveria ser 7/);
  assert.throws(() => ean13('123'), /12 ou 13/);
});

test('QR code: tamanho, marcadores e erros', () => {
  const m = qrMatrix('teste');
  assert.equal(m.length, 21);
  assert.deepEqual(m[0].slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 0]);
  assert.throws(() => qrMatrix(''), /vazio/);
  assert.throws(() => qrMatrix('x'.repeat(5000)), /longo demais/);
});
