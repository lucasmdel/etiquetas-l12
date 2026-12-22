import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);

test('o modo offline guarda todos os arquivos do app, e só arquivos que existem', () => {
  const block = readFileSync(new URL('sw.js', root), 'utf8').match(/const FILES = \[([\s\S]*?)\];/)[1];
  const cached = new Set([...block.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const list = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true })
    .flatMap((f) => (f.isDirectory() ? list(`${dir}${f.name}/`) : [`${dir}${f.name}`]));
  const expected = ['./', 'teste.html', 'manifest.webmanifest', 'icon.svg', ...list('src/').filter((f) => !f.endsWith('.txt'))];
  assert.deepEqual([...cached].sort(), expected.sort());
});
