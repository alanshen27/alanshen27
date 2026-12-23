// Opens the camera and screen, and turns them into evenly spaced JPEG frames on disk.
import { FIRST_INTERVAL_MS, FRAME_CAP, SessionClock, thin } from '../shared/timelapse.js';

const MAX_WIDTH = { cam: 1280, screen: 1920 };

async function toVideo(stream) {
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  return video;
}

export async function openCamera(deviceId) {
  if (!(await window.desktop.allowCamera())) throw new Error('Camera access is off');
  return toVideo(await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 15 },
    },
  }));
}

export async function openScreen(sourceId) {
  return toVideo(await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId,
        maxWidth: 3840, maxHeight: 2160, maxFrameRate: 5,
      },
    },
  }));
}

export function closeVideo(video) {
  video?.srcObject?.getTracks().forEach((t) => t.stop());
}

export const isLive = (video) =>
  Boolean(video?.videoWidth) && video.srcObject.getVideoTracks()[0]?.readyState === 'live';

async function toJpeg(video, maxWidth) {
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const canvas = new OffscreenCanvas(
    Math.round(video.videoWidth * scale), Math.round(video.videoHeight * scale));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  return new Uint8Array(await blob.arrayBuffer());
}

export const frameFiles = (frame) =>
  ['cam', 'screen'].filter((k) => frame[k]).map((k) => `${frame.t}-${k}.jpg`);

export class Recorder {
  constructor({ title, targetMs, layout, videos, onTick, onFrame, onError }) {
    this.videos = videos;
    this.onTick = onTick;
    this.onFrame = onFrame;
    this.onError = onError;
    this.clock = new SessionClock();
    this.interval = FIRST_INTERVAL_MS;
    this.nextFrameAt = 0;
    this.lastSave = 0;
    this.busy = null;
    this.session = {
      id: crypto.randomUUID(), title, targetMs, layout,
      startedAt: Date.now(), elapsed: 0, done: false, frames: [],
    };
  }

  async start() {
    await window.desktop.saveSession(this.session);
    this.clock.last = Date.now();
    this.timer = setInterval(() => this.tick(), 200);
  }

  get paused() { return this.clock.paused; }

  setPaused(paused) {
    this.clock.setPaused(paused);
    this.onTick(this.clock.elapsed);
  }

  tick() {
    const elapsed = this.clock.tick();
    this.session.elapsed = elapsed;
    this.onTick(elapsed);
    if (this.busy || this.paused) return;
    this.busy = this.capture(Math.floor(elapsed))
      .catch((err) => this.onError(err))
      .finally(() => { this.busy = null; });
  }

  async capture(t) {
    const { session } = this;
    if (t >= this.nextFrameAt) {
      this.nextFrameAt = t + this.interval;
      const frame = { t };
      for (const kind of ['cam', 'screen']) {
        const video = this.videos[kind];
        if (!isLive(video)) continue;
        await window.desktop.writeFile(session.id, `${t}-${kind}.jpg`, await toJpeg(video, MAX_WIDTH[kind]));
        frame[kind] = true;
      }
      if (frame.cam || frame.screen) {
        session.frames.push(frame);
        this.onFrame(frame);
      }
      if (session.frames.length >= FRAME_CAP) {
        const { keep, drop } = thin(session.frames);
        session.frames = keep;
        this.interval *= 2;
        // Save the shorter list before deleting, so it never points at missing files.
        await window.desktop.saveSession(session);
        await window.desktop.removeFiles(session.id, drop.flatMap(frameFiles));
      }
    }
    if (Date.now() - this.lastSave > 5000) {
      this.lastSave = Date.now();
      await window.desktop.saveSession(session);
    }
  }

  async finish() {
    clearInterval(this.timer);
    this.session.elapsed = this.clock.tick();
    await this.busy;
    this.session.done = true;
    await window.desktop.saveSession(this.session);
    return this.session;
  }
}
