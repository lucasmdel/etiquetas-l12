// Padrões de teste da fase 1. Desenham num canvas, em pontos da impressora.
import { DOTS_PER_MM } from './protocol.js';

const FONT = 'Arial, sans-serif';

function prepare(ctx, width, height) {
  ctx.canvas.width = width;
  ctx.canvas.height = height;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
}

/** Moldura, réguas em mm, seta de orientação, cantos numerados e texto. */
export function drawMainPattern(ctx, width, height) {
  prepare(ctx, width, height);
  const cx = Math.floor(width / 2);

  // Moldura de 1 ponto na borda exata da área.
  ctx.fillRect(0, 0, width, 1);
  ctx.fillRect(0, height - 1, width, 1);
  ctx.fillRect(0, 0, 1, height);
  ctx.fillRect(width - 1, 0, 1, height);

  // Réguas: um traço por mm, maior a cada 5 mm.
  const tick = (mm) => (mm % 5 ? 4 : 9);
  for (let mm = 1; mm * DOTS_PER_MM < width; mm++) ctx.fillRect(mm * DOTS_PER_MM, 0, 1, tick(mm));
  ctx.font = `bold 10px ${FONT}`;
  for (let mm = 1; mm * DOTS_PER_MM < height; mm++) {
    ctx.fillRect(0, mm * DOTS_PER_MM, tick(mm), 1);
    if (mm % 5 === 0 && mm * DOTS_PER_MM < height - 10) ctx.fillText(String(mm), 17, mm * DOTS_PER_MM);
  }

  // Cantos numerados: mostram giro e espelhamento sem ambiguidade.
  ctx.font = `bold 14px ${FONT}`;
  ctx.fillText('1', 9, 19);
  ctx.fillText('2', width - 10, 19);
  ctx.fillText('3', 14, height - 11);
  ctx.fillText('4', width - 10, height - 11);

  // Seta para a primeira linha impressa.
  ctx.beginPath();
  ctx.moveTo(cx, 14);
  ctx.lineTo(cx + 14, 32);
  ctx.lineTo(cx + 5, 32);
  ctx.lineTo(cx + 5, 46);
  ctx.lineTo(cx - 5, 46);
  ctx.lineTo(cx - 5, 32);
  ctx.lineTo(cx - 14, 32);
  ctx.fill();
  ctx.font = `bold 12px ${FONT}`;
  ctx.fillText('INÍCIO', cx, 54);

  // Texto no sentido da largura.
  ctx.font = `bold 26px ${FONT}`;
  ctx.fillText('L12', cx + 6, 80);

  // Texto ao longo da etiqueta, como no uso normal.
  ctx.save();
  ctx.translate(cx + 8, 138);
  ctx.rotate(Math.PI / 2);
  ctx.font = `bold 20px ${FONT}`;
  ctx.fillText('Etiqueta', 0, -10);
  ctx.font = `14px ${FONT}`;
  ctx.fillText('ação R$ 9,90', 0, 11);
  ctx.restore();

  // Linhas de 1, 2 e 3 pontos, preto cheio e xadrez: densidade e nitidez.
  const y = height - 46;
  [1, 2, 3].reduce((x, w) => {
    ctx.fillRect(x, y, w, 18);
    return x + w + 4;
  }, 28);
  ctx.fillRect(48, y, 18, 18);
  for (let dy = 0; dy < 18; dy += 2) {
    for (let dx = 0; dx < 18; dx += 2) ctx.fillRect(70 + dx + ((dy / 2) % 2), y + dy, 1, 2);
  }
}

/** Escada: um degrau por mm de largura. O último número visível é a largura útil. */
export function drawWidthPattern(ctx, width, height) {
  prepare(ctx, width, height);
  const columns = Math.floor(width / DOTS_PER_MM);
  const step = Math.floor(height / columns);
  ctx.font = `bold ${Math.min(14, step)}px ${FONT}`;
  for (let i = 0; i < columns; i++) {
    const x = i * DOTS_PER_MM;
    const y = i * step;
    ctx.fillRect(x, y, DOTS_PER_MM, step - 1);
    ctx.fillText(String(i + 1), i < columns / 2 ? x + 20 : x - 12, y + step / 2);
  }
}
