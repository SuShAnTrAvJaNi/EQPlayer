const C='eqp-v50';
const X='eqp-ext-v1';   // third-party libraries (Whisper runtime, WASM): cache-first, kept across app versions
const FILES=['./','./index.html','./styles.css','./app.js','./config.js','./dsp/helpers.js','./library/meta.js','./manifest.json','./icon-180.png','./icon-192.png','./icon-512.png','./lyrics/engine.js','./lyrics/worker.js','./lyrics/translit.js','./lyrics/translator.js','./lyrics/translator-worker.js','./streaming/providers.js'];
// No skipWaiting on install: a new version waits until the page asks for it (the Update prompt).
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:'reload'})))));});
self.addEventListener('message',e=>{if(e.data==='skip')self.skipWaiting();});
// Spatial Audio was removed: free the model (up to 180 MB) and runtime that browsers may still hold.
const dropSpatial=()=>caches.delete('eqp-spatial-v1').then(()=>caches.open(X)).then(c=>c.keys().then(k=>Promise.all(k.filter(q=>q.url.includes('/onnxruntime-web@1.22.0/')).map(q=>c.delete(q))))).catch(()=>{});
// Only delete this app's own old versions (eqp-v<N>). Never touch the library cache (X), the Whisper model cache, or other apps on this origin.
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>/^eqp-v\d+$/.test(x)&&x!==C).map(x=>caches.delete(x)))).then(dropSpatial).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
  const q=e.request;
  if(q.method!=='GET')return;
  if(new URL(q.url).origin!==self.location.origin){
    // Only the Transformers.js library and its WASM are cached (jsdelivr, CORS). Auth and API traffic is never cached.
    if(q.url.startsWith('https://cdn.jsdelivr.net/')){
      e.respondWith(caches.open(X).then(c=>c.match(q).then(m=>m||fetch(q).then(r=>{ if(r&&r.ok) c.put(q,r.clone()); return r; }))).catch(()=>Response.error()));
    }
    return;
  }
  // Network-first, but give up after 3 s and serve the cached copy, so a "lie-fi" connection cannot stall the app.
  const fromCache=()=>caches.match(q).then(m=>m||(q.mode==='navigate'?caches.match('./index.html'):Response.error()));
  const net=fetch(q).then(r=>{
    if(r&&r.ok){const cp=r.clone();caches.open(C).then(c=>c.put(q,cp));} // only cache good responses (also refreshes the cache after a timeout)
    return r;
  });
  net.catch(()=>{});   // the race below handles failures; this just prevents an unhandled-rejection log
  const timeout=new Promise(res=>setTimeout(()=>res(null),3000));
  e.respondWith(Promise.race([net,timeout.then(()=>caches.match(q).then(m=>m||net))]).catch(fromCache));
});
