// Run: node tests/e2e/streams.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('streams');
  const setup = async () => {
    const p = await h.page();
    await p.ev(`(async()=>{
      window.__c=[]; SP_.play=(t,s)=>{__c.push(['play',Math.round(s)]);return Promise.resolve();}; SP_.resume=()=>__c.push(['resume']); SP_.pause=()=>__c.push(['pause']);
      SP_.setVolume=v=>__c.push(['vol',v]); SP_.stop=()=>{};
      const rec={source:'spotify',ext:'x1',uri:'spotify:track:x1',name:'spotify:x1',title:'Stream One',artist:'A',album:'',duration:200,art:'',size:0,added:Date.now(),fmt:'Spotify'};
      rec.id=await store.add(rec,null,null); lib.push(rec); window.__id=rec.id; })()`);
    return p;
  };

  await t.test('after a reload, pressing play on a restored streamed song starts it (not a dead resume)', async () => {
    const p = await setup();
    await p.ev('loadTrack(__id,{play:false,pos:30})');
    await p.ev('playBtn.click()'); await h.W(200);
    const c = await p.ev('JSON.stringify(__c)');
    assert.ok(c.includes('["play",30]'), 'play was not started at the saved position: ' + c);
    assert.ok(!c.includes('["resume"]'), 'tried to resume a player that does not exist: ' + c);
  });

  await t.test('streamed songs start at the app volume (and muted stays muted)', async () => {
    const p = await setup();
    await p.ev('prefs.vol=0.3;prefs.muted=false;loadTrack(__id,{play:true})'); await h.W(200);
    assert.ok((await p.ev('JSON.stringify(__c)')).includes('["vol",0.3]'), 'player was not set to 0.3');
    await p.ev('__c.length=0;prefs.muted=true;loadTrack(__id,{play:true})'); await h.W(200);
    assert.ok((await p.ev('JSON.stringify(__c)')).includes('["vol",0]'), 'muted app started a Spotify player at full volume');
  });

  await t.test('the EQ is unlocked again when the streamed song is stopped', async () => {
    const p = await setup();
    await p.ev('loadTrack(__id,{play:false})');
    assert.strictEqual(await p.ev('document.body.classList.contains("stream-dsp")'), true);
    await p.ev('stopCurrent()');
    assert.strictEqual(await p.ev('document.body.classList.contains("stream-dsp")'), false, 'EQ stayed locked');
  });

  await h.close(); t.done();
})();
