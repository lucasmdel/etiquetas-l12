// Modelos e rascunho no IndexedDB deste navegador.
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('etiquetas-l12', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('models', { keyPath: 'id' });
      request.result.createObjectStore('values');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const listModels = async () => (await run('models', 'readonly', (s) => s.getAll())).sort((a, b) => b.savedAt - a.savedAt);
export const saveModel = (model) => run('models', 'readwrite', (s) => s.put({ ...model, savedAt: Date.now() }));
export const deleteModel = (id) => run('models', 'readwrite', (s) => s.delete(id));
export const getValue = (key) => run('values', 'readonly', (s) => s.get(key));
export const setValue = (key, value) => run('values', 'readwrite', (s) => s.put(value, key));

/** Preferências pequenas, lidas de forma síncrona. */
export const prefs = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`l12.${key}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`l12.${key}`, JSON.stringify(value));
    } catch { /* sem espaço ou bloqueado: vale só para esta visita */ }
  },
};
