// Spatial Audio in real Chrome with real ONNX Runtime Web. The model is a tiny stand-in with HTDemucs's inputs
// and outputs (each stem = mix / 4, bass left channel only), so this tests the plumbing, not separation quality.
const assert = require('assert');
const { launch, runner } = require('./harness');

// 16-bit stereo WAV: louder on the left
function stereo(name, seconds, l = 8000, r = 2000) {
  const sr = 44100, n = sr * seconds, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28);
  b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.sin(2 * Math.PI * 440 * i / sr);
    b.writeInt16LE(Math.round(v * l), 44 + i * 4); b.writeInt16LE(Math.round(v * r), 46 + i * 4);
  }
  return { name, mimeType: 'audio/mpeg', buffer: b };
}

(async () => {
  const h = await launch(); const t = runner('spatial');
  h.override('/config.js', (s) => s + `
    Object.assign(window.EQP_CONFIG, { VITE_STEM_MODEL_FP16: '/tests/fixtures/fake-demucs.onnx', VITE_STEM_MODEL_FP32: '/tests/fixtures/fake-demucs.onnx',
      VITE_ORT_BASE: location.origin + '/node_modules/onnxruntime-web/dist/', VITE_STEM_MODEL_MIN_BYTES: 100 });`);
  const p = await h.page();
  const st = () => p.ev('spatial.state()');
  const level = () => p.ev('(()=>{const d=new Float32Array(2048); mAn[0].getFloatTimeDomainData(d); return Math.max(...d.map(Math.abs));})()');
  await p.add([stereo('a.mp3', 12), stereo('b.mp3', 12)]);
  await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(1200);

  await t.test('the tab opens and Spatial is off, with the plain path at full level', async () => {
    await p.ev('document.querySelector("#nav [data-t=spatial]").click()'); await h.W(400);
    assert.ok(await p.ev('$("#spCanvas").clientWidth') > 200);
    assert.strictEqual((await st()).mode, 'off');
    assert.strictEqual(await p.ev('directGain.gain.value'), 1);
  });

  await t.test('without a model, switching on gives an audible Mid/Side soundstage with headroom', async () => {
    await p.ev('$("#spOn").click()'); await h.W(700);
    const s = await st();
    assert.strictEqual(s.mode, 'master');
    assert.deepStrictEqual(s.sources.map((x) => x.id), ['mid', 'left', 'right']);
    assert.ok(await p.ev('directGain.gain.value') < 0.01);
    assert.ok(await level() > 0.02, 'silent');
    assert.ok(await p.ev('grDb') >= 3, 'no spatial headroom');
  });

  await t.test('dragging a node moves it, and Reset puts it back', async () => {
    const box = await p.evaluate(() => { const c = document.querySelector('#spCanvas'); c.scrollIntoView({ block: 'center' }); const b = c.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width }; });
    const mid = { x: box.x + box.w / 2, y: box.y + box.w / 2 - (box.w / 2 - 22) * 1.6 / 3 };
    await p.mouse.move(mid.x, mid.y); await p.mouse.down(); await p.mouse.move(box.x + box.w - 60, box.y + box.w / 2, { steps: 5 }); await p.mouse.up();
    let s = await st();
    assert.ok(s.sources[0].az > 60, 'az ' + s.sources[0].az);
    await p.ev('$("#spReset").click()');
    s = await st(); assert.strictEqual(s.sources[0].az, 0); assert.strictEqual(s.preset, 'original');
  });

  await t.test('light separation works with no model downloaded', async () => {
    await p.ev('$("#spSeparate").click()');
    for (let i = 0; i < 60 && (await st()).mode !== 'stems'; i++) await h.W(500);
    assert.strictEqual((await st()).mode, 'stems', 'toast: ' + await p.ev('$("#toast").textContent'));
    assert.strictEqual((await st()).cached, false);
    await h.W(600); assert.ok(await level() > 0.02, 'silent');
  });

  await t.test('download, separate, and place the stems by their stereo balance', async () => {
    await p.ev('spatial.download()'); await h.W(1500);
    assert.strictEqual((await st()).cached, true);
    await p.ev('$("#spAi").click()');
    for (let i = 0; i < 90 && !(await p.ev('$("#spModelTitle").textContent')).includes('AI'); i++) await h.W(1000);
    const s = await st();
    assert.strictEqual(s.mode, 'stems', 'toast: ' + await p.ev('$("#toast").textContent'));
    const by = Object.fromEntries(s.sources.map((x) => [x.id, x]));
    assert.strictEqual(by.bass.az, -60);
    assert.strictEqual(by.vocals.az, -41);
    await h.W(600); assert.ok(await level() > 0.02, 'silent');
  });

  const drift = async () => Math.abs((await p.ev('spatial.playerTime()')).time - await p.ev('audio.currentTime'));
  await t.test('stems follow play, seek, rate and pause', async () => {
    await p.ev('seekTo(2)'); await h.W(900);
    assert.ok(await drift() < 0.12, 'after seek ' + await drift());
    await p.ev('audio.playbackRate=1.5'); await h.W(1500);
    assert.ok(await drift() < 0.15, 'at 1.5x ' + await drift());
    await p.ev('audio.playbackRate=1; playBtn.click()'); await h.W(600);
    assert.strictEqual((await p.ev('spatial.playerTime()')).playing, false);
    await p.ev('playBtn.click()'); await h.W(900);
    assert.ok(await drift() < 0.12, 'after resume ' + await drift());
  });

  await t.test('solo and mute change the stems, and another song falls back to the master soundstage', async () => {
    await p.ev('document.querySelector("#spStems [data-id=vocals] .sp-solo").click()'); await h.W(300);
    assert.ok(await level() > 0.01);
    await p.ev('document.querySelector("#spStems [data-id=vocals] .sp-mute").click()'); await h.W(500);
    assert.ok(await level() < 0.005, 'mute should win over solo: ' + await level());
    await p.ev('loadTrack(lib[1].id,{play:true})'); await h.W(1200);
    assert.strictEqual((await st()).mode, 'master');
    assert.ok(await level() > 0.02);
    await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(1200);
    assert.strictEqual((await st()).mode, 'stems', 'stems kept for the last separated song');
  });

  await t.test('switching off restores the normal path; Clear Cached Model removes the download', async () => {
    await p.ev('$("#spOn").click()'); await h.W(500);
    assert.strictEqual((await st()).mode, 'off');
    assert.ok(await p.ev('directGain.gain.value') > 0.99);
    assert.strictEqual(await p.ev('grDb'), 0);
    await p.ev('spatial.clearModel()'); await h.W(500);
    assert.strictEqual((await st()).cached, false);
    assert.strictEqual(await p.ev('$("#spDownload").hidden'), false);
    assert.deepStrictEqual(p.errors, []);
  });
  if (process.env.SHOT) {
    await p.ev('$("#spOn").click(); $("#sSpatial").scrollTop=0'); await h.W(2500);
    await p.screenshot({ path: process.env.SHOT });
  }
  await h.close(); t.done();
})();
