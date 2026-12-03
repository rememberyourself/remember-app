/**
 * recordMedia — one recording path for every place that records video or voice
 * (client check-in, client replies, coach replies).
 *
 * Why video goes through a canvas (v21, 03.12.2026): WebKit's WebM recorder
 * fixes the file's frame size from the FIRST frame it receives. On the iPhone
 * that first frame sometimes still comes straight off the sensor, i.e. sideways
 * (landscape) while the phone is held upright. The whole file then becomes
 * 640x480, frame 0 shows the face turned 90° left (that is the thumbnail), and
 * every following upright frame is zoomed and cropped into the landscape grid.
 * Measured on Oliver's coach reply of 03.12. 20:19. Whether it happens is a race
 * at start, so it hit the reply path that evening and the check-in path not.
 *
 * Fix: the recorder never sees the camera track. We draw the preview <video>
 * (which the browser already shows upright) into a canvas whose size is locked
 * to what the preview showed when recording started, and record the canvas.
 * Frames of the other orientation are skipped while they are a short glitch and
 * drawn letterboxed if they persist (phone really turned) — never stretched,
 * never rotated.
 */

export const CAMERA_CONSTRAINTS = { facingMode: 'user', frameRate: { ideal: 24, max: 24 } };
const FPS = 24;
// Frames of the "wrong" orientation are ignored for this long (camera restart
// glitch). If they persist, the phone was really turned and we draw them.
const ORIENTATION_GLITCH_FRAMES = 12;

export function recordingMimeType(type) {
  const can = (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t);
  return type === 'video'
    ? (can('video/webm') ? 'video/webm' : 'video/mp4')
    : (can('audio/webm') ? 'audio/webm' : 'audio/mp4');
}

/** Camera stream for the preview. Falls back to the plainest request
 *  (some iOS devices reject frameRate). */
export async function openCamera({ audio = false } = {}) {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: CAMERA_CONSTRAINTS, audio });
  } catch {
    return navigator.mediaDevices.getUserMedia({ video: true, audio });
  }
}

/** Attach a stream to the preview element and start it. */
export function showPreview(previewEl, stream) {
  if (!previewEl) return;
  previewEl.srcObject = stream;
  previewEl.play().catch(() => {});
}

function waitForVideoSize(el, timeoutMs = 3000) {
  if (el.videoWidth && el.videoHeight) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { el.removeEventListener('loadedmetadata', done); el.removeEventListener('resize', done); clearTimeout(t); resolve(); };
    const t = setTimeout(done, timeoutMs);
    el.addEventListener('loadedmetadata', done);
    el.addEventListener('resize', done);
  });
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Pure geometry, exported for tests: where a source frame of vw x vh lands in a
 * locked canvas of w x h. Returns null when the frame should be skipped.
 */
export function otherOrientation(w, h, vw, vh) {
  return Boolean(vw && vh) && vw !== vh && w !== h && (vw > vh) !== (w > h);
}

export function placeFrame(w, h, vw, vh, wrongStreak) {
  if (!vw || !vh) return null;
  if (otherOrientation(w, h, vw, vh) && wrongStreak < ORIENTATION_GLITCH_FRAMES) return null;
  const s = Math.min(w / vw, h / vh);
  const dw = vw * s, dh = vh * s;
  return { x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh, letterbox: dw < w - 0.5 || dh < h - 0.5 };
}

/** Upright video stream drawn from the preview element. Returns null if the
 *  browser cannot capture a canvas — callers then record the camera directly. */
function uprightStream(previewEl, w, h) {
  const canvas = document.createElement('canvas');
  if (typeof canvas.captureStream !== 'function') return null;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let running = true;
  let wrongStreak = 0;
  const useVfc = typeof previewEl.requestVideoFrameCallback === 'function';

  const draw = () => {
    if (!running) return;
    const vw = previewEl.videoWidth, vh = previewEl.videoHeight;
    wrongStreak = otherOrientation(w, h, vw, vh) ? wrongStreak + 1 : 0;
    const p = placeFrame(w, h, vw, vh, wrongStreak);
    if (p) {
      if (p.letterbox) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); }
      try { ctx.drawImage(previewEl, p.x, p.y, p.w, p.h); } catch { /* frame not ready */ }
    }
    if (useVfc) previewEl.requestVideoFrameCallback(draw);
    else requestAnimationFrame(draw);
  };
  // Black first, then the first real frame: the recorder must never see an
  // empty or differently sized canvas.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  draw();

  const stream = canvas.captureStream(FPS);
  return {
    stream,
    stop() { running = false; stream.getTracks().forEach((t) => t.stop()); },
  };
}

/**
 * Start recording. For video, `previewEl` must be the <video> the user looks at;
 * `previewStream` is the camera stream already shown there (optional — opened
 * here if missing). `onStop(blob)` gets the finished file after every track
 * (camera, mic, canvas) is released.
 *
 * Returns the MediaRecorder; call .stop() on it to finish.
 */
export async function startRecording({ type, previewEl, previewStream, videoBitsPerSecond = 1_000_000, onStop }) {
  const mimeType = recordingMimeType(type);
  const owned = [];          // tracks to stop at the end
  let upright = null;
  let recordStream;

  if (type === 'video') {
    let camera = previewStream && previewStream.getVideoTracks().some((t) => t.readyState === 'live')
      ? previewStream : null;
    if (!camera) {
      camera = await openCamera();
      showPreview(previewEl, camera);
    }
    owned.push(...camera.getTracks());

    // Lock the frame size to what the user sees right now — before the mic
    // request below, which can make iOS restart the camera for a moment.
    let w = 0, h = 0;
    if (previewEl) {
      await waitForVideoSize(previewEl);
      w = previewEl.videoWidth;
      h = previewEl.videoHeight;
    }

    let mic = null;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { /* record without sound */ }
    if (mic) owned.push(...mic.getAudioTracks());

    upright = previewEl && w && h ? uprightStream(previewEl, even(w), even(h)) : null;
    const videoTracks = upright ? upright.stream.getVideoTracks() : camera.getVideoTracks();
    recordStream = new MediaStream([...videoTracks, ...(mic ? mic.getAudioTracks() : [])]);
  } else {
    recordStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    owned.push(...recordStream.getTracks());
  }

  const opts = { mimeType };
  if (type === 'video') opts.videoBitsPerSecond = videoBitsPerSecond;
  const recorder = new MediaRecorder(recordStream, opts);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  recorder.onstop = () => {
    if (upright) upright.stop();
    owned.forEach((t) => t.stop());
    if (previewEl) previewEl.srcObject = null;
    onStop?.(new Blob(chunks, { type: mimeType }));
  };
  recorder.start(1000);
  return recorder;
}
