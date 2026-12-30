/* Spatial Audio: model cache, stem separation, HRTF soundstage and the Spatial tab.
 *
 *   deck gains -> srcBus -+-> directGain ------------------------------+-> preNode -> EQ -> reverb -> limiter
 *                         +-> (no model) Mid / Side -> HRTF panners --+ |
 *   stem worklet -> stem gain -> HRTF panners -----------------------> spatial mix
 */
(function () {
  'use strict';
  const C = window.EQSpatialCore;
  const CACHE = 'eqp-spatial-v1';   // not eqp-v<N>, so app updates never delete the model
  const EXT = 'eqp-ext-v1';         // the service worker serves jsdelivr files from here
  const CFG = window.EQP_CONFIG || {};
  const ORT_BASE = CFG.VITE_ORT_BASE || 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
  const MODELS = {
    fp16: { url: CFG.VITE_STEM_MODEL_FP16 || 'https://huggingface.co/kreiners/htdemucs-fp16-web-onnx/resolve/main/htdemucs_fp16.onnx', mb: 92 },
    fp32: { url: CFG.VITE_STEM_MODEL_FP32 || 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx', mb: 180 }
  };
  const MIN_MODEL_BYTES = CFG.VITE_STEM_MODEL_MIN_BYTES != null ? CFG.VITE_STEM_MODEL_MIN_BYTES : 30e6;
  const MAX_SECONDS = 12 * 60;
  const STEM_ORDER = ['drums', 'bass', 'other', 'vocals'];   // the model's output order
  const META = {
    vocals: { label: 'Vocals', color: '#ff5c8a' }, drums: { label: 'Drums', color: '#ffb340' },
    bass: { label: 'Bass', color: '#5ac8fa' }, other: { label: 'Other', color: '#7ee787' },
    mid: { label: 'Center', color: '#ff5c8a' }, left: { label: 'Left side', color: '#5ac8fa' }, right: { label: 'Right side', color: '#7ee787' }
  };
  const $ = (s) => document.querySelector(s);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function create(host) {
    const ac = host.ac;
    const ui = {
      root: $('#sSpatial'), on: $('#spOn'), status: $('#spStatus'), title: $('#spModelTitle'), info: $('#spModelInfo'),
      bar: $('#spBar'), fill: $('#spFill'), dl: $('#spDownload'), sep: $('#spSeparate'), ai: $('#spAi'), cancel: $('#spCancel'), clear: $('#spClear'),
      presets: $('#spPresets'), canvas: $('#spCanvas'), reset: $('#spReset'), stems: $('#spStems')
    };
    const saved = (() => { try { return JSON.parse(localStorage.getItem('eqp-spatial')) || {}; } catch (e) { return {}; } })();
    let on = false;   // always starts off: a reload must not change how music sounds without a tap
    let preset = C.PRESETS[saved.preset] ? saved.preset : 'original';
    let gpu = null, variant = 'fp32', cached = false, job = null, busy = '', progress = 0;
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const iphone = /iPhone|iPod/.test(navigator.userAgent);

    /* ---------- audio graph ---------- */
    const mix = ac.createGain(); mix.connect(host.preNode);
    const gainNode = (v, channels) => {
      const n = ac.createGain(); n.gain.value = v;
      if (channels) { n.channelCount = channels; n.channelCountMode = 'explicit'; }
      return n;
    };
    const set = (param, v, tc) => param.setTargetAtTime(v, ac.currentTime, tc || 0.02);
    function panner() {
      const p = ac.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1.6; p.rolloffFactor = 0.7;
      return p;
    }
    // A source has one fader, one or two HRTF points (mono), and a plain stereo path for "Center" mode.
    function makeSource(id, pointLevel) {
      const fader = gainNode(1), spatial = gainNode(1), head = gainNode(0);
      spatial.connect(mix); fader.connect(head); head.connect(mix);
      const point = (offsetSign) => {
        const input = gainNode(pointLevel, 1), pan = panner();
        input.connect(pan); pan.connect(spatial);
        return { input, pan, sign: offsetSign };
      };
      return { id, fader, spatial, head, point, points: [], analyzed: null, az: 0, dist: 1.2, el: 0, gain: 0, mute: false, solo: false, mode: '3d' };
    }
    // Master (no model): Mid in front, the Side signal as a virtual speaker pair. L = M + S, R = M - S.
    const master = [];
    let masterIn = null;
    function buildMaster() {
      if (masterIn) return;
      masterIn = gainNode(1, 2);
      const split = ac.createChannelSplitter(2); masterIn.connect(split);
      const matrix = (l, r) => {
        const sum = gainNode(1, 1), a = gainNode(l, 1), b = gainNode(r, 1), merge = ac.createChannelMerger(2);
        split.connect(a, 0); split.connect(b, 1); a.connect(sum); b.connect(sum);
        sum.connect(merge, 0, 0); sum.connect(merge, 0, 1);   // dual mono, so "Center" mode plays in both ears
        return { sum, merge };
      };
      [['mid', 0.5, 0.5, 1], ['left', 0.5, -0.5, 0.9], ['right', -0.5, 0.5, 0.9]].forEach(([id, l, r, level]) => {
        const s = makeSource(id, level), m = matrix(l, r), pt = s.point(0);
        m.sum.connect(s.fader); s.fader.disconnect(); s.fader.connect(pt.input);
        // "Center" mode: the same signal in both ears, through its own copy of the fader
        s.headIn = gainNode(1); m.merge.connect(s.headIn); s.headIn.connect(s.head);
        s.points = [pt]; master.push(s);
      });
      master.forEach(applyPreset1);
    }
    // Stems: the two channels of each stem become two points around its position, which keeps its stereo width.
    const stems = STEM_ORDER.map((id) => {
      const s = makeSource(id, 0.62);
      const split = ac.createChannelSplitter(2); s.fader.connect(split);
      s.points = [s.point(-1), s.point(1)];
      split.connect(s.points[0].input, 0); split.connect(s.points[1].input, 1);
      return s;
    });

    /* ---------- stem player (AudioWorklet) ---------- */
    let player = null, loadedId = null, loadedMethod = '', workletReady = null;
    async function loadStems(result, trackId) {
      if (!ac.audioWorklet) throw new Error('This browser has no AudioWorklet.');
      if (!workletReady) workletReady = ac.audioWorklet.addModule('spatial/stem-worklet.js').catch((e) => { workletReady = null; throw e; });
      await workletReady;
      unloadStems();
      player = new AudioWorkletNode(ac, 'eqp-stems', { numberOfInputs: 0, numberOfOutputs: 4, outputChannelCount: [2, 2, 2, 2] });
      stems.forEach((s, i) => {
        player.connect(s.fader, i);
        s.analyzed = C.analyze(result[i].sums);
      });
      player.port.postMessage({ type: 'load', sampleRate: 44100, scale: C.PCM_SCALE, stems: result.map((r) => ({ l: r.l, r: r.r })) },
        result.flatMap((r) => [r.l.buffer, r.r.buffer]));
      loadedId = trackId;
      if (preset === '') preset = 'original';
      stems.forEach(applyPreset1);
    }
    function unloadStems() {
      if (!player) return;
      player.port.postMessage({ type: 'unload' }); player.disconnect(); player = null; loadedId = null;
    }

    /* ---------- routing and transport ---------- */
    const stemsLive = () => !!player && loadedId === host.curId() && host.srcId() === host.curId();
    const mode = () => (!on || host.isStream() ? 'off' : stemsLive() ? 'stems' : 'master');
    const sources = () => (player && loadedId === host.curId() ? stems : master);
    let routed = 'off';
    function route() {
      const m = mode();
      if (m !== 'off') buildMaster();
      set(host.directGain.gain, m === 'off' ? 1 : 0, 0.012);
      if (m !== routed) {
        if (masterIn) { if (m === 'master') host.srcBus.connect(masterIn); else if (routed === 'master') host.srcBus.disconnect(masterIn); }
        routed = m;
        host.recompute();
      }
      applyAll();
      sync();
    }
    function sync(jump) {
      if (!player) return;
      const a = host.audio();
      player.port.postMessage({ type: 'sync', time: a.currentTime, rate: a.playbackRate, jump: !!jump,
        playing: routed === 'stems' && !a.paused && !a.ended && !a.seeking && a.readyState >= 3 });
    }
    host.decks.forEach((el) => {
      ['play', 'playing', 'pause', 'waiting', 'seeking', 'ratechange', 'ended'].forEach((ev) => el.addEventListener(ev, () => { if (el === host.audio()) sync(); }));
      el.addEventListener('seeked', () => { if (el === host.audio()) sync(true); });
      ['loadedmetadata', 'emptied'].forEach((ev) => el.addEventListener(ev, () => { if (el === host.audio()) { route(); render(); } }));
    });
    setInterval(sync, 200);

    /* ---------- applying positions ---------- */
    function applyPosition(s) {
      const width = s.analyzed ? s.analyzed.width * (preset === 'hall' ? 1.5 : 1) : 0;
      s.points.forEach((pt) => {
        const v = C.toXYZ(s.az + pt.sign * width, s.dist, s.el), p = pt.pan;
        if (p.positionX) { set(p.positionX, v.x, 0.03); set(p.positionY, v.y, 0.03); set(p.positionZ, v.z, 0.03); }
        else p.setPosition(v.x, v.y, v.z);
      });
    }
    function applyAll() {
      const list = sources(), anySolo = list.some((s) => s.solo);
      list.forEach((s) => {
        const g = C.effectiveGain(s, anySolo), centred = s.mode === 'center';
        set(s.fader.gain, g);
        if (s.headIn) set(s.headIn.gain, g);
        set(s.head.gain, centred ? 1 : 0);
        set(s.spatial.gain, centred ? 0 : 1);
        applyPosition(s);
      });
      dirty = true;
    }
    function applyPreset1(s) {
      const p = C.placement(preset || 'original', s.id, s.analyzed);
      s.az = p.az; s.dist = p.dist; s.el = p.el;
    }
    function choosePreset(name) {
      preset = name;
      stems.concat(master).forEach((s) => { applyPreset1(s); if (s.mode === 'orbit') s.mode = '3d'; });
      save(); applyAll(); render();
    }
    function save() {
      try { localStorage.setItem('eqp-spatial', JSON.stringify({ preset })); } catch (e) {}
    }
    function setOn(v) {
      if (v && host.isStream()) { host.toast('Spatial Audio cannot process streamed tracks'); return; }
      on = v;
      if (on) host.resume();
      buildMaster(); route(); render();
    }

    // Auto-orbit: one turn every 20 s. A timer rather than animation frames, so it keeps moving on the lock screen.
    let orbitT = 0;
    function syncOrbit() {
      const need = on && sources().some((s) => s.mode === 'orbit');
      if (need && !orbitT) {
        orbitT = setInterval(() => {
          if (host.audio().paused) return;
          sources().forEach((s) => { if (s.mode === 'orbit') { s.az = C.wrapAz(s.az + 0.9); applyPosition(s); } });
          dirty = true; draw();
        }, 50);
      } else if (!need && orbitT) { clearInterval(orbitT); orbitT = 0; }
    }

    /* ---------- model download and cache ---------- */
    async function probe() {
      try {
        const a = navigator.gpu && await navigator.gpu.requestAdapter();
        gpu = a ? { f16: a.features.has('shader-f16') } : false;
      } catch (e) { gpu = false; }
      variant = gpu && gpu.f16 ? 'fp16' : 'fp32';
      try {
        const c = await caches.open(CACHE);
        cached = !!(await c.match(MODELS[variant].url));
      } catch (e) { cached = false; }
      render();
    }
    // Why AI separation is not offered here ('' = it is).
    function blocked() {
      if (!window.caches) return 'AI separation needs an https page.';
      if (iphone) return 'AI separation is turned off on iPhone: the model needs more memory than Safari allows.';
      if (ios && !gpu) return 'AI separation needs WebGPU, which this iPad does not offer.';
      return '';
    }
    async function fetchInto(cache, url, signal, onBytes) {
      const r = await fetch(url, { signal, mode: 'cors' });
      if (!r.ok || !r.body) throw new Error('Download failed (HTTP ' + r.status + ')');
      const total = +r.headers.get('Content-Length') || 0, reader = r.body.getReader(), chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        if (onBytes) onBytes(got, total);
      }
      return { blob: new Blob(chunks), got, total, type: r.headers.get('Content-Type') || 'application/octet-stream' };
    }
    async function download() {
      if (job || blocked()) return;
      const m = MODELS[variant], abort = new AbortController();
      job = { cancel: () => abort.abort() };
      busy = 'Downloading the runtime…'; progress = 0; render();
      try {
        const ext = await caches.open(EXT);
        for (const f of ['ort.webgpu.bundle.min.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) {
          const url = ORT_BASE + f;
          if (await ext.match(url)) continue;
          const d = await fetchInto(ext, url, abort.signal);
          const type = f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
          await ext.put(url, new Response(d.blob, { headers: { 'Content-Type': type } }));
        }
        const d = await fetchInto(null, m.url, abort.signal, (got, total) => {
          progress = total ? got / total : Math.min(0.99, got / (m.mb * 1e6));
          busy = 'Downloading ' + (got / 1e6).toFixed(0) + ' of ' + (total ? (total / 1e6).toFixed(0) : '≈' + m.mb) + ' MB'; renderProgress();
        });
        // Content-Length is the size on the wire; only a short body is a truncated download.
        if ((d.total && d.got < d.total) || d.got < MIN_MODEL_BYTES) throw new Error('The download was incomplete. Try again.');
        busy = 'Saving…'; render();
        await (await caches.open(CACHE)).put(m.url, new Response(d.blob, { headers: { 'Content-Length': String(d.got) } }));
        cached = true;
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
        host.toast('Spatial AI model saved for offline use');
      } catch (e) {
        if (e.name !== 'AbortError') host.toast(e.name === 'QuotaExceededError' ? 'Not enough browser storage for the model' : (e.message || 'Download failed'), 4200);
      }
      job = null; busy = ''; render();
    }
    async function clearModel() {
      if (job) job.cancel();
      unloadStems();
      try { await caches.delete(CACHE); } catch (e) {}
      cached = false; route(); render();
      host.toast('Spatial AI model removed');
    }

    /* ---------- separation ---------- */
    async function decode44k(track) {
      const src = await host.readTrack(track);
      if (!src) throw new Error('Could not read this song.');
      const buf = src.buf ? src.buf.slice(0) : await src.file.arrayBuffer();
      const off = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 1, 44100);   // decodes and resamples to 44.1 kHz
      return off.decodeAudioData(buf);
    }
    async function separate(method) {
      const track = host.track();
      method = method === 'ai' ? 'ai' : 'light';
      if (job || (method === 'ai' && !cached) || !track || host.isStream()) return;
      let cancelled = false, worker = null, fail = null;
      job = { cancel: () => { cancelled = true; if (worker) worker.terminate(); if (fail) fail(null); } };
      busy = 'Reading the song…'; progress = 0; render();
      try {
        const audio = await decode44k(track);
        if (cancelled) throw null;
        if (audio.duration > MAX_SECONDS) throw new Error('Songs over 12 minutes are too large to separate in a browser.');
        const left = audio.getChannelData(0).slice(), right = audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0).slice();
        unloadStems(); route();   // free the previous song's stems first
        const result = await new Promise((ok, no) => {
          fail = no;
          worker = new Worker('spatial/separator-worker.mjs', { type: 'module' });
          worker.onerror = (e) => no(new Error(e.message || 'The separation worker stopped. The device may be out of memory.'));
          worker.onmessage = (e) => {
            const m = e.data;
            if (m.type === 'status') { busy = m.text; renderProgress(); }
            else if (m.type === 'progress') { progress = m.done / m.total; busy = 'Separating: part ' + m.done + ' of ' + m.total; renderProgress(); }
            else if (m.type === 'done') ok(m.stems);
            else no(new Error(m.message));
          };
          worker.postMessage({ method, modelUrl: MODELS[variant].url, cacheName: CACHE, ortBase: ORT_BASE, ep: gpu ? 'webgpu' : 'wasm', left, right }, [left.buffer, right.buffer]);
        });
        await loadStems(result, track.id);
        loadedMethod = method;
        if (host.curId() === track.id) { on = true; host.resume(); }
        route();
        host.toast('Instruments separated');
      } catch (e) {
        if (e && !cancelled) host.toast('Separation failed: ' + e.message, 5200);
      }
      if (worker) worker.terminate();
      job = null; busy = ''; route(); render();
    }

    /* ---------- soundstage canvas ---------- */
    const cv = ui.canvas, g2 = cv.getContext('2d');
    let dirty = true, selected = null, dragging = null, geo = { w: 0, cx: 0, cy: 0, r: 0 };
    const visible = () => ui.root.offsetParent !== null;
    function draw() {
      if (!visible()) return;
      const w = cv.clientWidth, dpr = window.devicePixelRatio || 1;
      if (!w) return;
      if (cv.width !== Math.round(w * dpr)) { cv.width = cv.height = Math.round(w * dpr); }
      geo = { w, cx: w / 2, cy: w / 2, r: w / 2 - 22 };
      g2.setTransform(dpr, 0, 0, dpr, 0, 0); g2.clearRect(0, 0, w, w);
      const { cx, cy, r } = geo;
      g2.strokeStyle = 'rgba(255,255,255,.14)'; g2.lineWidth = 1;
      [1, 2, 3].forEach((d) => { g2.beginPath(); g2.arc(cx, cy, r * d / C.MAX_DIST, 0, Math.PI * 2); g2.stroke(); });
      g2.beginPath(); g2.moveTo(cx - r, cy); g2.lineTo(cx + r, cy); g2.moveTo(cx, cy - r); g2.lineTo(cx, cy + r); g2.stroke();
      g2.fillStyle = 'rgba(255,255,255,.55)'; g2.font = '600 11px system-ui'; g2.textAlign = 'center'; g2.textBaseline = 'middle';
      g2.fillText('FRONT', cx, cy - r - 11); g2.fillText('BACK', cx, cy + r + 11); g2.fillText('L', cx - r - 11, cy); g2.fillText('R', cx + r + 11, cy);
      // listener: head, nose (front) and ears
      g2.fillStyle = 'rgba(255,255,255,.85)';
      g2.beginPath(); g2.arc(cx, cy, 13, 0, Math.PI * 2); g2.fill();
      g2.beginPath(); g2.moveTo(cx - 5, cy - 11); g2.lineTo(cx, cy - 19); g2.lineTo(cx + 5, cy - 11); g2.fill();
      g2.beginPath(); g2.ellipse(cx - 14, cy, 3, 6, 0, 0, Math.PI * 2); g2.ellipse(cx + 14, cy, 3, 6, 0, 0, Math.PI * 2); g2.fill();
      const list = sources(), anySolo = list.some((s) => s.solo);
      list.forEach((s) => {
        const m = META[s.id], p = nodeAt(s), quiet = !C.effectiveGain(s, anySolo) || (s.analyzed && s.analyzed.silent);
        const rad = 16 + s.el / 20;
        g2.globalAlpha = quiet ? 0.35 : 1;
        g2.fillStyle = m.color; g2.beginPath(); g2.arc(p.x, p.y, rad, 0, Math.PI * 2); g2.fill();
        if (s === selected) { g2.strokeStyle = '#fff'; g2.lineWidth = 2; g2.beginPath(); g2.arc(p.x, p.y, rad + 4, 0, Math.PI * 2); g2.stroke(); }
        g2.fillStyle = '#111'; g2.font = '800 13px system-ui'; g2.fillText(m.label[0], p.x, p.y);
        g2.fillStyle = '#fff'; g2.font = '600 11px system-ui';
        g2.fillText(m.label + (s.el > 4 ? ' ↑' : s.el < -4 ? ' ↓' : ''), clamp(p.x, 34, w - 34), p.y + rad + 9);
        g2.globalAlpha = 1;
      });
      dirty = false;
    }
    // "Center" sources sit on the head.
    const nodeAt = (s) => (s.mode === 'center' ? { x: geo.cx, y: geo.cy - 30 } : C.toCanvas(s.az, s.dist, geo.cx, geo.cy, geo.r));
    function moveTo(s, x, y) {
      const p = C.fromCanvas(x, y, geo.cx, geo.cy, geo.r);
      s.az = p.az; s.dist = p.dist; if (s.mode !== '3d') { s.mode = '3d'; syncRows(); syncOrbit(); }
      preset = ''; save(); applyPosition(s); syncPresets(); draw();
    }
    const at = (e) => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    cv.addEventListener('pointerdown', (e) => {
      const p = at(e);
      let best = null, bd = 34;
      sources().forEach((s) => { const n = nodeAt(s), d = Math.hypot(n.x - p.x, n.y - p.y); if (d < bd) { bd = d; best = s; } });
      if (!best) return;
      e.preventDefault(); e.stopPropagation();
      dragging = best; selected = best; if (!on) setOn(true);
      try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      draw();
    });
    cv.addEventListener('pointermove', (e) => { if (dragging) { const p = at(e); moveTo(dragging, p.x, p.y); } });
    ['pointerup', 'pointercancel'].forEach((ev) => cv.addEventListener(ev, () => { dragging = null; }));
    cv.addEventListener('keydown', (e) => {
      const list = sources();
      if (!list.length) return;
      if (!list.includes(selected)) selected = list[0];
      const s = selected;
      if (e.key === 'Enter' || e.key === ' ') selected = list[(list.indexOf(s) + 1) % list.length];
      else if (e.key === 'ArrowLeft') s.az = C.wrapAz(s.az - 5);
      else if (e.key === 'ArrowRight') s.az = C.wrapAz(s.az + 5);
      else if (e.key === 'ArrowUp') s.dist = Math.max(C.MIN_DIST, s.dist - 0.1);
      else if (e.key === 'ArrowDown') s.dist = Math.min(C.MAX_DIST, s.dist + 0.1);
      else return;
      e.preventDefault(); e.stopPropagation();
      if (e.key.startsWith('Arrow')) { preset = ''; save(); applyPosition(s); syncPresets(); }
      cv.setAttribute('aria-label', 'Soundstage. ' + META[selected.id].label + ' at ' + Math.round(selected.az) + ' degrees. Arrows move it, Enter picks the next.');
      draw();
    });

    /* ---------- controls ---------- */
    Object.keys(C.PRESETS).forEach((k) => {
      const b = document.createElement('button');
      b.textContent = C.PRESETS[k].label; b.dataset.p = k; b.onclick = () => choosePreset(k);
      ui.presets.appendChild(b);
    });
    let rowsFor = null;
    function buildRows() {
      const list = sources();
      if (rowsFor === list) return;
      rowsFor = list; ui.stems.textContent = ''; selected = null;
      list.forEach((s) => {
        const m = META[s.id], row = document.createElement('div');
        row.className = 'sp-row glass'; row.dataset.id = s.id;
        row.innerHTML = '<div class="sp-head"><i style="background:' + m.color + '"></i><b>' + m.label + '</b><small></small>' +
          '<button class="sp-mute tog" aria-label="Mute ' + m.label + '">M</button><button class="sp-solo tog" aria-label="Solo ' + m.label + '">S</button></div>' +
          '<label><span>Gain</span><input type="range" class="sp-gain" min="-30" max="6" step="0.5" aria-label="' + m.label + ' gain"><output></output></label>' +
          '<label><span>Height</span><input type="range" class="sp-el" min="-60" max="60" step="5" aria-label="' + m.label + ' elevation"><output></output></label>' +
          '<div class="pills sp-mode" role="group" aria-label="' + m.label + ' movement"><button data-m="3d">Fixed</button><button data-m="orbit">Auto-Orbit</button><button data-m="center">Head-Centered</button></div>';
        const q = (c) => row.querySelector(c);
        q('.sp-mute').onclick = () => { s.mute = !s.mute; changed(); };
        q('.sp-solo').onclick = () => { s.solo = !s.solo; changed(); };
        q('.sp-gain').oninput = (e) => { s.gain = +e.target.value; changed(); };
        q('.sp-el').oninput = (e) => { s.el = +e.target.value; preset = ''; save(); changed(); };
        row.querySelectorAll('.sp-mode button').forEach((b) => { b.onclick = () => { s.mode = b.dataset.m; if (!on) setOn(true); changed(); }; });
        ui.stems.appendChild(row);
      });
    }
    function changed() { applyAll(); host.recompute(); syncRows(); syncPresets(); syncOrbit(); draw(); }
    function syncRows() {
      sources().forEach((s) => {
        const row = ui.stems.querySelector('[data-id="' + s.id + '"]');
        if (!row) return;
        const q = (c) => row.querySelector(c), g = q('.sp-gain'), e = q('.sp-el');
        const flag = (c, v) => { q(c).classList.toggle('on', v); q(c).setAttribute('aria-pressed', v ? 'true' : 'false'); };
        flag('.sp-mute', s.mute); flag('.sp-solo', s.solo);
        g.value = s.gain; host.fill(g); g.nextElementSibling.textContent = (s.gain > 0 ? '+' : '') + s.gain + ' dB';
        e.value = s.el; host.fill(e); e.nextElementSibling.textContent = s.el + '°';
        q('small').textContent = s.analyzed ? (s.analyzed.silent ? 'silent in this song' : 'mixed ' + (Math.abs(s.analyzed.azimuth) < 3 ? 'center' : Math.abs(s.analyzed.azimuth) + '° ' + (s.analyzed.azimuth < 0 ? 'left' : 'right'))) : '';
        row.querySelectorAll('.sp-mode button').forEach((b) => { b.classList.toggle('on', b.dataset.m === s.mode); b.setAttribute('aria-pressed', b.dataset.m === s.mode ? 'true' : 'false'); });
      });
    }
    function syncPresets() {
      ui.presets.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.p === preset); b.setAttribute('aria-pressed', b.dataset.p === preset ? 'true' : 'false'); });
    }
    function renderProgress() {
      ui.bar.hidden = !busy;
      ui.fill.style.width = (progress * 100).toFixed(1) + '%';
      ui.bar.setAttribute('aria-valuenow', Math.round(progress * 100));
      if (busy) ui.info.textContent = busy;
    }
    function render() {
      const why = blocked(), stream = host.isStream(), mine = !!player && loadedId === host.curId(), m = MODELS[variant];
      ui.on.setAttribute('aria-checked', on ? 'true' : 'false');
      ui.on.querySelector('.switch').classList.toggle('on', on);
      ui.status.textContent = stream ? 'Streamed tracks play through Spotify or Apple, so they cannot be processed.'
        : !on ? 'Off. You hear the normal stereo mix.'
          : mine ? 'On: separated instruments, in binaural 3D. Use headphones.' : 'On: virtual soundstage from the stereo mix. Use headphones.';
      const noLight = !window.Worker || !ac.audioWorklet;
      ui.title.textContent = mine ? (loadedMethod === 'ai' ? 'Separated with AI' : 'Separated (Light)') : 'Separate the instruments';
      ui.info.textContent = noLight ? 'Separation needs a newer browser and an https page.'
        : (mine ? 'Vocals, Drums, Bass and Other are on the stage.' + (loadedMethod === 'ai' ? '' : ' Light mode is approximate, so expect some bleed between them.')
          : 'Light needs no download. ') +
          (why ? ' ' + why : ' AI (' + m.mb + ' MB) is cleaner but heavy and can crash the page.' + (gpu === false ? ' Without WebGPU it is very slow.' : ''));
      ui.sep.hidden = noLight || !!job || mine;
      ui.sep.disabled = ui.ai.disabled = !host.track() || stream;
      ui.ai.hidden = !!why || !cached || !!job || (mine && loadedMethod === 'ai');
      ui.dl.hidden = !!why || cached || !!job;
      ui.dl.textContent = 'Download AI model (' + m.mb + ' MB)';
      ui.cancel.hidden = !job;
      ui.clear.hidden = !cached || !!job;
      renderProgress();
      buildRows(); syncRows(); syncPresets(); syncOrbit();
      dirty = true; draw();
    }

    ui.on.onclick = () => setOn(!on);
    ui.dl.onclick = download;
    ui.sep.onclick = () => separate('light');
    ui.ai.onclick = () => separate('ai');
    ui.cancel.onclick = () => { if (job) job.cancel(); };
    ui.clear.onclick = clearModel;
    ui.reset.onclick = () => {
      stems.concat(master).forEach((s) => { s.mode = '3d'; });
      choosePreset('original'); host.recompute();
    };
    if (window.ResizeObserver) new ResizeObserver(() => draw()).observe(cv);

    if (preset !== 'original') stems.forEach(applyPreset1);
    render(); probe();
    return {
      show() { render(); requestAnimationFrame(draw); },
      trackChanged() { route(); render(); },
      headroomDb() { return routed === 'off' ? 0 : C.headroomDb(sources()); },
      // for tests
      state() { return { on, preset, mode: routed, cached, busy, loadedId, sources: sources().map((s) => ({ id: s.id, az: s.az, dist: s.dist, el: s.el, gain: s.gain, mute: s.mute, mode: s.mode })) }; },
      separate, download, clearModel,
      playerTime() { return new Promise((ok) => { if (!player) return ok(null); player.port.onmessage = (e) => ok(e.data); player.port.postMessage({ type: 'query' }); }); }
    };
  }
  window.EQSpatial = { create };
})();
