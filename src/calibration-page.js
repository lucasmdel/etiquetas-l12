// Interface da página de calibração e teste.
import { applyCalibration, bitmapToRgba, packBits, rgbaToBitmap } from './bitmap.js';
import { PrinterConnection } from './bluetooth.js';
import { CALIBRATION_KEY, parseSettings, readSaved } from './calibration.js';
import { diagnosticStages } from './diagnostics.js';
import { alignLabel, readBattery, sendJob, waitIdle } from './printing.js';
import { buildPrintJob, mmToDots, parseStatus, QUERIES } from './protocol.js';
import { drawMainPattern, drawWidthPattern } from './patterns.js';

const $ = (id) => document.getElementById(id);
const form = $('settings');
const printer = new PrinterConnection();
let busy = false;
let bitmap = null;

// ── Log ──────────────────────────────────────────────────────────────
function log(text, kind = '') {
  const line = document.createElement('div');
  line.textContent = `${new Date().toLocaleTimeString('pt-BR')}  ${text}`;
  if (kind) line.dataset.kind = kind;
  $('log').append(line);
  $('log').scrollTop = $('log').scrollHeight;
}

function showResult(text, kind = '') {
  $('result').textContent = text;
  $('result').dataset.kind = kind;
}

// ── Configurações ────────────────────────────────────────────────────
function readRaw() {
  return Object.fromEntries([...form.elements].filter((el) => el.name)
    .map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
}

const readSettings = () => parseSettings(readRaw());

function restoreSettings() {
  for (const [name, value] of Object.entries(readSaved())) {
    const el = form.elements[name];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = value;
    else el.value = value;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(CALIBRATION_KEY, JSON.stringify(readRaw()));
  } catch { /* sem armazenamento: vale só para esta visita */ }
}

// ── Prévia: usa o mesmo bitmap que será enviado ──────────────────────
function render() {
  const valid = form.checkValidity();
  if (valid) {
    const s = readSettings();
    const height = mmToDots(s.labelHeight);
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    (s.pattern === 'width' ? drawWidthPattern : drawMainPattern)(ctx, s.headDots, height);
    bitmap = applyCalibration(rgbaToBitmap(ctx.getImageData(0, 0, s.headDots, height)), {
      rotation: s.rotation, mirrored: s.mirrored, offsetX: s.offsetX, offsetY: s.offsetY,
    });
    drawPreview(s);
    saveSettings();
  } else {
    bitmap = null;
    $('caption').textContent = 'Corrija os valores destacados.';
  }
  updateControls();
}

function drawPreview({ labelWidth }) {
  const labelDots = mmToDots(labelWidth);
  const canvasWidth = Math.max(labelDots, bitmap.width);
  const left = Math.floor((canvasWidth - bitmap.width) / 2);
  const canvas = $('preview');
  canvas.width = canvasWidth;
  canvas.height = bitmap.height;
  canvas.style.width = `${canvasWidth * 2}px`;
  const ctx = canvas.getContext('2d');
  // O que fica fora da área de impressão aparece em cinza.
  ctx.fillStyle = '#d9dce1';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.putImageData(new ImageData(bitmapToRgba(bitmap), bitmap.width, bitmap.height), left, 0);
  $('caption').textContent = `${bitmap.width} × ${bitmap.height} pontos. O topo da prévia sai primeiro. `
    + 'Em cinza, a margem sem impressão, supondo a etiqueta centralizada.';
}

// ── Conexão ──────────────────────────────────────────────────────────
function updateControls() {
  const { state } = printer;
  const connected = state === 'connected';
  $('status').dataset.state = state;
  $('status').textContent = { connected: 'Conectada', connecting: 'Conectando…', disconnected: 'Desconectada' }[state];
  $('connect').textContent = connected ? 'Desconectar' : 'Conectar';
  $('connect').disabled = busy || state === 'connecting' || !PrinterConnection.supported;
  $('reconnect').hidden = state !== 'disconnected' || !printer.device;
  $('reconnect').disabled = busy;
  $('print').disabled = !connected || busy || !bitmap;
  $('align').disabled = $('print').disabled;
  $('diagnose').disabled = $('print').disabled;
  $('print').textContent = busy && connected ? 'Aguarde…' : connected ? 'Imprimir teste' : 'Conecte a impressora';
}

async function identify() {
  for (const [name, label] of [['model', 'Modelo'], ['firmware', 'Firmware'], ['battery', 'Bateria'], ['status', 'Estado']]) {
    const reply = await printer.query(QUERIES[name]);
    if (!reply) log(`${label}: sem resposta`);
    else if (name === 'battery' && reply.length === 2) log(`${label}: ${reply[1]}%`);
    else if (name === 'status' && reply.length === 1) log(`${label}: ${parseStatus(reply[0]).join(', ') || 'pronta'}`);
  }
}

async function connect({ choose }) {
  busy = true;
  updateControls();
  showResult('');
  try {
    if (choose) await printer.choose();
    await printer.connect();
    log('Conectada.');
    await identify();
  } catch (error) {
    if (error.name === 'NotFoundError') {
      log(`Nenhum dispositivo escolhido (${error.message}).`);
    } else {
      log(`Não foi possível conectar: ${error.message}`, 'error');
      showResult('Não conectou. Desligue e ligue a impressora, confira se o LuckJingle está fechado no celular e tente de novo.', 'error');
    }
  } finally {
    busy = false;
    updateControls();
  }
}

// ── Impressão ────────────────────────────────────────────────────────
/** Ocupa a tela durante uma operação e mostra a falha de forma compreensível. */
async function runExclusive(message, operation) {
  if (busy || !bitmap) return;
  busy = true;
  updateControls();
  showResult(message);
  try {
    await operation(readSettings());
  } catch (error) {
    log(`Erro ao imprimir: ${error.message}`, 'error');
    showResult(`${error.stage ? `Parou na ${error.stage}.` : 'O envio falhou.'} Copie o diagnóstico, desligue e ligue a impressora e reconecte.`, 'error');
  } finally {
    busy = false;
    updateControls();
  }
}

const print = () => runExclusive('Enviando…', async (s) => {
  const raster = packBits(bitmap);
  log(`Teste "${s.pattern}": ${raster.bytesPerRow * 8} × ${raster.height} pontos`);
  const confirmed = await sendJob(printer, buildPrintJob(raster, s), s, { log });
  await checkAlive();
  if (confirmed) {
    log('A impressora confirmou o fim do trabalho.');
    showResult('A impressora confirmou o recebimento. Confira a etiqueta.');
  } else {
    log('Dados enviados, mas sem confirmação em 15 s.', 'warn');
    showResult('Dados enviados, sem confirmação da impressora. Confira a etiqueta.', 'warn');
  }
});

const align = () => runExclusive('Alinhando…', async (s) => {
  log('Alinhar etiqueta');
  await alignLabel(printer, s, { log });
  showResult('Papel alinhado. Agora imprima o teste sem mexer no papel.');
});

async function checkAlive() {
  const status = await waitIdle(printer);
  log(`Estado: ${parseStatus(status).join(', ') || 'pronta'}`);
  const battery = await readBattery(printer);
  if (battery !== null) log(`Bateria: ${battery}%`);
}

const diagnose = () => runExclusive('Iniciando diagnóstico…', async (s) => {
  const stages = diagnosticStages(bitmap);
  for (const [i, { name, raster, options }] of stages.entries()) {
    const label = `etapa ${i + 1} de ${stages.length} (${name})`;
    log(`── ${label}`);
    showResult(`Executando ${label}…`);
    try {
      await sendJob(printer, buildPrintJob(raster, { ...options, profile: s.profile }), s, { confirmMs: 4000, log });
      await checkAlive();
    } catch (error) {
      error.stage = label;
      throw error;
    }
    log(`Etapa ${i + 1} concluída.`);
  }
  showResult('As 5 etapas terminaram. Confira o papel e copie o diagnóstico.');
});

async function copyDiagnostics() {
  const text = [
    `Navegador: ${navigator.userAgent}`,
    `Configurações: ${JSON.stringify(readRaw())}`,
    '',
    ...[...$('log').children].map((line) => line.textContent),
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Copiado';
  } catch {
    getSelection().selectAllChildren($('log'));
    $('copy').textContent = 'Use Ctrl+C';
  }
  setTimeout(() => { $('copy').textContent = 'Copiar diagnóstico'; }, 2000);
}

// ── Início ───────────────────────────────────────────────────────────
printer.addEventListener('log', ({ detail }) => log(detail.text, detail.kind));
printer.addEventListener('state', updateControls);
$('connect').addEventListener('click', () => {
  if (printer.state === 'connected') printer.disconnect();
  else connect({ choose: true });
});
$('reconnect').addEventListener('click', () => connect({ choose: false }));
$('print').addEventListener('click', print);
$('align').addEventListener('click', align);
$('diagnose').addEventListener('click', diagnose);
$('copy').addEventListener('click', copyDiagnostics);
$('restore').addEventListener('click', () => { form.reset(); render(); });
form.addEventListener('submit', (event) => event.preventDefault());
form.addEventListener('input', render);

$('unsupported').hidden = PrinterConnection.supported;
restoreSettings();
render();
log('Pronto. Ligue a impressora, coloque as etiquetas e clique em Conectar.');
