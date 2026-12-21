const assert = require('assert');
const { launch, tone, lrc, runner } = require('./harness');
const openLyrics = (p) => p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI();lyrEnsure()');
(async () => {
  const h = await launch(); const t = runner('lyrics sources');

  await t.test('a .lrc added after the song is attached to it (with the MP3 or alone)', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3')]);
    assert.strictEqual(await p.ev('lib[0].lrc.length'), 0);
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    assert.strictEqual(await p.ev('lib.length'), 1, 'duplicate song was added');
    assert.ok((await p.ev('lib[0].lrc.length')) > 0, 'lrc was discarded: ' + (await p.locator('#toast').textContent()));
    assert.match(await p.locator('#toast').textContent(), /lyrics added/i);
    await p.add([lrc('a.lrc', 'NEW')]);   // alone, changed text
    assert.match(await p.ev('lib[0].lrc'), /NEW line 1/);
    await p.add([lrc('zzz.lrc', 'X')]);
    assert.match(await p.locator('#toast').textContent(), /No song in your library matches/);
    await p.reload(); await h.W(1500);
    assert.match(await p.ev('lib[0].lrc'), /NEW line 1/, 'not saved to the library');
  });

  await t.test('linked files: embedded lyrics are found, reading only the tag', async () => {
    const p = await h.page();
    const r = await p.ev(`(async()=>{
      const txt=new TextEncoder().encode('\\0eng\\0embedded words'), n=txt.length;
      const tag=new Uint8Array(20+n); tag.set([73,68,51,3,0,0,0,0,0,10+n,85,83,76,84,0,0,0,n,0,0]); tag.set(txt,20);
      const big=new Uint8Array(tag.length+500000); big.set(tag);   // tag + "audio"
      const d=await navigator.storage.getDirectory(), fh=await d.getFileHandle('e.mp3',{create:true}), w=await fh.createWritable(); await w.write(big); await w.close();
      const rec={source:'local',zeroCopy:true,name:'e.mp3',title:'',size:big.length};
      rec.id=await store.addHandle(rec,fh,null); lib.push(rec); curId=rec.id;
      const head=await lyrBuffer(rec);
      setLyricsOn(true); lyr.open=true; syncLyrUI(); lyrEnsure();
      await new Promise(r=>setTimeout(r,1500));
      return {headBytes:head.byteLength,total:big.length,lines:lyr.lines.map(l=>l.text)};})()`);
    assert.deepStrictEqual(r.lines, ['embedded words']);
    assert.ok(r.headBytes < 70000, 'read ' + r.headBytes + ' of ' + r.total + ' bytes');
  });

  await t.test('frame-timed (SYLT format 1) lyrics of a linked 48 kHz file keep their real time', async () => {
    const p = await h.page();
    const r = await p.ev(`(async()=>{
      const body=[0,101,110,103,1,1,0, ...new TextEncoder().encode('late line'),0, 0,0,3,232], n=body.length;   // frame 1000 = 24.00 s at 48 kHz
      const tag=new Uint8Array(20+n); tag.set([73,68,51,3,0,0,0,0,0,10+n,83,89,76,84,0,0,0,n,0,0]); tag.set(body,20);
      const big=new Uint8Array(tag.length+400000); big.set(tag); for(let i=tag.length;i<big.length;i+=417) big.set([255,251,148,0],i);
      const d=await navigator.storage.getDirectory(), fh=await d.getFileHandle('f.mp3',{create:true}), w=await fh.createWritable(); await w.write(big); await w.close();
      const rec={source:'local',zeroCopy:true,name:'f.mp3',title:'',size:big.length};
      rec.id=await store.addHandle(rec,fh,null); lib.push(rec); curId=rec.id;
      setLyricsOn(true); lyr.open=true; syncLyrUI(); lyrEnsure();
      await new Promise(r=>setTimeout(r,1500));
      return lyr.lines.map(l=>[l.text,l.t]);})()`);
    assert.strictEqual(r[0][0], 'late line');
    assert.ok(Math.abs(r[0][1] - 24) < 0.01, 'line is at ' + r[0][1] + ' s instead of 24 s (wrong sample rate)');
  });

  await t.test('the lyrics view says where the lyrics came from', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI();lyrRequest(lib[0],null);lyrEnsure()'); await h.W(800);
    assert.strictEqual(await p.ev('$("#lyrSrc").textContent'), '.lrc file');
    assert.strictEqual(await p.ev('$("#lyrSrc").hidden'), false);
    assert.strictEqual(await p.ev('lyrSrcText({source:"lrclib",kind:"synced",info:{title:"T",album:"Rock On",duration:391.6}})'), 'LRCLIB — T · Rock On · 6:32');
  });

  await t.test('Earlier/Later shifts the lyrics for that song and is remembered', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3'), lrc('a.lrc', 'A')]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI();lyrRequest(lib[0],null);lyrEnsure()'); await h.W(800);
    assert.ok(await p.locator('#lyrAdj').isVisible(), 'timing control not shown');
    await p.locator('#lyrLater').click(); await p.locator('#lyrLater').click();
    assert.strictEqual(await p.ev('lib[0].lrcShift'), 0.5);
    assert.match(await p.locator('#lyrShiftVal').textContent(), /\+0\.50 s/);
    await p.ev('audio.currentTime=1;lyrClock()'); // the shift moves the clock the lines follow
    assert.ok(Math.abs(await p.ev('lyrClock()') - 0.5) < 0.1, 'clock not shifted');
    await h.W(400); await p.reload(); await h.W(1500);
    assert.strictEqual(await p.ev('lib[0].lrcShift'), 0.5, 'not saved');
    await p.ev('lyrShift(0)');
    assert.strictEqual(await p.ev('lib[0].lrcShift'), undefined);
  });

  await t.test('after a failed (offline) lookup, Try again and reopening both retry', async () => {
    const p = await h.page(); let online = false, n = 0;
    await p.route('https://lrclib.net/**', (r) => {
      n++; const h2 = { 'Access-Control-Allow-Origin': '*' };
      if (!online) return r.abort();
      r.fulfill({ json: r.request().url().includes('/search') ? [{ duration: 20, plainLyrics: 'found online' }] : { plainLyrics: 'found online' }, headers: h2 });
    });
    await p.add([tone('a.mp3')]);
    await openLyrics(p); await h.W(3000);
    assert.strictEqual(await p.locator('#lyrMsg').textContent(), 'Lyrics not available');
    assert.ok(await p.locator('#lyrRetry').isVisible(), 'no Try again button');
    online = true; await p.click('#lyrRetry'); await h.W(2500);
    assert.deepStrictEqual(await p.ev('lyr.lines.map(l=>l.text)'), ['found online'], 'Try again did not fetch');
    // reopen path
    const q = await h.page(); online = false;
    await q.route('https://lrclib.net/**', (r) => { if (!online) return r.abort(); r.fulfill({ json: r.request().url().includes('/search') ? [{ duration: 20, plainLyrics: 'later' }] : { plainLyrics: 'later' }, headers: { 'Access-Control-Allow-Origin': '*' } }); });
    await q.add([tone('b.mp3')]); await openLyrics(q); await h.W(3000);
    await q.click('#lyrBtn'); await h.W(300); online = true; await q.click('#lyrBtn'); await h.W(2500);
    assert.deepStrictEqual(await q.ev('lyr.lines.map(l=>l.text)'), ['later'], 'reopening did not retry');
  });

  await t.test('switching AI on re-runs the lookup for the current song', async () => {
    const p = await h.page();
    await p.add([tone('a.mp3')]);
    await openLyrics(p); await h.W(2500);
    await p.ev("window.__ai=[];window.LyricsEngine.resolve=async(t,o)=>{__ai.push(!!o.allowAI);return null}");
    await p.ev("$('#lyrAi').click()"); await h.W(1500);
    assert.deepStrictEqual(await p.ev('__ai'), [true]);
  });

  await h.close(); t.done();
})();
