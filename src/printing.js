// Operações de impressão, comuns ao editor e à página de calibração.
import { packBits, toPrintOrientation } from './bitmap.js';
import { sleep } from './bluetooth.js';
import { buildPrintJob, isJobDone, parseStatus, QUERIES, toHex } from './protocol.js';

// Descanso do papel entre etiquetas. Na L13, emendar sem pausa desloca a impressão seguinte.
const REST_MS = 1700;

const isStatus = (b) => b.length === 1 && b[0] !== 0xaa;
const isBattery = (b) => b.length === 2 && !isJobDone(b);

/** Envia um trabalho e devolve true se a impressora confirmou o fim. */
export async function sendJob(printer, steps, settings, { confirmMs = 15000, log = () => {} } = {}) {
  let done = null;
  for (const step of steps) {
    const isImage = step.name === 'imagem';
    log(`→ ${step.name}: ${isImage ? `${toHex(step.bytes.slice(0, 8))} … (${step.bytes.length} bytes)` : toHex(step.bytes)}`, 'out');
    if (step.name === 'finalizar') done = printer.waitFor(isJobDone, confirmMs);
    const started = performance.now();
    await printer.write(step.bytes, settings);
    if (isImage) log(`Imagem aceita em ${((performance.now() - started) / 1000).toFixed(1)} s`);
    await sleep(step.waitMs);
  }
  const confirmed = Boolean(await done);
  if (printer.state !== 'connected') throw new Error('a conexão caiu antes da confirmação');
  return confirmed;
}

export async function readBattery(printer) {
  const reply = await printer.query(QUERIES.battery, 1200, isBattery);
  return reply ? reply[1] : null;
}

/** Espera a impressora parar e confirma que ela responde. Devolve o byte de estado. */
export async function waitIdle(printer, { attempts = 15 } = {}) {
  let answered = false;
  for (let i = 0; i < attempts; i++) {
    // O fim do trabalho (AA) pode chegar atrasado e não é um estado.
    const reply = await printer.query(QUERIES.status, 1200, isStatus);
    if (reply) {
      answered = true;
      if (!(reply[0] & 0x01)) return reply[0];
    }
    if (printer.state !== 'connected') throw new Error('a impressora foi desconectada');
    await sleep(400);
  }
  throw new Error(answered ? 'a impressora não terminou de imprimir' : 'a impressora parou de responder');
}

/** Lança um erro claro se o estado impede a impressão. */
export function assertReady(status) {
  const problems = parseStatus(status & 0x56); // tampa, papel e temperatura
  if (problems.length) throw new Error(`a impressora avisou: ${problems.join(', ')}`);
}

export function alignLabel(printer, settings, options) {
  const steps = buildPrintJob(null, { profile: settings.profile, feed: 'label', extraFeed: settings.extraFeed });
  return sendJob(printer, steps, settings, { confirmMs: 4000, ...options }).then(() => waitIdle(printer));
}

/**
 * Imprime uma lista de etiquetas (bitmaps na orientação do editor).
 * Um erro leva `printed`, com quantas etiquetas terminaram.
 */
export async function printLabels(printer, labels, settings, { vertical = false, signal, onProgress = () => {}, log } = {}) {
  let printed = 0;
  try {
    assertReady(await waitIdle(printer));
    for (const label of labels) {
      if (signal?.aborted) break;
      if (printed) await sleep(REST_MS);
      onProgress(printed, labels.length);
      const raster = packBits(toPrintOrientation(label, { ...settings, vertical }));
      await sendJob(printer, buildPrintJob(raster, settings), settings, { log });
      const status = await waitIdle(printer);
      printed++;
      if (printed < labels.length) assertReady(status);
    }
  } catch (error) {
    error.printed = printed;
    throw error;
  }
  return printed;
}
