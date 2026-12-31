// Run: node tests/e2e/regressions.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('regressions');

  await t.test('a song that cannot be read does not leave the previous one playing under its name', async () => {
    const p = await h.page(); await p.add([tone('a.mp3'), tone('b.mp3', 20, 550)]);
    await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(800);
    await p.ev('const o=store.blob.bind(store); store.blob=async id=>id===lib[1].id?undefined:o(id)');
    await p.ev('loadTrack(lib[1].id,{play:true})'); await h.W(600);
    assert.strictEqual(await p.ev('audio.paused'), true, 'old song still playing');
    await p.ev('playBtn.click()'); await h.W(400);
    assert.strictEqual(await p.ev('audio.paused'), true, '▶ resumed the old song');
  });

  await t.test('choosing "System default" switches the output back', async () => {
    const p = await h.page();
    await p.ev('window.__sinks=[]; ac.setSinkId=async id=>{window.__sinks.push(id);}');
    await p.ev(`outDev.appendChild(new Option('Speaker','spk')); outDev.value='spk'; outDev.onchange(); outDev.value=''; outDev.onchange()`);
    await h.W(200);
    assert.deepStrictEqual(await p.ev('window.__sinks'), ['spk', '']);
  });

  await t.test('playlist files in a picked folder are not added as songs', async () => {
    const p = await h.page();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eqp-'));
    fs.writeFileSync(path.join(dir, 'song.mp3'), tone('x', 2).buffer);
    fs.writeFileSync(path.join(dir, 'list.m3u'), '#EXTM3U\nsong.mp3\n');
    fs.writeFileSync(path.join(dir, 'list2.m3u8'), '#EXTM3U\nsong.mp3\n');
    await p.setInputFiles('#files', ['song.mp3', 'list.m3u', 'list2.m3u8'].map((n) => path.join(dir, n)));
    await h.W(2500);
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepStrictEqual(await p.ev('lib.map(t=>t.name)'), ['song.mp3']);
  });

  await t.test('linked folders accept .opus like the file picker does', async () => {
    const p = await h.page();
    assert.strictEqual(await p.ev("isAudio({name:'a.opus',type:''})"), true);
  });

  await t.test('removing the up-next song while it is being preloaded does not play it', async () => {
    const p = await h.page(); await p.add([tone('a.mp3', 9), tone('b.mp3', 9, 550), tone('c.mp3', 9, 660)]);
    await p.ev('prefs.gapless=true; prefs.xfade=0; loadTrack(lib[0].id,{play:true})'); await h.W(800);
    await p.ev('window.__b=lib[1].id; audio.currentTime=6.3'); await h.W(700);
    assert.strictEqual(await p.ev('xfading'), true, 'preload did not start');
    await p.ev('askRemove(window.__b); mOk.click()'); await h.W(3500);
    assert.strictEqual(await p.ev('!!byId(curId)'), true, 'current song is one that was removed');
  });

  await t.test('lyrics of a removed song do not come back', async () => {
    const p = await h.page(); await p.add([tone('a.mp3')]);
    await p.ev('setLyricsOn(true); lib[0].lrc="[00:01.00]old words"; loadTrack(lib[0].id,{play:false})'); await h.W(800);
    await p.ev('askRemove(curId); mOk.click()'); await h.W(500);
    await p.ev('lyrBtn.click()'); await h.W(800);
    assert.strictEqual(await p.ev('lyr.lines.length'), 0);
    assert.strictEqual(await p.ev('lyrMsg.textContent'), 'No track loaded');
  });

  await t.test('preset export keeps non-Latin names', async () => {
    const p = await h.page();
    await p.ev(`customPresets['मेरा EQ']={gains:Array(10).fill(0)}; renderPresetSelect('u:मेरा EQ'); window.__dl=''; HTMLAnchorElement.prototype.click=function(){window.__dl=this.download;}; $('#expPreset').onclick()`);
    assert.strictEqual(await p.ev('window.__dl'), 'मेरा EQ.json');
  });

  await t.test('colour theme sliders work from the keyboard', async () => {
    const p = await h.page();
    await p.ev("$('#themeWrap').classList.add('show')"); await h.W(200);
    const before = await p.ev('theme.h');
    await p.focus('#specH'); await p.keyboard.press('ArrowLeft');
    assert.notStrictEqual(await p.ev('theme.h'), before);
    assert.strictEqual(await p.ev("+$('#specH').getAttribute('aria-valuenow')"), await p.ev('theme.h'));
  });

  await t.test('a Spotify player that refuses to connect reports an error instead of hanging', async () => {
    const p = await h.page();
    const r = await p.evaluate(async () => {
      localStorage.setItem('eqp-stream-auth-v1', JSON.stringify({ spotify: { access: 'a', refresh: 'r', exp: Date.now() + 1e6 } }));
      window.Spotify = { Player: class { addListener() {} connect() { return Promise.resolve(false); } disconnect() {} } };
      return Promise.race([
        window.StreamingProviders.play({ source: 'spotify', uri: 'spotify:track:x' }).then(() => 'ok', (e) => e.code),
        new Promise((res) => setTimeout(() => res('hung'), 2000))
      ]);
    });
    assert.strictEqual(r, 'init');
  });

  await h.close(); t.done();
})();
