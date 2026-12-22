const assert = require('assert');
const { launch, tone, lrc, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('lyrics panel');

  await t.test('landscape: lyrics view keeps the controls and the lyrics button reachable', async () => {
    const p = await h.page({ viewport: { width: 844, height: 390 } });
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('openNP()'); await h.W(700); await p.click('#lyrBtn'); await h.W(1200);
    assert.ok(await p.ev('lyr.open'), 'lyrics did not open');
    for (const id of ['#lyrBtn', '#play', '#scrub']) assert.ok(await p.locator(id).isVisible(), id + ' is hidden while lyrics are open');
    await p.click('#lyrBtn'); await h.W(500);
    assert.strictEqual(await p.ev('lyr.open'), false, 'could not leave the lyrics view');
  });

  await t.test('lyrics are shown after a reload (restored song)', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('setLyricsOn(true)'); await h.W(800);
    await p.reload(); await h.W(2000);
    await p.ev('openNP()'); await h.W(500); await p.click('#lyrBtn'); await h.W(2000);
    assert.ok((await p.ev('lyr.lines.length')) > 0, 'no lyrics after reload; message: ' + (await p.locator('#lyrMsg').textContent()));
  });

  await t.test('manual scroll does not carry over to the next song', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A'), tone('b.mp3', 20, 300), lrc('b.lrc', 'B')]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI()'); await h.W(1500);
    await p.ev("lyrScroll.dispatchEvent(new WheelEvent('wheel'))");
    assert.strictEqual(await p.ev('lyr.manual'), true);
    await p.ev("$('#next').click()"); await h.W(2500);
    assert.strictEqual(await p.ev('lyr.lines[0]&&lyr.lines[0].text'), 'B line 1', 'next song lyrics not loaded');
    assert.strictEqual(await p.ev('lyr.manual'), false, 'auto-scroll still disabled');
    assert.strictEqual(await p.ev('lyrSync.hidden'), true, 'Sync button still showing');
  });

  await t.test('no lyrics lookups while the lyrics view is closed; opening starts one', async () => {
    const p = await h.page(); let n = 0;
    await p.route('https://lrclib.net/**', (r) => { n++; r.fulfill({ status: 404, body: '', headers: { 'Access-Control-Allow-Origin': '*' } }); });
    await p.add([tone('a.mp3'), tone('b.mp3', 20, 300)]);
    await p.ev('setLyricsOn(true)'); await h.W(500);
    await p.ev("$('#next').click()"); await h.W(2500);
    assert.strictEqual(await p.ev('lyr.open'), false);
    assert.strictEqual(n, 0, 'lookups made while closed: ' + n);
    await p.ev('openNP()'); await h.W(400); await p.click('#lyrBtn'); await h.W(2500);
    assert.ok(n > 0, 'opening the view did not start a lookup');
  });

  await t.test('the language slider switches Hindi lyrics between scripts and is remembered', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI()'); await h.W(1500);
    assert.ok(await p.locator('#lyrLang').isHidden(), 'slider shown for English lyrics');
    await p.ev("lyrSetLines([{t:0,text:'तुम ही हो'}],true)");
    await p.click('#lyrLang [data-lang=en]');
    assert.strictEqual(await p.locator('.lyl').textContent(), 'Tum hi ho');
    await p.click('#lyrLang [data-lang=hi]');
    assert.strictEqual(await p.locator('.lyl').textContent(), 'तुम ही हो');
    assert.strictEqual(await p.ev("ls.get('eqp-lyrics-lang',null)"), 'hi');
  });

  await h.close(); t.done();
})();
