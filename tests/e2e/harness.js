// Browser test harness. Serves the repo over HTTP, rewrites app.js on the fly so tests can
// evaluate code inside the app's closure (window.__e), and generates audio fixtures in memory.
// The app's own source is never modified on disk.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };

function serve(overrides) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(f);
    if (p === '/app.js') body = Buffer.from(body.toString().replace(/\ninit\(\);\n\}\)\(\);\s*$/, '\nwindow.__e=s=>eval(s);\ninit();\n})();\n'));
    if (overrides[p]) body = Buffer.from(overrides[p](body.toString()));
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(body);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}/index.html` })));
}

// Mono 16-bit WAV (sine), named .mp3 so the app's file filter accepts it. Chrome sniffs the real format.
function tone(name, seconds = 20, hz = 440) {
  const sr = 8000, n = sr * seconds, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / sr) * 6000), 44 + i * 2);
  return { name, mimeType: 'audio/mpeg', buffer: b };
}
function lrc(name, tag, lines = 19) {
  return { name, mimeType: 'text/plain', buffer: Buffer.from(Array.from({ length: lines }, (_, i) => `[00:${String(i + 1).padStart(2, '0')}.00]${tag} line ${i + 1}`).join('\n')) };
}

async function launch() {
  const { chromium } = require('playwright-core');
  const exe = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((x) => fs.existsSync(x));
  if (!exe) { console.log('skip  no Chrome found (set CHROME_PATH)'); process.exit(0); }
  const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const overrides = {};
  const { srv, url } = await serve(overrides);
  const W = (ms) => new Promise((r) => setTimeout(r, ms));
  async function page(opts = {}) {
    const ctx = await browser.newContext({ serviceWorkers: opts.sw ? 'allow' : 'block', viewport: { width: 390, height: 844 }, ...opts, sw: undefined });
    const p = await ctx.newPage();
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(String(e)));
    await p.route('https://lrclib.net/**', (r) => r.fulfill({ status: 404, body: '', headers: { 'Access-Control-Allow-Origin': '*' } }));
    await p.goto(url);
    await W(1000);
    p.ev = (s) => p.evaluate((x) => window.__e(x), s);
    p.add = async (files) => { await p.setInputFiles('#files', files); await W(2500); };
    return p;
  }
  return { browser, page, url, W, override: (p, fn) => { overrides[p] = fn; }, close: async () => { await browser.close(); srv.close(); } };
}

// Tiny runner: each test is isolated, failures are collected and set the exit code.
function runner(name) {
  const results = [];
  return {
    async test(title, fn) {
      try { await fn(); console.log('ok  ' + title); results.push(true); }
      catch (e) { console.log('FAIL ' + title + '\n     ' + String(e.message).split('\n')[0]); results.push(false); }
    },
    done() { if (results.includes(false)) process.exitCode = 1; console.log(`${name}: ${results.filter(Boolean).length}/${results.length} passed`); },
  };
}
module.exports = { launch, tone, lrc, runner };
