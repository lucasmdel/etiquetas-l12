// Área de desenho: prévia em pontos reais, seleção e manipulação com o mouse ou toque.
import { bitmapToRgba } from './bitmap.js';
import { isCode, keepsRatio, labelDots, printableArea } from './document.js';
import { hitTest, resizeElement, rotationFor, snapBox, snapTargets, unionBounds } from './geometry.js';

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];

export class Stage {
  #gesture = null;
  #guides = { x: null, y: null };
  #lastHandle = { key: '', time: 0 };
  #skipDoubleClick = false;

  /** paint(escala) desenha a prévia nítida, ou devolve null para mostrar os pontos reais. elements: { view, stage, canvas, margins, overlay } */
  constructor(store, elements, { headDots, onEdit, onFit, paint }) {
    Object.assign(this, elements);
    this.store = store;
    this.headDots = headDots;
    this.onEdit = onEdit;
    this.onFit = onFit;
    this.paint = paint;
    this.zoom = 3;
    this.problems = [];
    new ResizeObserver(() => this.#layout()).observe(this.view);
    this.view.addEventListener('pointerdown', (e) => this.#down(e));
    this.view.addEventListener('pointermove', (e) => this.#move(e));
    this.view.addEventListener('pointerup', (e) => this.#up(e));
    this.view.addEventListener('pointercancel', (e) => this.#up(e));
    this.view.addEventListener('dblclick', (e) => {
      if (this.#skipDoubleClick) return;
      const hit = hitTest(this.store.doc.elements, this.#point(e), 4 / this.zoom);
      if (hit) this.onEdit(hit);
    });
    store.addEventListener('select', () => this.#drawOverlay());
  }

  show(bitmap, problems) {
    this.bitmap = bitmap;
    this.problems = problems;
    this.#layout();
  }

  /** Escolhe o zoom e pinta. A prévia nítida usa toda a resolução da tela. */
  #paint(fit) {
    const { width, height } = this.bitmap;
    const { canvas } = this;
    this.zoom = Math.min(8, Math.max(0.25, fit));
    const sharp = this.paint(this.zoom * devicePixelRatio);
    // Nos pontos reais, o zoom inteiro mantém todos do mesmo tamanho.
    if (!sharp && fit >= 1) this.zoom = Math.floor(this.zoom);
    canvas.width = sharp?.width ?? width;
    canvas.height = sharp?.height ?? height;
    canvas.style.imageRendering = sharp ? 'auto' : 'pixelated';
    const ctx = canvas.getContext('2d');
    if (sharp) ctx.drawImage(sharp, 0, 0);
    else ctx.putImageData(new ImageData(bitmapToRgba(this.bitmap), width, height), 0, 0);
  }

  #layout() {
    if (!this.bitmap) return;
    const { width, height } = this.bitmap;
    const fit = Math.min((this.view.clientWidth - 64) / width, (this.view.clientHeight - 88) / height);
    this.#paint(fit);
    this.stage.style.width = `${width * this.zoom}px`;
    this.stage.style.height = `${height * this.zoom}px`;

    const area = printableArea(this.store.doc, this.headDots);
    const strip = (left, top, w, h) => {
      const div = document.createElement('div');
      Object.assign(div.style, { left: `${left * this.zoom}px`, top: `${top * this.zoom}px`, width: `${w * this.zoom}px`, height: `${h * this.zoom}px` });
      return div;
    };
    const after = this.store.doc.vertical ? width - area.x - area.width : height - area.y - area.height;
    this.margins.replaceChildren(...(this.store.doc.vertical
      ? [strip(0, 0, area.x, height), strip(area.x + area.width, 0, after, height)]
      : [strip(0, 0, width, area.y), strip(0, area.y + area.height, width, after)]));
    this.#drawOverlay();
  }

  #drawOverlay() {
    const { selection, doc } = this.store;
    const z = this.zoom;
    const failed = new Set(this.problems.filter((p) => p.level === 'error').map((p) => p.id));
    const nodes = [];
    for (const el of doc.elements) {
      const selected = selection.has(el.id);
      if (!selected && !failed.has(el.id)) continue;
      const box = document.createElement('div');
      box.className = `box${selected ? ' selected' : ''}${failed.has(el.id) ? ' failed' : ''}`;
      Object.assign(box.style, {
        left: `${el.x * z}px`, top: `${el.y * z}px`, width: `${el.w * z}px`, height: `${el.h * z}px`, transform: `rotate(${el.rotation}deg)`,
      });
      if (selected && selection.size === 1) box.append(...this.#handles(el));
      nodes.push(box);
    }
    for (const axis of ['x', 'y']) {
      if (this.#guides[axis] === null) continue;
      const guide = document.createElement('div');
      guide.className = `guide ${axis}`;
      guide.style[axis === 'x' ? 'left' : 'top'] = `${this.#guides[axis] * z}px`;
      nodes.push(guide);
    }
    this.overlay.replaceChildren(...nodes);
  }

  #handles(el) {
    const small = Math.min(el.w, el.h) * this.zoom < 36;
    const usable = HANDLES.filter(([sx, sy]) => {
      if (el.type === 'line') return sx !== 0 && sy === 0;
      if (keepsRatio(el.type)) return sx !== 0 && sy !== 0;
      return !small || (sx !== 0 && sy !== 0) || (sx !== 0 ? el.h : el.w) * this.zoom >= 36;
    });
    const nodes = usable.map(([sx, sy]) => {
      const handle = document.createElement('i');
      handle.className = 'handle';
      handle.dataset.sx = sx;
      handle.dataset.sy = sy;
      handle.style.left = `${(sx + 1) * 50}%`;
      handle.style.top = `${(sy + 1) * 50}%`;
      const angle = ((Math.atan2(sy, sx) * 180) / Math.PI + el.rotation + 360) % 180;
      handle.style.cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(angle / 45) % 4];
      return handle;
    });
    const rotate = document.createElement('i');
    rotate.className = 'handle rotate';
    rotate.dataset.rotate = '1';
    return [...nodes, rotate];
  }

  #point(event) {
    const rect = this.stage.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / this.zoom, y: (event.clientY - rect.top) / this.zoom };
  }

  #down(event) {
    if (event.button !== 0 || this.#gesture) return;
    const { store } = this;
    const point = this.#point(event);
    const handle = event.target.closest?.('.handle');
    let kind = 'move';
    // As alças são refeitas a cada desenho, então o duplo clique nelas é contado aqui.
    const key = handle && !handle.dataset.rotate ? `${handle.dataset.sx},${handle.dataset.sy}` : '';
    const repeated = key !== '' && key === this.#lastHandle.key && event.timeStamp - this.#lastHandle.time < 400;
    this.#lastHandle = { key: repeated ? '' : key, time: event.timeStamp };
    this.#skipDoubleClick = Boolean(handle);
    if (repeated) {
      this.onFit(store.selected[0]);
      return;
    }
    if (handle) {
      kind = handle.dataset.rotate ? 'rotate' : 'resize';
    } else {
      const hit = hitTest(store.doc.elements, point, 4 / this.zoom);
      if (!hit) {
        if (!event.shiftKey) store.select([]);
        return;
      }
      if (event.shiftKey) {
        const ids = new Set(store.selection);
        if (!ids.delete(hit.id)) ids.add(hit.id);
        store.select(ids);
        if (!ids.has(hit.id)) return;
      } else if (!store.selection.has(hit.id)) store.select([hit.id]);
    }
    const originals = store.selected.map((el) => ({ ...el }));
    const others = store.doc.elements.filter((el) => !store.selection.has(el.id));
    const { width, height } = labelDots(store.doc);
    this.#gesture = {
      kind, point, originals, started: false, pointerId: event.pointerId, key: `gesto:${performance.now()}`,
      targets: snapTargets([{ x: 0, y: 0, width, height }, printableArea(store.doc, this.headDots)], others),
      side: handle && { sx: Number(handle.dataset.sx), sy: Number(handle.dataset.sy) },
    };
    this.view.setPointerCapture(event.pointerId);
  }

  #move(event) {
    const g = this.#gesture;
    if (!g || event.pointerId !== g.pointerId) return;
    const point = this.#point(event);
    if (!g.started && Math.hypot(point.x - g.point.x, point.y - g.point.y) * this.zoom < 3) return;
    g.started = true;
    this.#lastHandle.key = '';
    const limit = event.altKey ? -1 : 6 / this.zoom;
    this.#guides = { x: null, y: null };
    if (g.kind === 'move') this.#drag(g, point, event.shiftKey, limit);
    else if (g.kind === 'rotate') {
      const [el] = g.originals;
      this.store.patch([el.id], { rotation: rotationFor(el, point, { step: isCode(el.type) ? 90 : event.shiftKey ? 15 : 0 }) }, g.key);
    } else this.#resize(g, point, event.shiftKey, limit);
  }

  #drag(g, point, straight, limit) {
    let dx = point.x - g.point.x;
    let dy = point.y - g.point.y;
    if (straight) Math.abs(dx) > Math.abs(dy) ? dy = 0 : dx = 0;
    const box = unionBounds(g.originals);
    const snap = snapBox({ left: box.left + dx, right: box.right + dx, top: box.top + dy, bottom: box.bottom + dy }, g.targets, limit);
    if (!straight || dx) { dx += snap.dx; this.#guides.x = snap.guides.x; }
    if (!straight || dy) { dy += snap.dy; this.#guides.y = snap.guides.y; }
    const start = new Map(g.originals.map((el) => [el.id, el]));
    this.store.patch(start.keys(), ({ id }) => ({ x: Math.round(start.get(id).x + dx), y: Math.round(start.get(id).y + dy) }), g.key);
  }

  #resize(g, point, shift, limit) {
    const [el] = g.originals;
    const target = { ...point };
    if (el.rotation % 90 === 0) {
      const snap = snapBox({ left: point.x, right: point.x, top: point.y, bottom: point.y }, g.targets, limit);
      target.x += snap.dx;
      target.y += snap.dy;
      const upright = el.rotation % 180 === 0;
      if (upright ? g.side.sx : g.side.sy) this.#guides.x = snap.guides.x;
      if (upright ? g.side.sy : g.side.sx) this.#guides.y = snap.guides.y;
    }
    this.store.patch([el.id], resizeElement(el, g.side, target, { keepRatio: keepsRatio(el.type) || shift, min: 4 }), g.key);
  }

  #up(event) {
    if (!this.#gesture || event.pointerId !== this.#gesture.pointerId) return;
    this.#gesture = null;
    this.#guides = { x: null, y: null };
    this.store.seal();
    this.#drawOverlay();
  }
}
