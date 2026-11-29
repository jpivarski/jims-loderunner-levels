# Jim's Levels — phone edition

A personal, sideloaded Android build of the game in this repository. It is
**not** the web version: `../index.html` is left exactly as it is, and this app
carries its own fork of the engine in `app/src/main/assets/`:

| file | what it is |
|---|---|
| `index.html`, `style.css` | the three screens: game (always landscape), collections and levels (always portrait) |
| `engine.js` | physics, guard AI, sound — forked from `../index.html` — plus new 10×11 Apple ][-style art |
| `ui.js` | touch controls, level browser, saved progress, orientation |
| `levels-bundle.js` | **generated** by `tools/bundle_levels.py`; gitignored, because it holds commercial level data |

The Android side is one plain `Activity` (`MainActivity.java`) hosting a
WebView, with a tiny JavaScript bridge (`window.LR`) for forcing orientation
and for storing progress in SharedPreferences.

## Controls

- **Move:** a floating joystick — touch down anywhere on the board or in the
  gap to its left, and drag. Lifting stops the runner (unless Repeat is on).
  Up/down grabs a ladder the runner overlaps at all, even off-centre.
- **Right panel, top row:** restart · repeat on/off · speed · levels · pause.
- **Right panel, below:** shoot right (top) and shoot left (bottom).

## Build and install

Needs `~/Android/Sdk`, `~/Android/jdk-17`, and the level files in
`../FOR-REFERENCE/` (see `tools/bundle_levels.py` for the list).

```
android/build.sh             # bundle levels + build app/build/outputs/apk/release/app-release.apk
android/build.sh --install   # ...and `adb install -r` it onto the phone (developer mode, USB debugging)
```

`install -r` keeps the app's data, so cleared levels survive updates;
uninstalling the app erases them.

## Testing in a desktop browser

```
cd android/app/src/main/assets && python3 -m http.server
```

then open `http://localhost:8000/` with the browser's device emulation (touch,
landscape for the game). Progress goes to localStorage there. Extras:
`?spritesheet` shows all the art and checks that feet and hands keep their
grip (they must move back exactly one 2-pixel step per frame);
`?debug` exposes `window.UI` in the console.

Keyboard works too: WASD/IJKL or arrows to move, Q/E or U/O to shoot, Space
pause, R restart, `-`/`=` speed, T repeat actions, M mute.

## Rob Smith's collection

Rob's own levels are the three in his Fan Book (his levels 64, 65 and 90)
that are written as single 448-character strings in
`FOR-REFERENCE/LodeRunner/lodeRunner.v.fanBookMod.js`; every other level in
his repository is a copy of one in the other sets. The Fan Book collection
here is Simon Hung's 66-level version, whose levels 64–66 are maclrse's, not
Rob's.
