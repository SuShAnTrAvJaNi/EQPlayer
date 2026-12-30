/* HTDemucs pre/post-processing and chunked inference for ONNX Runtime Web.
 * STFT, padding and tensor layout follow demucs-web (MIT, © timcsy, https://github.com/timcsy/demucs-web),
 * whose htdemucs_embedded.onnx export these models come from. Overlap-add here streams to 16-bit PCM
 * so a whole song does not need four float copies in memory. */
export const SR = 44100, SEG = 343980, STRIDE = Math.floor(SEG * 0.75);
export const STEMS = ['drums', 'bass', 'other', 'vocals'];
export const N = 4096;
const HOP = 1024, BINS = 2048, FRAMES = 336;

export const win = new Float32Array(N), cos = new Float32Array(N / 2), sin = new Float32Array(N / 2), rev = new Uint16Array(N);
for (let i = 0; i < N; i++) {
  win[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / N));
  let r = 0; for (let b = 0, x = i; b < 12; b++, x >>= 1) r = (r << 1) | (x & 1);
  rev[i] = r;
}
for (let k = 0; k < N / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / N); sin[k] = Math.sin(2 * Math.PI * k / N); }
// In-place radix-2 on bit-reversed data. dir = -1 forward, +1 inverse.
export function fft(re, im, dir) {
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0; j < half; j++) {
        const wr = cos[j * step], wi = dir * sin[j * step], a = i + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}
function reflectPad(s, left, right) {
  const n = s.length, o = new Float32Array(left + n + right);
  for (let i = 0; i < left; i++) o[i] = s[Math.min(left - i, n - 1)];
  o.set(s, left);
  for (let i = 0; i < right; i++) o[left + n + i] = s[Math.max(0, n - 2 - i)];
  return o;
}
const PAD = HOP / 2 * 3, PAD_RIGHT = PAD + Math.ceil(SEG / HOP) * HOP - SEG;
// Writes real and imaginary planes (BINS x FRAMES) of one channel into the model's spectrogram input.
function spectrum(channel, out, reAt, imAt) {
  const s = reflectPad(reflectPad(channel, PAD, PAD_RIGHT), N / 2, N / 2);
  const re = new Float32Array(N), im = new Float32Array(N), scale = 1 / Math.sqrt(N);
  for (let f = 0; f < FRAMES; f++) {
    const at = (f + 2) * HOP;
    for (let i = 0; i < N; i++) { re[i] = s[at + rev[i]] * win[rev[i]]; im[i] = 0; }
    fft(re, im, -1);
    for (let b = 0; b < BINS; b++) { out[reAt + b * FRAMES + f] = re[b] * scale; out[imAt + b * FRAMES + f] = im[b] * scale; }
  }
}
// Adds the inverse STFT of one output channel onto `add` (length SEG).
function ispec(data, reAt, imAt, add) {
  const frames = FRAMES + 4, len = (frames - 1) * HOP + N, out = new Float32Array(len), norm = new Float32Array(len);
  const re = new Float32Array(N), im = new Float32Array(N), sr = new Float32Array(N), si = new Float32Array(N), scale = Math.sqrt(N);
  for (let f = 0; f < frames; f++) {
    sr.fill(0); si.fill(0);
    if (f >= 2 && f < FRAMES + 2) {
      for (let b = 0; b < BINS; b++) { sr[b] = data[reAt + b * FRAMES + f - 2]; si[b] = data[imAt + b * FRAMES + f - 2]; }
      for (let k = 1; k < N / 2; k++) { sr[N - k] = sr[k]; si[N - k] = -si[k]; }
    }
    for (let i = 0; i < N; i++) { re[i] = sr[rev[i]]; im[i] = si[rev[i]]; }
    fft(re, im, 1);
    const at = f * HOP;
    for (let i = 0; i < N; i++) { out[at + i] += re[i] / N * win[i] * scale; norm[at + i] += win[i] * win[i]; }
  }
  const off = N / 2 + PAD;
  for (let i = 0; i < SEG; i++) add[i] += norm[off + i] > 1e-8 ? out[off + i] / norm[off + i] : 0;
}

/* left/right: 44.1 kHz Float32Array. Returns [{id, l: Int16Array, r: Int16Array, sums}] in STEMS order. */
export async function separate(ort, session, left, right, pcmScale, onProgress) {
  const total = left.length, count = total <= SEG ? 1 : Math.ceil((total - SEG) / STRIDE) + 1;
  const stems = STEMS.map((id) => ({ id, l: new Int16Array(total), r: new Int16Array(total), sums: { ll: 0, rr: 0, lr: 0, n: total } }));
  const acc = STEMS.map(() => [new Float32Array(SEG), new Float32Array(SEG)]), weight = new Float32Array(SEG);
  const q = (v) => Math.max(-32768, Math.min(32767, Math.round(v * pcmScale)));
  for (let s = 0; s < count; s++) {
    const start = s * STRIDE, len = Math.min(SEG, total - start), last = s === count - 1;
    const wave = new Float32Array(2 * SEG);
    wave.set(left.subarray(start, start + len), 0); wave.set(right.subarray(start, start + len), SEG);
    const mag = new Float32Array(4 * BINS * FRAMES), plane = BINS * FRAMES;
    spectrum(wave.subarray(0, SEG), mag, 0, plane);
    spectrum(wave.subarray(SEG), mag, 2 * plane, 3 * plane);
    const feeds = {};
    feeds[session.inputNames[0]] = new ort.Tensor('float32', wave, [1, 2, SEG]);
    if (session.inputNames.length > 1) feeds[session.inputNames[1]] = new ort.Tensor('float32', mag, [1, 4, BINS, FRAMES]);
    const res = await session.run(feeds);
    let time = null, freq = null;
    for (const name of session.outputNames) {
      const t = res[name];
      if (t.dims.length === 4 && t.dims[2] === 2) time = t.getData ? await t.getData() : t.data;
      else if (t.dims.length === 5 && t.dims[2] === 4) freq = t.getData ? await t.getData() : t.data;
    }
    if (!time) throw new Error('This model does not have the expected HTDemucs outputs.');
    const fade = STRIDE * 0.5;
    for (let i = 0; i < len; i++) weight[i] += Math.min(1, (i + 1) / fade, (len - i) / fade);
    for (let t = 0; t < 4; t++) {
      for (let c = 0; c < 2; c++) {
        const seg = time.slice((t * 2 + c) * SEG, (t * 2 + c + 1) * SEG);
        if (freq) ispec(freq, (t * 4 + c * 2) * plane, (t * 4 + c * 2 + 1) * plane, seg);
        const a = acc[t][c];
        for (let i = 0; i < len; i++) a[i] += seg[i] * Math.min(1, (i + 1) / fade, (len - i) / fade);
      }
    }
    // everything before the next segment's start is final: write it out and slide the window
    const done = last ? len : STRIDE;
    for (let t = 0; t < 4; t++) {
      const st = stems[t], al = acc[t][0], ar = acc[t][1];
      for (let i = 0; i < done; i++) {
        const l = al[i] / weight[i], r = ar[i] / weight[i];
        st.l[start + i] = q(l); st.r[start + i] = q(r);
        st.sums.ll += l * l; st.sums.rr += r * r; st.sums.lr += l * r;
      }
      al.copyWithin(0, done); al.fill(0, SEG - done);
      ar.copyWithin(0, done); ar.fill(0, SEG - done);
    }
    weight.copyWithin(0, done); weight.fill(0, SEG - done);
    onProgress(s + 1, count);
  }
  return stems;
}
