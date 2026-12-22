import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createElement } from '../src/document.js';
import { alignElements, bounds, hitTest, resizeElement, rotationFor, shrinkAround, snapBox, snapTargets } from '../src/geometry.js';
import { Store } from '../src/store.js';
import { fitText, wrapText } from '../src/text-layout.js';

const box = (props) => createElement('frame', { x: 10, y: 20, w: 40, h: 20, ...props });
const measureAt = (size) => (s) => s.length * size * 0.5;

test('limites e clique consideram o giro', () => {
  const el = box({ rotation: 90 });
  assert.deepEqual(bounds(el), { left: 20, top: 10, right: 40, bottom: 50 });
  assert.equal(hitTest([el], { x: 30, y: 12 }), el);
  assert.equal(hitTest([el], { x: 12, y: 30 }), undefined);
});

test('redimensionar mantém o lado oposto fixo, também girado', () => {
  assert.deepEqual(resizeElement(box(), { sx: 1, sy: 0 }, { x: 70, y: 0 }), { w: 60, h: 20, x: 10, y: 20 });
  assert.deepEqual(resizeElement(box(), { sx: -1, sy: -1 }, { x: 0, y: 10 }), { w: 50, h: 30, x: 0, y: 10 });
  const turned = box({ rotation: 90 });
  const next = { ...turned, ...resizeElement(turned, { sx: 1, sy: 0 }, { x: 30, y: 70 }) };
  assert.equal(next.w, 60);
  assert.equal(bounds(next).top, 10);
  const ratio = resizeElement(box(), { sx: 1, sy: 1 }, { x: 90, y: 40 }, { keepRatio: true });
  assert.equal(ratio.w / ratio.h, 2);
});

test('encolher a caixa não move o texto', () => {
  const el = createElement('text', { x: 0, y: 0, w: 100, h: 60 });
  const size = { w: 40, h: 20 };
  assert.deepEqual(shrinkAround(el, size), { ...size, x: 30, y: 20 });
  assert.deepEqual(shrinkAround({ ...el, align: 'left' }, size), { ...size, x: 0, y: 20 });
  assert.deepEqual(shrinkAround({ ...el, align: 'right' }, size), { ...size, x: 60, y: 20 });
  const turned = { ...el, align: 'left', rotation: 90 };
  assert.equal(bounds({ ...turned, ...shrinkAround(turned, size) }).top, bounds(turned).top);
});

test('girar encaixa em ângulos comuns', () => {
  const el = box({ x: 0, y: 0, w: 20, h: 20 });
  assert.equal(rotationFor(el, { x: 10, y: -50 }), 0);
  assert.equal(rotationFor(el, { x: 60, y: 11 }), 90);
  assert.equal(rotationFor(el, { x: 40, y: 0 }, { step: 90 }), 90);
});

test('encaixe em guias', () => {
  const targets = snapTargets([{ x: 0, y: 0, width: 100, height: 50 }], []);
  const { dx, dy, guides } = snapBox({ left: 28, right: 68, top: 10, bottom: 20 }, targets, 3);
  assert.deepEqual([dx, dy, guides], [2, 0, { x: 50, y: null }]);
});

test('alinhar um item usa a área; vários usam o conjunto', () => {
  const [a, b] = [box({ x: 10 }), box({ x: 60 })];
  assert.equal(alignElements([a], 'right', { x: 0, y: 0, width: 200, height: 96 })[a.id].x, 160);
  assert.equal(alignElements([a, b], 'left', { x: 0, y: 0, width: 200, height: 96 })[b.id].x, 10);
});

test('texto: quebra por palavras e maior tamanho que cabe', () => {
  assert.deepEqual(wrapText('um dois três', 7, (s) => s.length), { lines: ['um dois', 'três'], broken: false });
  assert.deepEqual(wrapText('a\n\nb', 7, (s) => s.length).lines, ['a', '', 'b']);
  assert.deepEqual(wrapText('abcdef', 4, (s) => s.length), { lines: ['abcd', 'ef'], broken: true });
  const fit = fitText('abcd', 100, 40, measureAt);
  assert.deepEqual([fit.size, fit.fits], [35, true]);
  assert.equal(fitText('abcdefghij', 100, 400, measureAt).size, 20);
  assert.equal(fitText('x'.repeat(999), 10, 10, measureAt).fits, false);
});

test('desfazer e refazer; digitação e arraste viram um passo', () => {
  const doc = createDocument();
  doc.elements.push(box());
  const store = new Store(doc);
  const [{ id }] = doc.elements;
  const x = () => store.doc.elements[0].x;
  store.patch([id], { x: 1 }, 'gesto:1');
  store.patch([id], { x: 2 }, 'gesto:1');
  store.seal();
  store.patch([id], { x: 3 }, 'gesto:1');
  assert.equal(x(), 3);
  store.undo();
  assert.equal(x(), 2);
  store.undo();
  assert.equal(x(), 10);
  assert.equal(store.canUndo, false);
  store.redo();
  assert.equal(x(), 2);
  store.patch([id], { x: 9 });
  assert.equal(store.canRedo, false);
});

test('desfazer uma inclusão limpa a seleção', () => {
  const store = new Store(createDocument());
  const el = box();
  store.update((doc) => { doc.elements.push(el); });
  store.select([el.id]);
  store.undo();
  assert.equal(store.selection.size, 0);
});
