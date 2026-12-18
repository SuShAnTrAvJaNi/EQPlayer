const assert = require('assert');
const { launch, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('service worker');
  await t.test('an app update only removes old eqp-v* caches', async () => {
    const p = await h.page({ sw: true }); await h.W(2500);
    await p.evaluate(async () => {
      await (await caches.open('transformers-cache')).put('/model.onnx', new Response('whisper model'));
      await (await caches.open('eqp-ext-v1')).put('/lib.js', new Response('library'));
      await (await caches.open('other-app-v1')).put('/x', new Response('another app'));
      await (await caches.open('eqp-v1')).put('/x', new Response('stale eqp cache'));
    });
    h.override('/sw.js', (s) => s.replace(/const C='eqp-v\d+'/, "const C='eqp-v9999'"));
    await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
    await h.W(2500);
    await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); r.waiting && r.waiting.postMessage('skip'); });
    await h.W(3000);
    const keys = (await p.evaluate(() => caches.keys())).sort();
    assert.ok(keys.includes('transformers-cache'), 'Whisper model cache was deleted: ' + keys);
    assert.ok(keys.includes('other-app-v1'), "another app's cache was deleted: " + keys);
    assert.ok(keys.includes('eqp-ext-v1'), 'library cache was deleted: ' + keys);
    assert.ok(keys.includes('eqp-v9999'), 'new app cache missing: ' + keys);
    assert.ok(!keys.includes('eqp-v1') && !keys.some((k) => /^eqp-v\d+$/.test(k) && k !== 'eqp-v9999'), 'old eqp cache kept: ' + keys);
  });
  await h.close(); t.done();
})();
