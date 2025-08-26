// sw.js
const CACHE = 'pkj-cache-v9';
const ASSETS = [
  './','./index.html','./styles.css','./app.js','./manifest.webmanifest',
  './icons/icon-192.png','./icons/icon-512.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];

self.addEventListener('install', e=>{
  e.waitUntil(
    caches.open(CACHE)
      .then(c=>c.addAll(ASSETS))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate', e=>{
  e.waitUntil(
    (async ()=>{
      // zahoď staré cache
      const keys = await caches.keys();
      await Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', e=>{
  e.respondWith(
    caches.match(e.request).then(res=>{
      if (res) return res;
      return fetch(e.request).then(resp=>{
        const copy = resp.clone();
        caches.open(CACHE).then(c=>c.put(e.request, copy)).catch(()=>{});
        return resp;
      }).catch(()=>res);
    })
  );
});

self.addEventListener('message', e=>{
  if(!e.data) return;
  if(e.data.type==='notify'){
    const {title, body} = e.data;
    e.waitUntil(
      self.registration.showNotification(title || 'PíKjú', {
        body: body || '',
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png'
      })
    );
  }
});

self.addEventListener('notificationclick', e=>{
  e.notification.close();
  e.waitUntil(
    clients.matchAll({type:'window', includeUncontrolled:true}).then(ws=>{
      for(const c of ws) if('focus' in c) return c.focus();
      if (clients.openWindow) return clients.openWindow('./index.html');
    })
  );
});
