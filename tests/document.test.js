import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDocument, createElement, createStarter, exportModels, FONTS, importModels, labelDots, placeNew, printableArea, resizeDocument, sanitizeDocument,
} from '../src/document.js';
import { bounds } from '../src/geometry.js';
import { TEMPLATES } from '../src/templates.js';

test('14 x 30 mm deitada e em pé, com 1 mm sem impressão de cada lado', () => {
  const doc = createDocument();
  assert.deepEqual(labelDots(doc), { width: 240, height: 112 });
  assert.deepEqual(printableArea(doc, 96), { x: 0, y: 8, width: 240, height: 96 });
  assert.deepEqual(printableArea({ ...doc, vertical: true }, 96), { x: 8, y: 0, width: 96, height: 240 });
  assert.deepEqual(printableArea(createDocument({ tape: 10 }), 96), { x: 0, y: 0, width: 240, height: 80 });
});

test('exportar e importar preserva o modelo', () => {
  const doc = createStarter();
  doc.elements.push(createElement('barcode', { value: '789', x: 5 }));
  const [model] = importModels(exportModels([{ id: 'x', name: 'Café', doc }]));
  assert.equal(model.name, 'Café');
  const strip = (d) => ({ ...d, elements: d.elements.map(({ id, ...rest }) => rest) });
  assert.deepEqual(strip(model.doc), strip(doc));
});

test('importar recusa arquivos estranhos', () => {
  assert.throws(() => importModels('{'), /JSON/);
  assert.throws(() => importModels('{"a":1}'), /não contém modelos/);
  assert.throws(() => importModels('{"format":"etiquetas-l12","version":2,"models":[]}'), /mais nova/);
  assert.throws(() => importModels('{"format":"etiquetas-l12","version":1,"models":[{}]}'), /etiqueta válida/);
});

test('valores inválidos são corrigidos ou descartados', () => {
  const doc = sanitizeDocument({
    tape: 999, length: 'x', elements: [
      { type: 'text', x: NaN, size: 1e9, align: 'zzz', extra: 1 }, { type: 'toString' }, { type: 'image', src: 'https://exemplo.com/a.png' },
      { type: 'qr', rotation: 44 }, null,
    ],
  });
  assert.equal(doc.tape, 15);
  assert.equal(doc.length, 30);
  assert.deepEqual(doc.elements.map((e) => e.type), ['text', 'qr']);
  assert.equal(doc.elements[0].x, 0);
  assert.equal(doc.elements[0].size, 400);
  assert.equal(doc.elements[0].align, 'center');
  assert.ok(!('extra' in doc.elements[0]));
  assert.equal(doc.elements[1].rotation, 0);
});

test('modelos prontos são válidos e abrem sem alteração', () => {
  assert.ok(TEMPLATES.length > 0);
  for (const { name, doc } of TEMPLATES) {
    const opened = sanitizeDocument(doc);
    assert.ok(name);
    assert.deepEqual({ ...opened, elements: opened.elements.map(({ id, ...el }) => el) }, doc);
  }
});

test('fontes em ordem alfabética', () => {
  assert.deepEqual(FONTS, [...FONTS].sort((a, b) => a.localeCompare(b, 'pt-BR')));
});

test('mudar o tamanho acompanha o texto e não deforma o QR', () => {
  const doc = createDocument();
  doc.elements.push(createElement('text', { x: 0, y: 8, w: 240, h: 96 }), createElement('qr', { x: 0, y: 8, w: 96, h: 96 }));
  const next = resizeDocument(doc, { length: 60 });
  assert.deepEqual(labelDots(next), { width: 480, height: 112 });
  assert.equal(next.elements[0].w, 480);
  assert.equal(next.elements[1].w, next.elements[1].h);
});

test('item novo: o texto único cede espaço, sem sobrepor nem sair da área', () => {
  for (const vertical of [false, true]) {
    const doc = createStarter({ vertical });
    const area = printableArea(doc, 96);
    for (const type of ['qr', 'icon', 'image', 'barcode']) {
      const { box, textBox } = placeNew(doc, type, 96, type === 'image' ? 1.5 : 1);
      const [a, b] = [bounds(createElement(type, box)), bounds(createElement('text', textBox))];
      assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, `${type} sobrepôs`);
      assert.ok(a.left >= area.x - 1 && a.top >= area.y - 1 && a.right <= area.x + area.width + 1 && a.bottom <= area.y + area.height + 1, `${type} saiu`);
    }
  }
});

test('item novo não mexe em etiquetas já montadas', () => {
  const doc = createStarter();
  doc.elements.push(createElement('line'));
  assert.equal(placeNew(doc, 'qr', 96).textBox, null);
  assert.deepEqual(placeNew(doc, 'image', 96, 10).box, { x: 0, y: 44, w: 240, h: 24 });
});
