/* EQ Player - optional offline Hindi/English translator: download, remove and translate. */
(function(g){
  'use strict';
  const CFG=g.EQP_CONFIG||{};
  const URL_=CFG.VITE_TRANSFORMERS_URL||'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/+esm';
  const MODELS={'hi-en':'Xenova/opus-mt-hi-en','en-hi':'Xenova/opus-mt-en-hi'};
  const CACHE='transformers-cache';   // the Cache Storage name Transformers.js uses
  const SIZE=235e6;                   // approximate download, both directions
  let worker=null, seq=0;
  const pending=new Map();

  function stop(message){
    if(worker) worker.terminate();
    worker=null;
    pending.forEach(p=>p.reject(new Error(message||'cancelled')));
    pending.clear();
  }
  function call(msg,onProgress){
    if(!worker){
      worker=new Worker('lyrics/translator-worker.js',{type:'module'});
      worker.onmessage=e=>{
        const m=e.data, p=pending.get(m.id);
        if(!p) return;
        if(m.type==='progress'){ if(p.onProgress) p.onProgress(m); return; }
        pending.delete(m.id);
        if(m.type==='error') p.reject(new Error(m.message)); else p.resolve(m);
      };
      worker.onerror=()=>stop('The translator stopped unexpectedly.');
    }
    const id=++seq;
    return new Promise((resolve,reject)=>{
      pending.set(id,{resolve,reject,onProgress});
      worker.postMessage(Object.assign({id,transformersUrl:URL_},msg));
    });
  }
  // Installed means both directions have their encoder and decoder in the cache (the browser may have evicted them).
  async function installed(){
    if(!g.caches||!(await caches.has(CACHE))) return false;
    const urls=(await (await caches.open(CACHE)).keys()).map(r=>r.url);
    return Object.values(MODELS).every(m=>urls.filter(u=>u.includes('/'+m+'/')&&u.endsWith('.onnx')).length>=2);
  }
  async function download(onProgress){
    if(!g.caches||typeof Worker==='undefined') throw new Error('This browser cannot store the translator.');
    const got=new Map();
    for(const model of Object.values(MODELS)){
      await call({type:'load',model},m=>{
        got.set(m.file,m.loaded);
        let n=0; got.forEach(v=>n+=v);
        if(onProgress) onProgress(Math.min(0.99,n/SIZE));
      });
    }
    if(!(await installed())) throw new Error('Not enough storage to keep the translator.');
  }
  async function remove(){
    stop();
    if(!g.caches||!(await caches.has(CACHE))) return;
    const c=await caches.open(CACHE);
    for(const r of await c.keys()) if(Object.values(MODELS).some(m=>r.url.includes('/'+m+'/'))) await c.delete(r);
  }
  const translate=async(dir,texts)=>(await call({type:'translate',model:MODELS[dir],texts})).texts;

  // Which way to translate a song, or null when it is neither Hindi nor English.
  function direction(texts){
    if(g.LyricsTranslit.detect(texts)) return 'hi-en';
    const w=texts.join(' ').toLowerCase().match(/[a-z']+/g)||[];
    const n=w.filter(x=>/^(the|you|i|my|your|is|are|and|of|to|in|it|me|we|that|a|on|for|be|love|don't|i'm)$/.test(x)).length;
    return n>=2&&n>=w.length*0.1?'en-hi':null;
  }
  // The Hindi model reads Devanagari only, so romanised Hindi is converted first.
  const prepare=(dir,text)=>dir==='hi-en'?g.LyricsTranslit.convert(text,'hi'):text;

  g.LyricsTranslator={installed,download,cancel:()=>stop(),remove,translate,direction,prepare};
})(typeof window!=='undefined'?window:globalThis);
