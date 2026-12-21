// Run: node tests/e2e/backup.test.js
const assert = require('assert');
const { launch, tone, runner } = require('./harness');
(async () => {
  const h = await launch(); const t = runner('backup');

  await t.test('export has settings, favourites, playlists and no streaming keys', async () => {
    const p = await h.page(); await p.add([tone('a.mp3', 2), tone('b.mp3', 2, 550)]);
    await p.ev(`prefs.vol=0.4;prefs.gapless=true;savePrefs();favs.add(lib[1].id);playlists.push({id:'pl_x',name:'Mix',trackIds:[lib[0].id,lib[1].id]});
      localStorage.setItem('eqp-cfg-v1',JSON.stringify({VITE_SPOTIFY_CLIENT_ID:'secret'}))`);
    const b = JSON.parse(await p.ev('JSON.stringify(buildBackup())'));
    assert.strictEqual(b.app, 'eqplayer-backup');
    assert.strictEqual(b.settings['eqp-prefs'].vol, 0.4);
    assert.strictEqual(b.favs.length, 1); assert.ok(b.favs[0].startsWith('local|b.mp3|'));
    assert.deepStrictEqual(b.playlists.map((x) => [x.name, x.keys.length]), [['Mix', 2]]);
    assert.ok(!JSON.stringify(b).includes('secret'), 'streaming keys leaked into the backup');
  });

  await t.test('restoring replaces settings, merges streams, and finishes favourites when songs are added later', async () => {
    const p = await h.page();   // a fresh library with no songs
    const b = { app: 'eqplayer-backup', version: 1, settings: { 'eqp-prefs': { vol: 0.25, xfade: 4, gapless: true }, 'eqp-presets10': { Mine: { gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } } },
      favs: ['local|b.mp3|32044', 'spotify|abc'], playlists: [{ name: 'Mix', keys: ['local|a.mp3|32044', 'spotify|abc'] }],
      streams: [{ source: 'spotify', ext: 'abc', uri: 'spotify:track:abc', name: 'spotify:abc', title: 'Streamed', artist: 'A', album: '', duration: 100, art: '', size: 0, added: 1, fmt: 'Spotify' }, { source: 'evil', ext: 'x' }] };
    await p.ev('restoreReload=()=>{}');
    await p.ev(`applyBackup(${JSON.stringify(b)})`); await h.W(500);
    assert.strictEqual(await p.ev('lib.filter(isStreamTrack).length'), 1, 'only valid streamed songs are imported');
    assert.strictEqual(await p.ev('JSON.parse(localStorage.getItem("eqp-prefs")).vol'), 0.25);
    assert.strictEqual(await p.ev('playlists.find(x=>x.name==="Mix").trackIds.length'), 1, 'the streamed song is in the playlist already');
    assert.ok(await p.ev('!!restorePending'), 'missing local songs should stay pending');
    // the user adds the music files later: favourites and the playlist fill in by themselves
    const size = 44 + 2 * 8000 * 2;
    await p.add([tone('a.mp3', 2), tone('b.mp3', 2, 550)]);
    await h.W(600);
    assert.strictEqual(await p.ev('(()=>{const b=lib.find(t=>t.name==="b.mp3");return !!b&&favs.has(b.id);})()'), true, 'favourite not restored');
    assert.strictEqual(await p.ev('playlists.find(x=>x.name==="Mix").trackIds.length'), 2, 'playlist not completed');
    assert.strictEqual(await p.ev('restorePending'), null);
  });
  await t.test('importing from the button asks first, and rejects files that are not backups', async () => {
    const p = await h.page(); await p.ev('restoreReload=()=>{}');
    await p.locator('#bkIn').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await h.W(300);
    assert.strictEqual(await p.ev('modal.classList.contains("show")'), false, 'a non-backup opened the restore dialog');
    await p.locator('#bkIn').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'eqplayer-backup', version: 1, settings: { 'eqp-prefs': { vol: 0.5 } } })) });
    await h.W(300);
    assert.ok(await p.ev('modal.classList.contains("show")&&/Restore backup/.test($("#mTitle").textContent)'), 'no confirmation');
    await p.ev('mOk.click()'); await h.W(400);
    assert.strictEqual(await p.ev('JSON.parse(localStorage.getItem("eqp-prefs")).vol'), 0.5);
  });
  await h.close(); t.done();
})();
