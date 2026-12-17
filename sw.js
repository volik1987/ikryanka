// Офлайн-кэш. При изменении файлов поднять версию V.
const V='ikryanka-v1';
const FILES=['./','index.html','style.css','app.js','manifest.webmanifest','icon-192.png','icon-512.png','icon-maskable.png','apple-touch-icon.png','img/sample.jpg'];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
// Код страницы — сначала из сети (чтобы обновления приходили сами), при обрыве — из кэша. Картинки и иконки — из кэша.
self.addEventListener('fetch',e=>{const q=e.request;if(q.method!=='GET')return;
  const u=new URL(q.url);if(u.origin!==location.origin)return;
  if(q.mode==='navigate'||/\.(html|css|js|webmanifest)$/.test(u.pathname)){
    e.respondWith(fetch(q).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(k=>k.put(q,c))}return r}).catch(()=>caches.match(q,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));return}
  e.respondWith(caches.match(q,{ignoreSearch:true}).then(r=>r||fetch(q).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(k=>k.put(q,c))}return res})))});
