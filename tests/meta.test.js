// Run: node tests/meta.test.js   (Node 18+)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

global.window = global;
for (const f of ['dsp/helpers.js', 'library/meta.js']) vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'));
const M = window.EQMeta;

const be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const JPG = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]);
const blank = () => ({ title: '', artist: '', album: '', albumArtist: '', track: null, disc: null, cover: null, rgDb: null });
const read = async (buf) => { const out = blank(); const ok = await M.readContainerTags(new Blob([buf]), out); return { ok, out }; };

function flac() {
  const c = ['TITLE=Sonata', 'ARTIST=Ana', 'album=Études', 'ALBUMARTIST=Various', 'TRACKNUMBER=3/12', 'DISCNUMBER=2', 'REPLAYGAIN_TRACK_GAIN=-6.5 dB'].map((s) => Buffer.from(s));
  const vc = Buffer.concat([le(3), Buffer.from('enc'), le(c.length), ...c.flatMap((s) => [le(s.length), s])]);
  const pic = Buffer.concat([be(3), be(10), Buffer.from('image/jpeg'), be(0), Buffer.alloc(16), be(JPG.length), JPG]);
  const block = (type, body, last) => Buffer.concat([Buffer.from([type | (last ? 128 : 0)]), be(body.length).subarray(1), body]);
  return Buffer.concat([Buffer.from('fLaC'), block(0, Buffer.alloc(34)), block(4, vc), block(6, pic, true), Buffer.alloc(64)]);
}

const box = (type, ...body) => { const b = Buffer.concat(body); return Buffer.concat([be(b.length + 8), Buffer.from(type, 'latin1'), b]); };
const data = (v, kind = 1) => box('data', be(kind), be(0), v);
function m4a() {
  const text = (k, v) => box(k, data(Buffer.from(v)));
  const ilst = box('ilst',
    text('\u00a9nam', 'Nocturne'), text('\u00a9ART', 'Ben'), text('\u00a9alb', 'Night'), text('aART', 'Ben Trio'),
    box('trkn', data(Buffer.from([0, 0, 0, 7, 0, 9, 0, 0]), 0)), box('disk', data(Buffer.from([0, 0, 0, 1, 0, 1]), 0)),
    box('covr', data(JPG, 13)),
    box('----', box('mean', be(0), Buffer.from('com.apple.iTunes')), box('name', be(0), Buffer.from('replaygain_track_gain')), data(Buffer.from('-3.2 dB'))));
  const moov = box('moov', box('mvhd', Buffer.alloc(100)), box('udta', box('meta', be(0), box('hdlr', Buffer.alloc(25)), ilst)));
  return Buffer.concat([box('ftyp', Buffer.from('M4A '), be(0)), box('mdat', Buffer.alloc(5000)), moov]); // moov at the end
}

(async () => {
  {
    const { ok, out } = await read(flac());
    assert.ok(ok);
    assert.deepStrictEqual([out.title, out.artist, out.album, out.albumArtist, out.track, out.disc, out.rgDb], ['Sonata', 'Ana', 'Études', 'Various', 3, 2, -6.5]);
    assert.strictEqual(out.cover.type, 'image/jpeg');
    console.log('ok  FLAC tags, numbers, ReplayGain and cover');
  }
  {
    const id3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 10]), Buffer.alloc(10)]);
    assert.strictEqual((await read(Buffer.concat([id3, flac()]))).out.title, 'Sonata');
    console.log('ok  FLAC with an ID3 tag in front');
  }
  {
    const { ok, out } = await read(m4a());
    assert.ok(ok);
    assert.deepStrictEqual([out.title, out.artist, out.album, out.albumArtist, out.track, out.disc, out.rgDb], ['Nocturne', 'Ben', 'Night', 'Ben Trio', 7, 1, -3.2]);
    assert.strictEqual(out.cover.buf.byteLength, JPG.length);
    console.log('ok  M4A tags with moov after the audio');
  }
  {
    assert.strictEqual((await read(Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000plain mp3'))).ok, false);
    for (const cut of [20, 60, 120]) await read(flac().subarray(0, cut));
    for (const cut of [20, 200, 5100]) await read(m4a().subarray(0, cut));
    console.log('ok  other formats are left to ID3; truncated files do not throw');
  }
  {
    const t = (name, track, disc) => ({ name, track, disc });
    const v = [t('z.mp3', 2, 1), t('b.mp3', null, 1), t('a.mp3', 1, 2), t('y.mp3', 10, 1), t('a10.mp3', null, null), t('a9.mp3', null, null), t('x.mp3', 1, null)];
    assert.deepStrictEqual(v.sort(M.trackOrder).map((x) => x.name), ['x.mp3', 'z.mp3', 'y.mp3', 'a9.mp3', 'a10.mp3', 'b.mp3', 'a.mp3']);
    console.log('ok  album order: disc, track, then filename');
  }
  {
    const e = M.parseM3u('\ufeff#EXTM3U\r\n#EXTINF:12,Ana - Sonata\r\nC:\\Music\\LP\\01%20x.mp3\r\n\r\nfile:///home/u/Music/Other/a%20b.mp3\n#EXTINF:-1,Ben - Night\nmoved.flac\ngone.mp3\n');
    assert.strictEqual(e.length, 4);
    const lib = [
      { id: 1, name: '01%20x.mp3', folder: 'Else', title: 'x' }, { id: 2, name: '01%20x.mp3', folder: 'Music/LP', title: 'x' },
      { id: 3, name: 'a b.mp3', folder: 'Other', title: 'ab' }, { id: 4, name: 'renamed.flac', artist: 'Ben', title: 'Night' },
    ];
    assert.deepStrictEqual(M.matchM3u(e, lib), { ids: [2, 3, 4], missing: 1 });
    const back = M.parseM3u(M.buildM3u([{ folder: 'Music/LP', name: 't.mp3', artist: 'A', title: 'T\nU' }]));
    assert.deepStrictEqual(back, [{ path: 'Music/LP/t.mp3', title: 'A - T U' }]);
    console.log('ok  M3U parse, match by path, name or title, and write');
  }
  console.log('\nall tag tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
