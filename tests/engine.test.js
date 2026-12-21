// Run: node tests/engine.test.js   (Node 18+)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

global.window = global;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'lyrics', 'engine.js'), 'utf8'));
const E = window.LyricsEngine;

// ---------- LRC ----------
{
  const lrc = '[ti:Test]\n[offset:500]\n[00:01.00]Hello\n[00:03.50][00:09.25]Chorus line\n[bad line]\n';
  const p = E.parseLrc(lrc);
  // [offset:500] = lyrics appear 0.5 s earlier
  assert.deepStrictEqual(p.map((x) => +x.t.toFixed(2)), [0.5, 3.0, 8.75]);
  assert.strictEqual(p[0].text, 'Hello');
  assert.strictEqual(p[1].text, 'Chorus line');
  assert.strictEqual(p[2].text, 'Chorus line');
  console.log('ok  LRC timestamps, offset tag, multi-stamp lines');
}
{
  assert.strictEqual(E.parseLrc('[offset:+2000]\n[00:10.00]x')[0].t, 8, 'positive offset shows lines earlier');
  assert.strictEqual(E.parseLrc('[offset:-2000]\n[00:10.00]x')[0].t, 12, 'negative offset shows lines later');
  assert.strictEqual(E.parseLrc('[offset:+5000]\n[00:02.00]x')[0].t, 0, 'never before 0');
  assert.strictEqual(E.parseLrc('[00:10.00]say [offset:+2000] here')[0].t, 10, 'offset text inside a lyric is not a tag');
  console.log('ok  LRC offset direction');
}
{
  const p = E.parseLrc('[00:12.00]<00:12.00>Hello <00:12.60>darkness <00:13.20>my friend\n[00:20.00]plain line');
  assert.deepStrictEqual(p, [{ t: 12, text: 'Hello darkness my friend' }, { t: 20, text: 'plain line' }]);
  console.log('ok  enhanced LRC word stamps are stripped');
}

// ---------- ID3 builders ----------
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ss = (n) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const ascii = (s) => [...Buffer.from(s, 'latin1')];
const frameV3 = (id, data) => [...ascii(id), ...u32(data.length), 0, 0, ...data];
const frameV4 = (id, data) => [...ascii(id), ...ss(data.length), 0, 0, ...data];
const tagBytes = (ver, frames) => {
  const body = frames.flat();
  return [...ascii('ID3'), ver, 0, 0, ...ss(body.length), ...body];
};
const toAB = (arr) => new Uint8Array(arr).buffer;
const syltEntries = (pairs) => pairs.flatMap(([text, ms]) => [...ascii(text), 0, ...u32(ms)]);
// SYLT: enc(0) lang(eng) fmt(2=ms) type(1=lyrics) descriptor(empty) entries
const sylt = [0, ...ascii('eng'), 2, 1, 0, ...syltEntries([['Hello ', 1000], ['world', 1500], ['\nNext ', 2000], ['line', 2500]])];
// USLT: enc(0) lang(eng) descriptor(empty) text
const uslt = [0, ...ascii('eng'), 0, ...ascii('Plain line one\nline two')];

// ---------- SYLT (v2.3) ----------
{
  const r = E.parseId3Lyrics(toAB(tagBytes(3, [frameV3('SYLT', sylt), frameV3('USLT', uslt)])));
  assert.deepStrictEqual(r.synced, [{ t: 1, text: 'Hello world' }, { t: 2, text: 'Next line' }]);
  assert.strictEqual(r.plain, 'Plain line one\nline two');
  console.log('ok  ID3 v2.3 SYLT lines + USLT plain');
}

// ---------- USLT only, v2.4 with syncsafe sizes ----------
{
  const r = E.parseId3Lyrics(toAB(tagBytes(4, [frameV4('USLT', uslt)])));
  assert.strictEqual(r.synced, null);
  assert.strictEqual(r.plain, 'Plain line one\nline two');
  console.log('ok  ID3 v2.4 USLT with syncsafe frame size');
}

// ---------- no tags / garbage ----------
{
  const r = E.parseId3Lyrics(toAB([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  assert.strictEqual(r.synced, null);
  assert.strictEqual(r.plain, null);
  console.log('ok  non-ID3 bytes return nothing');
}

// ---------- plain text ----------
{
  const p = E.parsePlain('\n\nfirst\n\nsecond\n\n');
  assert.deepStrictEqual(p.map((x) => x.text), ['first', '', 'second']);
  assert.ok(p.every((x) => x.t === null));
  console.log('ok  plain lyrics trim leading/trailing blanks');
}

// ---------- SYLT line merging directly ----------
{
  const lines = E.sylToLines([{ t: 5, text: 'a' }, { t: 5.5, text: 'b\n' }, { t: 6, text: 'c' }]);
  assert.deepStrictEqual(lines, [{ t: 5, text: 'ab' }, { t: 6, text: 'c' }]);
  console.log('ok  sylToLines breaks on newline');
}
{
  const lines = E.sylToLines([{ t: 1, text: 'First line of the song' }, { t: 5, text: 'Second line here' }, { t: 9, text: 'Third line' }]);
  assert.deepStrictEqual(lines, [{ t: 1, text: 'First line of the song' }, { t: 5, text: 'Second line here' }, { t: 9, text: 'Third line' }]);
  // word-by-word entries without newlines still merge into one line
  assert.deepStrictEqual(E.sylToLines([{ t: 1, text: 'Hel' }, { t: 1.2, text: 'lo ' }, { t: 1.5, text: 'world' }]), [{ t: 1, text: 'Hello world' }]);
  console.log('ok  sylToLines keeps one-line-per-entry tags as separate lines');
}

// ---------- LRCLIB pick: duration must match, synced preferred ----------
{
  const list = [
    { syncedLyrics: '[00:01.00]wrong length', duration: 300 },
    { plainLyrics: 'right length plain', duration: 200.5 },
    { syncedLyrics: '[00:01.00]right', duration: 201 }
  ];
  assert.strictEqual(E.pickBest(list, 200).syncedLyrics, '[00:01.00]right');
  assert.strictEqual(E.pickBest([list[0]], 200), null, 'no near-duration match must not return another recording');
  {
  const three = [{ duration: 202, syncedLyrics: 'a' }, { duration: 200.5, syncedLyrics: 'b' }, { duration: 198, syncedLyrics: 'c' }];
  assert.strictEqual(E.pickBest(three, 200).syncedLyrics, 'b', 'closest duration wins, not the first within tolerance');
  assert.strictEqual(E.pickBest([{ duration: 200, plainLyrics: 'p' }, { duration: 201, syncedLyrics: 's' }], 200).syncedLyrics, 's', 'synced still preferred');
}
{
  // tighter matching: 2 s tolerance, same album preferred, live and studio recordings are not mixed up
  assert.strictEqual(E.pickBest([{ duration: 202.6, syncedLyrics: 'x' }], 200), null, 'more than 2 s away is rejected');
  const recs = [
    { duration: 391, syncedLyrics: 'studio', trackName: 'Pichle Saat Dinon Mein', albumName: 'Rock On' },
    { duration: 392, syncedLyrics: 'live', trackName: 'Pichle Saat Dinon Mein (Live Version)', albumName: 'Rock On Live' }
  ];
  assert.strictEqual(E.pickBest(recs, 391.6, { title: 'Pichle Saat Dinon Mein (Live Version)', album: 'Rock On' }).syncedLyrics, 'live', 'a live file gets the live lyrics');
  assert.strictEqual(E.pickBest(recs, 391.6, { title: 'Pichle Saat Dinon Mein', album: 'Rock On' }).syncedLyrics, 'studio', 'a studio file gets the studio lyrics');
  const alb = [{ duration: 200.9, syncedLyrics: 'other', albumName: 'Greatest Hits' }, { duration: 201.4, syncedLyrics: 'same', albumName: 'The Album' }];
  assert.strictEqual(E.pickBest(alb, 200, { album: 'The Album' }).syncedLyrics, 'same', 'same album breaks a near tie');
}
assert.strictEqual(E.pickBest([list[0]], 0).syncedLyrics, '[00:01.00]wrong length', 'unknown duration accepts first usable');
  console.log('ok  LRCLIB result picking');
}

// ---------- Whisper output clean-up ----------
{
  const segs = E.cleanSegments([
    { t: 3, text: ' Hi there ' }, { t: 4, text: '[Music]' }, { t: 5, text: 'Hi there' },
    { t: 1, text: 'Thank you.' }, { t: 2, text: '' }, { t: 6, text: 'Real line' }
  ]);
  // junk is removed; a line sung again 2 s later is a real repeat and is kept
  assert.deepStrictEqual(segs, [{ t: 3, text: 'Hi there' }, { t: 5, text: 'Hi there' }, { t: 6, text: 'Real line' }]);
  console.log('ok  transcription hallucination filter');
}
{
  const chorus = E.cleanSegments([{ t: 1, text: 'Let it go' }, { t: 5, text: 'Let it go' }, { t: 9, text: 'Let it go' }]);
  assert.strictEqual(chorus.length, 3, 'a chorus repeated three times is kept');
  const loop = E.cleanSegments(Array.from({ length: 12 }, (_, i) => ({ t: 10 + i * 2, text: 'La la la' })));
  assert.strictEqual(loop.length, 3, 'a repetition loop is cut to 3');
  const same = E.cleanSegments([{ t: 4, text: 'Hello' }, { t: 4.3, text: 'Hello' }]);
  assert.strictEqual(same.length, 1, 'duplicate at the same moment is dropped');
  console.log('ok  repeated lines: chorus kept, loops cut');
}
{
  const kept = E.cleanSegments([{ t: 1, text: 'I need' }, { t: 2, text: 'you' }, { t: 3, text: 'tonight' }]);
  assert.deepStrictEqual(kept.map((x) => x.text), ['I need', 'you', 'tonight'], 'a sung "you" between words survives');
  const dropped = E.cleanSegments([{ t: 1, text: 'you' }, { t: 40, text: 'Real line' }, { t: 90, text: 'you' }]);
  assert.deepStrictEqual(dropped.map((x) => x.text), ['Real line'], 'an isolated "you" is a hallucination');
  console.log('ok  lone "you" filter only drops isolated ones');
}

// ---------- Whisper worker: chunk -> segment mapping ----------
{
  const ctx = { self: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'lyrics', 'worker.js'), 'utf8'), ctx);
  const m = (c, o) => JSON.parse(JSON.stringify(ctx.mapChunks(c, o)));   // plain objects: the worker ran in another vm realm
  assert.deepStrictEqual(m([{ timestamp: [0, 2], text: 'a' }, { timestamp: [2.5, 4], text: 'b' }], 30), [{ t: 30, text: 'a' }, { t: 32.5, text: 'b' }]);
  assert.deepStrictEqual(m([{ timestamp: [0, 2], text: 'a' }, { timestamp: [null, 5], text: 'b' }], 30).map((x) => x.t), [30, 32], 'null start continues from the previous end');
  assert.deepStrictEqual(m([{ timestamp: [null, null], text: 'x' }], 30), [], 'no usable time: skipped, not pinned to the window start');
  assert.deepStrictEqual(m([{ text: 'x' }], 0), []);
  console.log('ok  worker chunk timestamps');
}

// ---------- Parametric EQ Helpers, ReplayGain & USB Folder Tree ----------
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'dsp', 'helpers.js'), 'utf8'));
const H = window.EQHelpers;

{
  assert.strictEqual(H.formatFreq(62), '62');
  assert.strictEqual(H.formatFreq(1000), '1k');
  assert.strictEqual(H.formatFreq(2500), '2.5k');
  assert.strictEqual(H.formatFreq(16000), '16k');
  console.log('ok  formatFreq');
}

{
  const aeq = [
    '# Sample AutoEQ ParametricEQ.txt',
    'Preamp: -6.2 dB',
    'Filter 1: ON LSC Fc 105 Hz Gain 4.8 dB Q 0.71',
    'Filter 2: OFF PK Fc 200 Hz Gain 5.0 dB Q 1.0',
    'Filter 3: ON PK Fc 1000 Hz Gain -2.4 dB Q 2.1',
    'Filter 4: ON HSC Fc 10000 Hz Gain 3.0 dB Q 0.7'
  ].join('\n');
  const parsed = H.parseAutoEqText(aeq);
  assert.ok(parsed);
  assert.strictEqual(parsed.pre, -6.2);
  assert.strictEqual(parsed.auto, false);
  assert.strictEqual(parsed.gains.length, 10);
  const idx105 = parsed.freqs.indexOf(105);
  const idx1k = parsed.freqs.indexOf(1000);
  const idx10k = parsed.freqs.indexOf(10000);
  assert.ok(idx105 >= 0 && idx1k >= 0 && idx10k >= 0);
  assert.strictEqual(parsed.types[idx105], 'lowshelf');
  assert.strictEqual(parsed.gains[idx105], 4.8);
  assert.strictEqual(parsed.qs[idx105], 0.71);
  assert.strictEqual(parsed.types[idx1k], 'peaking');
  assert.strictEqual(parsed.gains[idx1k], -2.4);
  assert.strictEqual(parsed.types[idx10k], 'highshelf');
  assert.ok(!parsed.freqs.includes(200), 'OFF filter must be ignored');

  // More than 10 filters keeps top 10 by |gain| sorted by frequency
  const many = Array.from({ length: 12 }, (_, i) => `Filter ${i + 1}: ON PK Fc ${50 * (i + 1)} Hz Gain ${(i + 1) * 0.5} dB Q 1.4`).join('\n');
  const parsedMany = H.parseAutoEqText(many);
  assert.strictEqual(parsedMany.gains.length, 10);
  assert.ok(!parsedMany.freqs.includes(50) && !parsedMany.freqs.includes(100));
  console.log('ok  parseAutoEqText');
}

{
  const singleJson = JSON.stringify({
    name: 'Studio Target',
    gains: [1, 2, 0, 0, -1, 0, 1, 2, 3, 1],
    freqs: [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    qs: [0.8, 1.4, 1.4, 1.4, 2.0, 1.4, 1.4, 1.4, 1.4, 0.7],
    types: ['lowshelf', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'peaking', 'highshelf'],
    pre: -3.0
  });
  const res1 = H.parsePresetImport(singleJson, 'ignored.json');
  assert.strictEqual(res1.length, 1);
  assert.strictEqual(res1[0].name, 'Studio Target');
  assert.strictEqual(res1[0].preset.types[0], 'lowshelf');

  const bundleJson = JSON.stringify({
    presets: {
      Warm: { gains: [3, 2, 1, 0, 0, 0, -1, -1, -2, -2] },
      Bright: { gains: [-1, 0, 0, 0, 0, 1, 2, 3, 3, 2] }
    }
  });
  const res2 = H.parsePresetImport(bundleJson, 'bundle.json');
  assert.strictEqual(res2.length, 2);
  assert.strictEqual(res2[0].name, 'Warm');
  assert.strictEqual(res2[1].preset.freqs.length, 10);

  const res3 = H.parsePresetImport('Filter 1: ON PK Fc 440 Hz Gain 2.5 dB Q 1.2', 'HD600.txt');
  assert.strictEqual(res3.length, 1);
  assert.strictEqual(res3[0].name, 'HD600');
  console.log('ok  parsePresetImport (single JSON, bundle JSON, AutoEQ txt)');
}

{
  assert.deepStrictEqual(H.parseReplayGainValue('REPLAYGAIN_TRACK_GAIN', '-5.42 dB'), { kind: 'track', db: -5.42 });
  assert.deepStrictEqual(H.parseReplayGainValue('replaygain_album_gain', '+1.5 dB'), { kind: 'album', db: 1.5 });
  assert.deepStrictEqual(H.parseReplayGainValue('R128_TRACK_GAIN', '-1280'), { kind: 'track', db: 0 });
  assert.strictEqual(H.parseReplayGainValue('COMMENT', 'hello'), null);

  // Quiet sine/square wave boosted toward -14 dB RMS without clipping -1 dBFS peak
  const quiet = new Float32Array(1000).fill(0.05); // -26.02 dB
  const boost = H.computeLoudnessGainDb([quiet], -14);
  assert.ok(boost > 11 && boost <= 12, 'quiet signal should be boosted safely');

  const hot = new Float32Array(1000).fill(0.95);
  const cut = H.computeLoudnessGainDb([hot], -14);
  assert.ok(cut < 0, 'hot signal should be attenuated');
  console.log('ok  ReplayGain & computeLoudnessGainDb');
}

{
  const tracks = [
    { id: 1, name: '02.mp3', folder: 'USB_DRIVE/Rock/CD2' },
    { id: 2, name: '01.mp3', folder: 'USB_DRIVE/Rock/CD1' },
    { id: 3, name: '03.mp3', folder: 'USB_DRIVE/Rock' },
    { id: 4, name: 'intro.mp3', folder: 'USB_DRIVE' },
    { id: 5, name: 'loose.mp3', folder: '' }
  ];

  const root = H.listFolderLevel(tracks, []);
  assert.strictEqual(root.folders.length, 1);
  assert.strictEqual(root.folders[0].name, 'USB_DRIVE');
  assert.strictEqual(root.folders[0].trackCount, 4);
  assert.strictEqual(root.folders[0].subfolderCount, 1);
  assert.deepStrictEqual(root.files.map((x) => x.id), [5]);

  const rock = H.listFolderLevel(tracks, ['USB_DRIVE', 'Rock']);
  assert.deepStrictEqual(rock.folders.map((f) => f.name), ['CD1', 'CD2']);
  assert.deepStrictEqual(rock.files.map((f) => f.id), [3]);

  const allInRock = H.tracksInFolder(tracks, ['USB_DRIVE', 'Rock']);
  assert.deepStrictEqual(allInRock.map((t) => t.id), [3, 2, 1]);
  console.log('ok  USB folder tree navigation & sorting');
}

// ---------- review-fix regressions ----------
{
  // unknown duration must not guess between several recordings
  const two = [{ syncedLyrics: '[00:01.00]a', duration: 100 }, { syncedLyrics: '[00:01.00]b', duration: 300 }];
  assert.strictEqual(E.pickBest(two, 0), null, 'ambiguous results without a duration are rejected');
  assert.strictEqual(E.pickBest([two[1]], 0).syncedLyrics, '[00:01.00]b', 'a single candidate is still accepted');

  // malformed JSON is reported instead of silently becoming "unrecognized"
  assert.throws(() => H.parsePresetImport('{ "gains": [1,2,', 'broken.json'), (e) => e.code === 'bad-json');
  assert.strictEqual(H.parsePresetImport('just some text', 'x.txt'), null);

  // control characters are stripped from bundle preset names too
  const bundle = JSON.stringify({ 'Wa\u0007rm': { gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } });
  assert.strictEqual(H.parsePresetImport(bundle, 'b.json')[0].name, 'Warm');
  console.log('ok  review-fix regressions (pickBest, bad JSON, bundle names)');
}

console.log('\nall engine tests passed');
