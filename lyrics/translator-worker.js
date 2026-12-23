/* EQ Player - offline translator worker (module worker). Runs OPUS-MT through Transformers.js off the main thread.
 * Messages in:   { type:'load', id, model, transformersUrl } | { type:'translate', id, model, transformersUrl, texts }
 * Messages out:  { type:'progress', id, file, loaded } | { type:'done', id, texts? } | { type:'error', id, message }
 */
const pipes = new Map();

function load(m) {
  if (!pipes.has(m.model)) {
    const p = import(m.transformersUrl).then(({ pipeline, env }) => {
      env.allowLocalModels = false;
      env.useBrowserCache = true;   // files stay in Cache Storage, so translation works offline afterwards
      return pipeline('translation', m.model, {
        device: 'wasm', dtype: 'q8',
        progress_callback: (i) => { if (i && i.status === 'progress') self.postMessage({ type: 'progress', id: m.id, file: m.model + '/' + i.file, loaded: i.loaded }); }
      });
    });
    p.catch(() => pipes.delete(m.model));   // a failed load can be retried
    pipes.set(m.model, p);
  }
  return pipes.get(m.model);
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    const pipe = await load(m);
    // The warm-up run on 'load' also fetches the WASM runtime, so nothing is left to download when offline.
    const texts = [];
    for (const t of m.type === 'translate' ? m.texts : ['hello']) texts.push((await pipe(t))[0].translation_text);
    self.postMessage({ type: 'done', id: m.id, texts });
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) });
  }
};
