// QR code, Code 128 e EAN-13. Funções puras que devolvem módulos (1 = preto).
import qrcode from './vendor/qrcode.js';

qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));

/** Matriz quadrada do QR code, sem margem. */
export function qrMatrix(value, level = 'M') {
  if (!value) throw new Error('O QR code está vazio.');
  const qr = qrcode(0, level);
  qr.addData(value, 'Byte');
  try {
    qr.make();
  } catch {
    throw new Error('O conteúdo é longo demais para um QR code.');
  }
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (qr.isDark(y, x) ? 1 : 0)));
}

// Larguras de barras e espaços de cada símbolo do Code 128 (0 a 106).
const CODE128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 '
  + '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 '
  + '131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 '
  + '213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 '
  + '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 '
  + '421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112')
  .split(' ');

function widthsToModules(widths) {
  const out = [];
  [...widths].forEach((w, i) => out.push(...Array(Number(w)).fill(i % 2 ? 0 : 1)));
  return out;
}

/** Símbolos do Code 128, alternando B (texto) e C (pares de números) para encurtar. */
export function code128Symbols(value) {
  if (!value) throw new Error('O código de barras está vazio.');
  if (!/^[\x20-\x7e]+$/.test(value)) throw new Error('O Code 128 aceita só letras sem acento, números e símbolos comuns.');
  const digitsAt = (i) => value.slice(i).match(/^\d*/)[0].length;
  const useC = (i, inC) => {
    const n = digitsAt(i);
    if (inC) return n >= 2;
    const whole = i === 0 && n === value.length;
    return n % 2 === 0 && (n >= 6 || (n >= 4 && (i === 0 || i + n === value.length)) || (whole && n >= 2));
  };
  let inC = useC(0, false);
  const symbols = [inC ? 105 : 104];
  for (let i = 0; i < value.length;) {
    const wantC = useC(i, inC);
    if (wantC !== inC) {
      symbols.push(wantC ? 99 : 100);
      inC = wantC;
    }
    if (inC) {
      symbols.push(Number(value.slice(i, i + 2)));
      i += 2;
    } else {
      symbols.push(value.charCodeAt(i) - 32);
      i += 1;
    }
  }
  const check = symbols.reduce((sum, s, i) => sum + s * Math.max(1, i), 0) % 103;
  return [...symbols, check, 106];
}

export const code128 = (value) => ({
  modules: code128Symbols(value).flatMap((s) => widthsToModules(CODE128[s])), text: value,
});

export function ean13Digit(first12) {
  const sum = [...first12].reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_R = EAN_L.map((code) => code.replace(/./g, (b) => (b === '1' ? '0' : '1')));
const EAN_G = EAN_R.map((code) => [...code].reverse().join(''));
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Aceita 12 dígitos (calcula o último) ou 13 (confere o último). */
export function ean13(value) {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{12,13}$/.test(digits)) throw new Error('O EAN-13 precisa de 12 ou 13 números.');
  const check = ean13Digit(digits.slice(0, 12));
  if (digits.length === 13 && Number(digits[12]) !== check) {
    throw new Error(`O último número do EAN-13 não confere: deveria ser ${check}.`);
  }
  const full = digits.slice(0, 12) + check;
  const left = [...full.slice(1, 7)].map((d, i) => (EAN_PARITY[full[0]][i] === 'L' ? EAN_L : EAN_G)[d]).join('');
  const right = [...full.slice(7)].map((d) => EAN_R[d]).join('');
  return { modules: [...`101${left}01010${right}101`].map(Number), text: full };
}
