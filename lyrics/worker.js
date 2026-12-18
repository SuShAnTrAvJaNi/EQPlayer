/* EQ Player - Tier 3 lyrics worker (module worker).
 * Runs Whisper through Transformers.js entirely off the main thread.
 * Messages in:   { type:'init', id, model, device, transformersUrl }
 *                { type:'chunk', id, pcm: Float32Array (16 kHz mono, <= 30 s), offset (s), multilingual, language }
 * Messages out:  { type:'progress', id, p (0..1) } | { type:'ready', id } |
 *                { type:'segments', id, segs:[{t, text}] } | { type:'error', id, message }
 */
let pipe = null;

// Whisper can return a chunk without a start time (null). Mapping that to 0 would pin the line to the start of the
// 30 s window, so use the previous chunk's end instead, and skip the chunk if there is nothing to go on.
function mapChunks(chunks, offset) {
  const segs = [];
  let prevEnd = null;
  for (const c of chunks || []) {
    const ts = c.timestamp || [];
    const start = Number.isFinite(ts[0]) ? ts[0] : prevEnd;
    if (start == null) continue;
    prevEnd = Number.isFinite(ts[1]) ? ts[1] : start;
    segs.push({ t: offset + start, text: c.text || '' });
  }
  return segs;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const { pipeline, env } = await import(m.transformersUrl);
      env.allowLocalModels = false;
      env.useBrowserCache = true;   // model files are kept in Cache Storage after the first download, so Whisper runs offline
      pipe = await pipeline('automatic-speech-recognition', m.model, {
        device: m.device,
        dtype: 'q8',
        progress_callback: (info) => {
          if (info && typeof info.progress === 'number') {
            self.postMessage({ type: 'progress', id: m.id, p: info.progress / 100 });
          }
        }
      });
      self.postMessage({ type: 'ready', id: m.id });
      return;
    }
    if (m.type === 'chunk') {
      if (!pipe) throw new Error('The speech model is not loaded.');
      const opts = { return_timestamps: true };
      if (m.multilingual) { if (m.language) opts.language = m.language; opts.task = 'transcribe'; }   // no language: Whisper auto-detects
      const out = await pipe(m.pcm, opts);
      const segs = mapChunks(out.chunks, m.offset);
      self.postMessage({ type: 'segments', id: m.id, segs });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) });
  }
};
