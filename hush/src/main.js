import {
  app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, nativeTheme, Notification,
  powerMonitor, powerSaveBlocker, screen, session, shell, systemPreferences,
} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createStore } from './store.js';

const PAUSE_SHORTCUT = 'CommandOrControl+Shift+P';
const MAC = process.platform === 'darwin';
const FULL = { width: 1120, height: 740 };
const MINI = { width: 320, height: 124 };

const overlay = () => ({
  color: '#00000000',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#9C9CA3' : '#6B6B71',
  height: 44,
});

let win;
let recording = false;
let sleepBlocker = null;
let fullBounds = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { win?.restore(); win?.focus(); });

function createWindow() {
  win = new BrowserWindow({
    ...FULL,
    minWidth: 860,
    minHeight: 640,
    title: 'Hush',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161618' : '#F7F7F8',
    autoHideMenuBar: true,
    // The app draws its own title bar and keeps the system's window buttons.
    titleBarStyle: 'hidden',
    ...(MAC ? { trafficLightPosition: { x: 16, y: 16 } } : { titleBarOverlay: overlay() }),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      // The recorder lives in this window and must keep time when covered.
      backgroundThrottling: false,
    },
  });
  win.loadFile(path.join(import.meta.dirname, 'renderer/index.html'));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  // Closing mid-session finishes the session first, rather than losing it.
  win.on('close', (e) => {
    if (!recording) return;
    e.preventDefault();
    win.webContents.send('finish-request');
  });
  win.webContents.on('render-process-gone', () => setRecording(false));
}

function setRecording(on) {
  if (on === recording) return;
  recording = on;
  if (on) {
    sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
    fullBounds = win.getBounds();
    const area = screen.getDisplayMatching(fullBounds).workArea;
    win.setContentProtection(true); // keeps the timer out of the screen recording
    if (MAC) win.setWindowButtonVisibility(false);
    else win.setTitleBarOverlay({ ...overlay(), height: 30 });
    win.setMinimumSize(240, 100);
    win.setContentSize(MINI.width, MINI.height);
    win.setPosition(area.x + area.width - win.getBounds().width - 16, area.y + 16);
    win.setAlwaysOnTop(true, 'floating');
    globalShortcut.register(PAUSE_SHORTCUT, () => win.webContents.send('pause-toggle'));
  } else {
    if (sleepBlocker !== null) powerSaveBlocker.stop(sleepBlocker);
    sleepBlocker = null;
    globalShortcut.unregister(PAUSE_SHORTCUT);
    if (win.isDestroyed()) return;
    if (MAC) win.setWindowButtonVisibility(true);
    else win.setTitleBarOverlay(overlay());
    win.setAlwaysOnTop(false);
    win.setContentProtection(false);
    win.setBounds(fullBounds ?? FULL);
    win.setMinimumSize(860, 560);
  }
}

function registerIpc(store) {
  const handle = (name, fn) => ipcMain.handle(name, (_e, ...args) => fn(...args));

  handle('sessions:list', store.list);
  handle('sessions:save', store.save);
  handle('sessions:remove', store.remove);
  handle('files:write', store.writeFile);
  handle('files:read', store.readFile);
  handle('files:remove', store.removeFiles);
  handle('recording:set', (on) => setRecording(Boolean(on)));

  handle('camera:allow', () =>
    MAC ? systemPreferences.askForMediaAccess('camera') : true);

  handle('screens:list', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 },
    });
    const own = win.getMediaSourceId();
    return sources.filter((s) => s.id !== own).map(({ id, name }) => ({ id, name }));
  });

  handle('screens:blocked', () =>
    MAC && systemPreferences.getMediaAccessStatus('screen') !== 'granted');

  handle('screens:settings', () =>
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'));

  handle('notify', (title, body) => new Notification({ title, body }).show());

  handle('video:save', async (name, ext, bytes) => {
    const safe = name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'timelapse';
    const { filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('videos'), `${safe}.${ext}`),
      filters: [{ name: 'Video', extensions: [ext] }],
    });
    if (!filePath) return false;
    await fs.writeFile(filePath, bytes);
    shell.showItemInFolder(filePath);
    return true;
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) =>
    done(permission === 'media' || permission === 'display-capture'));

  registerIpc(createStore(path.join(app.getPath('userData'), 'sessions')));
  createWindow();
  if (!MAC) {
    nativeTheme.on('updated', () => {
      if (!win.isDestroyed()) win.setTitleBarOverlay({ ...overlay(), height: recording ? 30 : 44 });
    });
  }

  const send = (channel) => () => {
    if (!win.isDestroyed()) win.webContents.send(channel);
  };
  powerMonitor.on('lock-screen', send('away'));
  powerMonitor.on('suspend', send('away'));
  powerMonitor.on('unlock-screen', send('back'));
  powerMonitor.on('resume', send('back'));
});

app.on('window-all-closed', () => app.quit());
