// Run: npm run test:e2e   (needs Chrome and `npm install`)
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('smoke');
  await t.test('app boots without script errors', async () => {
    const p = await h.page(); assert.deepStrictEqual(p.errors, []);
  });
  await t.test('adding a file puts it in the library and it plays', async () => {
    const p = await h.page(); await p.add([tone('a.mp3')]);
    assert.strictEqual(await p.ev('lib.length'), 1);
    await p.ev('loadTrack(lib[0].id,{play:true})'); await h.W(1500);
    assert.strictEqual(await p.ev('audio.paused'), false);
    assert.deepStrictEqual(p.errors, []);
  });
  await h.close(); t.done();
})();
