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
  await t.test('high pass, low pass and notch shape the sound, and pass Q is converted to dB', async () => {
    const p = await h.page();
    await p.ev('state.types[0]="highpass";state.freqs[0]=200;state.qs[0]=0.707;state.types[9]="notch";state.freqs[9]=1000;state.gains[0]=6;update();flushUpdate()'); await h.W(300);
    assert.ok(Math.abs(await p.ev('filters[0].Q.value') - (-3.01)) < 0.1, 'Q of a pass filter is in dB in Web Audio');
    const db = (hz) => p.ev(`(()=>{const m=new Float32Array(1),p=new Float32Array(1);shadow[0].getFrequencyResponse(new Float32Array([${hz}]),m,p);return 20*Math.log10(m[0])})()`);
    assert.ok(Math.abs(await db(200) + 3.01) < 0.2, 'corner is not -3 dB');
    assert.ok(await db(40) < -20, 'lows are not cut');
    assert.strictEqual(await p.ev('cols[0].bv.textContent'), '–');
    assert.strictEqual(await p.ev('cols[0].col.classList.contains("nogain")'), true);
    await p.reload(); await h.W(800);
    assert.deepStrictEqual(await p.ev('[state.types[0],state.types[9]]'), ['highpass', 'notch']);
    await p.ev('$("#reset").click()');
  });

  await t.test('AutoEQ pass and notch lines are imported without a gain', async () => {
    const p = await h.page();
    const r = await p.ev(`H.parseAutoEqText("Filter 1: ON HPQ Fc 25 Hz Q 0.7\\nFilter 2: ON LP Fc 18000 Hz\\nFilter 3: ON NO Fc 3000 Hz Q 8\\nFilter 4: ON PK Fc 100 Hz Gain 2 dB Q 1")`);
    const at = (f) => [r.types[r.freqs.indexOf(f)], r.qs[r.freqs.indexOf(f)]];
    assert.deepStrictEqual([at(25), at(18000), at(3000), at(100)], [['highpass', 0.7], ['lowpass', 0.71], ['notch', 8], ['peaking', 1]]);
  });
  await t.test('with Param open, dragging a point on the graph sets frequency and gain', async () => {
    const p = await h.page();
    // no screen animation: the graph must not still be sliding while we aim at it
    await p.ev('prefs.motion=false;applyMotion();document.querySelector("#nav [data-t=eq]").click();openParamBar(true)'); await h.W(1500);
    const at = async (x, y) => p.ev(`(()=>{const r=vc.getBoundingClientRect();return {x:r.left+(${x}),y:r.top+(${y})}})()`);
    const from = await p.ev('bandPoint(4)'), to = await p.ev('({x:bandPoint(6).x-10,y:VTOP+(vh-VLAB-VTOP)*0.25})');
    const a = await at(from.x, from.y), b = await at(to.x, to.y);
    await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(b.x, b.y, { steps: 5 }); await p.mouse.up();
    const [sel, f, g, viz] = await p.ev('[eqParam.sel,state.freqs[4],state.gains[4],prefs.viz]');
    assert.strictEqual(sel, 4); assert.ok(f > 1000 && f < 2000, 'frequency ' + f); assert.ok(Math.abs(g - 9) < 0.5, 'gain ' + g);
    assert.strictEqual(viz, 'bars', 'the drag also switched to the scope');
    await p.mouse.wheel(0, -100); await h.W(100);
    assert.ok(await p.ev('state.qs[4]>1.41'), 'wheel did not raise Q');
    await p.ev('$("#reset").click()');
  });
  await t.test('crossfeed keeps bass level, sends some to the other ear, and is off by default', async () => {
    const p = await h.page();
    assert.deepStrictEqual(await p.ev('[state.xfeed,cfSides[0].cg.gain.value,cfSides[0].dg.gain.value]'), [0, 0, 1]);
    await p.ev('document.querySelector("#xfPills [data-x=\\"2\\"]").click()'); await h.W(400);
    const [c, d, shelf] = await p.ev('[cfSides[0].cg.gain.value,cfSides[0].dg.gain.value,cfSides[0].direct.gain.value]');
    assert.ok(c > 0.25 && Math.abs(c + d - 1) < 0.01, `direct ${d} + cross ${c}`);
    assert.ok(Math.abs(shelf - 20 * Math.log10(1.4)) < 0.1, 'treble is not made up: ' + shelf);
    await p.reload(); await h.W(800);
    assert.strictEqual(await p.ev('state.xfeed'), 2);
    await p.ev('$("#reset").click()');
    assert.strictEqual(await p.ev('state.xfeed'), 0);
  });
  await h.close(); t.done();
})();
