// Desenha o documento em pontos preto e branco. É a fonte da impressão e da prévia.
import { bitmapToRgba, createBitmap, mergeInto, rgbaToBitmap } from './bitmap.js';
import { code128, ean13, qrMatrix } from './codes.js';
import { fieldsIn, fillTemplate } from './csv.js';
import { labelDots, printableArea } from './document.js';
import { bounds } from './geometry.js';
import { fitText, LINE_HEIGHT, wrapText } from './text-layout.js';
import { ICONS } from './vendor/lucide.js';

const QR_QUIET = 1; // margem em módulos: pontos maiores ajudam mais na leitura do que margem larga
const BARCODE_QUIET = 10;
const images = new Map();
const fonts = new Map();
const familyOf = (el) => el.font.replace(/["\\]/g, '');

// document.fonts.check() pode dizer que a fonte está pronta antes de carregar; por isso o controle próprio.
function loadFont(el) {
  const spec = `${el.italic ? 'italic ' : ''}${el.bold ? 'bold ' : ''}20px "${familyOf(el)}"`;
  if (!fonts.has(spec)) {
    const entry = { done: false };
    entry.ready = document.fonts.load(spec, 'Aç').catch(() => {}).then(() => { entry.done = true; });
    fonts.set(spec, entry);
  }
  return fonts.get(spec);
}

/**
 * Carrega imagens e fontes do documento. Precisa terminar antes de imprimir.
 * Devolve true se algo ainda não estava pronto, ou seja, se é preciso redesenhar.
 */
export async function prepareAssets(doc) {
  const waiting = [];
  for (const el of doc.elements) {
    if (el.type === 'text') {
      const entry = loadFont(el);
      if (!entry.done) waiting.push(entry.ready);
    }
    if (el.type !== 'image') continue;
    if (!images.has(el.src)) {
      const image = new Image();
      image.src = el.src;
      const entry = { image, done: false };
      entry.ready = image.decode().catch(() => {}).then(() => { entry.done = true; });
      images.set(el.src, entry);
    }
    if (!images.get(el.src).done) waiting.push(images.get(el.src).ready);
  }
  await Promise.all(waiting);
  return waiting.length > 0;
}

function newContext(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true });
}

/** Posiciona a origem no canto do elemento. Em ângulos retos usa só inteiros, para não borrar. */
function place(ctx, el, w, h, scale = 1) {
  const angle = ((el.rotation % 360) + 360) % 360;
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  if (angle % 90 === 0) {
    const [bw, bh] = angle % 180 ? [h, w] : [w, h];
    const left = Math.round(cx - bw / 2);
    const top = Math.round(cy - bh / 2);
    const matrix = {
      0: [1, 0, 0, 1, left, top], 90: [0, 1, -1, 0, left + bw, top],
      180: [-1, 0, 0, -1, left + bw, top + bh], 270: [0, -1, 1, 0, left, top + bh],
    }[angle];
    ctx.setTransform(...matrix.map((v) => v * scale));
  } else {
    const a = (angle * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    ctx.setTransform(...[c, s, -s, c, cx - (w / 2) * c + (h / 2) * s, cy - (w / 2) * s - (h / 2) * c].map((v) => v * scale));
  }
}

export const fontOf = (el, size) => `${el.italic ? 'italic ' : ''}${el.bold ? 'bold ' : ''}${size}px "${familyOf(el)}", Arial, sans-serif`;

const textPadding = (el) => (el.inverted ? 3 : 0);

function layoutText(ctx, el, w, h, text) {
  const width = Math.max(1, w - textPadding(el) * 2);
  const height = Math.max(1, h - textPadding(el) * 2);
  const measureAt = (size) => {
    ctx.font = fontOf(el, size);
    return (s) => ctx.measureText(s).width;
  };
  if (el.autoFit) return fitText(text, width, height, measureAt);
  const { lines } = wrapText(text, width, measureAt(el.size));
  return { size: el.size, lines, fits: lines.length * el.size * LINE_HEIGHT <= height + el.size * 0.3 };
}

/** Menor caixa que contém o texto sem mudar o tamanho da letra nem as linhas. null = sem texto. */
export function textBoxSize(el, record = null) {
  const text = fillTemplate(el.text, record);
  if (!text.trim()) return null;
  const ctx = newContext(1, 1);
  const { size, lines } = layoutText(ctx, el, el.w, el.h, text);
  ctx.font = fontOf(el, size);
  const pad = textPadding(el) * 2;
  return {
    w: Math.ceil(Math.max(...lines.map((line) => ctx.measureText(line).width))) + pad,
    h: Math.ceil(lines.length * size * LINE_HEIGHT) + pad,
  };
}

function drawText(ctx, el, w, h, record, report) {
  if (el.inverted) {
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
  }
  const text = fillTemplate(el.text, record);
  if (!text.trim()) return;
  const pad = textPadding(el);
  const layout = layoutText(ctx, el, w, h, text);
  if (!layout.fits) report('warn', el.autoFit ? 'O texto não cabe no espaço, nem no menor tamanho.' : 'O texto passa do espaço reservado.');

  ctx.font = fontOf(el, layout.size);
  ctx.textAlign = el.align;
  ctx.textBaseline = 'alphabetic';
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('Mg');
  const step = layout.size * LINE_HEIGHT;
  const x = { left: pad, center: w / 2, right: w - pad }[el.align];
  const top = (h - layout.lines.length * step) / 2;
  layout.lines.forEach((line, i) => ctx.fillText(line, x, Math.round(top + i * step + (step - ascent - descent) / 2 + ascent)));
}

function drawImage(ctx, el, w, h) {
  const loaded = images.get(el.src)?.image;
  if (!loaded?.complete || !loaded.naturalWidth) return;
  // Compõe sobre branco antes, para "inverter" valer só dentro da imagem.
  const layer = newContext(w, h);
  layer.fillStyle = '#fff';
  layer.fillRect(0, 0, w, h);
  layer.imageSmoothingQuality = 'high';
  layer.drawImage(loaded, 0, 0, w, h);
  if (el.invert) {
    layer.globalCompositeOperation = 'difference';
    layer.fillRect(0, 0, w, h);
  }
  ctx.drawImage(layer.canvas, 0, 0);
}

function drawIcon(ctx, el, w, h) {
  const icon = ICONS[el.icon];
  if (!icon) return;
  const scale = Math.min(w, h) / 24;
  ctx.translate((w - 24 * scale) / 2, (h - 24 * scale) / 2);
  ctx.scale(scale, scale);
  ctx.lineWidth = el.stroke;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(new Path2D(icon[1]));
}

function drawFrame(ctx, el, w, h) {
  const radius = Math.min(el.radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, radius);
  const t = Math.round(el.thickness);
  if (!el.filled && t * 2 < Math.min(w, h)) ctx.roundRect(t, t, w - t * 2, h - t * 2, Math.max(0, radius - t));
  ctx.fill('evenodd');
}

function drawQr(ctx, el, w, h, record, report) {
  const matrix = qrMatrix(fillTemplate(el.value, record), el.level);
  const total = matrix.length + QR_QUIET * 2;
  const module = Math.floor(Math.min(w, h) / total);
  if (module < 1) throw new Error(`O QR code não cabe: precisa de pelo menos ${Math.ceil(total / 8)} mm.`);
  if (module < 2) report('warn', 'QR code com pontos muito pequenos: aumente ou encurte o conteúdo.');
  const left = Math.floor((w - matrix.length * module) / 2);
  const top = Math.floor((h - matrix.length * module) / 2);
  // Um traçado só: preencher quadrado por quadrado deixaria frestas na prévia ampliada.
  ctx.beginPath();
  matrix.forEach((row, y) => row.forEach((on, x) => on && ctx.rect(left + x * module, top + y * module, module, module)));
  ctx.fill();
}

function drawBarcode(ctx, el, w, h, record, report) {
  const { modules, text } = (el.format === 'ean13' ? ean13 : code128)(fillTemplate(el.value, record));
  const total = modules.length + BARCODE_QUIET * 2;
  const module = Math.floor(w / total);
  if (module < 1) throw new Error(`O código de barras não cabe: precisa de pelo menos ${Math.ceil(total / 8)} mm de largura.`);
  if (module < 2) report('warn', `Barras muito finas, talvez não sejam lidas. O ideal é ${Math.ceil((total * 2) / 8)} mm de largura.`);
  const textHeight = el.showText ? Math.min(18, Math.floor(h / 3)) : 0;
  const left = Math.floor((w - modules.length * module) / 2);
  ctx.beginPath();
  modules.forEach((on, i) => on && ctx.rect(left + i * module, 0, module, h - textHeight));
  ctx.fill();
  if (textHeight) {
    ctx.font = `bold ${textHeight - 1}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(text, Math.round(w / 2), h + 1, w);
  }
}

const DRAW = {
  text: drawText, image: drawImage, icon: drawIcon, frame: drawFrame, qr: drawQr, barcode: drawBarcode,
  line: (ctx, el, w, h) => ctx.fillRect(0, 0, w, h),
};

function toBlackAndWhite(ctx, el, width, height) {
  const options = el.type === 'image' ? { threshold: el.threshold, dither: el.dither } : {};
  return rgbaToBitmap(ctx.getImageData(0, 0, width, height), options);
}

/**
 * Devolve { bitmap, problems }. O bitmap já vem sem o que cai fora do alcance da cabeça.
 * problems: { id, level: 'error' | 'warn', message }.
 */
export function renderDocument(doc, { record = null, headDots = 96 } = {}) {
  const { width, height } = labelDots(doc);
  const area = printableArea(doc, headDots);
  const bitmap = createBitmap(width, height);
  const problems = [];
  const ctx = newContext(width, height);

  for (const el of doc.elements) {
    const report = (level, message) => problems.push({ id: el.id, level, message });
    const missing = [...new Set(fieldsIn(fillTemplate(el.text ?? el.value ?? '', record)))];
    if (missing.length) {
      report('warn', record ? `O CSV não tem a coluna ${missing.join(', ')}.` : `Carregue um CSV para preencher ${missing.map((f) => `{{${f}}}`).join(', ')}.`);
    }
    const w = Math.max(1, Math.round(el.w));
    const h = Math.max(1, Math.round(el.h));
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    place(ctx, el, w, h);
    try {
      DRAW[el.type](ctx, el, w, h, record, report);
    } catch (error) {
      report('error', error.message);
      ctx.restore();
      continue;
    }
    ctx.restore();
    const box = bounds(el);
    if (box.left < area.x - 1 || box.top < area.y - 1 || box.right > area.x + area.width + 1 || box.bottom > area.y + area.height + 1) {
      report('warn', 'Uma parte está fora da área de impressão.');
    }
    mergeInto(bitmap, toBlackAndWhite(ctx, el, width, height));
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < area.x || y < area.y || x >= area.x + area.width || y >= area.y + area.height) bitmap.data[y * width + x] = 0;
    }
  }
  return { bitmap, problems };
}

/**
 * Mesma etiqueta em resolução de tela, só para visualizar. Posições, quebras e tamanhos
 * são os da impressão; imagens continuam em pontos, porque é assim que elas saem.
 */
export function renderPreview(doc, { record = null, headDots = 96, scale = 1 } = {}) {
  const { width, height } = labelDots(doc);
  const area = printableArea(doc, headDots);
  const [pw, ph] = [Math.round(width * scale), Math.round(height * scale)];
  const out = newContext(pw, ph);
  out.fillStyle = '#fff';
  out.fillRect(0, 0, pw, ph);
  out.save();
  out.beginPath();
  out.rect(area.x * scale, area.y * scale, area.width * scale, area.height * scale);
  out.clip();
  // Como na impressão, branco nunca apaga preto.
  out.globalCompositeOperation = 'darken';
  out.imageSmoothingEnabled = false;

  for (const el of doc.elements) {
    const isImage = el.type === 'image';
    const layer = isImage ? newContext(width, height) : newContext(pw, ph);
    const w = Math.max(1, Math.round(el.w));
    const h = Math.max(1, Math.round(el.h));
    layer.save();
    place(layer, el, w, h, isImage ? 1 : scale);
    try {
      DRAW[el.type](layer, el, w, h, record, () => {});
    } catch {
      continue; // renderDocument já informa o erro
    }
    layer.restore();
    if (isImage) {
      const bitmap = toBlackAndWhite(layer, el, width, height);
      layer.putImageData(new ImageData(bitmapToRgba(bitmap), width, height), 0, 0);
    }
    out.drawImage(layer.canvas, 0, 0, pw, ph);
  }
  out.restore();
  return out.canvas;
}
