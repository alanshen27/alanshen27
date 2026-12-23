// Reads recorded frames back: the slit-scan strip, playback, and video export.
import {
  BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, WebMOutputFormat,
} from '../../node_modules/mediabunny/dist/bundles/mediabunny.min.mjs';
import { pickEvenly, planVideo } from '../shared/timelapse.js';
import { compose, SHAPES } from './compose.js';

const STRIP = { width: 1200, height: 120, slices: 150 };

const readBlob = async (id, name) =>
  new Blob([await window.desktop.readFile(id, name)], { type: 'image/jpeg' });

async function loadFrame(id, frame) {
  const load = async (kind) =>
    frame[kind] ? createImageBitmap(await readBlob(id, `${frame.t}-${kind}.jpg`)) : null;
  const [cam, screen] = await Promise.all([load('cam'), load('screen')]);
  return { cam, screen, close() { cam?.close(); screen?.close(); } };
}

/** One thin slice from the matching position of each frame, side by side: time runs left to right. */
export async function buildStrip(session) {
  const frames = pickEvenly(session.frames, STRIP.slices);
  const canvas = new OffscreenCanvas(STRIP.width, STRIP.height);
  const ctx = canvas.getContext('2d');
  const step = STRIP.width / frames.length;
  for (const [i, frame] of frames.entries()) {
    const kind = frame.cam ? 'cam' : 'screen';
    const img = await createImageBitmap(await readBlob(session.id, `${frame.t}-${kind}.jpg`));
    drawSlice(ctx, img, i * step, step, i / frames.length);
    img.close();
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  await window.desktop.writeFile(session.id, 'strip.jpg', new Uint8Array(await blob.arrayBuffer()));
}

export function drawSlice(ctx, img, x, width, progress) {
  const iw = img.videoWidth || img.width;
  const ih = img.videoHeight || img.height;
  const sw = Math.min(iw, (width * ih) / ctx.canvas.height);
  ctx.drawImage(img, progress * (iw - sw), 0, sw, ih, x, 0, Math.ceil(width) + 1, ctx.canvas.height);
}

export async function stripUrl(session) {
  if (!session.frames.length) return null;
  try {
    return URL.createObjectURL(await readBlob(session.id, 'strip.jpg'));
  } catch {
    await buildStrip(session); // missing after a crash
    return URL.createObjectURL(await readBlob(session.id, 'strip.jpg'));
  }
}

export class Player {
  constructor(canvas, session, look) {
    Object.assign(this, { canvas, session, look, index: 0, running: true });
    this.plan = planVideo(session.frames);
    this.run();
  }

  async run() {
    const { frames, fps } = this.plan;
    const ctx = this.canvas.getContext('2d');
    while (this.running) {
      const due = performance.now() + 1000 / fps;
      const frame = frames[this.index];
      const images = await loadFrame(this.session.id, frame);
      if (!this.running) return images.close();
      const { width, height } = SHAPES[this.look.shape];
      if (this.canvas.width !== width) Object.assign(this.canvas, { width, height });
      compose(ctx, { ...images, ...lookFor(this.session, frame, this.look) });
      images.close();
      this.index = (this.index + 1) % frames.length;
      await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
    }
  }

  stop() { this.running = false; }
}

const lookFor = (session, frame, look) => ({
  layout: look.layout,
  title: session.title,
  elapsed: look.clock ? frame.t : undefined,
});

export async function renderVideo(session, look, onProgress) {
  const { frames, fps } = planVideo(session.frames);
  const { width, height } = SHAPES[look.shape];
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width, height, bitrate: 10e6 });
  if (!codec) throw new Error('This computer has no video encoder Undercrank can use');

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const mp4 = codec === 'avc';
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target: new BufferTarget(),
  });
  const source = new CanvasSource(canvas, { codec, bitrate: 10e6 });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  for (const [i, frame] of frames.entries()) {
    const images = await loadFrame(session.id, frame);
    compose(ctx, { ...images, ...lookFor(session, frame, look) });
    images.close();
    await source.add(i / fps, 1 / fps);
    onProgress((i + 1) / frames.length);
  }
  await output.finalize();
  return { bytes: new Uint8Array(output.target.buffer), ext: mp4 ? 'mp4' : 'webm' };
}
