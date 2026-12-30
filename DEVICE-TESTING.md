# Real-device test checklist

The automated tests cover logic with generated audio and fake streaming back ends. These checks need a real device or account. Tick them off on at least one iPhone/iPad (Safari and Home Screen app) and one desktop browser.

## Local playback
- [ ] Add 3+ MP3s (one with embedded lyrics, one with a `.lrc` file, one plain). They play, seek, and show cover art.
- [ ] Crossfade on (8 s): the next song fades in; pausing mid-fade silences everything; picking another song mid-fade is respected.
- [ ] Gapless on (Settings, Crossfade off): an album of continuous tracks plays with no audible gap or click. It is best effort: browsers do not guarantee sample-accurate joins.
- [ ] Shuffle: every song plays once before any repeats; Previous goes back to what actually played.
- [ ] Lock screen / headphone buttons: play, pause, next, previous work.
- [ ] Output device picker (Chrome/Edge/Android) switches output; per-device EQ applies.

## EQ and sound
- [ ] iPhone: playback continues with the screen locked, for a whole album, and with the silent switch on.
- [ ] Headphones: crossfeed Light/Medium/Strong narrows hard-panned songs without a click or a level jump.
- [ ] Touch: with Param open, the points on the graph can be dragged without scrolling the page.
- [ ] A/B bypass is clean (no click, no doubled level) at launch and after reload.
- [ ] Switching reverb type has no click. Presets save, ask before replacing, and import with "(2)" on a name clash.
- [ ] Headroom: a +9 dB boost does not clip.

## Spatial Audio (headphones)
- [ ] Without the model: switch on, drag Center and both sides; front, back, left and right are audible.
- [ ] Separate (Light) on a 4-minute song: no crash; note the time.
- [ ] Chrome/Windows with WebGPU: the model downloads once, with progress, and a song separates. Note the time it takes.
- [ ] Each stem sounds like its instrument, without crackle at the 6-second segment joins.
- [ ] Play, pause, seek, next and previous keep the stems in time with the timeline.
- [ ] Airplane mode after a reload: the app opens and a song still separates.
- [ ] iPad: does separation finish without Safari reloading the page? iPhone: the model is not offered.

## Lyrics
- [ ] The caption shows where the lyrics came from (File tags / .lrc file / LRCLIB / AI).
- [ ] LRCLIB lookup on a known song: lines follow the singing. On Bluetooth they are not early.
- [ ] A live recording does not get the studio lyrics (or shows none).
- [ ] Lyrics timing Earlier/Later fixes a constant offset and is remembered after reload.
- [ ] AI fallback: model downloads once, works offline, "Remove downloaded AI model" frees space.

## Spotify (Premium) and Apple Music
- [ ] Connect, import library, play a song; the EQ shows as bypassed.
- [ ] Reload the page, press play on the restored song: it starts at the saved position.
- [ ] Volume slider and mute apply to streamed songs; repeat-one repeats; a song that ends moves on.
- [ ] Sign out stops playback. Apple: an expired token shows a clear message in Settings.

## Backup and shortcuts
- [ ] Export backup, clear data, import backup: settings, presets, favourites and playlists return.
- [ ] Keyboard (desktop): Space, arrows, N/P, M, S, R, ? work and do nothing while typing in a field.

## Accessibility
- [ ] VoiceOver / TalkBack announce toggles as on/off and the open tab as current.
- [ ] Dialogs trap focus and return it on close; focus ring visible with a keyboard.
- [ ] Reduce Motion in the OS turns off animations by default.

## Install and offline
- [ ] Add to Home Screen; airplane mode: the app opens, local songs play, "Update available" appears after a new release.
