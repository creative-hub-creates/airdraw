// =====================================================
// Finger Draw Camera  (v3)
// - Draw on screen with finger / mouse / pen at ANY time
// - Air mode: draw in the air using hand tracking (MediaPipe)
// Works on Windows, Android and iPhone/iPad browsers.
// =====================================================
(function () {
'use strict';

const $ = id => document.getElementById(id);
const video = $('video');
const stage = $('stage');
const drawCv = $('draw');
const curCv = $('cursor');
const sparkleCv = $('sparkle');
const sctx = sparkleCv.getContext('2d');
const dctx = drawCv.getContext('2d');
const cctx = curCv.getContext('2d');
const statusEl = $('status');

// ---------- State ----------
let W = 1280, H = 720;
let facing = 'user';
let stream = null;
let landmarker = null;
let trackerState = 'idle';     // idle | loading | ready | failed
let mode = 'air';              // 'air' = hand tracking on, 'touch' = screen only
let gesture = 'easy';          // 'easy' | 'index' | 'pinch'
let color = '#ff3b30';
let size = 8;
let erasing = false;
let brush = 'pen';            // 'pen' | 'glitter'
let sparkles = [];            // glitter points that can twinkle (normalised)
let strokes = [];
let current = null;            // stroke being drawn
let currentSrc = null;         // 'hand' | 'pointer'
let smooth = null;
let downFrames = 0, upFrames = 0;
let lastVideoTime = -1;
let camVisible = true;
let loopStarted = false;

const COLORS = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#bf5af2', '#ffffff', '#000000'];
const setStatus = t => (statusEl.textContent = t);

// ---------- Toolbar ----------
const swWrap = $('swatches');
COLORS.forEach(c => {
  const s = document.createElement('div');
  s.className = 'swatch' + (c === color ? ' on' : '');
  s.style.background = c;
  s.dataset.color = c;
  s.onclick = () => selectColor(c);
  swWrap.appendChild(s);
});

function selectColor(c) {
  color = c;
  erasing = false;
  $('eraser').classList.remove('on');
  [...swWrap.children].forEach(el => el.classList.toggle('on', el.dataset.color === c));
  $('colorPick').value = c;
}

$('colorPick').oninput = e => selectColor(e.target.value);
$('size').oninput = e => (size = +e.target.value);
$('eraser').onclick = () => { erasing = !erasing; $('eraser').classList.toggle('on', erasing); };
$('glitter').onclick = () => {
  brush = brush === 'glitter' ? 'pen' : 'glitter';
  $('glitter').classList.toggle('on', brush === 'glitter');
  if (brush === 'glitter') { erasing = false; $('eraser').classList.remove('on'); }
};
$('undo').onclick = undo;
$('clear').onclick = () => { strokes = []; current = null; redrawAll(); };
$('flip').onclick = async () => {
  facing = facing === 'user' ? 'environment' : 'user';
  try { await startCamera(); } catch (e) { setStatus('⚠️ Cannot switch camera: ' + e.message); }
};
$('hideCam').onclick = () => {
  camVisible = !camVisible;
  video.classList.toggle('hidden', !camVisible);
  $('hideCam').classList.toggle('on', !camVisible);
};
$('save').onclick = savePicture;
$('gesture').value = gesture;
$('gesture').onchange = e => { gesture = e.target.value; updateHint(); };
$('modeAir').onclick = () => setMode('air');
$('modeTouch').onclick = () => setMode('touch');

function setMode(m) {
  mode = m;
  $('modeAir').classList.toggle('on', m === 'air');
  $('modeTouch').classList.toggle('on', m === 'touch');
  $('gesture').style.display = m === 'air' ? '' : 'none';
  if (currentSrc === 'hand') endStroke();
  cctx.clearRect(0, 0, W, H);
  if (m === 'air' && trackerState !== 'ready' && trackerState !== 'loading') loadHandTracker();
  updateHint();
}

function updateHint() {
  if (mode === 'touch') return setStatus('👆 Draw on the screen with your finger or mouse');
  if (trackerState === 'loading') return setStatus('⏳ Loading hand tracking… you can draw on the screen meanwhile');
  if (trackerState === 'failed') return setStatus('⚠️ Hand tracking unavailable (needs internet). Draw on the screen instead.');
  if (gesture === 'easy') return setStatus('☝️ Point your finger to draw · ✊ Fist to stop');
  if (gesture === 'index') return setStatus('☝️ One finger = draw · ✌️ Two fingers = move');
  return setStatus('🤏 Pinch thumb + index = draw · open hand = move');
}

document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
});

// ---------- Camera ----------
async function getStream() {
  const tries = [
    { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } } },
    { audio: false, video: { facingMode: facing } },
    { audio: false, video: true }
  ];
  let lastErr;
  for (const c of tries) {
    try { return await navigator.mediaDevices.getUserMedia(c); }
    catch (e) {
      lastErr = e;
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e;
    }
  }
  throw lastErr;
}

async function startCamera() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = await getStream();
  video.setAttribute('playsinline', '');
  video.muted = true;
  video.srcObject = stream;
  if (!video.videoWidth) {
    await new Promise(r => {
      video.addEventListener('loadedmetadata', r, { once: true });
      setTimeout(r, 3000);
    });
  }
  try { await video.play(); } catch (e) { console.warn('play()', e); }
  stage.classList.toggle('mirror', facing === 'user');
  resizeCanvases();
  lastVideoTime = -1;
}

video.addEventListener('resize', resizeCanvases);
video.addEventListener('loadedmetadata', resizeCanvases);

function resizeCanvases() {
  if (!video.videoWidth) return;
  if (W === video.videoWidth && H === video.videoHeight && drawCv.width === W) return;
  W = video.videoWidth;
  H = video.videoHeight;
  drawCv.width = curCv.width = sparkleCv.width = W;
  drawCv.height = curCv.height = sparkleCv.height = H;
  redrawAll();
}

// ---------- Drawing ----------
const lineW = s => (s.w * Math.max(W, H)) / 1000;

function applyStyle(s) {
  dctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  dctx.strokeStyle = dctx.fillStyle = s.color;
  dctx.lineWidth = lineW(s);
  dctx.lineCap = 'round';
  dctx.lineJoin = 'round';
}

// ---------- Glitter engine ----------
// Seeded random so a glitter stroke looks identical after undo / resize
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function glitterPalette(hex) {
  const [r, g, b] = hexToRgb(hex);
  const mix = (t, k) => 'rgb(' + [r, g, b].map(v => Math.round(v + (t - v) * k)).join(',') + ')';
  return [hex, hex, mix(255, 0.35), mix(255, 0.65), mix(0, 0.3), '#ffffff', '#fff3b0'];
}

function drawStar(ctx, x, y, r, col, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}

function drawGlitterSegment(s, a, b, segIndex) {
  const rnd = mulberry32(s.seed + segIndex * 7919);
  const w = lineW(s);
  const ax = a[0] * W, ay = a[1] * H, bx = b[0] * W, by = b[1] * H;
  const len = Math.hypot(bx - ax, by - ay);
  const pal = s.pal || (s.pal = glitterPalette(s.color));
  const scale = Math.max(1, w / 12);

  dctx.save();
  dctx.globalCompositeOperation = 'source-over';
  // soft shimmering base
  dctx.globalAlpha = 0.3;
  dctx.strokeStyle = s.color;
  dctx.fillStyle = s.color;
  dctx.lineWidth = w * 0.7;
  dctx.lineCap = 'round';
  dctx.beginPath();
  dctx.moveTo(ax, ay);
  dctx.lineTo(bx + 0.01, by);
  dctx.stroke();

  // glitter flakes
  const n = Math.max(Math.round(w * 0.8), Math.round((len * w) / 18));
  for (let i = 0; i < n; i++) {
    const t = rnd();
    const ang = rnd() * Math.PI * 2;
    const rad = Math.sqrt(rnd()) * w * 0.75;
    const x = ax + (bx - ax) * t + Math.cos(ang) * rad;
    const y = ay + (by - ay) * t + Math.sin(ang) * rad;
    const sz = (0.6 + rnd() * 1.8) * scale;
    dctx.fillStyle = pal[Math.floor(rnd() * pal.length)];
    dctx.globalAlpha = 0.65 + rnd() * 0.35;
    if (rnd() < 0.55) {
      dctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
    } else {
      dctx.beginPath();
      dctx.arc(x, y, sz / 2, 0, Math.PI * 2);
      dctx.fill();
    }
    const star = rnd();
    const keep = rnd();
    if (star < 0.035) drawStar(dctx, x, y, sz * 2.5, '#ffffff', 0.9);
    if (keep < 0.08) sparkles.push([x / W, y / H]);
  }
  dctx.restore();
}

// Twinkling stars that pop up on top of glitter strokes
let twinkles = [];
function twinkleLoop(now) {
  requestAnimationFrame(twinkleLoop);
  sctx.clearRect(0, 0, sparkleCv.width, sparkleCv.height);
  if (!sparkles.length) { twinkles.length = 0; return; }

  const want = Math.min(45, 4 + sparkles.length / 15);
  let attempts = 0;
  while (twinkles.length < want && attempts++ < 6) {
    const p = sparkles[(Math.random() * sparkles.length) | 0];
    const x = p[0] * W, y = p[1] * H;
    // skip places that were erased
    if (dctx.getImageData(x | 0, y | 0, 1, 1).data[3] < 20) continue;
    twinkles.push({ x, y, born: now, life: 500 + Math.random() * 900,
                    r: (3 + Math.random() * 6) * Math.max(1, Math.max(W, H) / 900) });
  }

  twinkles = twinkles.filter(t => now - t.born < t.life);
  twinkles.forEach(t => {
    const k = (now - t.born) / t.life;
    const a = Math.sin(k * Math.PI);
    sctx.globalAlpha = a * 0.35;
    sctx.fillStyle = '#ffffff';
    sctx.beginPath();
    sctx.arc(t.x, t.y, t.r * 0.6, 0, Math.PI * 2);
    sctx.fill();
    drawStar(sctx, t.x, t.y, t.r * (0.5 + a * 0.7), '#ffffff', a);
  });
  sctx.globalAlpha = 1;
}
requestAnimationFrame(twinkleLoop);

function beginStroke(x, y, src) {
  current = {
    color,
    w: erasing ? size * 3 : size,
    erase: erasing,
    brush: erasing ? 'pen' : brush,
    seed: (Math.random() * 1e9) | 0,
    pts: [[x, y]]
  };
  currentSrc = src;
  strokes.push(current);
  if (current.brush === 'glitter') return drawGlitterSegment(current, [x, y], [x, y], 0);
  applyStyle(current);
  dctx.beginPath();
  dctx.arc(x * W, y * H, lineW(current) / 2, 0, Math.PI * 2);
  dctx.fill();
}

function addPoint(x, y, src) {
  if (!current) return beginStroke(x, y, src);
  const pts = current.pts;
  const last = pts[pts.length - 1];
  if (Math.hypot((x - last[0]) * W, (y - last[1]) * H) < 1) return;
  pts.push([x, y]);
  if (current.brush === 'glitter') return drawGlitterSegment(current, last, [x, y], pts.length - 2);
  applyStyle(current);
  dctx.beginPath();
  dctx.moveTo(last[0] * W, last[1] * H);
  dctx.lineTo(x * W, y * H);
  dctx.stroke();
}

function endStroke() { current = null; currentSrc = null; }

function drawStroke(s) {
  const p = s.pts;
  if (s.brush === 'glitter') {
    if (p.length === 1) return drawGlitterSegment(s, p[0], p[0], 0);
    for (let i = 0; i < p.length - 1; i++) drawGlitterSegment(s, p[i], p[i + 1], i);
    return;
  }
  applyStyle(s);
  if (p.length === 1) {
    dctx.beginPath();
    dctx.arc(p[0][0] * W, p[0][1] * H, lineW(s) / 2, 0, Math.PI * 2);
    dctx.fill();
    return;
  }
  dctx.beginPath();
  dctx.moveTo(p[0][0] * W, p[0][1] * H);
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2;
    dctx.quadraticCurveTo(p[i][0] * W, p[i][1] * H, mx * W, my * H);
  }
  const l = p[p.length - 1];
  dctx.lineTo(l[0] * W, l[1] * H);
  dctx.stroke();
}

function redrawAll() {
  sparkles = [];
  twinkles = [];
  dctx.globalCompositeOperation = 'source-over';
  dctx.clearRect(0, 0, W, H);
  strokes.forEach(drawStroke);
}

function undo() { endStroke(); strokes.pop(); redrawAll(); }

// ---------- Screen drawing (finger / mouse / pen) – always available ----------
function eventToNorm(e) {
  const r = drawCv.getBoundingClientRect();
  const sc = Math.min(r.width / W, r.height / H);
  const cw = W * sc, ch = H * sc;
  let x = (e.clientX - (r.left + (r.width - cw) / 2)) / cw;
  const y = (e.clientY - (r.top + (r.height - ch) / 2)) / ch;
  if (stage.classList.contains('mirror')) x = 1 - x;
  return [x, y];
}

let activePointer = null;

drawCv.addEventListener('pointerdown', e => {
  if (activePointer !== null) return;          // ignore second finger
  e.preventDefault();
  activePointer = e.pointerId;
  try { drawCv.setPointerCapture(e.pointerId); } catch (_) {}
  const [x, y] = eventToNorm(e);
  beginStroke(x, y, 'pointer');
});

drawCv.addEventListener('pointermove', e => {
  if (e.pointerId !== activePointer || currentSrc !== 'pointer') return;
  e.preventDefault();
  const evs = (e.getCoalescedEvents && e.getCoalescedEvents()) || [];
  (evs.length ? evs : [e]).forEach(ev => { const [x, y] = eventToNorm(ev); addPoint(x, y, 'pointer'); });
});

function pointerEnd(e) {
  if (e.pointerId !== activePointer) return;
  activePointer = null;
  if (currentSrc === 'pointer') endStroke();
}
drawCv.addEventListener('pointerup', pointerEnd);
drawCv.addEventListener('pointercancel', pointerEnd);

// Fallback for very old iOS Safari without Pointer Events
if (!window.PointerEvent) {
  const t = e => e.changedTouches[0];
  drawCv.addEventListener('touchstart', e => { e.preventDefault(); const [x, y] = eventToNorm(t(e)); beginStroke(x, y, 'pointer'); }, { passive: false });
  drawCv.addEventListener('touchmove', e => { e.preventDefault(); const [x, y] = eventToNorm(t(e)); addPoint(x, y, 'pointer'); }, { passive: false });
  drawCv.addEventListener('touchend', () => endStroke());
}

// ---------- Hand tracking (MediaPipe) ----------
const SOURCES = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14',
  'https://unpkg.com/@mediapipe/tasks-vision@0.10.14'
];
const MODEL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

async function loadHandTracker() {
  trackerState = 'loading';
  updateHint();
  for (const base of SOURCES) {
    try {
      const vision = await withTimeout(import(base + '/vision_bundle.mjs'), 20000);
      const fileset = await withTimeout(vision.FilesetResolver.forVisionTasks(base + '/wasm'), 20000);
      const opts = delegate => ({
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5
      });
      try {
        landmarker = await withTimeout(vision.HandLandmarker.createFromOptions(fileset, opts('GPU')), 25000);
      } catch (gpuErr) {
        console.warn('GPU failed, using CPU', gpuErr);
        landmarker = await withTimeout(vision.HandLandmarker.createFromOptions(fileset, opts('CPU')), 25000);
      }
      trackerState = 'ready';
      updateHint();
      return;
    } catch (err) {
      console.warn('Hand tracker load failed from', base, err);
    }
  }
  trackerState = 'failed';
  updateHint();
}

const dist = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H);
// finger is "out" if its tip is further from the wrist than its middle joint
const fingerOut = (lm, tip, pip) => dist(lm[0], lm[tip]) > dist(lm[0], lm[pip]) * 1.1;

function analyseHand(lm) {
  if (gesture === 'pinch') {
    const handSize = dist(lm[0], lm[9]);
    const pinched = dist(lm[4], lm[8]) < handSize * 0.35;
    return { pen: pinched, x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
  }
  const idx = fingerOut(lm, 8, 6);
  if (gesture === 'easy') return { pen: idx, x: lm[8].x, y: lm[8].y };
  const mid = fingerOut(lm, 12, 10);
  return { pen: idx && !mid, x: lm[8].x, y: lm[8].y };
}

// Hand skeleton so you can SEE that the hand is detected
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
               [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

function drawOverlay(lm, x, y, pen) {
  cctx.clearRect(0, 0, W, H);
  cctx.lineWidth = Math.max(2, W / 500);
  cctx.strokeStyle = 'rgba(255,255,255,0.35)';
  cctx.beginPath();
  BONES.forEach(([a, b]) => { cctx.moveTo(lm[a].x * W, lm[a].y * H); cctx.lineTo(lm[b].x * W, lm[b].y * H); });
  cctx.stroke();

  const r = Math.max(lineW({ w: erasing ? size * 3 : size }) / 2, 6);
  cctx.beginPath();
  cctx.arc(x * W, y * H, r + 5, 0, Math.PI * 2);
  cctx.lineWidth = 3;
  cctx.strokeStyle = pen ? '#00ff88' : '#ffffff';
  cctx.stroke();
  if (pen) {
    cctx.beginPath();
    cctx.arc(x * W, y * H, r, 0, Math.PI * 2);
    cctx.fillStyle = erasing ? 'rgba(255,255,255,.5)' : color;
    cctx.fill();
    if (brush === 'glitter' && !erasing) drawStar(cctx, x * W, y * H, r * 1.4, '#ffffff', 0.9);
  }
}

let noHandFrames = 0;

function loop() {
  requestAnimationFrame(loop);
  if (mode !== 'air' || !landmarker || video.readyState < 2 || !video.videoWidth) return;
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  let res;
  try { res = landmarker.detectForVideo(video, performance.now()); }
  catch (e) { console.warn(e); return; }

  if (!res || !res.landmarks || !res.landmarks.length) {
    cctx.clearRect(0, 0, W, H);
    smooth = null; downFrames = 0;
    if (currentSrc === 'hand') endStroke();
    if (++noHandFrames === 15) setStatus('🖐️ No hand seen – hold your hand up in front of the camera');
    return;
  }
  if (noHandFrames >= 15) updateHint();
  noHandFrames = 0;

  const lm = res.landmarks[0];
  const { pen, x, y } = analyseHand(lm);

  // smoothing
  if (!smooth) smooth = { x, y };
  else {
    const move = Math.hypot((x - smooth.x) * W, (y - smooth.y) * H);
    const a = Math.min(0.85, Math.max(0.3, move / 40));
    smooth.x += (x - smooth.x) * a;
    smooth.y += (y - smooth.y) * a;
  }

  // debounce pen up/down
  if (pen) { downFrames++; upFrames = 0; } else { upFrames++; downFrames = 0; }
  const penDown = currentSrc === 'hand' ? upFrames < 3 : downFrames >= 2;

  drawOverlay(lm, smooth.x, smooth.y, penDown);

  if (currentSrc === 'pointer') return;          // screen drawing has priority
  if (penDown) addPoint(smooth.x, smooth.y, 'hand');
  else if (currentSrc === 'hand') endStroke();
}

// ---------- Save picture ----------
function savePicture() {
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const o = out.getContext('2d');
  o.fillStyle = '#111';
  o.fillRect(0, 0, W, H);
  o.save();
  if (stage.classList.contains('mirror')) { o.translate(W, 0); o.scale(-1, 1); }
  if (camVisible) o.drawImage(video, 0, 0, W, H);
  o.drawImage(drawCv, 0, 0);
  o.restore();

  out.toBlob(async blob => {
    const name = 'finger-drawing-' + Date.now() + '.png';
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isMobile && window.File && navigator.canShare) {
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Finger drawing' }); return; } catch (_) {}
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
}

// ---------- Start ----------
function explainError(e) {
  switch (e && e.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access was blocked. Click the camera/lock icon in the address bar, choose "Allow", then reload.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is being used by another app (Teams, Zoom, Camera). Close it and try again.';
    default:
      return 'Could not start camera: ' + ((e && (e.message || e.name)) || e);
  }
}

$('startBtn').onclick = async () => {
  const err = $('err');
  const btn = $('startBtn');
  err.textContent = '';

  if (!window.isSecureContext) {
    err.textContent = 'Camera needs a secure page. Open it from an https:// link, from localhost, or by double-clicking the file on your PC.';
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    err.textContent = 'This browser cannot use the camera. Use Chrome or Edge (Windows/Android) or Safari (iPhone/iPad).';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Starting camera…';
  try {
    await startCamera();
    $('start').style.display = 'none';
    setMode('air');                     // also starts loading hand tracking
    if (!loopStarted) { loopStarted = true; loop(); }
  } catch (e) {
    console.error(e);
    err.textContent = explainError(e);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Start Camera';
  }
};

})();
