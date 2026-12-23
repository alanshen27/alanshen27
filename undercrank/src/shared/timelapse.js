// Pure timing and frame-selection logic. No DOM, no Electron, so it can be unit tested.

export const FRAME_CAP = 600;
export const FIRST_INTERVAL_MS = 1000;
export const OUTPUT_SECONDS = 10;
const MAX_FPS = 30;
const MIN_FPS = 12;
// A gap this long between ticks means the computer slept, so the time isn't counted.
const SLEEP_GAP_MS = 30_000;

/** Counts working time only: pauses and sleep are left out. */
export class SessionClock {
  constructor(now = Date.now()) {
    this.elapsed = 0;
    this.paused = false;
    this.last = now;
  }
  tick(now = Date.now()) {
    const gap = now - this.last;
    this.last = now;
    if (!this.paused && gap > 0 && gap < SLEEP_GAP_MS) this.elapsed += gap;
    return this.elapsed;
  }
  setPaused(paused, now = Date.now()) {
    this.tick(now);
    this.paused = paused;
  }
}

/**
 * Keeps storage flat however long the session runs: at the cap, every other
 * frame is dropped and the caller doubles its interval, so spacing stays even.
 */
export function thin(frames) {
  return {
    keep: frames.filter((_, i) => i % 2 === 0),
    drop: frames.filter((_, i) => i % 2 === 1),
  };
}

/** Picks up to `count` evenly spaced items, always including the first and last. */
export function pickEvenly(items, count) {
  if (items.length <= count) return items.slice();
  if (count === 1) return [items[0]];
  const step = (items.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => items[Math.round(i * step)]);
}

/** Frames and frame rate for a finished video of about OUTPUT_SECONDS. */
export function planVideo(frames) {
  const picked = pickEvenly(frames, OUTPUT_SECONDS * MAX_FPS);
  const fps = Math.min(MAX_FPS, Math.max(MIN_FPS, Math.ceil(picked.length / OUTPUT_SECONDS)));
  return { frames: picked, fps };
}

export function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const rest = `${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  return h ? `${h}:${rest}` : rest;
}

export function formatDuration(ms) {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return `${Math.floor(ms / 1000)}s`;
  const h = Math.floor(min / 60);
  return h ? `${h}h ${min % 60}m` : `${min}m`;
}

export function dayKey(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysBefore(time, n) {
  const d = new Date(time);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12);
}

/** Totals for today, this week (from Monday), and consecutive days worked. */
export function stats(sessions, now = Date.now()) {
  const byDay = new Map();
  for (const s of sessions) {
    const key = dayKey(s.startedAt);
    byDay.set(key, (byDay.get(key) ?? 0) + s.elapsed);
  }
  const on = (n) => byDay.get(dayKey(daysBefore(now, n))) ?? 0;

  let week = 0;
  const sinceMonday = (new Date(now).getDay() + 6) % 7;
  for (let n = 0; n <= sinceMonday; n++) week += on(n);

  // Today not being started yet doesn't break the streak.
  let streak = 0;
  for (let n = on(0) ? 0 : 1; on(n); n++) streak++;
  return { today: on(0), week, streak };
}
