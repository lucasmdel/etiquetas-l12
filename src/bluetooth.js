// Transporte Web Bluetooth: conecta, descobre características e envia bytes.
import { parseFlow, splitChunks, toHex, toPrintableAscii } from './protocol.js';

const uuid16 = (id) => `0000${id}-0000-1000-8000-00805f9b34fb`;

// Pares conhecidos em impressoras LuckPrinter, em ordem de preferência.
const KNOWN = [
  { service: uuid16('ff00'), write: uuid16('ff02'), flow: uuid16('ff03') },
  { service: uuid16('18f0'), write: uuid16('2af1') },
  { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', write: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
  { service: '49535343-fe7d-4ae5-8fa9-9fafd205e455', write: '49535343-8841-43f4-a8d4-ecbe34729bb3' },
];

// O navegador só mostra serviços declarados aqui antes da conexão.
const EXTRA_SERVICES = ['ae30', 'ae00', 'ffe0', 'ffe5', 'fff0', 'fee7', '180a', '180f'].map(uuid16);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, message) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function readValue({ target: { value } }) {
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
}

/**
 * Troca erros do navegador por orientação. null = a pessoa só cancelou.
 * available vem de getAvailability(): false também significa bloqueio ou falta de permissão,
 * não só Bluetooth desligado. Por isso o erro em si é analisado primeiro.
 */
export function explainConnectionError(error, { available = true, android = false, brave = false } = {}) {
  const text = error.message ?? '';
  if (/globally disabled/i.test(text) || (brave && available === false)) {
    return 'O Brave está bloqueando o Bluetooth. Abra brave://flags/#brave-web-bluetooth-api, escolha Enabled e reinicie o Brave. Se a opção não existir, use o Chrome.';
  }
  if (error.name === 'NotFoundError' && /cancel/i.test(text)) return null;
  if (/has disabled web bluetooth|has been blocked/i.test(text)) {
    return 'O Bluetooth está bloqueado para este site no navegador. Libere em Configurações do navegador > Configurações do site > Dispositivos Bluetooth e recarregue a página.';
  }
  if (/permission/i.test(text) || available === false) {
    const where = android ? ' e se o navegador tem a permissão "Dispositivos por perto" nas configurações do Android' : ' e permitido para este site';
    return `O navegador não conseguiu usar o Bluetooth. Confira se ele está ligado neste aparelho${where}. Detalhe: ${text}`;
  }
  if (error.name === 'NotFoundError') return null;
  return 'Não conectou. Desligue e ligue a impressora, confira se ela não está conectada a outro aparelho ou ao LuckJingle e tente de novo.';
}

export async function explainConnection(error) {
  return explainConnectionError(error, {
    available: await navigator.bluetooth?.getAvailability?.().catch(() => true),
    android: /android/i.test(navigator.userAgent),
    brave: Boolean(navigator.brave),
  });
}

/** Eventos: 'log' ({ text, kind }) e 'state' ('disconnected' | 'connecting' | 'connected'). */
export class PrinterConnection extends EventTarget {
  device = null;
  writer = null;
  state = 'disconnected';
  #listeners = new Set();
  #credits = null; // null = a impressora não usa controle de fluxo
  #mtu = null;
  #wakeups = new Set(); // quem espera crédito ou resposta também acorda numa queda

  static get supported() {
    return Boolean(globalThis.navigator?.bluetooth);
  }

  #log(text, kind = '') {
    this.dispatchEvent(new CustomEvent('log', { detail: { text, kind } }));
  }

  #setState(state) {
    this.state = state;
    this.dispatchEvent(new CustomEvent('state', { detail: state }));
  }

  #onDisconnected = () => {
    this.writer = null;
    this.#wake();
    if (this.state === 'connected') this.#log('A impressora foi desconectada.', 'warn');
    if (this.state !== 'connecting') this.#setState('disconnected');
  };

  #wake() {
    for (const wakeup of [...this.#wakeups]) wakeup();
  }

  #onFlow = (event) => {
    const bytes = readValue(event);
    const { credits, mtu } = parseFlow(bytes);
    if (mtu) {
      this.#mtu = mtu;
      this.#log(`Limite por pacote: ${mtu} bytes`);
    } else if (credits !== undefined) {
      if (this.#credits === null) this.#log(`Controle de fluxo ativo: ${credits} blocos liberados`);
      this.#credits = (this.#credits ?? 0) + credits;
      this.#wake();
    } else {
      this.#log(`← FF03: ${toHex(bytes)}`, 'in');
    }
  };

  async #takeCredit(timeoutMs) {
    if (this.#credits === null) return;
    const deadline = Date.now() + timeoutMs;
    while (this.#credits === 0) {
      if (!this.writer) throw new Error('a impressora está desconectada');
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('a impressora parou de aceitar dados');
      await this.#nextWake(left);
    }
    this.#credits--;
  }

  #nextWake(ms) {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.#wakeups.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.#wakeups.add(finish);
    });
  }

  #onNotify = (event) => {
    const bytes = readValue(event);
    const ascii = toPrintableAscii(bytes);
    this.#log(`← ${toHex(bytes)}${ascii ? `  "${ascii}"` : ''}`, 'in');
    for (const listener of [...this.#listeners]) listener(bytes);
  };

  /** Abre a lista de dispositivos do navegador. Precisa partir de um clique. */
  async choose() {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: [...KNOWN.map((k) => k.service), ...EXTRA_SERVICES],
    });
    if (this.device && this.device !== device) {
      this.disconnect();
      this.device.removeEventListener('gattserverdisconnected', this.#onDisconnected);
    }
    this.device = device;
    device.addEventListener('gattserverdisconnected', this.#onDisconnected);
    this.#log(`Escolhido: ${device.name || '(sem nome)'}`);
  }

  async connect() {
    this.#setState('connecting');
    try {
      let lastError;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          this.#log(`Conectando (tentativa ${attempt} de 3)…`);
          await this.#open();
          this.#setState('connected');
          return;
        } catch (error) {
          lastError = error;
          this.#log(`Falhou: ${error.message}`, 'warn');
          this.device.gatt.disconnect();
          if (error.fatal) break;
          await sleep(800);
        }
      }
      throw lastError;
    } catch (error) {
      this.writer = null;
      this.#setState('disconnected');
      throw error;
    }
  }

  async #open() {
    this.#credits = null;
    this.#mtu = null;
    const server = await withTimeout(this.device.gatt.connect(), 15000, 'a impressora não respondeu à conexão');
    const services = await withTimeout(server.getPrimaryServices(), 15000, 'a leitura dos serviços demorou demais');

    const found = [];
    for (const service of services) {
      this.#log(`Serviço ${service.uuid}`);
      let characteristics = [];
      try {
        characteristics = await withTimeout(service.getCharacteristics(), 10000, 'tempo esgotado');
      } catch (error) {
        this.#log(`  sem características legíveis (${error.message})`);
      }
      for (const c of characteristics) {
        const p = c.properties;
        const flags = [
          p.read && 'ler', p.write && 'escrever', p.writeWithoutResponse && 'escrever sem resposta',
          p.notify && 'notificar', p.indicate && 'indicar',
        ].filter(Boolean);
        this.#log(`  Característica ${c.uuid} [${flags.join(', ')}]`);
        found.push({ service: service.uuid, characteristic: c });
      }
    }

    const writable = ({ characteristic: { properties: p } }) => p.write || p.writeWithoutResponse;
    let target;
    for (const known of KNOWN) {
      const match = found.find((f) => f.service === known.service && f.characteristic.uuid === known.write && writable(f));
      if (match) {
        target = { ...match, flow: known.flow };
        break;
      }
    }
    if (!target) {
      const error = new Error('nenhum canal de impressão conhecido foi encontrado neste dispositivo');
      error.fatal = true;
      throw error;
    }
    this.writer = target.characteristic;
    this.#log(`Canal de impressão: ${target.characteristic.uuid}`);

    // Só escuta o mesmo serviço, para não receber respostas repetidas.
    for (const { service, characteristic: c } of found) {
      if (service !== target.service || !(c.properties.notify || c.properties.indicate)) continue;
      const isFlow = c.uuid === target.flow;
      try {
        c.addEventListener('characteristicvaluechanged', isFlow ? this.#onFlow : this.#onNotify);
        await withTimeout(c.startNotifications(), 10000, 'tempo esgotado');
        this.#log(`Ouvindo ${isFlow ? 'controle de fluxo' : 'respostas'} em ${c.uuid}`);
        // Os primeiros créditos chegam logo após a inscrição; nada deve ser enviado antes deles.
        if (isFlow && this.#credits === null) await this.#nextWake(1500);
        if (isFlow && this.#credits === null) this.#log('A impressora não anunciou controle de fluxo.', 'warn');
      } catch (error) {
        this.#log(`Sem respostas em ${c.uuid} (${error.message})`, 'warn');
      }
    }
    if (!this.device.gatt.connected) throw new Error('a conexão caiu durante a preparação');
  }

  disconnect() {
    this.writer = null;
    this.#wake();
    this.device?.gatt.disconnect();
    this.#setState('disconnected');
  }

  /** Envia em blocos, respeitando os créditos da impressora. mode: 'auto' | 'without' | 'with' (resposta do Bluetooth). */
  async write(bytes, { chunkSize = 100, delayMs = 40, mode = 'auto', creditTimeoutMs = 10000 } = {}) {
    // O pacote inclui 3 bytes de cabeçalho do Bluetooth.
    const chunks = splitChunks(bytes, this.#mtu ? Math.min(chunkSize, this.#mtu - 3) : chunkSize);
    for (const [i, chunk] of chunks.entries()) {
      try {
        await this.#takeCredit(creditTimeoutMs);
      } catch (error) {
        throw new Error(`${error.message} (bloco ${i + 1} de ${chunks.length})`);
      }
      const target = this.writer;
      if (!target) throw new Error('a impressora está desconectada');
      const without = mode === 'without' || (mode === 'auto' && target.properties.writeWithoutResponse);
      if (without) await target.writeValueWithoutResponse(chunk);
      else await target.writeValueWithResponse(chunk);
      if (i < chunks.length - 1) await sleep(delayMs);
    }
  }

  /** Resolve com a primeira resposta aceita, ou null se o tempo acabar ou a conexão cair. */
  waitFor(accept, timeoutMs) {
    return new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        this.#listeners.delete(listener);
        this.#wakeups.delete(onWake);
        resolve(value);
      };
      const listener = (bytes) => accept(bytes) && finish(bytes);
      const onWake = () => this.writer || finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);
      this.#listeners.add(listener);
      this.#wakeups.add(onWake);
    });
  }

  async query(bytes, timeoutMs = 1200, accept = () => true) {
    const reply = this.waitFor(accept, timeoutMs);
    this.#log(`→ ${toHex(bytes)}`, 'out');
    await this.write(bytes);
    return reply;
  }
}
