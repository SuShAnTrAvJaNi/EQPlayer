/* EQ Player - FLAC and MP4 tag readers, album ordering and M3U playlists.
 * No DOM access: exposed on window.EQMeta and usable in Node unit tests.
 */
(function (g) {
  'use strict';
  const MAX_COVER = 3 * 1024 * 1024;
  const utf8 = (b) => new TextDecoder('utf-8').decode(b);
  const be32 = (b, o) => b[o] * 16777216 + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const le32 = (b, o) => b[o + 3] * 16777216 + (b[o + 2] << 16) + (b[o + 1] << 8) + b[o];
  const str = (b, o, n) => String.fromCharCode.apply(null, b.subarray(o, o + n));
  const read = async (file, a, z) => new Uint8Array(await file.slice(a, z).arrayBuffer());

  // "3", "3/12" -> 3
  const parseNum = (v) => { const n = parseInt(String(v || ''), 10); return n > 0 && n < 10000 ? n : null; };

  function image(bytes) {
    if (!bytes.length || bytes.length > MAX_COVER) return null;
    const type = bytes[0] === 0xFF && bytes[1] === 0xD8 ? 'image/jpeg'
      : bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png'
      : bytes[0] === 0x47 && bytes[1] === 0x49 ? 'image/gif' : '';
    return type ? { type, buf: bytes.slice().buffer } : null;
  }

  function replayGain(out, key, value) {
    const H = g.EQHelpers;
    const rg = H && H.parseReplayGainValue ? H.parseReplayGainValue(key, value) : null;
    if (rg && (rg.kind === 'track' || out.rgDb == null)) out.rgDb = rg.db;
  }

  function vorbisComments(b, out) {
    let p = 4 + le32(b, 0); // skip the vendor string
    if (p + 4 > b.length) return;
    let count = le32(b, p); p += 4;
    while (count-- > 0 && p + 4 <= b.length) {
      const n = le32(b, p); p += 4;
      if (p + n > b.length) break;
      const s = utf8(b.subarray(p, p + n)); p += n;
      const eq = s.indexOf('=');
      if (eq < 1) continue;
      const k = s.slice(0, eq).toUpperCase(), v = s.slice(eq + 1).trim();
      if (!v) continue;
      if (k === 'TITLE') out.title = out.title || v;
      else if (k === 'ARTIST') out.artist = out.artist || v;
      else if (k === 'ALBUM') out.album = out.album || v;
      else if (k === 'ALBUMARTIST' || k === 'ALBUM ARTIST') out.albumArtist = out.albumArtist || v;
      else if (k === 'TRACKNUMBER') out.track = out.track || parseNum(v);
      else if (k === 'DISCNUMBER') out.disc = out.disc || parseNum(v);
      else replayGain(out, k, v);
    }
  }

  function flacPicture(b, out) {
    const kind = be32(b, 0);
    let p = 4;
    p += 4 + be32(b, p);        // mime type
    p += 4 + be32(b, p);        // description
    p += 16;                    // width, height, depth, colours
    const n = be32(b, p); p += 4;
    if (p + n > b.length) return;
    const img = image(b.subarray(p, p + n));
    if (img && (!out.cover || kind === 3)) out.cover = img;
  }

  async function readFlac(file, start, out) {
    let pos = start + 4;
    for (let i = 0; i < 128; i++) {
      const h = await read(file, pos, pos + 4);
      if (h.length < 4) break;
      const type = h[0] & 127, size = (h[1] << 16) | (h[2] << 8) | h[3];
      pos += 4;
      if ((type === 4 || type === 6) && size <= 8 * 1024 * 1024) {
        const body = await read(file, pos, pos + size);
        try { if (type === 4) vorbisComments(body, out); else flacPicture(body, out); } catch (e) { /* damaged block */ }
      }
      pos += size;
      if (h[0] & 128) break;
    }
  }

  // child boxes of an MP4 container held in memory
  function boxes(b) {
    const out = [];
    let p = 0;
    while (p + 8 <= b.length) {
      let size = be32(b, p), head = 8;
      if (size === 1 && p + 16 <= b.length) { size = be32(b, p + 8) * 4294967296 + be32(b, p + 12); head = 16; }
      else if (size === 0) size = b.length - p;
      if (size < head || p + size > b.length) break;
      out.push({ type: str(b, p + 4, 4), body: b.subarray(p + head, p + size) });
      p += size;
    }
    return out;
  }
  const child = (b, type) => { const x = boxes(b).find((c) => c.type === type); return x ? x.body : null; };

  function mp4Items(ilst, out) {
    for (const item of boxes(ilst)) {
      const parts = boxes(item.body);
      const data = parts.find((c) => c.type === 'data');
      if (!data || data.body.length < 8) continue;
      const v = data.body.subarray(8); // type indicator + locale
      const text = () => utf8(v).trim();
      const pair = () => (v.length >= 4 ? parseNum((v[2] << 8) | v[3]) : null);
      if (item.type === '\u00a9nam') out.title = out.title || text();
      else if (item.type === '\u00a9ART') out.artist = out.artist || text();
      else if (item.type === '\u00a9alb') out.album = out.album || text();
      else if (item.type === 'aART') out.albumArtist = out.albumArtist || text();
      else if (item.type === 'trkn') out.track = out.track || pair();
      else if (item.type === 'disk') out.disc = out.disc || pair();
      else if (item.type === 'covr') out.cover = out.cover || image(v);
      else if (item.type === '----') {
        const name = parts.find((c) => c.type === 'name');
        if (name && name.body.length > 4) replayGain(out, utf8(name.body.subarray(4)), text());
      }
    }
  }

  async function readMp4(file, out) {
    let pos = 0;
    for (let i = 0; i < 64 && pos + 8 <= file.size; i++) {
      const h = await read(file, pos, pos + 16);
      if (h.length < 8) break;
      let size = be32(h, 0), head = 8;
      if (size === 1 && h.length >= 16) { size = be32(h, 8) * 4294967296 + be32(h, 12); head = 16; }
      else if (size === 0) size = file.size - pos;
      if (size < head) break;
      if (str(h, 4, 4) === 'moov') {
        if (size > 32 * 1024 * 1024) break;
        const moov = await read(file, pos + head, pos + size);
        const udta = child(moov, 'udta');
        const meta = udta && child(udta, 'meta');
        const ilst = meta && child(meta.subarray(4), 'ilst'); // "meta" starts with version + flags
        if (ilst) mp4Items(ilst, out);
        break;
      }
      pos += size;
    }
  }

  /* Fills the tag fields of `out` from a FLAC or MP4 file. Returns false for any other format. */
  async function readContainerTags(file, out) {
    let start = 0;
    let head = await read(file, 0, 12);
    if (head.length >= 10 && str(head, 0, 3) === 'ID3') { // some FLAC files carry an ID3 tag in front
      start = 10 + (((head[6] & 127) << 21) | ((head[7] & 127) << 14) | ((head[8] & 127) << 7) | (head[9] & 127));
      head = await read(file, start, start + 12);
    }
    if (head.length >= 4 && str(head, 0, 4) === 'fLaC') { await readFlac(file, start, out); return true; }
    if (head.length >= 8 && str(head, 4, 4) === 'ftyp') { await readMp4(file, out); return true; }
    return false;
  }

  const collate = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
  // disc, then track; songs without a number keep filename order after the numbered ones
  function trackOrder(a, b) {
    return (a.disc || 1) - (b.disc || 1) || (a.track || 1e6) - (b.track || 1e6) || collate(a.name || a.title, b.name || b.title);
  }
  const albumOrder = (a, b) => collate(a.album, b.album) || trackOrder(a, b);

  // only file: links are percent-encoded; in a plain path or file name "%20" is literally part of the name
  const normPath = (p) => {
    let s = String(p || '').trim();
    if (/^file:/i.test(s)) {
      s = s.replace(/^file:\/*/i, '');
      try { s = decodeURIComponent(s); } catch (e) { /* a stray % */ }
    }
    return s.replace(/\\/g, '/').normalize('NFC').toLowerCase().split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
  };

  function parseM3u(text) {
    const out = [];
    let title = '';
    for (const raw of String(text || '').replace(/^\ufeff/, '').split(/\r\n|\r|\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#')) {
        const m = line.match(/^#EXTINF:[^,]*,(.*)$/i);
        if (m) title = m[1].trim();
        continue;
      }
      out.push({ path: line, title });
      title = '';
    }
    return out;
  }

  /* Finds each playlist entry in the library: by the longest matching folder path, then by file name,
   * then by the "Artist - Title" line. */
  function matchM3u(entries, tracks) {
    const byName = new Map();
    for (const t of tracks) {
      const k = normPath(t.name);
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push(t);
    }
    const ids = [];
    let missing = 0;
    for (const e of entries) {
      const want = normPath(e.path);
      const parts = want.split('/');
      const found = byName.get(parts[parts.length - 1]) || [];
      let best = null, bestScore = 0;
      for (const t of found) {
        const have = normPath((t.folder ? t.folder + '/' : '') + t.name).split('/');
        let n = 0;
        while (n < have.length && n < parts.length && have[have.length - 1 - n] === parts[parts.length - 1 - n]) n++;
        if (n > bestScore) { best = t; bestScore = n; }
      }
      if (!best && e.title) {
        const want2 = e.title.toLowerCase();
        best = tracks.find((t) => ((t.artist ? t.artist + ' - ' : '') + t.title).toLowerCase() === want2) || null;
      }
      if (best) ids.push(best.id); else missing++;
    }
    return { ids, missing };
  }

  function buildM3u(tracks) {
    const clean = (s) => String(s || '').replace(/[\r\n]+/g, ' ');
    const lines = ['#EXTM3U'];
    for (const t of tracks) {
      lines.push('#EXTINF:' + (t.duration ? Math.round(t.duration) : -1) + ',' + clean((t.artist ? t.artist + ' - ' : '') + t.title));
      lines.push(clean((t.folder ? t.folder + '/' : '') + t.name));
    }
    return lines.join('\n') + '\n';
  }

  g.EQMeta = { parseNum, readContainerTags, trackOrder, albumOrder, parseM3u, matchM3u, buildM3u };
})(typeof window !== 'undefined' ? window : globalThis);
