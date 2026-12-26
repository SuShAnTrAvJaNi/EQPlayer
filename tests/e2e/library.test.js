// Run: node tests/e2e/library.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');

// an ID3v2.3 tag in front of the generated audio
function tagged(name, frames) {
  const parts = Object.entries(frames).map(([id, v]) => {
    const body = Buffer.concat([Buffer.from([0]), Buffer.from(v, 'latin1')]);
    const h = Buffer.alloc(10); h.write(id, 0); h.writeUInt32BE(body.length, 4);
    return Buffer.concat([h, body]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, (body.length >> 7) & 127, body.length & 127]);
  const f = tone(name, 4);
  return { ...f, buffer: Buffer.concat([head, body, f.buffer]) };
}
const album = () => [
  tagged('a.mp3', { TIT2: 'Third', TALB: 'LP', TPE1: 'Guest', TPE2: 'Band', TRCK: '3/3' }),
  tagged('b.mp3', { TIT2: 'First', TALB: 'LP', TPE1: 'Band', TRCK: '1/3' }),
  tagged('c.mp3', { TIT2: 'Second', TALB: 'LP', TPE1: 'Band', TRCK: '2/3' }),
];
const titles = 'queue.map(i=>byId(i).title)';

(async () => {
  const h = await launch(); const t = runner('library');

  await t.test('an album plays in track order and groups under its album artist', async () => {
    const p = await h.page(); await p.add(album());
    await p.ev("setLibTab('artists')");
    assert.deepStrictEqual(await p.ev('[...listEl.querySelectorAll(".grp .t")].map(e=>e.textContent)'), ['Band']);
    await p.ev("setLibTab('albums')");
    await p.ev('listEl.querySelector(".grp .gplay").click()');
    assert.deepStrictEqual(await p.ev(titles), ['First', 'Second', 'Third']);
    assert.deepStrictEqual(p.errors, []);
  });

  await t.test('songs saved without track numbers are re-read once', async () => {
    const p = await h.page(); await p.add(album());
    await p.ev('Promise.all(lib.map(t=>{ delete t.meta; delete t.track; delete t.albumArtist; return store.putTrack(t); }))');
    await p.reload(); await h.W(2000);
    assert.deepStrictEqual(await p.ev('lib.map(t=>t.track)'), [3, 1, 2]);
    assert.strictEqual(await p.ev('lib[0].albumArtist'), 'Band');
  });
  await t.test('a play is counted after half the song, and not by seeking', async () => {
    const p = await h.page(); await p.add([tone('one.mp3', 6), tone('two.mp3', 30)]);
    await p.ev('loadTrack(lib[1].id,{play:true})'); await h.W(700);
    await p.ev('audio.currentTime=28'); await h.W(700);
    assert.ok(!(await p.ev('lib[1].plays')), 'seeking to the end counted as a play');
    await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(5000);
    assert.strictEqual(await p.ev('lib[0].plays'), 1);
    await p.ev("setLibTab('most')");
    assert.match(await p.ev('listEl.querySelector(".track .a").textContent'), /^1 play/);
    await p.reload(); await h.W(1500);
    assert.strictEqual(await p.ev('lib[0].plays'), 1, 'the count was not saved');
    assert.strictEqual(await p.ev('buildBackup().plays.length'), 1);
  });

  await t.test('Recent lists the newest songs first', async () => {
    const p = await h.page(); await p.add([tone('old.mp3', 3)]); await p.add([tone('new.mp3', 3)]);
    await p.ev("setLibTab('recent')");
    assert.deepStrictEqual(await p.ev('libIds.map(i=>byId(i).name)'), ['new.mp3', 'old.mp3']);
  });
  await h.close(); t.done();
})();
