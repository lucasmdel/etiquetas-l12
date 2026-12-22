// Conversão de imagem. Funções puras, sem DOM: funcionam no navegador e nos testes.
//
// Bitmap = { width, height, data } com um byte por ponto em `data` (1 = preto).

export function createBitmap(width, height) {
  return { width, height, data: new Uint8Array(width * height) };
}

/** RGBA -> preto e branco. Transparência é composta sobre branco. */
export function rgbaToBitmap({ width, height, data }, { threshold = 128, dither = false, invert = false } = {}) {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4;
    const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    const alpha = data[p + 3] / 255;
    const value = luma * alpha + 255 * (1 - alpha);
    gray[i] = invert ? 255 - value : value;
  }

  const out = createBitmap(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const black = gray[i] < threshold;
      out.data[i] = black ? 1 : 0;
      if (!dither) continue;
      // Floyd-Steinberg
      const error = gray[i] - (black ? 0 : 255);
      if (x + 1 < width) gray[i + 1] += (error * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) gray[i + width - 1] += (error * 3) / 16;
        gray[i + width] += (error * 5) / 16;
        if (x + 1 < width) gray[i + width + 1] += error / 16;
      }
    }
  }
  return out;
}

/** Gira no sentido horário em múltiplos de 90 graus. */
export function rotate(bitmap, degrees) {
  const turns = (((degrees / 90) % 4) + 4) % 4;
  if (!Number.isInteger(turns)) throw new RangeError('A rotação deve ser múltipla de 90 graus');
  const { width: w, height: h, data } = bitmap;
  const out = turns % 2 ? createBitmap(h, w) : createBitmap(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [nx, ny] = [[x, y], [h - 1 - y, x], [w - 1 - x, h - 1 - y], [y, w - 1 - x]][turns];
      out.data[ny * out.width + nx] = data[y * w + x];
    }
  }
  return out;
}

/** Espelha na horizontal (esquerda <-> direita). */
export function mirror(bitmap) {
  const { width: w, height: h, data } = bitmap;
  const out = createBitmap(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out.data[y * w + (w - 1 - x)] = data[y * w + x];
  }
  return out;
}

/** Desloca mantendo o tamanho. O que sai da área é cortado e o resto fica branco. */
export function shift(bitmap, dx, dy) {
  const { width: w, height: h, data } = bitmap;
  const out = createBitmap(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = x - dx;
      const sy = y - dy;
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) out.data[y * w + x] = data[sy * w + sx];
    }
  }
  return out;
}

/** Ajustes da impressora, sempre nesta ordem: girar, espelhar, deslocar. */
export function applyCalibration(bitmap, { rotation = 0, mirrored = false, offsetX = 0, offsetY = 0 } = {}) {
  let out = rotate(bitmap, rotation);
  if (mirrored) out = mirror(out);
  return shift(out, offsetX, offsetY);
}

/** Empacota em 1 bit por ponto: bit mais significativo à esquerda, 1 = preto. */
export function packBits({ width, height, data }) {
  const bytesPerRow = Math.ceil(width / 8);
  const bytes = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[y * width + x]) bytes[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { bytesPerRow, height, bytes };
}

/** Bitmap -> RGBA, para a prévia mostrar exatamente os pontos enviados. */
export function bitmapToRgba({ width, height, data }) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    rgba.fill(data[i] ? 0 : 255, i * 4, i * 4 + 3);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** Recorta ou completa a largura, mantendo o centro. */
export function fitWidth({ width, height, data }, target) {
  const out = createBitmap(target, height);
  const start = Math.floor((width - target) / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < target; x++) {
      const sx = x + start;
      if (sx >= 0 && sx < width) out.data[y * target + x] = data[y * width + sx];
    }
  }
  return out;
}

/** Soma os pontos pretos de `source` em `target` (mesmo tamanho). */
export function mergeInto(target, source) {
  for (let i = 0; i < source.data.length; i++) target.data[i] |= source.data[i];
}

/** Etiqueta do editor -> pontos na ordem da cabeça. Na horizontal, a ponta esquerda sai primeiro. */
export function toPrintOrientation(label, { vertical = false, headDots = 96, ...calibration } = {}) {
  const portrait = vertical ? label : rotate(label, 90);
  return fitWidth(applyCalibration(portrait, calibration), headDots);
}
