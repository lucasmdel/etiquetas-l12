// Tema claro, escuro ou o do sistema, lembrado entre visitas e páginas.
import { prefs } from './storage.js';

const NAMES = { auto: 'Tema do sistema', light: 'Tema claro', dark: 'Tema escuro' };
const apply = (theme) => { document.documentElement.style.colorScheme = theme === 'auto' ? 'light dark' : theme; };

let current = prefs.get('tema', 'auto');
if (!NAMES[current]) current = 'auto';
apply(current);

export const themeName = () => NAMES[current];

export function nextTheme() {
  const order = Object.keys(NAMES);
  current = order[(order.indexOf(current) + 1) % order.length];
  prefs.set('tema', current);
  apply(current);
  return NAMES[current];
}
