// Run: node tests/e2e/queue.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('queue');
  const setup = async () => {
    const p = await h.page();
    await p.add(['a', 'b', 'c', 'd', 'e'].map((n) => tone(n + '.mp3', 3, 440)));
    await p.ev('queue=lib.map(t=>t.id);qsrc="custom";prefs.shuffle=true;prefs.repeat=0;curId=queue[0];shufRef=null;shufSync()');
    return p;
  };
  // advance like the player does: ask for the next song, then make it current
  const step = (p) => p.ev('(()=>{const a=nextId(1),b=nextId(1); if(a!==b) return "unstable"; if(a==null) return null; curId=a; shufNote(a); return a;})()');

  await t.test('shuffle plays every song once, then stops (repeat off)', async () => {
    const p = await setup(); const seen = [await p.ev('curId')];
    for (let i = 0; i < 4; i++) { const n = await step(p); assert.notStrictEqual(n, 'unstable', 'peek and real next disagree'); assert.ok(!seen.includes(n), 'song repeated within a round'); seen.push(n); }
    assert.strictEqual(await step(p), null, 'should end after every song was played');
  });

  await t.test('shuffle with repeat-all starts a new round without an immediate repeat', async () => {
    const p = await setup(); await p.ev('prefs.repeat=1');
    let last = await p.ev('curId');
    for (let i = 0; i < 12; i++) { const n = await step(p); assert.ok(n && n !== last, 'same song twice in a row'); last = n; }
  });

  await t.test('Previous in shuffle goes back to what was actually played', async () => {
    const p = await setup(); const a = await p.ev('curId'); const b = await step(p); const c = await step(p);
    assert.strictEqual(await p.ev('nextId(-1)'), b);
    await p.ev(`curId=${b};shufNote(${b})`);
    assert.strictEqual(await p.ev('nextId(-1)'), a);
    assert.strictEqual(await p.ev('nextId(1)'), c, 'going forward again should not re-roll');
  });

  await t.test('removing songs from the queue keeps Next/Prev slots right', async () => {
    const p = await setup(); await p.ev('prefs.shuffle=false;curId=queue[2];curSlot=null');
    const ids = await p.ev('queue.slice()');
    await p.ev('qRemoveAt(2)');                    // the playing song leaves the queue
    assert.strictEqual(await p.ev('nextId(1)'), ids[3]);
    await p.ev('qRemoveAt(0)');                    // an earlier song leaves: the slot shifts
    assert.strictEqual(await p.ev('nextId(1)'), ids[3], 'Next skipped or repeated a song');
    assert.strictEqual(await p.ev('nextId(-1)'), ids[1]);
  });
  await h.close(); t.done();
})();
