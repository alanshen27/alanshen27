# Undercrank

A desktop focus app. It films your webcam and screen while you work, then turns the session into a timelapse of about ten seconds. (Undercranking is the film term for shooting slowly so playback runs fast.)

Inspired by phone apps like Latent. It is not affiliated with them.

## Run it

```bash
npm install
npm start
```

On macOS, allow camera and screen recording when asked, then reopen the app. When you run it with `npm start`, the permission is listed under Electron or your terminal.

## How it works

- **Start:** name the task, choose an open session or 25, 50 or 90 minutes, and pick a camera and a screen or window. Turn both off for a plain timer.
- **During:** the window shrinks to a small timer that stays on top. `Cmd/Ctrl+Shift+P` pauses from anywhere. Locking or sleeping the computer pauses too.
- **After:** pick a layout and shape, then save an MP4 (WebM if the computer has no H.264 encoder).
- **Log:** each session is a strip as long as the time worked, made from one thin slice of each frame.

Frames are JPEGs in the app's data folder (`sessions/`), and nothing is uploaded. One frame is taken per second at first. At 600 frames, every other one is dropped and the interval doubles, so long sessions don't use more disk than short ones.

## Code

| Path | What it does |
| --- | --- |
| `src/main.js` | Window, permissions, shortcut, lock and sleep events |
| `src/store.js` | Session files on disk |
| `src/shared/timelapse.js` | Clock, frame thinning, stats |
| `src/renderer/recorder.js` | Capture |
| `src/renderer/compose.js` | Layouts and the timer label |
| `src/renderer/footage.js` | Strip, playback, export |

## Test and package

```bash
npm test
```

```bash
npm run test:e2e
```

```bash
npm run dist
```

Installers are unsigned. Build the Mac one on a Mac and the Windows one on Windows.
