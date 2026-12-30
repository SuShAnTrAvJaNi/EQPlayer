# EQPlayer

A parametric EQ music player that runs in the browser as a Progressive Web App.
Local MP3s go through a Web Audio EQ, reverb and Headroom chain. Synced lyrics come from the file, a `.lrc` file, LRCLIB, or optional on-device Whisper.

Live site: https://sushantravjani.github.io/EQPlayer/

## Files

| File | What it is |
| --- | --- |
| `index.html` | Markup and layout |
| `styles.css` | All styling (Liquid Glass look, themes, motion switch) |
| `app.js` | The player: audio graph, library, queue, Settings, import |
| `library/meta.js` | FLAC and M4A tag readers, album ordering |
| `config.js` | Build-time settings (client IDs, model name, URLs) |
| `lyrics/engine.js` | Lyrics pipeline: ID3 SYLT/USLT, `.lrc`, LRCLIB, Whisper hand-off |
| `lyrics/translator.js`, `lyrics/translator-worker.js` | Optional offline Hindi/English translator (Helsinki-NLP OPUS-MT) |
| `lyrics/translit.js` | Devanagari and Latin letter conversion for the translator |
| `lyrics/worker.js` | Web Worker that runs Whisper with Transformers.js |
| `spatial/spatial.js`, `spatial/core.js` | Spatial Audio tab: soundstage, HRTF panners, model cache |
| `spatial/demucs.mjs`, `spatial/separator-worker.mjs` | On-device HTDemucs stem separation (processing adapted from [demucs-web](https://github.com/timcsy/demucs-web), MIT) |
| `spatial/stem-worklet.js` | AudioWorklet that plays the four stems in sample sync |
| `streaming/providers.js` | Spotify (PKCE, Web Playback SDK) and Apple Music (MusicKit JS) |
| `sw.js` | Service worker: offline cache, update prompt |
| `manifest.json`, `icon-*.png` | Home Screen install |
| `tests/engine.test.js` | Node unit tests: lyrics parsers and matcher, AutoEQ and preset import, ReplayGain, folder navigation |
| `tests/streaming.test.js` | Node tests for the Spotify / Apple Music providers against fake back ends |
| `DEVICE-TESTING.md` | Checklist for what only a real device or account can verify |
| `tests/e2e/` | Browser regression tests (Playwright + Chrome) with a small harness |

## Run it

Any static server works. From the folder:

    python3 -m http.server 8765 --bind 127.0.0.1

Then open http://127.0.0.1:8765/index.html. Service workers need `https` or `localhost`.

## Add it to the iPhone or iPad Home Screen

Open the site in Safari, tap Share, then Add to Home Screen. Updates arrive through the "Update available" button; the app does not reload by itself.

## Streaming keys (optional)

Spotify and Apple Music need your own developer keys. Enter them in Settings, then tap "Save keys on this device". They are stored only in this browser (`localStorage`, key `eqp-cfg-v1`). You can also put them in `config.js`:

- `VITE_SPOTIFY_CLIENT_ID`: a Spotify app client ID. Add the app's URL as a redirect URI.
- `VITE_APPLE_MUSIC_DEVELOPER_TOKEN`: a MusicKit developer token (JWT) signed with your Apple key.

Streamed tracks play through Spotify's or Apple's own player, so the EQ does not process them. Playback needs a Premium or Apple Music subscription.

## Lyrics

Lyrics are off by default; turn them on in the Lyrics panel. The order of lookup is:

1. Lyrics embedded in the MP3 (ID3 `SYLT` or `USLT`), or a `.lrc` file added with the MP3.
2. LRCLIB, matched by title, artist, album and length (within 2 s). Of several matches it prefers the same album and the same kind of recording (live or studio), then the closest length. The lyrics view shows which recording matched.
3. Whisper, only if the AI option is on. The model downloads once (about 40–45 MB for `Xenova/whisper-tiny.en`, quantised) and is then kept in the browser's Cache Storage, so it runs offline.

## Spatial Audio

The **Spatial** tab places sound around your head with Web Audio HRTF panners. Use headphones. It feeds the normal preamp, EQ, reverb and limiter, and is off after every reload.

- **Without the model:** the stereo mix is split into Center, Left side and Right side, which you can drag around.
- **Light separation:** no download. Signal processing (`spatial/lite.mjs`) makes approximate Vocals, Drums, Bass and Other stems, with some bleed.
- **With the model (optional, heavy):** HTDemucs splits the current song into Vocals, Drums, Bass and Other (strings are part of Other). Each starts where it sat in the mix.
- **Model:** 92 MB with WebGPU and `shader-f16`, otherwise 180 MB, plus a 21 MB runtime. It is kept in Cache Storage; **Clear Cached Model** removes it. Without WebGPU separation is very slow. iPhone uses the no-model mode; iPad is experimental.
- Separated stems are kept in memory for one song only, and are made again after a reload. They follow the playback rate without pitch correction.
- Headphone crossfeed (EQ & DSP) is best left off while Spatial is on.

## Offline translator

Settings → Offline translator downloads Hindi→English and English→Hindi models (about 235 MB, optional). After that a Translate button appears in the lyrics view. It runs on the device and works offline. Romanised Hindi is converted to Devanagari first, which is a best guess.

## Tests

    npm run lint      # syntax-checks every .js file (new files are picked up automatically)
    npm test          # fast Node unit tests (no dependencies)
    npm install       # once, for the browser tests
    npm run test:e2e  # browser regression tests; needs Chrome (set CHROME_PATH if it is not in a standard place)

These also run on every push through GitHub Actions (`.github/workflows/test.yml`).

The e2e tests run the real app in headless Chrome with generated audio files and a stubbed LRCLIB. They cover the service worker caches, the lyrics view and parsers, crossfade, queue and shuffle, settings and presets, the EQ/DSP chain, streaming playback logic (with the providers faked) and accessibility. Real Spotify and Apple playback, real LRCLIB calls and Whisper speed need a real device and account.

## Notes

- Playlists can be exported as `.m3u8` (local songs only) and imported from `.m3u` / `.m3u8`. Import matches entries to songs already in the library by path, file name, or the `Artist - Title` line.

- Library → **Recent** lists the last 100 songs added. **Most Played** counts a song once half of it (or 4 minutes) has been heard; the counts are part of Backup.

- **Headphone crossfeed** (EQ & DSP → Tone) feeds a little of each channel to the other ear, low-passed and slightly delayed. It is off by default and saved with presets.
- On iPhone and iPad the app asks Safari for a music playback session (`navigator.audioSession`, where supported), so the silent switch should not mute it. This needs checking on a real device.

- With **Param** open, drag the points on the graph to set each band's frequency and gain. The mouse wheel changes Q.

- Each parametric band can be a peak, low or high shelf, high or low pass, or notch. Pass and notch filters have no gain, so their fader is inactive. AutoEQ `HP`, `HPQ`, `LP`, `LPQ` and `NO` lines import too.

- Tags are read from MP3 (ID3), FLAC and M4A files. Albums play by disc and track number; songs without a number follow in filename order. Artists are grouped by album artist when the file has one. Songs added by an older version are re-read once, in the background.

- Reset (in the EQ panel) resets the EQ settings only. Use Clear all in the library to remove songs.
- ReplayGain: Auto uses the value in the file's tag and measures only songs without one; Always Scan uses the app's own measurement (average level, not true LUFS). The tag value is never overwritten.
- Keyboard (desktop): Space play/pause, ← → seek 5 s, ↑ ↓ volume, N/P next/previous (also Shift+→/←), M mute, S shuffle, R repeat, L lyrics, F favourite, ? shows this list. They do nothing while you type in a field or while a dialog is open.
- Settings → Backup exports one JSON file (settings, EQ, presets, favourites, playlists, streamed songs; never your streaming keys or music files) and restores it. Favourites and playlist entries for songs that are not in the library yet fill in when you add the files.
- Saving or importing an EQ preset never silently replaces one with the same name.
- Settings → Lyrics has a button that removes the downloaded Whisper model from the browser.
- The audio output picker works where the browser supports `setSinkId` (Chrome, Edge, Android). On iPhone and iPad, use AirPlay from Control Center.
