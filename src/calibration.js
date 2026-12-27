// Ajustes da impressora, definidos em teste.html e usados também pelo editor.
import { mmToDots } from './protocol.js';

export const CALIBRATION_KEY = 'l12.teste.2';

const DEFAULTS = {
  headDots: 96, offsetX: 0, offsetY: 0, upsideDown: false, mirrored: false, feed: 'label', feedAmount: 80, extraFeedMm: 0,
  profile: 'lujiang', mode: 'auto', chunkSize: 100, delayMs: 40, imageWaitMs: 2000, adjust: false,
  pace: 'fast', // 'fast' | 'safe': ritmo das etiquetas no editor
};

/** Converte os textos do formulário para os tipos certos. */
export function parseSettings(raw) {
  const out = { ...DEFAULTS, ...raw };
  for (const [key, fallback] of Object.entries({ ...DEFAULTS, labelWidth: 14, labelHeight: 30 })) {
    if (typeof fallback !== 'number') continue;
    const value = Number(out[key] ?? fallback);
    out[key] = Number.isFinite(value) ? value : fallback;
  }
  out.extraFeed = mmToDots(out.extraFeedMm);
  out.density = raw.density === '' || raw.density === undefined ? null : Number(raw.density);
  out.rotation = out.upsideDown ? 180 : 0;
  return out;
}

export function readSaved() {
  try {
    return JSON.parse(localStorage.getItem(CALIBRATION_KEY)) ?? {};
  } catch {
    return {};
  }
}

export const loadCalibration = () => parseSettings(readSaved());
