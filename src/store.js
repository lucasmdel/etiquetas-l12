// Estado do editor com desfazer/refazer. Sem DOM.
// Emite 'change' (documento) e 'select' (seleção).

const LIMIT = 100;
const TYPING_PAUSE_MS = 800;
const snapshot = (doc) => ({ ...doc, elements: doc.elements.map((el) => ({ ...el })) });

export class Store extends EventTarget {
  #past = [];
  #future = [];
  #key = null;
  #timer = null;

  constructor(doc) {
    super();
    this.doc = doc;
    this.selection = new Set();
  }

  get selected() {
    return this.doc.elements.filter((el) => this.selection.has(el.id));
  }

  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }

  /**
   * Altera o documento. Mudanças seguidas com a mesma `key` viram um só passo:
   * digitação até uma pausa, gestos ("gesto:...") até seal().
   */
  update(change, key = null) {
    if (key === null || key !== this.#key) {
      this.#past.push(snapshot(this.doc));
      if (this.#past.length > LIMIT) this.#past.shift();
    }
    this.#future = [];
    this.#key = key;
    clearTimeout(this.#timer);
    if (key && !key.startsWith('gesto:')) this.#timer = setTimeout(() => this.seal(), TYPING_PAUSE_MS);
    this.doc = change(this.doc) ?? this.doc;
    this.#changed();
  }

  seal() { this.#key = null; }

  patch(ids, props, key) {
    const set = new Set(ids);
    this.update((doc) => {
      for (const el of doc.elements) if (set.has(el.id)) Object.assign(el, typeof props === 'function' ? props(el) : props);
    }, key);
  }

  #travel(from, to) {
    if (!from.length) return;
    to.push(snapshot(this.doc));
    this.doc = from.pop();
    this.seal();
    this.#changed();
  }

  undo() { this.#travel(this.#past, this.#future); }
  redo() { this.#travel(this.#future, this.#past); }

  /** Troca tudo (abrir um modelo). Pode ser desfeito. */
  replace(doc) {
    this.selection.clear();
    this.update(() => snapshot(doc));
  }

  select(ids) {
    this.selection = new Set(ids);
    this.dispatchEvent(new Event('select'));
  }

  #changed() {
    const ids = new Set(this.doc.elements.map((el) => el.id));
    this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
    this.dispatchEvent(new Event('change'));
    this.dispatchEvent(new Event('select'));
  }
}
