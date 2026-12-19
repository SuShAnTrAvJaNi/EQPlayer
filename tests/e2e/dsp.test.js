// Run: node tests/e2e/dsp.test.js
const assert = require('assert');
const { launch, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('dsp');

  await t.test('on a fresh start only the EQ path is open (no doubled dry + EQ signal)', async () => {
    const p = await h.page(); await h.W(300);
    assert.deepStrictEqual(await p.ev('[dryGain.gain.value,wetGain.gain.value]'), [0, 1]);
  });

  await t.test('a saved "EQ off" is honoured after a reload', async () => {
    const p = await h.page(); await p.ev('state.bypass=true;saveState()'); await p.reload(); await h.W(800);
    assert.deepStrictEqual(await p.ev('[dryGain.gain.value,wetGain.gain.value]'), [1, 0]);
    await p.ev('state.bypass=false;saveState()');
  });

  await t.test('the band label reads "4 kHz", never "4k Hz"; shelf bands have no Q', async () => {
    const p = await h.page();
    await p.ev('state.types[7]="peaking";openParamBar(true);eqParam.sel=7;syncParamBar()');
    const l = await p.ev('$("#pBandLbl").textContent'); assert.ok(/4 kHz/.test(l) && !/k Hz/.test(l), l);
    assert.strictEqual(await p.ev('$("#pQ").disabled'), false);
    await p.ev('state.types[7]="highshelf";syncParamBar()');
    assert.strictEqual(await p.ev('$("#pQ").disabled'), true, 'Q slider is active for a shelf (the browser ignores it)');
  });

  await t.test('deleting a preset frees the devices that used it', async () => {
    const p = await h.page();
    await p.ev(`customPresets={Mine:{gains:Array(NB).fill(1),freqs:BANDS.slice(),qs:Array(NB).fill(BQ),types:Array(NB).fill('peaking'),pre:0,auto:true,bass:0,treble:0}};devEqMap.default='u:Mine';renderPresetSelect('u:Mine');delBtn.click()`);
    await p.ev('mOk.click()'); await h.W(200);
    assert.strictEqual(await p.ev('devEqMap.default'), undefined);
  });

  await t.test('switching reverb type fades out before the impulse is swapped', async () => {
    const p = await h.page();
    await p.ev('state.revType="Room";state.revMix=60;update()'); await h.W(300);
    await p.ev('state.revType="Great Hall";update()');
    assert.ok(await p.ev('revBusy'), 'swap is not scheduled');
    await h.W(400);
    assert.strictEqual(await p.ev('revBusy'), false);
    assert.ok(await p.ev('revConv.buffer&&revConv.buffer.duration>2'), 'new impulse not loaded');
    assert.ok(await p.ev('revWet.gain.value>0.3'), 'wet level not restored');
  });
  await h.close(); t.done();
})();
