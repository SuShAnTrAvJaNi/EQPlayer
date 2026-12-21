// Run: node tests/e2e/shortcuts.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('shortcuts');
  const start = async () => {
    const p = await h.page(); await p.add([tone('a.mp3', 20), tone('b.mp3', 20, 550)]);
    await p.ev('prefs.shuffle=false;prefs.repeat=0;prefs.muted=false;queue=lib.map(t=>t.id);qsrc="custom";loadTrack(lib[0].id,{play:true})'); await h.W(1200);
    await p.ev('document.activeElement&&document.activeElement.blur()');
    return p;
  };

  await t.test('space, arrows, N/P, M, S, R do what the help says', async () => {
    const p = await start();
    await p.keyboard.press('Space'); await h.W(200);
    assert.strictEqual(await p.ev('audio.paused'), true);
    await p.keyboard.press('Space'); await h.W(300);
    assert.strictEqual(await p.ev('audio.paused'), false);
    const t0 = await p.ev('audio.currentTime');
    await p.keyboard.press('ArrowRight'); await h.W(200);
    assert.ok(Math.abs((await p.ev('audio.currentTime')) - (t0 + 5.2)) < 1, 'ArrowRight did not seek +5 s');
    await p.keyboard.press('ArrowLeft'); await h.W(200);
    assert.ok((await p.ev('audio.currentTime')) < t0 + 3, 'ArrowLeft did not seek back');
    await p.ev('vol.value=0.5;vol.oninput()'); await p.keyboard.press('ArrowUp');
    assert.ok(Math.abs((await p.ev('+vol.value')) - 0.55) < 0.001, 'ArrowUp volume');
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    assert.ok(Math.abs((await p.ev('+vol.value')) - 0.45) < 0.001, 'ArrowDown volume');
    await p.keyboard.press('s'); assert.strictEqual(await p.ev('prefs.shuffle'), true);
    await p.keyboard.press('r'); assert.strictEqual(await p.ev('prefs.repeat'), 1);
    await p.keyboard.press('m'); assert.strictEqual(await p.ev('prefs.muted'), true);
    await p.ev('prefs.shuffle=false'); await p.keyboard.press('n'); await h.W(700);
    assert.strictEqual(await p.ev('curId===lib[1].id'), true, 'N did not go to the next song');
  });

  await t.test('shortcuts do nothing while typing in a field or when a dialog is open', async () => {
    const p = await start();
    await p.ev('document.querySelector("#nav [data-t=search]").click()'); await h.W(300);
    await p.locator('#search').focus(); await p.keyboard.type('s r n ');
    assert.strictEqual(await p.ev('prefs.shuffle'), false); assert.strictEqual(await p.ev('curId===lib[0].id'), true);
    assert.strictEqual(await p.ev('$("#search").value'), 's r n ');
    await p.ev('$("#search").blur();showModal({title:"X",text:"y",ok:"OK"})'); await h.W(200);
    await p.keyboard.press('s'); assert.strictEqual(await p.ev('prefs.shuffle'), false);
  });

  await t.test('? shows the shortcut list', async () => {
    const p = await start();
    await p.keyboard.press('?'); await h.W(300);
    assert.ok(await p.ev('modal.classList.contains("show")&&/Space/.test($("#mText").textContent)'));
  });
  await h.close(); t.done();
})();
