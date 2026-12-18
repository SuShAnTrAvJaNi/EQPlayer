const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('lyrics parsing');
  await t.test('word-timed .lrc shows clean lines and honours [offset:] in the app', async () => {
    const p = await h.page();
    const file = { name: 'a.lrc', mimeType: 'text/plain', buffer: Buffer.from('[offset:+2000]\n[00:12.00]<00:12.00>Hello <00:12.60>darkness <00:13.20>my friend\n[00:20.00]Second line') };
    await p.add([tone('a.mp3'), file]);
    await p.ev('openNP();setLyricsOn(true);lyr.open=true;syncLyrUI();lyrEnsure()'); await h.W(2000);
    const lines = await p.ev('lyr.lines.map(l=>[l.t,l.text])');
    assert.deepStrictEqual(lines, [[10, 'Hello darkness my friend'], [18, 'Second line']]);
    const shown = await p.ev('[...document.querySelectorAll(".lyl")].map(e=>e.textContent)');
    assert.ok(shown.every((x) => !/[<>]/.test(x)), 'raw stamps visible: ' + shown);
  });
  await h.close(); t.done();
})();
