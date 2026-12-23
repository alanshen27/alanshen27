// Runs the real app with a fake camera. Each case has its own data folder, so they run at once.
// On a headless Linux machine: xvfb-run -s "-screen 0 1600x1000x24" npm run test:e2e
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';

const shots = process.env.SHOTS;
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const seconds = async (page) =>
  (await page.textContent('#clock')).split(':').reduce((a, b) => a * 60 + Number(b), 0);
const errors = [];

async function launch(dir, needsScreen = true) {
  const app = await _electron.launch({
    args: ['.', `--user-data-dir=${dir}/data`, '--use-fake-device-for-media-stream', '--no-sandbox',
      ...(process.env.CAMERA ? [`--use-file-for-fake-video-capture=${process.env.CAMERA}`] : [])],
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.waitForFunction((both) => document.querySelector('#cam-select').value
    && (!both || document.querySelector('#screen-select').value), needsScreen);
  await wait(1000);
  return { app, page };
}

const cases = {
  async 'record, pause, finish, export'(dir) {
    const { app, page } = await launch(dir);
    assert.equal(await page.isVisible('#preview-empty'), false);
    await shot(page, 'home-empty');
    await page.fill('#title', 'Chapter 4 problem set');
    await page.click('.go >> visible=true');
    await wait(6000);
    await shot(page, 'live');
    const size = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
    assert.ok(size.width < 500, 'window shrinks while recording');
    await page.click('#pause');
    const at = await seconds(page);
    await wait(2500);
    assert.equal(await seconds(page), at, 'clock holds while paused');
    await page.click('#pause');
    await wait(3000);
    assert.ok(await seconds(page) > at, 'clock resumes');
    await page.click('#finish');
    await page.waitForSelector('#player', { state: 'visible' });
    await wait(1000);
    await shot(page, 'review');

    const save = async (name) => {
      const base = path.join(shots ?? dir, name);
      const file = await app.evaluate(({ dialog, shell }, target) => {
        shell.showItemInFolder = () => {};
        dialog.showSaveDialog = async (_w, o) => {
          globalThis.saved = `${target}.${o.filters[0].extensions[0]}`;
          return { filePath: globalThis.saved };
        };
      }, base).then(() => page.click('#save-video'))
        .then(() => page.waitForFunction(() => /saved/.test(document.querySelector('#save-note').textContent)))
        .then(() => app.evaluate(() => globalThis.saved));
      assert.equal(await page.textContent('#save-note'), 'Video saved.');
      assert.ok((await fs.stat(file)).size > 5000);
    };
    await page.click('#play');
    await wait(300);
    const held = await page.inputValue('#scrub');
    await wait(500);
    assert.equal(await page.inputValue('#scrub'), held, 'playback pauses');
    await page.locator('#scrub').fill('1');
    await wait(300);
    assert.equal(await page.inputValue('#scrub'), '1', 'scrubbing holds its place');
    await save('wide');
    await page.click('text=Tall');
    await wait(800);
    await shot(page, 'review-tall');
    await save('tall');
    await app.close();
  },

  async 'close mid-session, relaunch, delete'(dir) {
    let { app, page } = await launch(dir);
    await page.fill('#title', 'Closed early');
    await page.click('.go >> visible=true');
    await wait(4000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await page.waitForSelector('#review-title', { state: 'visible' });
    assert.equal(await page.textContent('#review-title'), 'Closed early');
    await app.close();

    ({ app, page } = await launch(dir, false));
    assert.equal(await page.locator('.entry').count(), 1, 'session survives a relaunch');
    await page.locator('.entry').first().click();
    await page.click('#delete');
    await page.click('#delete');
    await page.waitForFunction(() => !document.querySelector('.entry'));
    assert.deepEqual(await fs.readdir(path.join(dir, 'data/sessions')), [], 'footage is gone from disk');
    await app.close();
  },

  async 'crash mid-session keeps the footage'(dir) {
    let { app, page } = await launch(dir);
    await page.fill('#title', 'Crashed');
    await page.click('.go >> visible=true');
    await wait(7500);
    app.process().kill('SIGKILL');
    await wait(1000);
    ({ app, page } = await launch(dir, false));
    await page.locator('.entry', { hasText: 'Crashed' }).click();
    await page.waitForSelector('#player', { state: 'visible' });
    await app.close();
  },

  async 'timer only'(dir) {
    const { app, page } = await launch(dir);
    await page.selectOption('#cam-select', '');
    await page.selectOption('#screen-select', '');
    await page.selectOption('#target', '25');
    await page.click('.go >> visible=true');
    await wait(1500);
    assert.match(await page.textContent('#clock'), /^24:5\d$/);
    await page.click('#finish');
    await page.waitForSelector('#no-video', { state: 'visible' });
    await app.close();
  },
};

const results = await Promise.allSettled(Object.entries(cases).map(async ([name, run]) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hush-e2e-'));
  try {
    await run(dir);
    console.log(`ok   ${name}`);
  } catch (e) {
    console.log(`FAIL ${name}\n${e.stack}`);
    throw e;
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}));
if (errors.length) console.log('Page errors:', errors);
process.exit(errors.length || results.some((r) => r.status === 'rejected') ? 1 : 0);
