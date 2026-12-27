// Liga as peças do editor: barra, conexão, impressão, modelos, CSV e atalhos.
import { bitmapToRgba } from './bitmap.js';
import { explainConnection, PrinterConnection } from './bluetooth.js';
import { loadCalibration } from './calibration.js';
import { decodeCsv, parseCsv } from './csv.js';
import {
  createElement, createStarter, exportModels, importModels, LIMITS, placeNew, printableArea, resizeDocument, sanitizeDocument, SIZE_PRESETS, sizeName,
} from './document.js';
import { alignElements, shrinkAround } from './geometry.js';
import { h, iconSvg, Inspector } from './inspector.js';
import { alignLabel, printLabels, readBattery } from './printing.js';
import { QUERIES } from './protocol.js';
import { prepareAssets, renderDocument, renderPreview, textBoxSize } from './render.js';
import { Stage } from './stage.js';
import { TEMPLATES } from './templates.js';
import { deleteModel, getValue, listModels, prefs, saveModel, setValue } from './storage.js';
import { Store } from './store.js';
import { nextTheme, themeName } from './theme.js';
import { UI_ICONS } from './vendor/lucide.js';

const $ = (id) => document.getElementById(id);
const calibration = loadCalibration();
const { headDots } = calibration;
const printer = new PrinterConnection();
const store = new Store(createStarter(prefs.get('tamanho', {})));
const logs = [];
const CLIPBOARD_TYPE = 'application/x-etiquetas-l12';
const VERSION = '2026-12-27.4'; // aparece no rodapé e no diagnóstico
const RETRY_HINT = 'Desligue e ligue a impressora, feche o LuckJingle no celular e tente de novo.';
let csv = null; // { name, fields, records, index }
let model = null; // { id, name } do modelo aberto; id null = modelo pronto, ainda sem cópia salva
let busy = false;
let battery = null;
let abort = null;
let pasteOffset = 0;

for (const button of document.querySelectorAll('[data-icon]')) button.prepend(iconSvg(UI_ICONS[button.dataset.icon]));

const log = (text) => {
  logs.push(`${new Date().toLocaleTimeString('pt-BR')}  ${text}`);
  if (logs.length > 1000) logs.shift();
};

function message(text, level = '') {
  $('message').textContent = text;
  $('message').dataset.level = level;
}

// ── Prévia ───────────────────────────────────────────────────────────
const currentRecord = () => csv?.records[csv.index] ?? null;

$('real-dots').checked = prefs.get('pontos', false);
$('real-dots').addEventListener('change', () => {
  prefs.set('pontos', $('real-dots').checked);
  draw();
});

const inspector = new Inspector(store, $('inspector'), {
  align: (mode) => {
    const moves = alignElements(store.selected, mode, printableArea(store.doc, headDots));
    store.patch(Object.keys(moves), (el) => moves[el.id]);
  },
  duplicate, remove, fields: () => csv?.fields ?? [],
});
const stage = new Stage(store, {
  view: $('view'), stage: $('stage'), canvas: $('canvas'), margins: $('margins'), overlay: $('overlay'),
}, {
  headDots,
  onEdit: () => inspector.focusMain(),
  onFit: (el) => {
    const size = el.type === 'text' && textBoxSize(el, currentRecord());
    if (size) store.patch([el.id], shrinkAround(el, size));
  },
  paint: (scale) => ($('real-dots').checked ? null : renderPreview(store.doc, { record: currentRecord(), headDots, scale })),
});

function draw() {
  const { bitmap, problems } = renderDocument(store.doc, { record: currentRecord(), headDots });
  stage.show(bitmap, problems);
  $('problems').replaceChildren(...problems.slice(0, 4).map(({ id, level, message: text }) => {
    return h('li', { dataset: { level } }, h('button', { type: 'button', onclick: () => store.select([id]) }, text));
  }));
}

/** Desenha já e de novo quando imagens e fontes recém-usadas terminam de carregar. */
function render() {
  draw();
  prepareAssets(store.doc).then((late) => { if (late) draw(); });
}

let renderQueued = false;
let draftTimer;
store.addEventListener('change', () => {
  if (!renderQueued) {
    renderQueued = true;
    queueMicrotask(() => { renderQueued = false; render(); });
  }
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
  updateControls();
});

const saveDraft = () => setValue('rascunho', { doc: store.doc, model }).catch((error) => log(`Rascunho não salvo: ${error.message}`));

// ── Itens ────────────────────────────────────────────────────────────
function add(type, props = {}, ratio = 1) {
  const { box, textBox } = placeNew(store.doc, type, headDots, ratio);
  const el = createElement(type, { ...box, ...props });
  store.update((doc) => {
    if (textBox) Object.assign(doc.elements[0], textBox);
    doc.elements.push(el);
  });
  store.select([el.id]);
  if (type === 'text' || type === 'qr' || type === 'barcode') inspector.focusMain();
}

function insertCopies(elements, offset) {
  const copies = elements.map((el) => createElement(el.type, { ...el, x: el.x + offset, y: el.y + offset }));
  store.update((doc) => { doc.elements.push(...copies); });
  store.select(copies.map((el) => el.id));
}

function duplicate() {
  if (store.selected.length) insertCopies(store.selected, 8);
}

function remove() {
  const ids = store.selection;
  if (ids.size) store.update((doc) => { doc.elements = doc.elements.filter((el) => !ids.has(el.id)); });
}

async function addImage(file) {
  try {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.src = url;
    await image.decode().finally(() => URL.revokeObjectURL(url));
    // Reduz fotos grandes: a impressora não aproveita mais que isso.
    const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = h('canvas', { width: Math.max(1, Math.round(image.naturalWidth * scale)), height: Math.max(1, Math.round(image.naturalHeight * scale)) });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    add('image', { src: canvas.toDataURL('image/png') }, canvas.width / canvas.height);
  } catch {
    message('Não foi possível abrir essa imagem. Tente PNG ou JPG.', 'error');
  }
}

// ── Tamanho ──────────────────────────────────────────────────────────
const savedSizes = () => prefs.get('tamanhos', []).filter((s) => Number.isFinite(s?.tape) && Number.isFinite(s?.length));
const sameSize = (a, b) => a.tape === b.tape && a.length === b.length;

function fillSizes() {
  const { doc } = store;
  const sizes = [...SIZE_PRESETS, ...savedSizes().filter((s) => !SIZE_PRESETS.some((p) => sameSize(p, s)))];
  if (!sizes.some((s) => sameSize(s, doc))) sizes.push({ tape: doc.tape, length: doc.length });
  $('size').replaceChildren(...sizes.map((s) => h('option', { value: `${s.tape}x${s.length}` }, sizeName(s))), h('option', { value: 'outro' }, 'Outro tamanho…'));
  $('size').value = `${doc.tape}x${doc.length}`;
}

function setSize(size) {
  store.update((doc) => resizeDocument(doc, size));
  const { tape, length, vertical } = store.doc;
  prefs.set('tamanho', { tape, length, vertical });
}

function openSizeDialog() {
  const { doc } = store;
  [$('size-tape').min, $('size-tape').max] = LIMITS.tape;
  [$('size-length').min, $('size-length').max] = LIMITS.length;
  $('size-tape').value = doc.tape;
  $('size-length').value = doc.length;
  $('size-vertical').value = doc.vertical ? '1' : '';
  $('size-save').checked = false;
  const list = () => $('size-saved').replaceChildren(...savedSizes().map((s) => h('button', {
    type: 'button', className: 'chip', title: 'Remover da lista', onclick: () => {
      prefs.set('tamanhos', savedSizes().filter((o) => !sameSize(o, s)));
      fillSizes();
      list();
    },
  }, `${sizeName(s)} ✕`)));
  list();
  $('size-dialog').showModal();
}

$('size').addEventListener('change', () => {
  if ($('size').value === 'outro') {
    fillSizes();
    openSizeDialog();
    return;
  }
  const [tape, length] = $('size').value.split('x').map(Number);
  setSize({ tape, length });
});
$('size-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const size = { tape: Number($('size-tape').value), length: Number($('size-length').value) };
  if ($('size-save').checked && !savedSizes().some((s) => sameSize(s, size))) prefs.set('tamanhos', [...savedSizes(), size]);
  setSize({ ...size, vertical: Boolean($('size-vertical').value) });
  $('size-dialog').close();
});

// ── Conexão ──────────────────────────────────────────────────────────
function updateControls() {
  const { state } = printer;
  $('status').dataset.state = state;
  $('status').textContent = {
    connected: `Conectada${battery === null ? '' : ` · bateria ${battery}%`}`, connecting: 'Conectando…', disconnected: 'Desconectada',
  }[state];
  $('connect').textContent = state === 'connected' ? 'Desconectar' : printer.device ? 'Outra impressora' : 'Conectar';
  $('connect').disabled = busy || !PrinterConnection.supported;
  $('reconnect').hidden = state !== 'disconnected' || !printer.device;
  $('reconnect').disabled = busy;
  $('align-label').disabled = busy || state !== 'connected';
  $('print').disabled = busy || !PrinterConnection.supported;
  $('cancel').hidden = !abort;
  $('undo').disabled = !store.canUndo;
  $('redo').disabled = !store.canRedo;
  $('model-name').textContent = model ? `· ${model.name}` : '';
  fillSizes();
}

async function connect({ choose = !printer.device } = {}) {
  message('Procurando a impressora…');
  try {
    if (choose) await printer.choose();
    await printer.connect();
    await printer.query(QUERIES.model);
    battery = await readBattery(printer);
    message(battery !== null && battery <= 15 ? 'Conectada, mas a bateria está fraca.' : 'Impressora conectada.');
    return true;
  } catch (error) {
    log(`Conexão: ${error.name}: ${error.message}`);
    const text = await explainConnection(error);
    message(text ?? 'Nenhuma impressora foi escolhida.', text ? 'error' : '');
    return false;
  }
}

async function exclusive(operation) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    await operation();
  } finally {
    busy = false;
    abort = null;
    updateControls();
  }
}

printer.addEventListener('log', ({ detail }) => log(detail.text));
printer.addEventListener('state', () => {
  if (printer.state !== 'connected') battery = null;
  if (printer.state === 'disconnected' && !busy) message('Impressora desconectada.');
  updateControls();
});
$('connect').addEventListener('click', () => (printer.state === 'connected' ? printer.disconnect() : exclusive(() => connect({ choose: true }))));
$('reconnect').addEventListener('click', () => exclusive(() => connect({ choose: false })));
$('align-label').addEventListener('click', () => exclusive(async () => {
  message('Alinhando o papel…');
  try {
    await alignLabel(printer, calibration, { log });
    message('Papel alinhado.');
  } catch (error) {
    log(`Alinhar: ${error.message}`);
    message(`Não alinhou: ${error.message}. ${RETRY_HINT}`, 'error');
  }
}));

// ── Impressão ────────────────────────────────────────────────────────
/** O botão diz quantas etiquetas vão sair (cópias × linhas do CSV). */
function updateCount() {
  const copies = $('copies').checkValidity() ? Number($('copies').value) : 0;
  let rows = 1;
  try {
    rows = selectedRecords().length;
  } catch { /* intervalo do CSV ainda incompleto: o erro aparece ao imprimir */ }
  const total = copies * rows;
  $('print-label').textContent = total > 1 ? `Imprimir ${total} etiquetas` : 'Imprimir';
  $('copies-less').disabled = copies === 1;
  $('copies-more').disabled = copies === 200;
}

function stepCopies(delta) {
  $('copies').value = Math.min(200, Math.max(1, (Math.trunc(Number($('copies').value)) || 1) + delta));
  updateCount();
}
$('copies-less').addEventListener('click', () => stepCopies(-1));
$('copies-more').addEventListener('click', () => stepCopies(1));
for (const id of ['copies', 'csv-from', 'csv-to']) $(id).addEventListener('input', updateCount);

/** Mantém a tela acesa: no celular, a tela apagada pode derrubar o Bluetooth no meio do lote. */
async function keepScreenOn() {
  try {
    return await navigator.wakeLock?.request('screen');
  } catch {
    return null; // sem suporte ou economia de bateria: imprime mesmo assim
  }
}

function selectedRecords() {
  if (!csv) return [{ record: null, line: null }];
  const from = Number($('csv-from').value);
  const to = Number($('csv-to').value);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > csv.records.length || from > to) {
    throw new Error(`Escolha linhas de 1 a ${csv.records.length}.`);
  }
  return csv.records.slice(from - 1, to).map((record, i) => ({ record, line: from + i }));
}

/** Monta todas as etiquetas antes de imprimir, para um erro não aparecer no meio do lote. */
async function buildLabels() {
  const copies = Number($('copies').value);
  if (!$('copies').checkValidity() || !Number.isInteger(copies)) throw new Error('Informe de 1 a 200 cópias.');
  if (!store.doc.elements.length) throw new Error('A etiqueta está vazia.');
  await prepareAssets(store.doc);
  const labels = [];
  const lines = [];
  for (const { record, line } of selectedRecords()) {
    const { bitmap, problems } = renderDocument(store.doc, { record, headDots });
    const failure = problems.find((p) => p.level === 'error');
    if (failure) {
      store.select([failure.id]);
      if (line) showRecord(line - 1);
      throw new Error(`${line ? `Linha ${line}: ` : ''}${failure.message}`);
    }
    if (!csv && !bitmap.data.includes(1)) throw new Error('A etiqueta está em branco.');
    for (let i = 0; i < copies; i++) {
      labels.push(bitmap);
      lines.push(line);
    }
  }
  return { labels, lines };
}

const print = () => exclusive(async () => {
  let job;
  try {
    job = await buildLabels();
  } catch (error) {
    message(error.message, 'error');
    return;
  }
  const { labels, lines } = job;
  if (labels.length > 20 && !confirm(`Imprimir ${labels.length} etiquetas?`)) return;
  if (printer.state !== 'connected' && !(await connect())) return;

  const settings = { ...calibration, density: Number($('density').value) };
  if (labels.length > 1) abort = new AbortController();
  updateControls();
  const screenLock = labels.length > 1 ? await keepScreenOn() : null;
  const plural = (n) => `${n} ${n === 1 ? 'etiqueta' : 'etiquetas'}`;
  try {
    const printed = await printLabels(printer, labels, settings, {
      vertical: store.doc.vertical, signal: abort?.signal, log,
      onProgress: (done, total) => message(total > 1 ? `Imprimindo ${done + 1} de ${total}…` : 'Imprimindo…'),
    });
    battery = (await readBattery(printer)) ?? battery;
    message(printed < labels.length ? `Parado. ${plural(printed)} de ${labels.length} enviadas.` : `Pronto: ${plural(printed)}.`);
  } catch (error) {
    log(`Impressão: ${error.message}`);
    const where = labels.length > 1 ? ` Terminaram ${error.printed ?? 0} de ${labels.length}${lines[error.printed] ? `; continue da linha ${lines[error.printed]}` : ''}.` : '';
    const hint = /avisou/.test(error.message) ? 'Resolva e tente de novo.' : RETRY_HINT;
    message(`A impressão falhou: ${error.message}.${where} ${hint}`, 'error');
  } finally {
    screenLock?.release().catch(() => {});
  }
});

$('print').addEventListener('click', print);
$('cancel').addEventListener('click', () => {
  abort?.abort();
  message('Parando depois desta etiqueta…');
});
addEventListener('beforeunload', (event) => { if (abort) event.preventDefault(); });
$('density').value = String(prefs.get('densidade', calibration.density ?? 1));
$('density').addEventListener('change', () => prefs.set('densidade', Number($('density').value)));

// ── CSV ──────────────────────────────────────────────────────────────
function showRecord(index) {
  csv.index = Math.min(csv.records.length - 1, Math.max(0, index));
  $('csv-index').textContent = `Linha ${csv.index + 1} de ${csv.records.length}`;
  $('csv-prev').disabled = csv.index === 0;
  $('csv-next').disabled = csv.index === csv.records.length - 1;
  render();
}

async function loadCsv(file) {
  try {
    csv = { name: file.name, index: 0, ...parseCsv(decodeCsv(await file.arrayBuffer())) };
  } catch (error) {
    message(error.message, 'error');
    return;
  }
  $('csv').hidden = false;
  $('csv-name').textContent = csv.name;
  for (const [id, value] of [['csv-from', 1], ['csv-to', csv.records.length]]) {
    $(id).max = csv.records.length;
    $(id).value = value;
  }
  showRecord(0);
  updateCount();
  inspector.render(true);
  message(`Campos disponíveis: ${csv.fields.map((f) => `{{${f}}}`).join(', ')}. Selecione um texto ou código para inserir.`);
}

$('csv-open').addEventListener('click', () => $('file-csv').click());
$('csv-prev').addEventListener('click', () => showRecord(csv.index - 1));
$('csv-next').addEventListener('click', () => showRecord(csv.index + 1));
$('csv-close').addEventListener('click', () => {
  csv = null;
  $('csv').hidden = true;
  updateCount();
  message('');
  render();
  inspector.render(true);
});

// ── Modelos ──────────────────────────────────────────────────────────
function modelMessage(text, level = '') {
  $('model-message').textContent = text;
  $('model-message').dataset.level = level;
}

function download(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fileName = (name) => `${name.normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'modelo'}.json`;

async function showModels() {
  const models = await listModels();
  $('export').disabled = !models.length;
  $('model-list').replaceChildren(...[...TEMPLATES, ...models].map((item) => {
    const builtIn = !item.id;
    const thumb = h('canvas');
    prepareAssets(item.doc).then(() => {
      const { bitmap } = renderDocument(item.doc, { headDots });
      Object.assign(thumb, { width: bitmap.width, height: bitmap.height });
      thumb.getContext('2d').putImageData(new ImageData(bitmapToRgba(bitmap), bitmap.width, bitmap.height), 0, 0);
    });
    return h('li', {}, thumb, h('span', { className: 'name' }, item.name, h('small', {}, `${sizeName(item.doc)}${builtIn ? ' · modelo pronto' : ''}`)),
      h('button', { type: 'button', onclick: () => openModel(item) }, 'Abrir'),
      h('button', { type: 'button', onclick: () => download(fileName(item.name), exportModels([item])) }, 'Exportar'),
      !builtIn && h('button', {
        type: 'button', title: 'Excluir', 'aria-label': `Excluir ${item.name}`, onclick: async () => {
          if (!confirm(`Excluir o modelo "${item.name}"? Não dá para desfazer.`)) return;
          await deleteModel(item.id);
          if (model?.id === item.id) model = null;
          updateControls();
          showModels();
        },
      }, iconSvg(UI_ICONS.excluir)));
  }));
  if (!models.length) $('model-list').append(h('li', { className: 'hint' }, 'Os modelos que você salvar aparecem aqui.'));
}

function openModel(item) {
  model = { id: item.id ?? null, name: item.name };
  store.replace(sanitizeDocument(item.doc));
  $('models-dialog').close();
  message(`Modelo "${item.name}" aberto.`);
}

async function openModels() {
  $('model-input').value = model?.name ?? '';
  modelMessage('');
  await showModels();
  $('models-dialog').showModal();
  $('model-input').focus();
}

async function save(name) {
  const existing = (await listModels()).find((m) => m.name === name);
  if (existing && existing.id !== model?.id && !confirm(`Já existe um modelo "${name}". Substituir?`)) return false;
  const id = existing?.id ?? ((model?.name === name && model.id) || crypto.randomUUID());
  await saveModel({ id, name, doc: store.doc });
  model = { id, name };
  saveDraft();
  updateControls();
  return true;
}

async function importFile(file) {
  if (!$('models-dialog').open) await openModels();
  try {
    const models = importModels(await file.text());
    for (const item of models) await saveModel({ id: crypto.randomUUID(), ...item });
    modelMessage(models.length === 1 ? '1 modelo importado.' : `${models.length} modelos importados.`);
    await showModels();
  } catch (error) {
    modelMessage(error.message, 'error');
  }
}

$('models').addEventListener('click', openModels);
$('save').addEventListener('click', quickSave);
async function quickSave() {
  if (!model) openModels();
  else if (await save(model.name)) message(`Modelo "${model.name}" salvo.`);
}
$('save-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = $('model-input').value.trim();
  if (!name) return;
  if (await save(name)) {
    modelMessage(`"${name}" salvo neste navegador.`);
    showModels();
  }
});
$('import').addEventListener('click', () => $('file-json').click());
$('export').addEventListener('click', async () => download('modelos-etiquetas-l12.json', exportModels(await listModels())));
$('new').addEventListener('click', () => {
  model = null;
  store.replace(createStarter(store.doc));
  store.select([store.doc.elements[0].id]);
  updateControls();
  inspector.focusMain();
});

// ── Arquivos, área de transferência e atalhos ────────────────────────
function openFile(file) {
  if (file.type.startsWith('image/')) return addImage(file);
  if (/\.csv$/i.test(file.name)) return loadCsv(file);
  if (/\.json$/i.test(file.name)) return importFile(file);
  return message('Use uma imagem, um CSV ou um modelo JSON.', 'error');
}

for (const id of ['file-image', 'file-csv', 'file-json']) {
  $(id).addEventListener('change', async () => {
    const [file] = $(id).files;
    if (file) await openFile(file);
    $(id).value = '';
  });
}
for (const button of document.querySelectorAll('[data-add]')) {
  button.addEventListener('click', () => (button.dataset.add === 'image' ? $('file-image').click() : add(button.dataset.add)));
}

addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  document.body.classList.add('dropping');
});
addEventListener('dragleave', (event) => { if (!event.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', async (event) => {
  document.body.classList.remove('dropping');
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  for (const file of [...event.dataTransfer.files]) await openFile(file);
});

const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));
const typing = (target) => target.matches?.('textarea, select, input:not([type=checkbox], [type=range])');

function copy(event) {
  if (dialogOpen() || typing(event.target) || !store.selected.length || !getSelection().isCollapsed) return;
  event.preventDefault();
  event.clipboardData.setData(CLIPBOARD_TYPE, JSON.stringify(store.selected));
  event.clipboardData.setData('text/plain', store.selected.map((el) => el.text ?? el.value ?? '').filter(Boolean).join('\n'));
  pasteOffset = 0;
  if (event.type === 'cut') remove();
}
addEventListener('copy', copy);
addEventListener('cut', copy);
addEventListener('paste', (event) => {
  if (dialogOpen()) return;
  const image = [...event.clipboardData.files].find((f) => f.type.startsWith('image/'));
  if (!image && typing(event.target)) return;
  event.preventDefault();
  if (image) {
    addImage(image);
    return;
  }
  const items = event.clipboardData.getData(CLIPBOARD_TYPE);
  if (items) {
    pasteOffset += 8;
    insertCopies(sanitizeDocument({ elements: JSON.parse(items) }).elements, pasteOffset);
    return;
  }
  const text = event.clipboardData.getData('text/plain').trim();
  if (text) add('text', { text });
});

function travel(action) {
  if (document.activeElement?.type !== 'textarea') document.activeElement?.blur();
  store[action]();
}

addEventListener('keydown', (event) => {
  if (dialogOpen()) return;
  const key = event.key.toLowerCase();
  const command = event.ctrlKey || event.metaKey;
  const run = (action) => { event.preventDefault(); action(); };
  if (command && !event.altKey) {
    if (key === 'enter' || key === 'p') return run(print);
    if (key === 's') return run(quickSave);
    if (key === 'z') return run(() => travel(event.shiftKey ? 'redo' : 'undo'));
    if (key === 'y') return run(() => travel('redo'));
    if (key === 'd') return run(duplicate);
    if (key === 'a' && !typing(event.target)) return run(() => store.select(store.doc.elements.map((el) => el.id)));
    return undefined;
  }
  if (key === 'escape') return run(() => (typing(event.target) ? event.target.blur() : store.select([])));
  if (typing(event.target)) return undefined;
  if ((key === 'delete' || key === 'backspace') && store.selection.size) return run(remove);
  const arrow = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (arrow && store.selection.size && event.target.type !== 'range') {
    const step = event.shiftKey ? 8 : 1;
    return run(() => store.patch(store.selection, (el) => ({ x: el.x + arrow[0] * step, y: el.y + arrow[1] * step }), 'setas'));
  }
  return undefined;
});

// ── Demais botões e início ───────────────────────────────────────────
$('undo').addEventListener('click', () => travel('undo'));
$('redo').addEventListener('click', () => travel('redo'));
$('help').addEventListener('click', () => $('help-dialog').showModal());
for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => button.closest('dialog').close());
const labelTheme = (name) => { $('theme').title = name; $('theme').setAttribute('aria-label', `${name}. Trocar tema`); };
labelTheme(themeName());
$('theme').addEventListener('click', () => labelTheme(nextTheme()));
$('diagnostics').addEventListener('click', async () => {
  const text = [`Versão: ${VERSION}`, `Navegador: ${navigator.userAgent}`, `Calibração: ${JSON.stringify(calibration)}`, '', ...logs].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    message('Diagnóstico copiado.');
  } catch {
    message('O navegador não permitiu copiar.', 'error');
  }
});

updateCount();
$('version').textContent = `Versão ${VERSION}`;
$('unsupported').hidden = PrinterConnection.supported;
try {
  const draft = await getValue('rascunho');
  if (draft) {
    store.doc = sanitizeDocument(draft.doc);
    model = draft.model ?? null;
  }
} catch (error) {
  log(`Rascunho não restaurado: ${error.message}`);
}
render();
updateControls();
const firstText = store.doc.elements.find((el) => el.type === 'text');
if (firstText) {
  store.select([firstText.id]);
  if (matchMedia('(pointer: fine)').matches) inspector.focusMain();
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((error) => log(`Uso offline indisponível: ${error.message}`));
