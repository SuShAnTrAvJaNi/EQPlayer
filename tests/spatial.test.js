// Node unit tests for the pure Spatial Audio helpers. Run: node tests/spatial.test.js
const assert = require('assert');
require('../spatial/core.js');
const C = globalThis.EQSpatialCore;
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok  ' + name); };
const sums = (ll, rr, lr) => ({ ll, rr, lr: lr == null ? Math.sqrt(ll * rr) : lr, n: 100 });

test('pan follows the left/right energy balance', () => {
  assert.strictEqual(C.analyze(sums(10, 10)).azimuth, 0);
  assert.strictEqual(C.analyze(sums(10, 0)).azimuth, -60);
  assert.strictEqual(C.analyze(sums(0, 10)).azimuth, 60);
  const a = C.analyze(sums(4, 12));
  assert.ok(a.azimuth > 0 && a.azimuth < 60);
});
test('width grows as the channels differ; silence is flagged', () => {
  assert.strictEqual(C.analyze(sums(10, 10)).width, 0);
  assert.strictEqual(C.analyze(sums(10, 10, 0)).width, 30);
  assert.ok(C.analyze(sums(0, 0)).silent);
});
test('canvas and 3D coordinates agree: front is up and -z, right is +x', () => {
  const p = C.toCanvas(90, 3, 100, 100, 80);
  assert.ok(Math.abs(p.x - 180) < 1e-9 && Math.abs(p.y - 100) < 1e-9);
  assert.strictEqual(C.fromCanvas(100, 20, 100, 100, 80).az, 0);
  assert.strictEqual(C.fromCanvas(100, 100, 100, 100, 80).dist, C.MIN_DIST);
  assert.ok(C.toXYZ(0, 2, 0).z < -1.9);
  assert.ok(C.toXYZ(90, 2, 0).x > 1.9);
  assert.strictEqual(C.wrapAz(190), -170);
});
test('original preset uses the analyzed position; mute beats solo', () => {
  assert.strictEqual(C.placement('original', 'vocals', { azimuth: -22 }).az, -22);
  assert.strictEqual(C.placement('band', 'drums', { azimuth: -22 }).az, 180);
  assert.strictEqual(C.effectiveGain({ gain: 0, mute: true, solo: true }, true), 0);
  assert.strictEqual(C.effectiveGain({ gain: 0, mute: false, solo: false }, true), 0);
  assert.strictEqual(C.headroomDb([{ gain: 6, mute: false }]), 9);
  assert.strictEqual(C.headroomDb([{ gain: 6, mute: true }]), 3);
});

// STFT in, inverse STFT out: a fake "model" that returns the input spectrogram as stem 1 must give the input back.
(async () => {
  const D = await import('../spatial/demucs.mjs');
  const total = D.SEG + 50000, left = new Float32Array(total), right = new Float32Array(total);
  for (let i = 0; i < total; i++) { left[i] = 0.5 * Math.sin(i * 0.05) + 0.1 * Math.sin(i * 0.8); right[i] = 0.25 * Math.sin(i * 0.02); }
  const ort = { Tensor: function (type, data, dims) { this.data = data; this.dims = dims; } };
  let calls = 0;
  const session = {
    inputNames: ['mix', 'spec'], outputNames: ['freq', 'time'],
    async run(feeds) {
      calls++;
      const freq = new Float32Array(4 * 4 * 2048 * 336); freq.set(feeds.spec.data, 0);
      return { freq: { data: freq, dims: [1, 4, 4, 2048, 336] }, time: { data: new Float32Array(4 * 2 * D.SEG), dims: [1, 4, 2, D.SEG] } };
    }
  };
  const stems = await D.separate(ort, session, left, right, C.PCM_SCALE, () => {});
  let worst = 0;
  for (let i = 8000; i < total - 8000; i++) {
    worst = Math.max(worst, Math.abs(stems[0].l[i] / C.PCM_SCALE - left[i]), Math.abs(stems[0].r[i] / C.PCM_SCALE - right[i]));
  }
  test('spectral branch reconstructs the signal across the segment join (' + calls + ' segments, max error ' + worst.toFixed(4) + ')', () => {
    assert.strictEqual(calls, 2); assert.ok(worst < 0.01);
    assert.strictEqual(stems[1].sums.ll, 0);
  });
  console.log(`spatial: ${n} passed`);
})().catch((e) => { console.log('FAIL ' + e.message); process.exitCode = 1; });
