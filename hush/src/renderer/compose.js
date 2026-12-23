// Draws camera and screen images into one video frame.
import { formatClock } from '../shared/timelapse.js';

const INK = '#1C1C1F';

export const SHAPES = {
  wide: { width: 1920, height: 1080 },
  tall: { width: 1080, height: 1920 },
};

const sizeOf = (img) => [img.videoWidth || img.width, img.videoHeight || img.height];

function place(ctx, img, x, y, w, h, mode) {
  const [iw, ih] = sizeOf(img);
  if (!iw || !ih) return;
  // Near-matching shapes fill the box; only a real mismatch gets bars.
  const mismatch = Math.abs(iw / ih / (w / h) - 1);
  const cover = mode === 'cover' || mismatch < 0.15;
  const scale = (cover ? Math.max : Math.min)(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

function inset(ctx, img, x, y, w, h, mode) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, w * 0.04);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.clip();
  place(ctx, img, x, y, w, h, mode);
  ctx.restore();
}

/** layout: 'corner' | 'split' | 'screen' | 'cam'. Falls back when one source is missing. */
export function compose(ctx, { cam, screen, layout, title, elapsed }) {
  const { width: w, height: h } = ctx.canvas;
  const tall = h > w;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, w, h);

  const showCam = cam && layout !== 'screen';
  const showScreen = screen && layout !== 'cam';

  if (showCam && showScreen) {
    if (layout === 'split' && tall) {
      const top = Math.round((w * 9) / 16);
      place(ctx, screen, 0, 0, w, top, 'contain');
      place(ctx, cam, 0, top, w, h - top, 'cover');
    } else if (layout === 'split') {
      const left = Math.round(w * 0.68);
      place(ctx, screen, 0, 0, left, h, 'contain');
      place(ctx, cam, left, 0, w - left, h, 'cover');
    } else if (tall) {
      place(ctx, cam, 0, 0, w, h, 'cover');
      const iw = w * 0.88;
      inset(ctx, screen, (w - iw) / 2, h * 0.07, iw, (iw * 9) / 16, 'contain');
    } else {
      place(ctx, screen, 0, 0, w, h, 'contain');
      const iw = w * 0.24;
      inset(ctx, cam, w - iw - w * 0.02, h - iw * 0.75 - w * 0.02, iw, iw * 0.75, 'cover');
    }
  } else if (cam || screen) {
    const only = showScreen ? screen : showCam ? cam : (screen ?? cam);
    place(ctx, only, 0, 0, w, h, only === cam ? 'cover' : 'contain');
  }

  if (elapsed !== undefined) label(ctx, title, elapsed);
}

/** Plain white type straight on the footage. The corner is shaded so it reads on pale screens. */
function label(ctx, title, elapsed) {
  const { width: w, height: h } = ctx.canvas;
  const u = Math.min(w, h) / 1080;
  const x = 52 * u;
  ctx.save();
  const shade = ctx.createRadialGradient(0, h, 0, 0, h, 760 * u);
  shade.addColorStop(0, 'rgba(20, 20, 24, 0.78)');
  shade.addColorStop(0.45, 'rgba(20, 20, 24, 0.5)');
  shade.addColorStop(1, 'rgba(20, 20, 24, 0)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, h - 760 * u, 760 * u, 760 * u);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 22 * u;
  ctx.font = `400 ${32 * u}px Figtree`;
  let text = title;
  while (text && ctx.measureText(text).width > w * 0.55) text = `${text.slice(0, -2).trimEnd()}…`;
  // Drawn twice to deepen the shadow without hardening its edge.
  for (let i = 0; i < 2; i++) {
    ctx.font = `400 ${32 * u}px Figtree`;
    if (text) ctx.fillText(text, x, h - 54 * u);
    ctx.font = `400 ${72 * u}px Figtree`;
    ctx.fillText(formatClock(elapsed), x, h - (text ? 106 : 54) * u);
  }
  ctx.restore();
}
