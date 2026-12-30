/* Light stem separation with no model: classic signal processing, frame by frame, so memory stays small.
 *   drums  = percussive part (median filtering: smooth across frequency rather than time)
 *   bass   = the steady part below about 250 Hz
 *   vocals = the steady part in the voice range that is the same in both channels (mixed in the centre)
 *   other  = everything else
 * The four masks add up to 1, so the stems add back up to the song. */
import { fft, N, rev, win, SR, STEMS } from './demucs.mjs';

const HOP = N / 4, HALF = N / 2, BINS = HALF + 1, T = 17, F = 17, MID = 8;
const ramp = (f, a, b) => Math.max(0, Math.min(1, (f - a) / (b - a)));

// Keeps `s` (sorted, length n) sorted while `old` is replaced by `v`.
function swap(s, at, n, old, v) {
  let i = at;
  while (s[i] !== old && i < at + n - 1) i++;
  while (i > at && s[i - 1] > v) { s[i] = s[i - 1]; i--; }
  while (i < at + n - 1 && s[i + 1] < v) { s[i] = s[i + 1]; i++; }
  s[i] = v;
}

export function separateLite(left, right, pcmScale, onProgress) {
  const total = left.length, frames = Math.ceil((total + N - HOP) / HOP);
  const stems = STEMS.map((id) => ({ id, l: new Int16Array(total), r: new Int16Array(total), sums: { ll: 0, rr: 0, lr: 0, n: total } }));
  const bassW = new Float32Array(BINS), voiceW = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const f = k * SR / N;
    bassW[k] = 1 - ramp(f, 180, 300);
    voiceW[k] = ramp(f, 150, 300) * (1 - ramp(f, 7000, 10000));
  }
  const zr = [], zi = [], mag = [];
  for (let i = 0; i < T; i++) { zr.push(new Float32Array(N)); zi.push(new Float32Array(N)); mag.push(new Float32Array(BINS)); }
  const sorted = new Float32Array(BINS * T), across = new Float32Array(F);
  const re = new Float32Array(N), im = new Float32Array(N);
  const out = STEMS.map(() => [new Float32Array(N), new Float32Array(N)]);   // overlap-add windows
  const masks = STEMS.map(() => new Float32Array(BINS));
  const q = (v) => Math.max(-32768, Math.min(32767, Math.round(v * pcmScale)));
  const norm = 1 / (N * 1.5);   // inverse FFT scale and the sum of squared Hann windows at 75% overlap

  // frame f starts at sample f * HOP - (N - HOP); it is analysed now and resynthesised MID frames later
  for (let f = 0; f < frames + MID; f++) {
    const slot = f % T, at = f * HOP - (N - HOP), R = zr[slot], I = zi[slot], M = mag[slot];
    for (let i = 0; i < N; i++) {
      const p = at + rev[i], w = win[rev[i]], inside = p >= 0 && p < total;
      R[i] = inside ? left[p] * w : 0; I[i] = inside ? right[p] * w : 0;   // both channels in one complex FFT
    }
    fft(R, I, -1);
    for (let k = 0; k < BINS; k++) {
      const j = (N - k) % N, v = Math.sqrt((R[k] * R[k] + I[k] * I[k] + R[j] * R[j] + I[j] * I[j]) / 2);
      swap(sorted, k * T, T, M[k], v); M[k] = v;
    }
    const c = f - MID;
    if (c < 0) continue;
    const cs = c % T, CR = zr[cs], CI = zi[cs], CM = mag[cs];
    across.fill(0);
    for (let k = 0; k < MID; k++) swap(across, 0, F, 0, CM[k]);
    for (let k = 0; k < BINS; k++) {
      const add = k + MID < BINS ? CM[k + MID] : 0, drop = k - MID - 1 >= 0 ? CM[k - MID - 1] : 0;
      swap(across, 0, F, drop, add);
      const h = sorted[k * T + MID], p = across[MID], perc = (p * p) / (p * p + h * h + 1e-12), steady = 1 - perc;
      // the two channel spectra, recovered from the shared FFT
      const j = (N - k) % N;
      const lr = (CR[k] + CR[j]) / 2, li = (CI[k] - CI[j]) / 2, rr = (CI[k] + CI[j]) / 2, ri = (CR[j] - CR[k]) / 2;
      const same = Math.max(0, 2 * (lr * rr + li * ri)) / (lr * lr + li * li + rr * rr + ri * ri + 1e-12);
      const bass = steady * bassW[k], voice = (steady - bass) * voiceW[k] * same * same * same * same;
      masks[0][k] = perc; masks[1][k] = bass; masks[3][k] = voice; masks[2][k] = Math.max(0, 1 - perc - bass - voice);
    }
    const start = c * HOP - (N - HOP);
    for (let s = 0; s < 4; s++) {
      const m = masks[s];
      for (let i = 0; i < N; i++) { const b = rev[i], g = m[b <= HALF ? b : N - b]; re[i] = CR[b] * g; im[i] = CI[b] * g; }
      fft(re, im, 1);
      const [a, b] = out[s], st = stems[s];
      for (let i = 0; i < N; i++) { a[i] += re[i] * win[i] * norm; b[i] += im[i] * win[i] * norm; }
      // the first hop of the window is now complete
      for (let i = 0; i < HOP; i++) {
        const p = start + i;
        if (p < 0 || p >= total) continue;
        st.l[p] = q(a[i]); st.r[p] = q(b[i]);
        st.sums.ll += a[i] * a[i]; st.sums.rr += b[i] * b[i]; st.sums.lr += a[i] * b[i];
      }
      a.copyWithin(0, HOP); a.fill(0, N - HOP); b.copyWithin(0, HOP); b.fill(0, N - HOP);
    }
    if (c % 200 === 0) onProgress(Math.min(c, frames), frames);
  }
  return stems;
}
