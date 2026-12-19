// Run: node tests/e2e/settings.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('settings');

  await t.test('ReplayGain: a loudness scan does not overwrite the file tag value', async () => {
    const p = await h.page(); await p.add([tone('a.mp3', 3, 440)]);
    const r = await p.ev(`(async()=>{
      lib[0].rgDb=-7.5; prefs.rgMode='scan';
      const buf=await (await readTrackSource(lib[0])).buf; maybeScanLoudness(lib[0],buf);
      for(let i=0;i<60&&lib[0].rgScan==null;i++) await new Promise(r=>setTimeout(r,100));
      const scan=rgTrimFor(lib[0]);
      prefs.rgMode='auto'; const auto=rgTrimFor(lib[0]);
      return {tag:lib[0].rgDb,scanVal:lib[0].rgScan,scan,auto};})()`);
    assert.strictEqual(r.tag, -7.5, 'tag value was overwritten');
    assert.ok(r.scanVal != null && r.scan === Math.max(-18, Math.min(12, r.scanVal)), 'Scan mode must use the measurement');
    assert.strictEqual(r.auto, -7.5, 'Auto mode must use the tag again');
  });

  await t.test('saving a preset under an existing name asks before replacing it', async () => {
    const p = await h.page();
    await p.ev(`customPresets={Mine:{gains:Array(NB).fill(3),freqs:BANDS.slice(),qs:Array(NB).fill(BQ),types:Array(NB).fill('peaking'),pre:0,auto:true,bass:0,treble:0}};
      state.gains=Array(NB).fill(-2); update(); $('#savePreset').click();`);
    await p.ev(`mInput.value='Mine'; mOk.click()`);
    assert.strictEqual(await p.ev('customPresets.Mine.gains[0]'), 3, 'overwritten without asking');
    assert.ok(await p.ev('modal.classList.contains("show")&&/already exists/.test($("#mText").textContent)'), 'no confirmation shown');
    await p.ev('mOk.click()');
    assert.strictEqual(await p.ev('customPresets.Mine.gains[0]'), -2, 'confirmed replace did not save');
  });

  await t.test('importing a preset with a taken name keeps both', async () => {
    const p = await h.page();
    await p.ev(`customPresets={Mine:{gains:Array(NB).fill(3),freqs:BANDS.slice(),qs:Array(NB).fill(BQ),types:Array(NB).fill('peaking'),pre:0,auto:true,bass:0,treble:0}}`);
    await p.locator('#presetIn').setInputFiles({ name: 'Mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ name: 'Mine', gains: Array(10).fill(-4), pre: 0, auto: true })) });
    await h.W(600);
    const r = await p.ev('JSON.stringify({keys:Object.keys(customPresets),old:customPresets.Mine.gains[0]})');
    const o = JSON.parse(r);
    assert.strictEqual(o.old, 3, 'existing preset replaced by the import');
    assert.ok(o.keys.includes('Mine (2)'), 'imported copy missing: ' + r);
  });
  await t.test('the cover address cannot break out of url("...")', async () => {
    const p = await h.page();
    await p.ev('paintArt(\'http://127.0.0.1:9/a")b);c\\\\d.jpg\')');
    const v = await p.ev('$("#art").style.backgroundImage');
    assert.ok(/%22/.test(v) && !/a"\)b/.test(v), 'quote was not escaped: ' + v);
    await p.ev('paintArt(null)');
  });

  await t.test('Settings can remove the downloaded AI model', async () => {
    const p = await h.page();
    await p.ev('caches.open("transformers-cache").then(c=>c.put("/m.bin",new Response("x")))');
    assert.ok(await p.ev('caches.keys().then(k=>k.includes("transformers-cache"))'));
    await p.ev('$("#lyrModelDel").click()'); await p.ev('mOk.click()'); await h.W(400);
    assert.strictEqual(await p.ev('caches.keys().then(k=>k.includes("transformers-cache"))'), false);
  });
  await h.close(); t.done();
})();
