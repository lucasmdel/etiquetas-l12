import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeCsv, fieldsIn, fillTemplate, parseCsv } from '../src/csv.js';

test('ponto e vírgula do Excel, BOM e linhas vazias', () => {
  const { fields, records } = parseCsv('\ufeffnome;preço\r\nCafé;9,90\r\n\r\nChá;5,00\r\n');
  assert.deepEqual(fields, ['nome', 'preço']);
  assert.deepEqual(records, [{ nome: 'Café', preço: '9,90' }, { nome: 'Chá', preço: '5,00' }]);
});

test('aspas com separador, aspas duplas e quebra de linha', () => {
  const { records } = parseCsv('a,b\n"x, y","diz ""oi""\nlinha 2"\nsó um');
  assert.deepEqual(records, [{ a: 'x, y', b: 'diz "oi"\nlinha 2' }, { a: 'só um', b: '' }]);
});

test('tabulação', () => assert.deepEqual(parseCsv('a\tb\n1\t2').records, [{ a: '1', b: '2' }]));

test('erros claros', () => {
  assert.throws(() => parseCsv(''), /vazio/);
  assert.throws(() => parseCsv('nome'), /sem dados/);
  assert.throws(() => parseCsv('a;A\n1;2'), /repetidos/);
  assert.throws(() => parseCsv('a;\n1;2'), /cada coluna/);
  assert.throws(() => parseCsv('a\n"x'), /aspas/);
});

test('Windows-1252 e UTF-8', () => {
  assert.equal(decodeCsv(Uint8Array.of(0x63, 0x61, 0x66, 0xe9)), 'café');
  assert.equal(decodeCsv(new TextEncoder().encode('café')), 'café');
});

test('campos: sem diferenciar maiúsculas, desconhecido permanece, valor não é reinterpretado', () => {
  assert.deepEqual(fieldsIn('{{nome}} - {{ preço }}'), ['nome', 'preço']);
  assert.equal(fillTemplate('{{Nome}}: {{x}}', { nome: '$& {{x}}' }), '$& {{x}}: {{x}}');
  assert.equal(fillTemplate('{{nome}}', null), '{{nome}}');
});
