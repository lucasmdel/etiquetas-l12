// Diagnóstico em etapas: cada uma acrescenta um único esforço à anterior,
// para descobrir se a falha está no motor, no formato da imagem ou no aquecimento.
import { createBitmap, packBits } from './bitmap.js';

function fill(width, height, isBlack) {
  const bitmap = createBitmap(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) bitmap.data[y * width + x] = isBlack(x, y) ? 1 : 0;
  }
  return packBits(bitmap);
}

/** fullPattern: bitmap do teste normal, usado na última etapa. */
export function diagnosticStages(fullPattern) {
  const { width } = fullPattern;
  const short = { feed: 'dots', feedAmount: 24, imageWaitMs: 800 };
  return [
    { name: 'só o motor, avançando 10 mm', raster: null, options: { feed: 'dots', feedAmount: 80 } },
    { name: 'imagem em branco de 5 mm', raster: fill(width, 40, () => false), options: short },
    { name: 'linhas finas, densidade clara', raster: fill(width, 40, (x) => x % 16 === 8), options: { ...short, density: 0 } },
    { name: 'faixa preta de 2 mm, densidade média', raster: fill(width, 16, () => true), options: { ...short, density: 1 } },
    { name: 'padrão completo', raster: packBits(fullPattern), options: { feed: 'label', density: 1 } },
  ];
}
