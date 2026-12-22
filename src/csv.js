// Leitura de CSV e preenchimento de campos {{nome}}. Funções puras.

/** O Excel em português costuma salvar em Windows-1252; os demais usam UTF-8. */
export function decodeCsv(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function detectDelimiter(text) {
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c in counts) counts[c]++;
  }
  return Object.keys(counts).reduce((best, d) => (counts[d] > counts[best] ? d : best));
}

/** Primeira linha = nomes dos campos. Devolve { fields, records }. */
export function parseCsv(input) {
  const text = input.replace(/^\ufeff/, '').replace(/^(?:[ \t]*\r?\n)+/, '');
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (c === delimiter) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (quoted) throw new Error('O CSV tem aspas abertas sem fechar.');
  if (cell || row.length) endRow();

  const filled = rows.filter((r) => r.some((v) => v.trim()));
  if (!filled.length) throw new Error('O CSV está vazio.');
  const fields = filled[0].map((f) => f.trim());
  if (fields.some((f) => !f)) throw new Error('A primeira linha do CSV precisa ter um nome em cada coluna.');
  if (new Set(fields.map(normalize)).size !== fields.length) throw new Error('A primeira linha do CSV tem nomes de coluna repetidos.');
  const records = filled.slice(1).map((r) => Object.fromEntries(fields.map((f, i) => [f, (r[i] ?? '').trim()])));
  if (!records.length) throw new Error('O CSV só tem a linha de nomes, sem dados.');
  return { fields, records };
}

const FIELD = /\{\{\s*([^{}]+?)\s*\}\}/g;
const normalize = (name) => name.trim().toLocaleLowerCase('pt-BR');

export const fieldsIn = (text) => [...text.matchAll(FIELD)].map((m) => m[1]);

/** Troca {{campo}} pelo valor, sem diferenciar maiúsculas. Campo desconhecido fica como está. */
export function fillTemplate(text, record) {
  if (!record) return text;
  const values = new Map(Object.entries(record).map(([k, v]) => [normalize(k), v]));
  return text.replace(FIELD, (whole, name) => values.get(normalize(name)) ?? whole);
}
