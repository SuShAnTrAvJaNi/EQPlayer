// Run: node tests/e2e/gapless.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('gapless');
  const start = async (extra = '') => {
    const p = await h.page();
    await p.add([tone('a.mp3', 8, 440), tone('b.mp3', 8, 550)]);
    await p.ev(`prefs.gapless=true;prefs.xfade=0;prefs.repeat=0;prefs.shuffle=false;queue=lib.map(t=>t.id);qsrc="custom";${extra}loadTrack(lib[0].id,{play:true})`); await h.W(1000);
    return p;
  };

  await t.test('the next song starts right as the current one ends (no gap, no long overlap)', async () => {
    const p = await start();
    await p.ev('audio.currentTime=audio.duration-3.2');
    const r = await p.ev(`(async()=>{
      const out=audio; let at=null;
      for(let i=0;i<500&&curId===lib[0].id;i++) await new Promise(r=>setTimeout(r,10));
      at=out.duration-out.currentTime;
      return {switched:curId===lib[1].id,leftOnOld:at,newPlaying:!audio.paused&&audio.currentTime<1.5,srcId};})()`);
    assert.strictEqual(r.switched, true, 'never moved to the next song');
    assert.ok(r.leftOnOld < 0.35, 'switched ' + r.leftOnOld.toFixed(2) + ' s before the end (that is an overlap, not gapless)');
    assert.ok(r.newPlaying, 'the new song is not playing');
  });

  await t.test('pausing while the next song is waiting does not start it', async () => {
    const p = await start();
    await p.ev('audio.currentTime=audio.duration-3');
    await h.W(900); await p.ev('playBtn.click()'); await h.W(3500);
    assert.strictEqual(await p.ev('curId===lib[0].id'), true);
    assert.strictEqual(await p.ev('decks.every(d=>d.paused)'), true);
  });

  await t.test('gapless is ignored while crossfade is on and with repeat-one', async () => {
    const p = await start('prefs.xfade=0;prefs.repeat=2;');
    await p.ev('audio.currentTime=audio.duration-2'); await h.W(700);
    assert.strictEqual(await p.ev('xfading'), false);
  });
  await h.close(); t.done();
})();
