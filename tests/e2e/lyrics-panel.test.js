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

  await t.test('translator: optional download, translate under each line, remove without touching Whisper', async () => {
    // The real models cannot be fetched in tests, so a fake worker fills the cache the way Transformers.js does.
    h.override('/lyrics/translator-worker.js', () => `self.onmessage = async (e) => {
      const m = e.data, c = await caches.open('transformers-cache');
      if (m.type === 'load') for (const f of ['encoder', 'decoder']) await c.put('https://huggingface.co/' + m.model + '/' + f + '.onnx', new Response('x'));
      self.postMessage({ type: 'done', id: m.id, texts: (m.texts || []).map((t) => 'EN:' + t) });
    };`);
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI()'); await h.W(1500);
    await p.ev("lyrSetLines([{t:0,text:'तुम ही हो'}],true)");
    assert.ok(await p.locator('#lyrTr').isHidden(), 'Translate offered before the download');
    await p.ev("$('#trGet').click()"); await p.ev("$('#mOk').click()"); await h.W(800);
    await p.click('#lyrTr'); await h.W(500);
    assert.strictEqual(await p.locator('.lyt').textContent(), 'EN:तुम ही हो');
    await p.ev("(async()=>{const c=await caches.open('transformers-cache');await c.put('https://huggingface.co/Xenova/whisper-tiny.en/a.onnx',new Response('x'))})()");
    await p.ev("$('#lyrModelDel').click()"); await p.ev("$('#mOk').click()"); await h.W(500);
    assert.strictEqual(await p.ev('window.LyricsTranslator.installed()'), true, 'removing Whisper removed the translator');
    await p.ev("$('#trDel').click()"); await p.ev("$('#mOk').click()"); await h.W(500);
    assert.strictEqual(await p.ev('window.LyricsTranslator.installed()'), false);
    assert.ok(await p.locator('#lyrTr').isHidden());
    assert.strictEqual(await p.locator('.lyt').count(), 0);
  });

  await h.close(); t.done();
})();
