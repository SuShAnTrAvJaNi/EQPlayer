/* Module worker: loads ONNX Runtime Web and the cached HTDemucs model, separates one song, returns the stems.
 * The page terminates it afterwards, which frees the model's memory and GPU buffers. */
import './core.js';
import { separate } from './demucs.mjs';

self.onmessage = async (e) => {
  const m = e.data;
  try {
    self.postMessage({ type: 'status', text: 'Loading the model…' });
    const ort = await import(m.ortBase + 'ort.webgpu.bundle.min.mjs');
    ort.env.wasm.wasmPaths = m.ortBase;
    // GitHub Pages sends no COOP/COEP headers, so there is no SharedArrayBuffer and WASM runs on one thread
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    const hit = await (await caches.open(m.cacheName)).match(m.modelUrl);
    if (!hit) throw new Error('The model is no longer cached. Download it again.');
    const session = await ort.InferenceSession.create(await hit.arrayBuffer(), { executionProviders: [m.ep], graphOptimizationLevel: 'basic' });
    self.postMessage({ type: 'status', text: 'Separating instruments…' });
    const stems = await separate(ort, session, m.left, m.right, self.EQSpatialCore.PCM_SCALE,
      (done, total) => self.postMessage({ type: 'progress', done, total }));
    await session.release();
    self.postMessage({ type: 'done', stems }, stems.flatMap((s) => [s.l.buffer, s.r.buffer]));
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
