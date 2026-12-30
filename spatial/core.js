/* EQ Player - pure Spatial Audio helpers: stem analysis, presets, positions.
 * A classic script (window.EQSpatialCore), also imported by the separation worker and required by Node tests. */
(function (g) {
  'use strict';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // Azimuth in degrees: 0 = front, +90 = right, 180 = behind. Distance in "head room" units.
  const MIN_DIST = 0.5, MAX_DIST = 3, PAN_SPAN = 60, MAX_WIDTH = 30, SILENT_RMS = 1e-3;

  /* sums: { ll, rr, lr, n } = sum of L², R², L·R over n samples.
   * pan is -1 (hard left) .. 1 (hard right), from the constant-power angle of the RMS levels.
   * width is how far apart the two channels are placed: 0° when identical, wider when they differ. */
  function analyze(sums) {
    const n = sums.n || 1, l = Math.sqrt(sums.ll / n), r = Math.sqrt(sums.rr / n);
    const rms = Math.sqrt((sums.ll + sums.rr) / (2 * n));
    if (!(rms >= SILENT_RMS)) return { pan: 0, azimuth: 0, width: 0, rms: rms || 0, silent: true };
    const pan = clamp(Math.atan2(r, l) / (Math.PI / 4) - 1, -1, 1);
    const den = Math.sqrt(sums.ll * sums.rr);
    const corr = den > 0 ? clamp(sums.lr / den, -1, 1) : 1;   // one silent side: a point source
    return { pan, azimuth: Math.round(pan * PAN_SPAN), width: Math.round(clamp(1 - corr, 0, 1) * MAX_WIDTH), rms, silent: false };
  }

  // [azimuth, distance, elevation]
  const PRESETS = {
    original: { label: 'Original Mix' },
    studio: { label: 'Studio Front Stage', vocals: [0, 1.2, 0], drums: [8, 2.1, 0], bass: [28, 1.8, -10], other: [-35, 1.7, 0], mid: [0, 1.6, 0], left: [-40, 1.5, 0], right: [40, 1.5, 0] },
    band: { label: 'In the Middle of the Band', vocals: [0, 1, 0], drums: [180, 1.4, 0], bass: [110, 1.2, -10], other: [-100, 1.2, 0], mid: [0, 1, 0], left: [-105, 1.3, 0], right: [105, 1.3, 0] },
    hall: { label: 'Wide Concert Hall', vocals: [0, 2, 5], drums: [25, 2.9, 12], bass: [-45, 2.7, 0], other: [70, 2.5, 8], mid: [0, 2.1, 0], left: [-70, 2.5, 8], right: [70, 2.5, 8] },
    intimate: { label: 'Vocal Intimate', vocals: [0, 0.6, 0], drums: [35, 2.6, 0], bass: [-40, 2.3, -10], other: [-70, 2.2, 0], mid: [0, 0.6, 0], left: [-75, 2.2, 0], right: [75, 2.2, 0] }
  };
  const MASTER_HOME = { mid: 0, left: -30, right: 30 };

  function placement(preset, id, analyzed) {
    const p = PRESETS[preset] && PRESETS[preset][id];
    if (p) return { az: p[0], dist: p[1], el: p[2] };
    const az = analyzed ? analyzed.azimuth : (MASTER_HOME[id] || 0);
    return { az, dist: 1.6, el: 0 };
  }

  const wrapAz = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  // Web Audio listener at the origin facing -z.
  function toXYZ(az, dist, el) {
    const a = az * Math.PI / 180, e = el * Math.PI / 180, flat = dist * Math.cos(e);
    return { x: flat * Math.sin(a), y: dist * Math.sin(e), z: -flat * Math.cos(a) };
  }
  // Top-down view: front is up. radius = pixels at MAX_DIST.
  function toCanvas(az, dist, cx, cy, radius) {
    const a = az * Math.PI / 180, r = dist / MAX_DIST * radius;
    return { x: cx + r * Math.sin(a), y: cy - r * Math.cos(a) };
  }
  function fromCanvas(x, y, cx, cy, radius) {
    const dx = x - cx, dy = cy - y;
    return { az: Math.round(Math.atan2(dx, dy) * 180 / Math.PI), dist: clamp(Math.hypot(dx, dy) / radius * MAX_DIST, MIN_DIST, MAX_DIST) };
  }
  // Mute wins over solo; with any solo active, only soloed sources sound.
  function effectiveGain(src, anySolo) {
    if (src.mute || (anySolo && !src.solo)) return 0;
    return Math.pow(10, src.gain / 20);
  }
  // Extra preamp cut while spatial is on: HRTF filters and summed sources can exceed the original peak.
  function headroomDb(sources) {
    let boost = 0;
    sources.forEach((s) => { if (!s.mute && s.gain > boost) boost = s.gain; });
    return Math.round((3 + boost) * 10) / 10;
  }

  g.EQSpatialCore = { analyze, placement, wrapAz, toXYZ, toCanvas, fromCanvas, effectiveGain, headroomDb, PRESETS, MIN_DIST, MAX_DIST, PCM_SCALE: 16384 };
})(typeof window !== 'undefined' ? window : globalThis);
