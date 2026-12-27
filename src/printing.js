// Operações de impressão, comuns ao editor e à página de calibração.
import { packBits, toPrintOrientation } from './bitmap.js';
import { sleep } from './bluetooth.js';
import { buildPrintJob, isJobDone, parseStatus, QUERIES, toHex } from './protocol.js';

// Descanso do papel entre etiquetas. Na L13, menos de 1,5 s desloca a impressão seguinte uns 4 mm.
const REST_MS = 1700;

const isStatus = (b) => b.length === 1 && b[0] !== 0xaa;
const isFeedDone = (b) => b[0] === 0x4f && b[1] === 0x4b; // "OK": o papel parou na próxima etiqueta
const isBattery = (b) => b.length === 2 && !isJobDone(b);

/**
 * Envia um trabalho e devolve true se a impressora confirmou o fim.
 * fast: o avanço vai logo após a imagem e o "OK" da impressora substitui a espera fixa;
 * sem "OK", espera o mesmo tempo de antes.
 */
export async function sendJob(printer, steps, settings, { confirmMs = 15000, log = () => {}, fast = false } = {}) {
  let done = null;
  const imageWait = steps.find((s) => s.name === 'imagem')?.waitMs ?? 0;
  const quick = fast && steps.some((s) => s.name === 'próxima etiqueta');
  for (const step of steps) {
    const isImage = step.name === 'imagem';
    log(`→ ${step.name}: ${isImage ? `${toHex(step.bytes.slice(0, 8))} … (${step.bytes.length} bytes)` : toHex(step.bytes)}`, 'out');
    if (step.name === 'finalizar') done = printer.waitFor(isJobDone, confirmMs);
    const isFeed = quick && step.name === 'próxima etiqueta';
    const fed = isFeed ? printer.waitFor(isFeedDone, imageWait + step.waitMs) : null;
    const started = performance.now();
    await printer.write(step.bytes, settings);
    if (isImage) log(`Imagem aceita em ${((performance.now() - started) / 1000).toFixed(1)} s`);
    if (isFeed) {
      const ok = await fed;
      log(`Avanço: ${ok ? 'OK' : 'sem resposta'} em ${((performance.now() - started) / 1000).toFixed(1)} s`);
    } else if (!(quick && isImage)) {
      await sleep(step.waitMs);
    }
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
export async function waitIdle(printer, { attempts = 15, intervalMs = 400 } = {}) {
  let answered = false;
  for (let i = 0; i < attempts; i++) {
    // O fim do trabalho (AA) pode chegar atrasado e não é um estado.
    const reply = await printer.query(QUERIES.status, 1200, isStatus);
    if (reply) {
      answered = true;
      if (!(reply[0] & 0x01)) return reply[0];
    }
    if (printer.state !== 'connected') throw new Error('a impressora foi desconectada');
    await sleep(intervalMs);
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
  const fast = settings.pace !== 'safe';
  const polling = fast ? { attempts: 40, intervalMs: 150 } : {};
  try {
    assertReady(await waitIdle(printer));
    for (const label of labels) {
      if (signal?.aborted) break;
      const raster = packBits(toPrintOrientation(label, { ...settings, vertical }));
      const steps = buildPrintJob(raster, settings);
      if (printed) {
        // O papel já fica parado durante a preparação, então ela conta como descanso.
        const lead = steps.slice(0, steps.findIndex((s) => s.name === 'imagem')).reduce((sum, s) => sum + s.waitMs, 0);
        await sleep(fast ? Math.max(0, REST_MS - lead) : REST_MS);
      }
      onProgress(printed, labels.length);
      await sendJob(printer, steps, settings, { log, fast });
      const status = await waitIdle(printer, polling);
      printed++;
      if (printed < labels.length) assertReady(status);
    }
  } catch (error) {
    error.printed = printed;
    throw error;
  }
  return printed;
}
