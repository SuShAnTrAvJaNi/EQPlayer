// Run: node tests/e2e/crossfade.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('crossfade');
  const start = async () => {
    const p = await h.page();
    await p.add([tone('a.mp3', 20, 440), tone('b.mp3', 20, 550), tone('c.mp3', 20, 660)]);
    await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(1200);
    return p;
  };
  const wait = async (p, expr, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { if (await p.ev(expr)) return true; await h.W(50); } return false; };

  await t.test('a song picked while the crossfade is preparing is not overridden', async () => {
    const p = await start();
    await p.ev('void startCrossfade(lib[1].id,3)');          // still reading the file...
    await p.ev('loadTrack(lib[2].id,{play:true})');     // ...when the user picks another song
    await h.W(2500);
    assert.strictEqual(await p.ev('curId===lib[2].id&&srcId===lib[2].id'), true, 'the crossfade replaced the picked song');
    assert.strictEqual(await p.ev('audio.paused'), false);
    assert.strictEqual(await p.ev('decks[1-activeDeck].paused&&!decks[1-activeDeck].getAttribute("src")'), true, 'a stray deck is still loaded');
    assert.strictEqual(await p.ev('xfading'), false);
  });

  await t.test('pausing during a crossfade stops both decks', async () => {
    const p = await start();
    await p.ev('void startCrossfade(lib[1].id,8)');
    assert.ok(await wait(p, 'curId===lib[1].id'), 'crossfade never switched');
    await p.ev('playBtn.click()'); await h.W(500);
    assert.strictEqual(await p.ev('decks.every(d=>d.paused)'), true, 'the outgoing deck kept playing');
    assert.strictEqual(await p.ev('xfading'), false);
    assert.strictEqual(await p.ev('Math.round(deckGains[activeDeck].gain.value*100)'), 100, 'current deck is not at full gain');
    await p.ev('playBtn.click()'); await h.W(800);   // resuming plays the new song only
    assert.strictEqual(await p.ev('audio.paused'), false);
    assert.strictEqual(await p.ev('decks[1-activeDeck].paused'), true);
  });

  await t.test('pausing while the incoming song is still starting does not start it', async () => {
    const p = await start();
    await p.ev(`(()=>{ const d=decks[1-activeDeck], pl=d.play.bind(d); d.play=()=>{ const pr=pl(); return new Promise(r=>setTimeout(()=>r(pr),2500)); }; })()`);
    await p.ev('void startCrossfade(lib[1].id,3)');
    await p.ev('playBtn.click()'); await h.W(3500);
    assert.strictEqual(await p.ev('curId===lib[0].id'), true, 'switched songs although paused');
    assert.strictEqual(await p.ev('decks.every(d=>d.paused)'), true, 'a deck is playing although paused');
  });

  await t.test('a refused play() leaves the gains normal and the current song playing', async () => {
    const p = await start();
    await p.ev('decks[1-activeDeck].play=()=>Promise.reject(new Error("blocked"))');
    await p.ev('void startCrossfade(lib[1].id,3)'); await h.W(1500);
    assert.strictEqual(await p.ev('Math.round(deckGains[activeDeck].gain.value*100)'), 100);
    assert.strictEqual(await p.ev('Math.round(deckGains[1-activeDeck].gain.value*100)'), 0);
    assert.strictEqual(await p.ev('curId===lib[0].id&&!audio.paused&&xfading===false'), true);
  });

  await t.test('ReplayGain: the outgoing song keeps its loudness through the switch', async () => {
    const p = await start();
    const r = await p.ev(`(async()=>{
      prefs.rgMode='track'; lib[0].rgDb=-10; lib[1].rgDb=2; recompute(true);
      await new Promise(r=>setTimeout(r,200));
      const before=preNode.gain.value*deckGains[activeDeck].gain.value, out=activeDeck;
      startCrossfade(lib[1].id,12);
      while(curId!==lib[1].id) await new Promise(r=>setTimeout(r,5));
      const worst=[];
      for(let i=0;i<6;i++){ worst.push(preNode.gain.value*deckGains[out].gain.value/before); await new Promise(r=>setTimeout(r,20)); }
      return worst;})()`);
    r.forEach((x) => assert.ok(x > 0.85 && x < 1.05, 'outgoing level jumped to ' + x.toFixed(2) + 'x of its own loudness'));
  });
  await h.close(); t.done();
})();
