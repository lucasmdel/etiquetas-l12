// Protocolo LuckPrinter. Só monta e interpreta bytes: não conhece Bluetooth nem interface.
// Fontes: ChiaraCannolee/thermal-pocket-printer-basic e 0xMH/fichero-printer (PROTOCOL.md).

export const DOTS_PER_MM = 8; // 203 dpi
export const mmToDots = (mm) => Math.round(mm * DOTS_PER_MM);

// O par iniciar/finalizar muda conforme o fabricante. Com o par errado,
// a impressora aceita os dados e não imprime nada.
export const PROFILES = {
  lujiang: { start: [0x10, 0xff, 0xf1, 0x03], stop: [0x10, 0xff, 0xf1, 0x45] },
  aiyin: { start: [0x10, 0xff, 0xfe, 0x01], stop: [0x10, 0xff, 0xfe, 0x45] },
};

export const QUERIES = {
  model: Uint8Array.of(0x10, 0xff, 0x20, 0xf0),
  firmware: Uint8Array.of(0x10, 0xff, 0x20, 0xf1),
  battery: Uint8Array.of(0x10, 0xff, 0x50, 0xf1),
  status: Uint8Array.of(0x10, 0xff, 0x40),
};

function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} deve ser um inteiro entre ${min} e ${max}`);
  }
  return value;
}

export const wakeUp = () => new Uint8Array(12);
export const setDensity = (level) => Uint8Array.of(0x10, 0xff, 0x10, 0x00, integer(level, 0, 2, 'A densidade'));
export const nextLabel = () => Uint8Array.of(0x1d, 0x0c);
export const feedDots = (dots) => Uint8Array.of(0x1b, 0x4a, integer(dots, 0, 255, 'O avanço'));
export const adjustStart = () => Uint8Array.of(0x1f, 0x11, 0x51);
export const adjustEnd = () => Uint8Array.of(0x1f, 0x11, 0x50);

/** GS v 0 + dados. Recebe o resultado de packBits(). */
export function rasterImage({ bytesPerRow, height, bytes }) {
  integer(bytesPerRow, 1, 0xffff, 'A largura em bytes');
  integer(height, 1, 0xffff, 'A altura');
  if (bytes.length !== bytesPerRow * height) throw new RangeError('O tamanho da imagem não confere com o cabeçalho');
  const out = new Uint8Array(8 + bytes.length);
  out.set([0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, height & 0xff, height >> 8]);
  out.set(bytes, 8);
  return out;
}

/**
 * Sequência completa de uma etiqueta, como lista de { name, bytes, waitMs }.
 * raster null = só movimenta o papel, sem imagem.
 * density null = não envia o comando e mantém a configuração da impressora.
 * extraFeed: pontos a avançar depois de achar a próxima etiqueta (o sensor pode parar antes da borda).
 * feed: 'label' (1D 0C), 'dots' (1B 4A n) ou 'none'.
 */
export function buildPrintJob(raster, {
  profile = 'lujiang', density = null, feed = 'label', feedAmount = 80, extraFeed = 0, adjust = false, imageWaitMs = 2000,
} = {}) {
  const commands = PROFILES[profile];
  if (!commands) throw new RangeError(`Perfil desconhecido: ${profile}`);
  if (!['label', 'dots', 'none'].includes(feed)) throw new RangeError(`Avanço desconhecido: ${feed}`);

  const steps = [
    { name: 'iniciar', bytes: Uint8Array.from(commands.start), waitMs: 300 },
    { name: 'acordar', bytes: wakeUp(), waitMs: 300 },
  ];
  if (density !== null) steps.push({ name: 'densidade', bytes: setDensity(density), waitMs: 200 });
  if (adjust) steps.push({ name: 'ajuste inicial', bytes: adjustStart(), waitMs: 200 });
  if (raster) steps.push({ name: 'imagem', bytes: rasterImage(raster), waitMs: imageWaitMs });
  if (feed === 'label') steps.push({ name: 'próxima etiqueta', bytes: nextLabel(), waitMs: 300 });
  if (feed === 'label' && extraFeed) steps.push({ name: 'avanço extra', bytes: feedDots(extraFeed), waitMs: 300 });
  if (feed === 'dots') steps.push({ name: 'avançar papel', bytes: feedDots(feedAmount), waitMs: 300 });
  if (adjust) steps.push({ name: 'ajuste final', bytes: adjustEnd(), waitMs: 200 });
  steps.push({ name: 'finalizar', bytes: Uint8Array.from(commands.stop), waitMs: 0 });
  return steps;
}

export function splitChunks(bytes, size) {
  integer(size, 1, 512, 'O tamanho do bloco');
  const chunks = [];
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
  return chunks;
}

/** Resposta a "finalizar": AA ou "OK". */
export function isJobDone(bytes) {
  return bytes[0] === 0xaa || (bytes[0] === 0x4f && bytes[1] === 0x4b);
}

/**
 * Canal FF03 (observado na L12): 01 n = mais n blocos aceitos; 02 lo hi = tamanho máximo do pacote.
 * Enviar sem crédito trava a impressora.
 */
export function parseFlow(bytes) {
  if (bytes[0] === 0x01 && bytes.length === 2) return { credits: bytes[1] };
  if (bytes[0] === 0x02 && bytes.length === 3) return { mtu: bytes[1] | (bytes[2] << 8) };
  return {};
}

const STATUS_BITS = [
  [0x01, 'imprimindo'],
  [0x02, 'tampa aberta'],
  [0x04, 'sem papel'],
  [0x08, 'bateria fraca'],
  [0x50, 'superaquecida'],
  [0x20, 'carregando'],
];

export function parseStatus(byte) {
  return STATUS_BITS.filter(([mask]) => byte & mask).map(([, label]) => label);
}

export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

export function toPrintableAscii(bytes) {
  const text = String.fromCharCode(...bytes).replace(/\0+$/, '');
  return /^[\x20-\x7e]+$/.test(text) ? text : '';
}
