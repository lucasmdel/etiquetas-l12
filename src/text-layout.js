// Quebra de linhas e ajuste de tamanho do texto. `measure(texto)` devolve a largura.

export const LINE_HEIGHT = 1.12;

/** Quebra por palavras. `broken` indica que uma palavra não coube e foi partida. */
export function wrapText(text, maxWidth, measure) {
  const lines = [];
  let broken = false;
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= maxWidth) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      if (measure(word) <= maxWidth) continue;
      broken = true;
      line = '';
      for (const char of word) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return { lines, broken };
}

/** Maior tamanho inteiro em que todo o texto cabe sem partir palavras. */
export function fitText(text, width, height, measureAt, { min = 6, max = 400 } = {}) {
  const attempt = (size) => {
    const { lines, broken } = wrapText(text, width, measureAt(size));
    return { size, lines, fits: !broken && lines.length * size * LINE_HEIGHT <= height };
  };
  let low = min;
  let high = Math.max(min, Math.min(max, Math.floor(height)));
  let best = attempt(min);
  while (low <= high) {
    const middle = (low + high) >> 1;
    const result = attempt(middle);
    if (result.fits) {
      best = result;
      low = middle + 1;
    } else high = middle - 1;
  }
  return best;
}
