// Geometria do editor: seleção, encaixe, redimensionamento e alinhamento. Funções puras.

const rad = (degrees) => (degrees * Math.PI) / 180;
const center = (el) => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });

function turn({ x, y }, degrees) {
  const [c, s] = [Math.cos(rad(degrees)), Math.sin(rad(degrees))];
  return { x: x * c - y * s, y: x * s + y * c };
}

/** Retângulo reto que envolve o elemento girado. */
export function bounds(el) {
  const c = center(el);
  const cos = Math.abs(Math.cos(rad(el.rotation)));
  const sin = Math.abs(Math.sin(rad(el.rotation)));
  const w = el.w * cos + el.h * sin;
  const h = el.w * sin + el.h * cos;
  const clean = (v) => Math.round(v * 1000) / 1000;
  return { left: clean(c.x - w / 2), top: clean(c.y - h / 2), right: clean(c.x + w / 2), bottom: clean(c.y + h / 2) };
}

export function unionBounds(elements) {
  const all = elements.map(bounds);
  return {
    left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)),
    right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom)),
  };
}

/** Elemento mais acima sob o ponto. A tolerância facilita pegar linhas finas. */
export function hitTest(elements, point, tolerance = 0) {
  return elements.findLast((el) => {
    const c = center(el);
    const p = turn({ x: point.x - c.x, y: point.y - c.y }, -el.rotation);
    return Math.abs(p.x) <= el.w / 2 + tolerance && Math.abs(p.y) <= el.h / 2 + tolerance;
  });
}

/** Posições de encaixe: bordas e centro das áreas e dos outros elementos. */
export function snapTargets(areas, elements) {
  const boxes = [
    ...areas.map((a) => ({ left: a.x, top: a.y, right: a.x + a.width, bottom: a.y + a.height })), ...elements.map(bounds),
  ];
  const lines = (a, b) => [...new Set(boxes.flatMap((r) => [r[a], (r[a] + r[b]) / 2, r[b]]))];
  return { x: lines('left', 'right'), y: lines('top', 'bottom') };
}

function nearest(values, targets, limit) {
  let best = null;
  for (const v of values) {
    for (const t of targets) {
      const delta = t - v;
      if (Math.abs(delta) <= limit && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, at: t };
    }
  }
  return best;
}

/** Ajuste a somar ao movimento de `box` e as guias a mostrar. */
export function snapBox(box, targets, limit) {
  const x = nearest([box.left, (box.left + box.right) / 2, box.right], targets.x, limit);
  const y = nearest([box.top, (box.top + box.bottom) / 2, box.bottom], targets.y, limit);
  return { dx: x?.delta ?? 0, dy: y?.delta ?? 0, guides: { x: x?.at ?? null, y: y?.at ?? null } };
}

/**
 * Redimensiona puxando a alça (sx, sy de -1 a 1) até o ponto, com o lado oposto fixo.
 * Funciona com o elemento girado.
 */
export function resizeElement(el, { sx, sy }, point, { keepRatio = false, min = 4 } = {}) {
  const c = center(el);
  const p = turn({ x: point.x - c.x, y: point.y - c.y }, -el.rotation);
  let w = sx ? Math.max(min, sx * p.x + el.w / 2) : el.w;
  let h = sy ? Math.max(min, sy * p.y + el.h / 2) : el.h;
  if (keepRatio) {
    const scale = Math.max(sx ? w / el.w : 0, sy ? h / el.h : 0, min / Math.min(el.w, el.h));
    [w, h] = [el.w * scale, el.h * scale];
  }
  [w, h] = [Math.round(w), Math.round(h)];
  const shift = turn({ x: (sx * (w - el.w)) / 2, y: (sy * (h - el.h)) / 2 }, el.rotation);
  return { w, h, x: Math.round(c.x + shift.x - w / 2), y: Math.round(c.y + shift.y - h / 2) };
}

/** Troca o tamanho sem mover o conteúdo: centro na vertical e, na horizontal, o lado do alinhamento. */
export function shrinkAround(el, { w, h }) {
  const c = center(el);
  const side = { left: -1, center: 0, right: 1 }[el.align] ?? 0;
  const shift = turn({ x: (side * (el.w - w)) / 2, y: 0 }, el.rotation);
  return { w, h, x: Math.round(c.x + shift.x - w / 2), y: Math.round(c.y + shift.y - h / 2) };
}

/** Ângulo da alça de giro (que fica acima do elemento), com encaixe. */
export function rotationFor(el, point, { step = 0, magnet = 4 } = {}) {
  const c = center(el);
  const raw = (Math.atan2(point.y - c.y, point.x - c.x) * 180) / Math.PI + 90;
  let angle = Math.round(raw);
  if (step) angle = Math.round(raw / step) * step;
  else if (Math.abs(raw - Math.round(raw / 45) * 45) <= magnet) angle = Math.round(raw / 45) * 45;
  return ((angle % 360) + 360) % 360;
}

/** Alinha à área (um elemento) ou ao conjunto selecionado (vários). Devolve { id: {x, y} }. */
export function alignElements(elements, mode, area) {
  const box = elements.length > 1 ? unionBounds(elements)
    : { left: area.x, top: area.y, right: area.x + area.width, bottom: area.y + area.height };
  return Object.fromEntries(elements.map((el) => {
    const b = bounds(el);
    const dx = { left: box.left - b.left, centerX: (box.left + box.right - b.left - b.right) / 2, right: box.right - b.right }[mode] ?? 0;
    const dy = { top: box.top - b.top, centerY: (box.top + box.bottom - b.top - b.bottom) / 2, bottom: box.bottom - b.bottom }[mode] ?? 0;
    return [el.id, { x: Math.round(el.x + dx), y: Math.round(el.y + dy) }];
  }));
}
