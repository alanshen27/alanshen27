import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStore } from '../src/store.js';
import {
  FRAME_CAP, SessionClock, formatClock, formatDuration, pickEvenly, planVideo, stats, thin,
} from '../src/shared/timelapse.js';

test('clock leaves out pauses and sleep', () => {
  const c = new SessionClock(0);
  c.tick(1000);
  c.setPaused(true, 2000);
  c.tick(9000);
  c.setPaused(false, 10_000);
  assert.equal(c.tick(11_000), 3000);
  assert.equal(c.tick(11_000 + 3_600_000), 3000);
});

test('an eight hour session stays under the cap with even spacing', () => {
  let frames = [];
  let interval = 1000;
  let next = 0;
  for (let t = 0; t < 8 * 3600_000; t += 1000) {
    if (t < next) continue;
    frames.push({ t });
    next = t + interval;
    if (frames.length >= FRAME_CAP) { frames = thin(frames).keep; interval *= 2; }
  }
  assert.ok(frames.length < FRAME_CAP && frames.length >= FRAME_CAP / 2);
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i].t);
  assert.ok(Math.max(...gaps) <= 2 * Math.min(...gaps));
});

test('video plan is ten seconds for long sessions and shorter for tiny ones', () => {
  const make = (n) => Array.from({ length: n }, (_, t) => ({ t }));
  const long = planVideo(make(599));
  assert.equal(long.frames.length / long.fps, 10);
  assert.deepEqual([long.frames[0].t, long.frames.at(-1).t], [0, 598]);
  assert.equal(planVideo(make(24)).fps, 12);
  assert.deepEqual(pickEvenly([1, 2, 3], 1), [1]);
});

test('formats', () => {
  assert.equal(formatClock(65_000), '01:05');
  assert.equal(formatClock(3_665_000), '1:01:05');
  assert.equal(formatDuration(5_400_000), '1h 30m');
  assert.equal(formatDuration(9000), '9s');
});

test('stats count the streak through yesterday when today is empty', () => {
  const now = new Date(2026, 11, 23, 15).getTime(); // a Wednesday
  const on = (d) => ({ startedAt: new Date(2026, 11, d, 10).getTime(), elapsed: 60_000 });
  assert.deepEqual(stats([on(22), on(21), on(20), on(18)], now), { today: 0, week: 120_000, streak: 3 });
  assert.equal(stats([on(23), on(22)], now).streak, 2);
  assert.equal(stats([], now).streak, 0);
});

test('store round-trips and refuses paths outside its folder', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'undercrank-'));
  const store = createStore(root);
  const id = crypto.randomUUID();
  await store.save({ id, startedAt: 1, elapsed: 2, frames: [] });
  await store.writeFile(id, '0-cam.jpg', new Uint8Array([1]));
  assert.equal((await store.list())[0].id, id);
  assert.throws(() => store.readFile('../..', '0-cam.jpg'));
  assert.throws(() => store.writeFile(id, '../x.jpg', new Uint8Array()));
  await store.remove(id);
  assert.deepEqual(await store.list(), []);
  await fs.rm(root, { recursive: true });
});
