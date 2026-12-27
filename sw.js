// Guarda o app para abrir sem internet e sem o servidor local.
// Com rede usa sempre a versão nova; sem rede usa a cópia.
const CACHE = 'etiquetas-l12-v1';
const FILES = [
  './', 'teste.html', 'manifest.webmanifest', 'icon.svg',
  'src/theme.css', 'src/theme.js', 'src/editor.css', 'src/calibration-page.css',
  'src/main.js', 'src/calibration-page.js', 'src/bitmap.js', 'src/bluetooth.js', 'src/calibration.js', 'src/codes.js',
  'src/csv.js', 'src/diagnostics.js', 'src/document.js', 'src/geometry.js', 'src/inspector.js', 'src/patterns.js',
  'src/printing.js', 'src/protocol.js', 'src/render.js', 'src/stage.js', 'src/storage.js', 'src/store.js', 'src/text-layout.js',
  'src/templates.js',
  'src/vendor/lucide.js', 'src/vendor/qrcode.js', 'src/vendor/fonts.css',
  'src/vendor/fonts/bebas-neue-400.woff2',
  'src/vendor/fonts/montserrat-400.woff2',
  'src/vendor/fonts/montserrat-700.woff2',
  'src/vendor/fonts/oswald-400.woff2',
  'src/vendor/fonts/oswald-700.woff2',
  'src/vendor/fonts/poppins-400.woff2',
  'src/vendor/fonts/poppins-700.woff2',
  'src/vendor/fonts/roboto-400.woff2',
  'src/vendor/fonts/roboto-700.woff2',
  'src/vendor/fonts/roboto-condensed-400.woff2',
  'src/vendor/fonts/roboto-condensed-700.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('etiquetas-l12-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request, { cache: 'no-cache' }); // confere com o servidor, para não atrasar atualizações
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch {
      return (await cache.match(request, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
