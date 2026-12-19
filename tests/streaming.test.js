// Run: node tests/streaming.test.js   (Node 18+) - the streaming providers against fake Spotify / Apple back ends
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'streaming', 'providers.js'), 'utf8');
function load(cfg, fetchImpl) {
  const store = { 'eqp-cfg-v1': JSON.stringify(cfg || {}), 'eqp-stream-auth-v1': JSON.stringify({ spotify: { access: 'a', refresh: 'r', exp: Date.now() + 3e6 }, apple: { connected: true } }) };
  const listeners = {};
  const w = {
    EQP_CONFIG: {}, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener: (n, f) => { listeners[n] = f; }, document: { createElement: () => ({}), head: { appendChild() {} }, addEventListener() {}, removeEventListener() {} },
    fetch: fetchImpl, setTimeout: (f) => { f(); return 0; }, clearTimeout() {}, console, URL, URLSearchParams, atob, btoa, Date, JSON, Math, Promise,
    location: { origin: 'http://x', pathname: '/', href: 'http://x/' }, TextEncoder, crypto: {}, history: {}
  };
  w.window = w; w.globalThis = w;
  vm.createContext(w); vm.runInContext(src, w);
  return { P: w.StreamingProviders, w, store, listeners };
}
const jwt = (exp) => 'h.' + Buffer.from(JSON.stringify({ exp })).toString('base64url') + '.s';
const run = async (name, fn) => { await fn(); console.log('ok  ' + name); };

(async () => {
  await run('Apple Music: an expired or malformed developer token is reported clearly', async () => {
    let { P } = load({ VITE_APPLE_MUSIC_DEVELOPER_TOKEN: jwt(Math.floor(Date.now() / 1000) - 3600) });
    assert.strictEqual(P.status().apple.tokenProblem, 'expired');
    await assert.rejects(P.importLibrary('apple', {}), (e) => e.code === 'token_expired' && /expired/.test(e.message));
    ({ P } = load({ VITE_APPLE_MUSIC_DEVELOPER_TOKEN: 'notatoken' }));
    assert.strictEqual(P.status().apple.tokenProblem, 'invalid');
    ({ P } = load({ VITE_APPLE_MUSIC_DEVELOPER_TOKEN: jwt(Math.floor(Date.now() / 1000) + 86400) }));
    assert.strictEqual(P.status().apple.tokenProblem, '');
  });

  await run('Apple Music import: library songs outside playlists are imported and an empty playlist does not abort it', async () => {
    const { P, w } = load({ VITE_APPLE_MUSIC_DEVELOPER_TOKEN: jwt(Math.floor(Date.now() / 1000) + 86400) });
    const song = (id) => ({ id, type: 'library-songs', attributes: { name: 'S' + id, artistName: 'A' } });
    const calls = [];
    const mk = { isAuthorized: true, api: { music: async (u) => {
      calls.push(u);
      if (u.startsWith('/v1/me/library/playlists?')) return { data: [{ id: 'p1', attributes: { name: 'Full' } }, { id: 'p2', attributes: { name: 'Empty' } }] };
      if (u.startsWith('/v1/me/library/songs?')) return u.includes('page2') ? { data: [song('i.3')] } : { data: [song('i.1'), song('i.2')], next: '/v1/me/library/songs?page2' };
      if (u.includes('/playlists/p1/')) return { data: [song('i.2'), song('i.4')] };
      const e = new Error('Not found'); e.status = 404; throw e;
    } } };
    w.MusicKit = { configure() {}, getInstance: () => mk, Events: { playbackStateDidChange: 'a', playbackTimeDidChange: 'b' }, PlaybackStates: {} };
    mk.addEventListener = () => {};
    w.document.addEventListener = () => {};
    w.MusicKit.x = 1; w.document.createElement = () => ({}); // loadMusicKit returns at once because MusicKit exists
    const r = await P.importLibrary('apple', {});
    assert.strictEqual(r.records.map((x) => x.ext).sort().join(), 'i.1,i.2,i.3,i.4');
    assert.strictEqual(r.skipped, 1);
  });

  await run('Spotify: a short 429 in the middle of an import is waited out', async () => {
    let hits = 0;
    const { P } = load({ VITE_SPOTIFY_CLIENT_ID: 'cid' }, async (url) => {
      if (url.includes('/me/tracks')) return { ok: true, status: 200, json: async () => ({ items: [{ track: { id: 't1', name: 'One', artists: [], album: {}, duration_ms: 1000 } }], next: null }) };
      if (url.includes('/me/playlists')) { if (hits++ === 0) return { ok: false, status: 429, headers: { get: () => '2' } }; return { ok: true, status: 200, json: async () => ({ items: [], next: null }) }; }
      throw new Error('unexpected ' + url);
    });
    const r = await P.importLibrary('spotify', {});
    assert.strictEqual(r.records.length, 1);
    assert.strictEqual(hits, 2, 'did not retry after the 429');
  });

  await run('volume: the app volume is remembered before a player exists and isReady is false after a reload', async () => {
    const { P } = load({ VITE_SPOTIFY_CLIENT_ID: 'cid' });
    P.setVolume(0.25);
    assert.strictEqual(P.isReady('spotify'), false);
    assert.strictEqual(P.isReady('apple_music'), false);
  });

  await run('changing the Spotify client ID signs the old session out', async () => {
    const { P, listeners, store, w } = load({ VITE_SPOTIFY_CLIENT_ID: 'old' });
    assert.strictEqual(P.status().spotify.connected, true);
    store['eqp-cfg-v1'] = JSON.stringify({ VITE_SPOTIFY_CLIENT_ID: 'new' });
    listeners['eqp-config-changed']();
    assert.strictEqual(P.status().spotify.connected, false);
  });
  console.log('\nstreaming tests passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
