// Impressora simulada: cobre conexão, blocos, respostas e queda. Não prova nada sobre a L12 real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { explainConnectionError, PrinterConnection } from '../src/bluetooth.js';

const uuid = (id) => `0000${id}-0000-1000-8000-00805f9b34fb`;

function fakeDevice({ serviceId = 'ff00', failures = 0, credits = 0, returnsCredits = true } = {}) {
  const sent = [];
  const notify = Object.assign(new EventTarget(), {
    uuid: uuid('ff01'), properties: { notify: true }, startNotifications: async () => {},
  });
  // Com `credits`, imita a L12: buffer limitado, crédito devolvido aos poucos.
  const flow = Object.assign(new EventTarget(), { uuid: uuid('ff03'), properties: { notify: true } });
  const emit = (target, ...bytes) => {
    target.value = new DataView(Uint8Array.from(bytes).buffer);
    target.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  flow.startNotifications = async () => {
    setTimeout(() => { emit(flow, 0x01, credits); emit(flow, 0x02, 0xc8, 0x00); }, 5);
  };
  const state = { pending: 0, overflow: false };
  const receive = () => {
    if (!credits) return;
    if (++state.pending > credits) state.overflow = true;
    if (returnsCredits) setTimeout(() => { state.pending--; emit(flow, 0x01, 0x01); }, 15);
  };
  const write = {
    uuid: uuid('ff02'),
    properties: { write: true, writeWithoutResponse: true },
    writeValueWithoutResponse: async (b) => { sent.push(['without', b.length]); receive(); },
    writeValueWithResponse: async (b) => { sent.push(['with', b.length]); },
  };
  const device = new EventTarget();
  device.name = 'MPL12_TESTE';
  let attempts = 0;
  device.gatt = {
    connected: false,
    async connect() {
      if (attempts++ < failures) throw new Error('falha simulada');
      this.connected = true;
      return { getPrimaryServices: async () => [{ uuid: uuid(serviceId), getCharacteristics: async () => (credits ? [notify, write, flow] : [notify, write]) }] };
    },
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  const reply = (...bytes) => emit(notify, ...bytes);
  return { device, sent, reply, state };
}

async function open(fake) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { bluetooth: { requestDevice: async () => fake.device } },
  });
  const printer = new PrinterConnection();
  await printer.choose();
  await printer.connect();
  return printer;
}

test('conecta, tenta de novo após falha e envia em blocos', async () => {
  const fake = fakeDevice({ failures: 1 });
  const printer = await open(fake);
  assert.equal(printer.state, 'connected');
  await printer.write(new Uint8Array(250), { delayMs: 0 });
  await printer.write(new Uint8Array(5), { mode: 'with' });
  assert.deepEqual(fake.sent, [['without', 100], ['without', 100], ['without', 50], ['with', 5]]);
});

test('espera a resposta certa e desiste no tempo limite', async () => {
  const fake = fakeDevice();
  const printer = await open(fake);
  const waiting = printer.waitFor((b) => b[0] === 0xaa, 500);
  fake.reply(0x00);
  fake.reply(0xaa);
  assert.deepEqual([...await waiting], [0xaa]);
  assert.equal(await printer.waitFor(() => true, 10), null);
});

test('queda muda o estado, impede envio e permite reconectar', async () => {
  const fake = fakeDevice();
  const printer = await open(fake);
  fake.device.gatt.disconnect();
  assert.equal(printer.state, 'disconnected');
  await assert.rejects(printer.write(Uint8Array.of(1)), /desconectada/);
  await printer.connect();
  assert.equal(printer.state, 'connected');
});

test('nunca envia mais blocos do que a impressora liberou', async () => {
  const fake = fakeDevice({ credits: 7 });
  const printer = await open(fake);
  await printer.write(new Uint8Array(2888), { delayMs: 0 });
  assert.equal(fake.sent.length, 29);
  assert.equal(fake.state.overflow, false);
  fake.sent.length = 0;
  await printer.write(new Uint8Array(300), { chunkSize: 512, delayMs: 0 });
  assert.deepEqual(fake.sent, [['without', 197], ['without', 103]]);
});

test('créditos não são confundidos com respostas', async () => {
  const fake = fakeDevice({ credits: 7 });
  const printer = await open(fake);
  setTimeout(() => fake.reply(0x4c), 60);
  assert.deepEqual([...await printer.query(Uint8Array.of(1))], [0x4c]);
});

test('sem novos créditos, para com erro claro; queda interrompe a espera', async () => {
  const fake = fakeDevice({ credits: 7, returnsCredits: false });
  const printer = await open(fake);
  await assert.rejects(printer.write(new Uint8Array(1000), { delayMs: 0, creditTimeoutMs: 30 }), /parou de aceitar dados \(bloco 8 de 10\)/);
  assert.equal(fake.sent.length, 7);
  const blocked = assert.rejects(printer.write(new Uint8Array(1), { creditTimeoutMs: 5000 }), /desconectada/);
  const waiting = printer.waitFor(() => true, 5000);
  fake.device.gatt.disconnect();
  await blocked;
  assert.equal(await waiting, null);
});

test('dispositivo sem canal conhecido gera erro claro', async () => {
  await assert.rejects(open(fakeDevice({ serviceId: '180f' })), /nenhum canal de impressão/);
});

test('erros de conexão mostram a causa certa, sem culpar o Bluetooth desligado', () => {
  const err = (name, message) => Object.assign(new Error(message), { name });
  const blocked = err('NotFoundError', 'Web Bluetooth API globally disabled.');
  assert.match(explainConnectionError(blocked, { available: false, android: true }), /brave:\/\/flags/);
  const cancelled = err('NotFoundError', 'User cancelled the requestDevice() chooser.');
  assert.equal(explainConnectionError(cancelled, { available: false, android: true }), null);
  const adapter = err('NotFoundError', 'Bluetooth adapter not available.');
  assert.match(explainConnectionError(adapter, { available: false, android: true }), /Dispositivos por perto.*adapter not available/);
  const site = err('NotFoundError', 'User or their enterprise policy has disabled Web Bluetooth.');
  assert.match(explainConnectionError(site, { available: false, android: true }), /bloqueado para este site/);
  assert.match(explainConnectionError(err('NetworkError', 'Connection failed'), { android: true }), /outro aparelho/);
});
