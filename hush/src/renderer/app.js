import { dayKey, formatClock, formatDuration, stats } from '../shared/timelapse.js';
import { compose } from './compose.js';
import { buildStrip, drawSlice, Player, renderVideo, stripUrl, thumbUrl } from './footage.js';
import { closeVideo, isLive, openCamera, openScreen, Recorder } from './recorder.js';

const { desktop } = window;
const $ = (id) => document.getElementById(id);
const videos = { cam: null, screen: null };
let recorder = null;
let finishing = false;
let player = null;
let reviewing = null;
const thumbs = new Map();

const show = (view) => { document.body.dataset.view = view; };

/* ---------- Sources ---------- */

const openers = { cam: openCamera, screen: openScreen };
const requests = { cam: 0, screen: 0 };

async function useSource(kind, value) {
  const request = ++requests[kind];
  closeVideo(videos[kind]);
  videos[kind] = null;
  $('setup-note').textContent = '';
  if (kind === 'screen') $('screen-settings').hidden = true;
  if (!value) return;
  try {
    const video = await openers[kind](value);
    // A newer choice may have been made while this one was opening.
    if (request !== requests[kind]) return closeVideo(video);
    videos[kind] = video;
  } catch {
    if (request !== requests[kind]) return;
    $(`${kind}-select`).value = '';
    if (kind === 'cam') {
      $('setup-note').textContent = 'The camera didn\'t open. Close other apps using it, or allow camera access in your system settings.';
    } else if (await desktop.screensBlocked()) {
      $('setup-note').textContent = 'Allow Hush to record the screen in System Settings, then reopen the app.';
      $('screen-settings').hidden = false;
    } else {
      $('setup-note').textContent = 'That screen or window can\'t be recorded. Choose another one.';
    }
  }
}

function fill(kind, items) {
  const select = $(`${kind}-select`);
  const current = select.value;
  // The menu must never say "Off" while a source is live, even if the system stops listing it.
  if (current && isLive(videos[kind]) && !items.some((i) => i.id === current)) {
    items = [{ id: current, name: select.selectedOptions[0].text }, ...items];
  }
  select.replaceChildren(new Option('Off', ''), ...items.map((i) => new Option(i.name, i.id)));
  if (items.some((i) => i.id === current)) select.value = current;
}

async function refreshCameras() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  fill('cam', devices.filter((d) => d.kind === 'videoinput')
    .map((d, i) => ({ id: d.deviceId, name: d.label || `Camera ${i + 1}` })));
}

async function refreshScreens() {
  let items = [];
  // The system sometimes returns an empty list for a moment, so ask again before believing it.
  for (let tries = 0; tries < 20 && !items.length; tries++) {
    if (tries) await new Promise((r) => setTimeout(r, 300));
    items = await desktop.listScreens().catch(() => []);
  }
  fill('screen', items);
}

for (const kind of ['cam', 'screen']) {
  $(`${kind}-select`).addEventListener('change', (e) => {
    localStorage.setItem(kind, e.target.value ? 'on' : 'off');
    useSource(kind, e.target.value);
  });
}
navigator.mediaDevices.addEventListener('devicechange', refreshCameras);
window.addEventListener('focus', () => {
  if (document.body.dataset.view === 'home') refreshScreens();
});
$('screen-settings').addEventListener('click', () => desktop.openScreenSettings());

const previewCtx = $('preview').getContext('2d');
setInterval(() => {
  if (document.body.dataset.view !== 'home') return;
  const cam = isLive(videos.cam) ? videos.cam : null;
  const screen = isLive(videos.screen) ? videos.screen : null;
  compose(previewCtx, { cam, screen, layout: 'corner' });
  $('preview-empty').hidden = Boolean(cam || screen);
}, 100);

/* ---------- Session ---------- */

$('start-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (recorder) return;
  const targetMs = Number($('target').value) * 60_000;
  const strip = $('live-strip').getContext('2d');
  strip.clearRect(0, 0, strip.canvas.width, strip.canvas.height);
  let column = 0;
  let targetReached = false;

  recorder = new Recorder({
    title: $('title').value.trim(),
    targetMs,
    layout: 'corner',
    videos,
    onTick(elapsed) {
      const left = targetMs - elapsed;
      $('clock').textContent = formatClock(targetMs && left > 0 ? left + 999 : elapsed);
      const lost = ['cam', 'screen'].filter((k) => videos[k] && !isLive(videos[k]));
      $('live-state').textContent = recorder.paused ? 'Paused, not recording'
        : lost.length ? `${lost[0] === 'cam' ? 'Camera' : 'Screen'} disconnected`
          : targetReached ? 'Goal reached' : targetMs ? 'left' : '';
      if (targetMs && left <= 0 && !targetReached) {
        targetReached = true;
        desktop.notify(`${formatDuration(targetMs)} done`, 'Finish now, or keep going. The session is still recording.');
      }
    },
    onFrame() {
      const video = isLive(videos.cam) ? videos.cam : videos.screen;
      if (!isLive(video)) return;
      // Fills left to right, then keeps sweeping over the oldest slices.
      const width = 10;
      const { canvas } = strip;
      drawSlice(strip, video, column, width, column / canvas.width);
      column = (column + width) % canvas.width;
    },
    onError() { $('live-state').textContent = 'Couldn\'t save a frame. Check disk space.'; },
  });

  $('live-title').textContent = recorder.session.title;
  setPaused(false);
  try {
    await recorder.start();
  } catch {
    recorder = null;
    $('setup-note').textContent = 'The session couldn\'t be saved to disk. Free up some space and try again.';
    return;
  }
  show('live');
  await desktop.setRecording(true);
});

function setPaused(paused) {
  if (!recorder) return;
  recorder.setPaused(paused);
  document.body.classList.toggle('paused', paused);
  $('pause').textContent = paused ? 'Resume' : 'Pause';
}

async function finish() {
  if (!recorder || finishing) return;
  finishing = true;
  $('finish').disabled = true;
  try {
    const session = await recorder.finish();
    if (session.frames.length) await buildStrip(session);
    recorder = null;
    await refreshSidebar();
    openReview(session);
  } catch {
    recorder = null;
    await openHome();
    $('setup-note').textContent = 'The session ended, but its last few seconds may not have been saved.';
  } finally {
    finishing = false;
    $('finish').disabled = false;
    await desktop.setRecording(false);
  }
}

$('pause').addEventListener('click', () => setPaused(!recorder.paused));
$('finish').addEventListener('click', finish);
desktop.on('pause-toggle', () => recorder && setPaused(!recorder.paused));
desktop.on('finish-request', finish);

// Locking or sleeping pauses; coming back resumes, unless you had paused it yourself.
let pausedByAway = false;
desktop.on('away', () => {
  if (recorder && !recorder.paused) { pausedByAway = true; setPaused(true); }
});
desktop.on('back', () => {
  if (recorder && pausedByAway) setPaused(false);
  pausedByAway = false;
});

/* ---------- Log ---------- */

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

function dayName(time) {
  const key = dayKey(time);
  const now = new Date();
  if (key === dayKey(now)) return 'Today';
  if (key === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  return new Date(time).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function markCurrent() {
  $('new').classList.toggle('current', !reviewing);
  for (const entry of document.querySelectorAll('.entry')) {
    entry.classList.toggle('current', entry.dataset.id === reviewing?.id);
  }
}

async function refreshSidebar() {
  const sessions = await desktop.listSessions();
  const { today, week, streak } = stats(sessions);
  $('totals').textContent = sessions.length
    ? `${formatDuration(today)} today, ${formatDuration(week)} this week${streak > 1 ? `, ${streak} days in a row` : ''}`
    : 'Everything stays on this computer.';

  const days = new Map();
  for (const s of sessions) {
    const key = dayKey(s.startedAt);
    if (!days.has(key)) {
      const day = el('section');
      day.append(el('h2', '', dayName(s.startedAt)));
      days.set(key, day);
    }
    const entry = el('button', 'entry');
    entry.type = 'button';
    entry.dataset.id = s.id;
    const thumb = el('span', 'thumb');
    entry.append(thumb, el('span', 'name', s.title || 'Untitled'), el('span', 'time', formatDuration(s.elapsed)));
    entry.addEventListener('click', () => openReview(s));
    days.get(key).append(entry);
    if (!thumbs.has(s.id)) thumbs.set(s.id, thumbUrl(s).catch(() => null)); // a blank tile still works
    thumbs.get(s.id).then((url) => { if (url) thumb.style.backgroundImage = `url(${url})`; });
  }
  $('days').replaceChildren(...days.values());
  markCurrent();
}

function openHome() {
  player?.stop();
  player = null;
  reviewing = null;
  show('home');
  return refreshSidebar();
}

/* ---------- Review ---------- */

const readLook = () => {
  const data = new FormData($('look'));
  return { layout: data.get('layout'), shape: data.get('shape'), clock: data.has('clock') };
};

function openReview(session) {
  player?.stop();
  player = null;
  reviewing = session;
  const has = (kind) => session.frames.some((f) => f[kind]);
  const both = has('cam') && has('screen');
  const hasVideo = session.frames.length > 0;

  $('review-title').textContent = session.title || 'Untitled';
  $('review-meta').textContent = `${formatDuration(session.elapsed)}, ${new Date(session.startedAt)
    .toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`;
  $('save-note').textContent = '';
  $('look').elements.layout.value = both ? session.layout : has('cam') ? 'cam' : 'screen';
  $('layouts').hidden = !both;
  $('review').classList.toggle('timer-only', !hasVideo);
  resetDelete();
  show('review');
  markCurrent();
  if (!hasVideo) return;
  player = new Player($('player'), session, readLook(), (index, frame) => {
    $('scrub').value = index;
    $('at').textContent = formatClock(frame.t);
  });
  $('scrub').max = player.plan.frames.length - 1;
  $('scrub').style.backgroundImage = '';
  setPlaying(true);
  stripUrl(session).then((url) => {
    if (reviewing === session) $('scrub').style.backgroundImage = `url(${url})`;
  }).catch(() => {}); // the plain track still scrubs
}

function setPlaying(playing) {
  player.playing = playing;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('play').querySelector('use').setAttribute('href', playing ? '#i-pause' : '#i-play');
}
$('play').addEventListener('click', () => setPlaying(!player.playing));
$('scrub').addEventListener('input', (e) => {
  setPlaying(false);
  player.seek(Number(e.target.value));
});

$('look').addEventListener('change', (e) => {
  if (!player || e.target === $('scrub')) return;
  player.look = readLook();
  player.seek(player.index);
});

$('look').addEventListener('submit', async (e) => {
  e.preventDefault();
  const session = reviewing;
  const buttons = [$('save-video'), $('delete')];
  buttons.forEach((b) => { b.disabled = true; });
  $('sidebar').inert = true; // stay on this session until the video is done
  $('save-note').textContent = 'Making your video, 0%';
  try {
    const { bytes, ext } = await renderVideo(session, readLook(), (p) => {
      $('save-note').textContent = `Making your video, ${Math.round(p * 100)}%`;
    });
    const saved = await desktop.saveVideo(session.title, ext, bytes);
    $('save-note').textContent = saved ? 'Video saved.' : '';
  } catch (err) {
    $('save-note').textContent = `The video wasn't saved. ${err.message}`;
  } finally {
    buttons.forEach((b) => { b.disabled = false; });
    $('sidebar').inert = false;
  }
});

let deleteArmed = false;
function resetDelete() {
  deleteArmed = false;
  $('delete').textContent = 'Delete';
}
$('delete').addEventListener('click', async () => {
  if (!deleteArmed) {
    deleteArmed = true;
    $('delete').textContent = 'Delete for good?';
    return;
  }
  player?.stop();
  await desktop.removeSession(reviewing.id);
  thumbs.delete(reviewing.id);
  openHome();
});
$('delete').addEventListener('blur', resetDelete);
$('new').addEventListener('click', openHome);

/* ---------- Launch ---------- */

document.body.classList.add(desktop.platform);
await document.fonts.load('400 20px Figtree');
await openHome();
async function restore(kind, refresh) {
  await refresh();
  const select = $(`${kind}-select`);
  if (localStorage.getItem(kind) === 'off' || select.value || select.options.length < 2) return;
  select.selectedIndex = 1;
  await useSource(kind, select.value);
}
// Side by side, so a slow screen list doesn't hold up the camera.
restore('screen', refreshScreens);
await restore('cam', refreshCameras);
await refreshCameras(); // names appear only once access is granted
