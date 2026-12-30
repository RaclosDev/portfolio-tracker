// Service worker: recibe los avisos de precio (Web Push) aunque la web esté cerrada y, al pulsar
// una notificación, abre la app (o la trae al frente si ya está abierta). No guarda ningún dato: los precios tienen
// que ser siempre los del servidor. Solo guarda la propia app (página y ficheros) para abrirla sin conexión.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      // La página se pide a la vez que arranca el service worker: así gestionar la navegación no la retrasa.
      self.registration.navigationPreload?.enable().catch(() => {}),
    ]),
  ),
);

// Sin conexión, abrir la app (o recargarla) daba la página de error del navegador. Ahora, solo si falla la red al
// abrir una página, sale la app guardada, que enseña los últimos datos de esta cuenta (los tiene ella, no esto) y dice
// que no hay conexión. Sin cuenta abierta o sin nada guardado, un aviso mínimo con «Reintentar». Con red, todo va al
// servidor exactamente igual que antes: no se ven versiones viejas.
const OFFLINE_PAGE = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sin conexión · Portfolio Tracker</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
  main { max-width: 22rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
  p { margin: 0 0 1.5rem; opacity: .75; line-height: 1.5; }
  button { font: inherit; padding: .7rem 1.4rem; border-radius: .6rem; border: 0; background: #2563eb; color: #fff; cursor: pointer; }
</style></head>
<body><main>
  <h1>Sin conexión</h1>
  <p>Portfolio Tracker necesita internet para enseñarte los precios al día. Cuando vuelva la conexión, reintenta.</p>
  <button type="button" onclick="location.reload()">Reintentar</button>
</main>
<script>addEventListener('online', () => location.reload());</script>
</body></html>`;

const SHELL = 'app-sin-conexion';
/** Por su ruta: con `Vary: Origin`, el fichero guardado aquí no casaba con el que pide la página. */
const BY_PATH = { ignoreVary: true, ignoreSearch: true };
/** Páginas abiertas con la app guardada: solo ellas buscan aquí los ficheros que la red no da. */
const offlineClients = new Set();
/** Lo que se espera a una red que no contesta antes de abrir con la app guardada. */
const NETWORK_WAIT_MS = 5000;

/** La respuesta es de la app y no, por ejemplo, la página de acceso de una wifi. */
const ours = (res) => res.status === 200 && res.type === 'basic' && !res.redirected;
const isHtml = (res) => (res.headers.get('Content-Type') || '').includes('text/html');

/**
 * Guarda la app que está abierta: `entry` es su fichero principal, que cambia con cada versión, y `urls`, lo que ha
 * cargado. Primero los ficheros, después la página que los nombra y, al final, se borran los de la versión anterior.
 */
async function saveShell({ entry, urls }) {
  if (!Array.isArray(urls) || ![entry, ...urls].every((u) => typeof u === 'string' && u.startsWith('/assets/'))) return;
  const cache = await self.caches.open(SHELL);
  for (const url of urls) {
    if (await cache.match(url, BY_PATH)) continue;
    const res = await fetch(url);
    if (!ours(res) || isHtml(res)) return;
    await cache.put(url, res);
  }
  const page = await cache.match('/', BY_PATH);
  if (page && (await page.text()).includes(entry)) return;
  const fresh = await fetch('/', { cache: 'no-cache' });
  if (!ours(fresh) || !isHtml(fresh) || !(await fresh.clone().text()).includes(entry)) return;
  await cache.put('/', fresh);
  const keep = new Set(urls);
  for (const { url } of await cache.keys()) {
    const path = new URL(url).pathname;
    if (path !== '/' && !keep.has(path)) await cache.delete(path, BY_PATH);
  }
}

/** La app guardada, si hay una cuenta abierta en este navegador. La demo tiene otras cabeceras: no la usa. */
async function savedShell(event) {
  if (!self.caches || new URL(event.request.url).pathname.startsWith('/demo') || !(await readAccount())) return null;
  const page = await (await self.caches.open(SHELL)).match('/', BY_PATH);
  if (page) offlineClients.add(event.resultingClientId);
  return page;
}

/** La app guardada, solo si están todos los ficheros con los que arranca. Las páginas legales no son la app. */
async function completeShell(event) {
  if (!self.caches || /\.html$|^\/api\//.test(new URL(event.request.url).pathname)) return null;
  const cache = await self.caches.open(SHELL);
  const page = await cache.match('/', BY_PATH);
  if (!page) return null;
  const files = [...(await page.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(([, url]) => url);
  const there = await Promise.all(files.map((url) => cache.match(url, BY_PATH)));
  return files.length && there.every(Boolean) ? savedShell(event) : null;
}

let saving = Promise.resolve();
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'save-shell' || !self.caches) return;
  saving = saving.then(() => saveShell(event.data)).catch(() => {});
  event.waitUntil(saving);
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // Sin red también las demás: si el navegador ha parado el service worker, la lista de páginas se ha perdido.
  if ((offlineClients.has(event.clientId) || self.navigator?.onLine === false) && new URL(request.url).pathname.startsWith('/assets/')) {
    // Primero lo guardado (el nombre cambia con cada versión): con una red que no contesta, pedirlo dejaba la app en blanco.
    const kept = async () => (await self.caches.open(SHELL)).match(request, BY_PATH);
    event.respondWith(kept().catch(() => null).then((res) => res || fetch(request)).catch(() => Response.error()));
    return;
  }
  if (request.mode !== 'navigate' || request.method !== 'GET') return; // el resto, como si no hubiera service worker
  event.respondWith(
    (async () => {
      const network = (async () => (await event.preloadResponse) || fetch(request))();
      let timer;
      const slow = new Promise((resolve) => { timer = setTimeout(resolve, NETWORK_WAIT_MS); });
      try {
        // Recargar a mano espera a la red: es como se coge la versión nueva.
        const res = await (request.cache === 'no-cache' ? network : Promise.race([network, slow]));
        clearTimeout(timer);
        return res || (await completeShell(event).catch(() => null)) || (await network);
      } catch {
        clearTimeout(timer);
        const shell = await savedShell(event).catch(() => null);
        if (shell) return shell;
        return new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
    })(),
  );
});

// La página anota en IndexedDB la cuenta con sesión (src/lib/pushAccount.ts); aquí no hay JWT ni cookie
// con la que preguntar a la API. Sin cuenta anotada (sesión cerrada) no se enseña nada.
function readAccount() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('cartera-push', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('account');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const get = db.transaction('account', 'readonly').objectStore('account').get('accountId');
      get.onsuccess = () => {
        db.close();
        resolve(get.result ?? null);
      };
      get.onerror = () => {
        db.close();
        reject(get.error);
      };
    };
  });
}

// Número del icono: los avisos que llegan con la app cerrada, sin repetir los que se sustituyen (mismo `tag`). La página
// lo borra al abrirse (src/lib/pushAccount.ts). No se cuentan las notificaciones: al descartarlas dejan de estar.
async function countUnseen(tag) {
  if (!self.navigator?.setAppBadge) return;
  const visible = async () => (await self.clients.matchAll({ type: 'window' })).some((w) => w.visibilityState === 'visible');
  if (await visible()) return;
  const total = await new Promise((resolve, reject) => {
    const open = indexedDB.open('cartera-push', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('account');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('account', 'readwrite');
      const store = tx.objectStore('account');
      let count = 0;
      const get = store.get('unseen');
      get.onsuccess = () => {
        const unseen = new Set(get.result ?? []).add(tag || `sin-tag-${Date.now()}`);
        count = unseen.size;
        store.put([...unseen], 'unseen');
      };
      tx.oncomplete = () => { db.close(); resolve(count); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
  await self.navigator.setAppBadge(total);
  // Si la app se ha abierto justo mientras se apuntaba, ya lo ha borrado y no volverá a hacerlo hasta la próxima vez.
  if (await visible()) await self.navigator.clearAppBadge();
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Portfolio Tracker';
  event.waitUntil(
    (async () => {
      // Una suscripción puede sobrevivir a un cambio de cuenta en el mismo navegador: solo se enseña si la
      // cuenta con la sesión abierta aquí (la que anotó la página en IndexedDB) es la del aviso.
      const account = await readAccount();
      if (!account || !data.accountId || account !== data.accountId) return;
      await self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/icon-192.png',
        // Android pinta el icono pequeño como silueta: el de la app sería un cuadrado blanco.
        badge: '/notification-badge.png',
        tag: data.tag,
        renotify: !!data.tag,
        data: { url: data.url || '/' },
      });
      await countUnseen(data.tag).catch(() => {});
    })().catch(() => {}),
  );
});

// Con la app ya abierta se trae al frente y se le pide que vaya a la dirección del aviso (`/lista/4`…): antes solo se
// traía al frente y el aviso no llevaba a ningún sitio. Se lo pide por mensaje en vez de con `navigate()`, que
// recarga la página y perdería lo que hubiera a medias (la página cambia de pantalla sin recargar, lib/push.ts).
// La demo y las páginas sueltas (`/privacidad.html`) no saben ir a esa dirección: no cuentan como app abierta.
const isApp = (w) => {
  const { origin, pathname } = new URL(w.url);
  return origin === self.location.origin && !/^\/demo(\/|$)|\.html$/.test(pathname);
};
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  // Solo direcciones de la propia app.
  const url = target.origin === self.location.origin ? target.href : self.location.origin + '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (wins) => {
      const open = wins.find(isApp);
      if (!open) return self.clients.openWindow(url);
      const focused = await open.focus().catch(() => null);
      (focused || open).postMessage({ type: 'notification-open', url });
    }),
  );
});
