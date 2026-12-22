// Painel de propriedades do que está selecionado.
import { dotsToPt, FONTS, formatMm, isCode, keepsRatio, ptToDots, TYPE_NAMES } from './document.js';
import { ICONS, UI_ICONS } from './vendor/lucide.js';

export function iconSvg(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(svg.namespaceURI, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('aria-')) node.setAttribute(key, value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== false));
  return node;
}

export class Inspector {
  #sync = [];
  #shape = '';

  /** actions: { align(mode), duplicate(), remove(), fields() } */
  constructor(store, root, actions) {
    this.store = store;
    this.root = root;
    this.actions = actions;
    store.addEventListener('select', () => this.render());
    this.render();
  }

  /** Reconstrói só quando muda o que está selecionado, para não perder o foco ao digitar. */
  render(force = false) {
    const { selected } = this.store;
    const shape = selected.map((el) => `${el.id}:${el.format ?? ''}`).join() + JSON.stringify(this.actions.fields());
    if (force || shape !== this.#shape) {
      this.#shape = shape;
      this.#sync = [];
      this.root.replaceChildren(...this.#build(selected));
    }
    for (const sync of this.#sync) sync();
  }

  focusMain() {
    const main = this.root.querySelector('[data-main]');
    main?.focus();
    main?.select?.();
  }

  #build(selected) {
    if (!selected.length) {
      return [h('p', { className: 'hint' }, 'Clique em algo na etiqueta para editar, ou adicione um item.')];
    }
    const actions = h('div', { className: 'row' },
      h('button', { type: 'button', onclick: this.actions.duplicate, title: 'Duplicar (Ctrl+D)' }, iconSvg(UI_ICONS.duplicar), 'Duplicar'),
      h('button', { type: 'button', onclick: this.actions.remove, title: 'Excluir (Delete)' }, iconSvg(UI_ICONS.excluir), 'Excluir'));
    if (selected.length > 1) {
      return [h('h2', {}, `${selected.length} itens selecionados`), this.#alignment('Alinhar entre si'), actions];
    }
    const [el] = selected;
    return [h('h2', {}, TYPE_NAMES[el.type]), ...this.#fieldsFor(el), this.#alignment('Alinhar na etiqueta'), this.#position(el), actions];
  }

  #get(id, key) { return this.store.doc.elements.find((el) => el.id === id)?.[key]; }

  /** Liga um controle a uma propriedade, nos dois sentidos. */
  #bind(node, id, key, { read = (v) => v, write = (v) => v, prop = 'value' } = {}) {
    node.addEventListener('input', () => {
      if (!node.checkValidity()) return;
      const value = write(node[prop]);
      if (value !== undefined && !Number.isNaN(value)) this.store.patch([id], { [key]: value }, `campo:${id}:${key}`);
    });
    const sync = () => {
      const value = this.#get(id, key);
      if (value !== undefined && read(value) !== node[prop]) node[prop] = read(value);
    };
    // Quem está sendo digitado não é sobrescrito; ao sair, mostra o valor válido.
    this.#sync.push(() => { if (document.activeElement !== node || prop === 'checked' || node.type === 'textarea') sync(); });
    node.addEventListener('change', sync);
    return node;
  }

  #number(id, key, label, options = {}, attrs = {}) {
    const node = h('input', { type: 'number', required: true, step: 'any', ...attrs });
    return h('label', {}, label, this.#bind(node, id, key, {
      read: (v) => String((options.read ?? ((x) => x))(v)), write: (v) => (v === '' ? undefined : (options.write ?? Number)(Number(v))),
    }));
  }

  #range(id, key, label, attrs) {
    return h('label', { className: 'wide' }, label, this.#bind(h('input', { type: 'range', ...attrs }), id, key, { read: String, write: Number }));
  }

  #check(id, key, label) {
    return h('label', { className: 'check' }, this.#bind(h('input', { type: 'checkbox' }), id, key, { prop: 'checked' }), label);
  }

  #select(id, key, label, options) {
    return h('label', {}, label, this.#bind(h('select', {}, ...options.map(([value, text]) => h('option', { value }, text))), id, key));
  }

  #content(id, key, label, attrs = {}) {
    const node = this.#bind(h('textarea', { rows: 3, spellcheck: false, dataset: { main: '1' }, ...attrs }), id, key);
    const fields = this.actions.fields();
    const chips = fields.map((field) => h('button', {
      type: 'button', className: 'chip', title: `Inserir o campo ${field}`, onclick: () => {
        node.setRangeText(`{{${field}}}`, node.selectionStart, node.selectionEnd, 'end');
        node.dispatchEvent(new Event('input'));
        node.focus();
      },
    }, `{{${field}}}`));
    return h('div', { className: 'content' }, h('label', {}, label, node), ...(chips.length ? [h('div', { className: 'chips' }, ...chips)] : []));
  }

  #toggle(id, key, options) {
    const buttons = options.map(([value, label, path]) => h('button', {
      type: 'button', title: label, 'aria-label': label, onclick: () => this.store.patch([id], { [key]: value }),
    }, iconSvg(path)));
    this.#sync.push(() => buttons.forEach((b, i) => b.setAttribute('aria-pressed', this.#get(id, key) === options[i][0])));
    return h('div', { className: 'segmented' }, ...buttons);
  }

  #fieldsFor({ id, type }) {
    const grid = (...nodes) => h('div', { className: 'grid' }, ...nodes);
    if (type === 'text') {
      const size = this.#number(id, 'size', 'Tamanho (pt)', { read: dotsToPt, write: ptToDots }, { min: 3, max: 140, step: 1 });
      const sizeInput = size.querySelector('input');
      this.#sync.push(() => { sizeInput.disabled = this.#get(id, 'autoFit'); });
      return [
        this.#content(id, 'text', 'Texto'),
        grid(this.#select(id, 'font', 'Fonte', FONTS.map((f) => [f, f])), size),
        this.#check(id, 'autoFit', 'Ajustar ao espaço'),
        this.#toggle(id, 'align', [['left', 'Alinhar à esquerda', UI_ICONS.textoE], ['center', 'Centralizar', UI_ICONS.textoC], ['right', 'Alinhar à direita', UI_ICONS.textoD]]),
        grid(this.#check(id, 'bold', 'Negrito'), this.#check(id, 'italic', 'Itálico'), this.#check(id, 'inverted', 'Fundo preto')),
      ];
    }
    if (type === 'image') {
      return [
        this.#range(id, 'threshold', 'Limiar: mais claro ↔ mais escuro', { min: 1, max: 255 }),
        this.#check(id, 'dither', 'Simular tons de cinza (dithering)'),
        this.#check(id, 'invert', 'Inverter cores'),
      ];
    }
    if (type === 'icon') return [this.#iconGrid(id), this.#range(id, 'stroke', 'Espessura', { min: 1, max: 4, step: 0.25 })];
    if (type === 'line') return [this.#number(id, 'h', 'Espessura (pontos)', { write: Math.round }, { min: 1, max: 60, step: 1 })];
    if (type === 'frame') {
      return [
        grid(this.#number(id, 'thickness', 'Espessura (pontos)', {}, { min: 1, max: 60, step: 1 }),
          this.#number(id, 'radius', 'Cantos (pontos)', {}, { min: 0, max: 60, step: 1 })),
        this.#check(id, 'filled', 'Preencher de preto'),
      ];
    }
    if (type === 'qr') {
      return [
        this.#content(id, 'value', 'Link ou texto'),
        this.#select(id, 'level', 'Correção de erros', [['L', 'Baixa (pontos maiores)'], ['M', 'Média'], ['Q', 'Alta'], ['H', 'Máxima']]),
      ];
    }
    return [
      this.#select(id, 'format', 'Formato', [['code128', 'Code 128'], ['ean13', 'EAN-13']]),
      this.#content(id, 'value', this.#get(id, 'format') === 'ean13' ? 'Número (12 ou 13 dígitos)' : 'Conteúdo', { rows: 1 }),
      this.#check(id, 'showText', 'Mostrar o número embaixo'),
    ];
  }

  #iconGrid(id) {
    const buttons = Object.entries(ICONS).map(([name, [label, path]]) => h('button', {
      type: 'button', title: label, 'aria-label': label, dataset: { icon: name }, onclick: () => this.store.patch([id], { icon: name }),
    }, iconSvg(path)));
    this.#sync.push(() => buttons.forEach((b) => b.setAttribute('aria-pressed', b.dataset.icon === this.#get(id, 'icon'))));
    return h('div', { className: 'icon-grid' }, ...buttons);
  }

  #alignment(label) {
    const modes = [
      ['left', 'Esquerda', 'esquerda'], ['centerX', 'Centro horizontal', 'centroH'], ['right', 'Direita', 'direita'],
      ['top', 'Topo', 'topo'], ['centerY', 'Centro vertical', 'meio'], ['bottom', 'Base', 'base'],
    ];
    return h('div', {}, h('span', { className: 'caption' }, label), h('div', { className: 'segmented' }, ...modes.map(([mode, title, icon]) => h('button', {
      type: 'button', title, 'aria-label': title, onclick: () => this.actions.align(mode),
    }, iconSvg(UI_ICONS[icon])))));
  }

  #position({ id, type }) {
    const mm = { read: formatMm, write: (v) => Math.round(v * 8) };
    const sizeField = (key, label, other) => {
      const node = this.#number(id, key, label, mm, { min: 0.2, max: 250 });
      if (keepsRatio(type)) {
        // Mantém a proporção: a outra medida acompanha.
        node.querySelector('input').addEventListener('input', () => {
          const el = this.store.selected[0];
          if (el && this.#ratio) this.store.patch([id], { [other]: Math.max(1, Math.round(key === 'w' ? el.w / this.#ratio : el.h * this.#ratio)) }, `campo:${id}:${key}`);
        });
        node.querySelector('input').addEventListener('focus', () => { this.#ratio = this.#get(id, 'w') / this.#get(id, 'h'); });
      }
      return node;
    };
    const rotation = this.#number(id, 'rotation', 'Giro (°)', { write: (v) => ((v % 360) + 360) % 360 }, { step: isCode(type) ? 90 : 1, min: isCode(type) ? 0 : -360, max: 360 });
    return h('details', {}, h('summary', {}, 'Posição e tamanho'), h('div', { className: 'grid' },
      this.#number(id, 'x', 'X (mm)', mm), this.#number(id, 'y', 'Y (mm)', mm),
      sizeField('w', 'Largura (mm)', 'h'), ...(type === 'line' ? [] : [sizeField('h', 'Altura (mm)', 'w')]), rotation));
  }

  #ratio = null;
}
