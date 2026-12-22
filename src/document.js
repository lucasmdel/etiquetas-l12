// Modelo da etiqueta: criação, validação, tamanhos e troca por JSON. Sem DOM.
// Todas as posições e medidas dos elementos são em pontos (8 por mm).
import { DOTS_PER_MM, mmToDots } from './protocol.js';

export const FORMAT = 'etiquetas-l12';
export const LIMITS = { tape: [5, 15], length: [10, 100] };
export const SIZE_PRESETS = [
  { tape: 14, length: 30 },
  { tape: 14, length: 40 },
  { tape: 14, length: 50 },
  { tape: 12, length: 22 },
  { tape: 12, length: 40 },
  { tape: 15, length: 30 },
];
// Bebas Neue, Montserrat, Oswald, Poppins e as Roboto são embutidas (vendor/fonts); as demais são do sistema.
export const FONTS = [
  'Arial', 'Arial Narrow', 'Bebas Neue', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Montserrat', 'Oswald',
  'Poppins', 'Roboto', 'Roboto Condensed', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
];

const number = (min, max) => (v) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);
const text = (max) => (v) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const boolean = (v) => (typeof v === 'boolean' ? v : undefined);
const oneOf = (...values) => (v) => (values.includes(v) ? v : undefined);

// Para cada tipo: [valor padrão, validador]. Também define o que é salvo.
const COMMON = {
  x: [0, number(-2000, 2000)],
  y: [0, number(-2000, 2000)],
  w: [80, number(1, 2000)],
  h: [80, number(1, 2000)],
  rotation: [0, number(-360, 360)],
};
const TYPES = {
  text: {
    text: ['Digite aqui', text(5000)],
    font: ['Arial', text(100)],
    size: [32, number(6, 400)],
    bold: [true, boolean],
    italic: [false, boolean],
    align: ['center', oneOf('left', 'center', 'right')],
    autoFit: [true, boolean],
    inverted: [false, boolean],
  },
  image: {
    src: ['', (v) => (/^data:image\/(png|jpeg|webp|gif);base64,/.test(v) ? v : undefined)],
    threshold: [128, number(1, 255)],
    dither: [false, boolean],
    invert: [false, boolean],
  },
  icon: { icon: ['star', text(40)], stroke: [2, number(1, 4)] },
  line: {},
  frame: { thickness: [3, number(1, 60)], radius: [0, number(0, 60)], filled: [false, boolean] },
  qr: { value: ['https://', text(1000)], level: ['M', oneOf('L', 'M', 'Q', 'H')] },
  barcode: { value: ['12345678', text(200)], format: ['code128', oneOf('code128', 'ean13')], showText: [true, boolean] },
};
export const ELEMENT_TYPES = Object.keys(TYPES);
export const TYPE_NAMES = {
  text: 'Texto', image: 'Imagem', icon: 'Ícone', line: 'Linha', frame: 'Moldura', qr: 'QR code', barcode: 'Código de barras',
};

export const isCode = (type) => type === 'qr' || type === 'barcode';
export const keepsRatio = (type) => type === 'image' || type === 'icon' || type === 'qr';

export function createElement(type, props = {}) {
  const schema = { ...COMMON, ...TYPES[type] };
  const element = { id: globalThis.crypto.randomUUID(), type };
  for (const [key, [fallback, validate]] of Object.entries(schema)) element[key] = validate(props[key]) ?? fallback;
  if (isCode(type)) element.rotation = Math.round(element.rotation / 90) * 90;
  return element;
}

const size = (value, [min, max], fallback) => number(min, max)(value) ?? fallback;

export function createDocument({ tape, length, vertical = false } = {}) {
  return {
    tape: size(tape, LIMITS.tape, 14), length: size(length, LIMITS.length, 30), vertical: vertical === true, elements: [],
  };
}

/** Documento inicial: um texto pronto para digitar por cima. */
export function createStarter(options) {
  const doc = createDocument(options);
  const area = printableArea(doc, 96);
  doc.elements.push(createElement('text', { x: area.x + 4, y: area.y + 4, w: area.width - 8, h: area.height - 8 }));
  return doc;
}

/** Tamanho da tela em pontos. Horizontal: o comprimento da fita fica deitado. */
export function labelDots({ tape, length, vertical }) {
  const [a, b] = [mmToDots(length), mmToDots(tape)];
  return vertical ? { width: b, height: a } : { width: a, height: b };
}

/** Parte da etiqueta que a cabeça alcança, supondo fita centralizada. */
export function printableArea(doc, headDots) {
  const { width, height } = labelDots(doc);
  const across = doc.vertical ? width : height;
  const used = Math.min(across, headDots);
  const margin = Math.floor((across - used) / 2);
  return doc.vertical ? { x: margin, y: 0, width: used, height } : { x: 0, y: margin, width, height: used };
}

/** Muda o tamanho levando os elementos junto, sem deformar imagens e códigos. */
export function resizeDocument(doc, options) {
  const next = createDocument({ ...doc, ...options });
  const from = labelDots(doc);
  const to = labelDots(next);
  const fx = to.width / from.width;
  const fy = to.height / from.height;
  next.elements = doc.elements.map((el) => {
    let { w, h } = el;
    if (el.type === 'text' || el.type === 'frame' || el.type === 'barcode') {
      [w, h] = el.rotation % 180 === 0 ? [w * fx, h * fy] : [w * fy, h * fx];
    } else if (el.type === 'line') {
      w *= el.rotation % 180 === 0 ? fx : fy;
    } else {
      const f = Math.min(fx, fy);
      [w, h] = [w * f, h * f];
    }
    const cx = (el.x + el.w / 2) * fx;
    const cy = (el.y + el.h / 2) * fy;
    [w, h] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
    return { ...el, w, h, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2) };
  });
  return next;
}

/** Reconstrói um documento vindo de fora, descartando o que não for válido. */
export function sanitizeDocument(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.elements)) throw new Error('O modelo não tem uma etiqueta válida.');
  const doc = createDocument(input);
  doc.elements = input.elements.slice(0, 200)
    .filter((el) => el && Object.hasOwn(TYPES, el.type))
    .map((el) => createElement(el.type, el))
    .filter((el) => el.type !== 'image' || el.src);
  return doc;
}

export function exportModels(models) {
  return JSON.stringify({ format: FORMAT, version: 1, models: models.map(({ name, doc }) => ({ name, doc })) }, null, 2);
}

export function importModels(json) {
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('O arquivo não é um JSON válido.');
  }
  if (data?.format !== FORMAT || !Array.isArray(data.models)) throw new Error('O arquivo não contém modelos deste editor.');
  if (data.version !== 1) throw new Error('O arquivo foi criado por uma versão mais nova do editor.');
  return data.models.map((m) => ({ name: text(80)(m?.name)?.trim() || 'Sem nome', doc: sanitizeDocument(m?.doc) }));
}

export const formatMm = (dots) => Math.round((dots / DOTS_PER_MM) * 10) / 10;
export const dotsToPt = (dots) => Math.round((dots * 72) / 203);
export const ptToDots = (pt) => (pt * 203) / 72;
export const sizeName = ({ tape, length }) => `${String(tape).replace('.', ',')} × ${String(length).replace('.', ',')} mm`;

const centered = (area, w, h) => ({ x: Math.round(area.x + (area.width - w) / 2), y: Math.round(area.y + (area.height - h) / 2), w: Math.round(w), h: Math.round(h) });

/**
 * Onde colocar um item novo. Se a etiqueta só tem um texto ocupando quase tudo,
 * o texto cede lugar. Devolve { box, textBox } (textBox null = não mexer no texto).
 * ratio: largura / altura de imagens.
 */
export function placeNew(doc, type, headDots, ratio = 1) {
  const area = printableArea(doc, headDots);
  const { vertical } = doc;
  const side = Math.min(area.width, area.height);
  const [only] = doc.elements;
  const shares = doc.elements.length === 1 && only.type === 'text' && only.rotation === 0
    && only.w * only.h > area.width * area.height * 0.6 && ['image', 'icon', 'qr', 'barcode'].includes(type);

  // Divide a área em duas partes; `first` é a fração da primeira.
  const split = (stacked, first) => {
    const a = Math.round((stacked ? area.height : area.width) * first);
    return stacked
      ? [{ ...area, height: a }, { ...area, y: area.y + a, height: area.height - a }]
      : [{ ...area, width: a }, { ...area, x: area.x + a, width: area.width - a }];
  };
  const inset = (r) => ({ x: r.x + 4, y: r.y + 4, w: Math.max(8, r.width - 8), h: Math.max(8, r.height - 8) });

  if (type === 'barcode') {
    const [textArea, codeArea] = shares ? split(true, vertical ? 0.3 : 0.36) : [null, area];
    const box = vertical ? { ...centered(codeArea, codeArea.height, codeArea.width * 0.8), rotation: 90 }
      : centered(codeArea, codeArea.width, shares ? codeArea.height : codeArea.height * 0.7);
    return { box, textBox: textArea && inset(textArea) };
  }
  if (['image', 'icon', 'qr'].includes(type)) {
    const [itemArea, textArea] = shares ? split(vertical, side / (vertical ? area.height : area.width)) : [area, null];
    const scale = type === 'icon' ? 0.7 : 1;
    const width = Math.min(itemArea.width, itemArea.height * ratio) * scale;
    return { box: centered(itemArea, width, width / ratio), textBox: textArea && inset(textArea) };
  }
  const sizes = { text: [area.width * 0.6, area.height * 0.4], line: [area.width * 0.7, 3], frame: [area.width, area.height] };
  return { box: centered(area, ...sizes[type]), textBox: null };
}
