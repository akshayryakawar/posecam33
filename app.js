/**
 * PoseCam — app.js
 * Camera pose reference web application
 * Modules: Camera, Overlay, Capture, Importer, UI, Gesture, PWA
 */
'use strict';

/* ═══════════════════════════════════════════════════
   CONSTANTS & UTILITIES
═══════════════════════════════════════════════════ */
const HISTORY_KEY = 'posecam_recent_overlays';
const HISTORY_MAX = 12;
const CORS_PROXIES = [
  url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
  url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`
];

const $ = id => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const rad = deg => (deg * Math.PI) / 180;

function showToast(msg, type = 'info', duration = 2800) {
  const container = $('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('out');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

/* ═══════════════════════════════════════════════════
   STATE
═══════════════════════════════════════════════════ */
const state = {
  camera: {
    stream: null,
    facing: 'user',       // 'user' | 'environment'
    mirrored: true,
    flashOn: false,
    zoomLevel: 1,
    maxZoom: 5,
    minZoom: 1,
    track: null
  },
  overlay: {
    active: false,
    src: '',              // data URL or object URL
    x: 100, y: 100,
    w: 280, h: 280,
    rotation: 0,          // degrees
    opacity: 0.5,
    flipH: false,
    flipV: false,
    locked: false,
    naturalW: 0,
    naturalH: 0
  },
  drag: {
    active: false,
    startX: 0, startY: 0,
    origX: 0, origY: 0
  },
  resize: {
    active: false,
    handle: '',
    startX: 0, startY: 0,
    origX: 0, origY: 0,
    origW: 0, origH: 0
  },
  rotate: {
    active: false,
    startAngle: 0,
    origRotation: 0,
    cx: 0, cy: 0
  },
  pinch: {
    active: false,
    startDist: 0,
    origW: 0, origH: 0,
    startAngle: 0,
    origRotation: 0
  },
  ui: {
    theme: 'dark',
    gridOn: false,
    timerSeconds: 0,
    timerPanelOpen: false,
    countdown: { active: false, intervalId: null },
    capturedDataURL: '',
    capturedWithOverlayDataURL: ''
  },
  pwa: {
    deferredPrompt: null
  }
};

/* ═══════════════════════════════════════════════════
   CAMERA MANAGER
═══════════════════════════════════════════════════ */
const Camera = {
  video: null,

  async init() {
    this.video = $('camera-feed');
    await this.start();
  },

  async start(facingMode) {
    const facing = facingMode || state.camera.facing;
    // Stop any existing stream
    if (state.camera.stream) {
      state.camera.stream.getTracks().forEach(t => t.stop());
      state.camera.stream = null;
    }

    const constraints = {
      video: {
        facingMode: facing,
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      state.camera.stream = stream;
      state.camera.facing = facing;
      this.video.srcObject = stream;

      // Get track for advanced controls
      const tracks = stream.getVideoTracks();
      state.camera.track = tracks[0] || null;

      // Read capabilities
      if (state.camera.track && typeof state.camera.track.getCapabilities === 'function') {
        const caps = state.camera.track.getCapabilities();
        if (caps.zoom) {
          state.camera.maxZoom = caps.zoom.max || 5;
          state.camera.minZoom = caps.zoom.min || 1;
          state.camera.zoomLevel = caps.zoom.min || 1;
          UI.updateZoomLabel();
        }
        if (!caps.torch) {
          $('btn-flash').style.opacity = '0.4';
          $('btn-flash').title = 'Flash not supported';
        }
      }

      // Mirror: auto-mirror front camera
      state.camera.mirrored = facing === 'user';
      this.applyMirror();

      await this.video.play().catch(() => {});
      return true;
    } catch (err) {
      console.error('Camera error:', err);
      $('camera-error').classList.add('show');
      return false;
    }
  },

  async switchCamera() {
    const newFacing = state.camera.facing === 'user' ? 'environment' : 'user';
    const ok = await this.start(newFacing);
    if (ok) showToast(newFacing === 'user' ? '📷 Front camera' : '📷 Rear camera', 'info');
  },

  applyMirror() {
    this.video.classList.toggle('mirrored', state.camera.mirrored);
  },

  toggleMirror() {
    state.camera.mirrored = !state.camera.mirrored;
    this.applyMirror();
    $('btn-mirror').classList.toggle('active', state.camera.mirrored);
    showToast(state.camera.mirrored ? '↔ Mirror on' : '↔ Mirror off');
  },

  async toggleFlash() {
    if (!state.camera.track) return;
    try {
      const caps = state.camera.track.getCapabilities ? state.camera.track.getCapabilities() : {};
      if (!caps.torch) { showToast('⚡ Flash not supported on this device', 'error'); return; }
      state.camera.flashOn = !state.camera.flashOn;
      await state.camera.track.applyConstraints({ advanced: [{ torch: state.camera.flashOn }] });
      $('btn-flash').classList.toggle('active', state.camera.flashOn);
      showToast(state.camera.flashOn ? '⚡ Flash on' : '⚡ Flash off');
    } catch (e) {
      showToast('⚡ Flash unavailable', 'error');
    }
  },

  async setZoom(level) {
    if (!state.camera.track) return;
    try {
      const caps = state.camera.track.getCapabilities ? state.camera.track.getCapabilities() : {};
      if (!caps.zoom) return;
      const z = clamp(level, state.camera.minZoom, state.camera.maxZoom);
      await state.camera.track.applyConstraints({ advanced: [{ zoom: z }] });
      state.camera.zoomLevel = z;
      UI.updateZoomLabel();
    } catch (e) { /* zoom not supported */ }
  },

  zoomIn() { this.setZoom(+(state.camera.zoomLevel + 0.5).toFixed(1)); },
  zoomOut() { this.setZoom(+(state.camera.zoomLevel - 0.5).toFixed(1)); }
};

/* ═══════════════════════════════════════════════════
   OVERLAY MANAGER
═══════════════════════════════════════════════════ */
const Overlay = {
  wrapper: null,
  img: null,

  init() {
    this.wrapper = $('overlay-wrapper');
    this.img = $('pose-overlay');

    // Load image events
    this.img.addEventListener('load', () => {
      state.overlay.naturalW = this.img.naturalWidth;
      state.overlay.naturalH = this.img.naturalHeight;
    });

    // Mouse events — drag
    this.wrapper.addEventListener('mousedown', e => this.onMouseDown(e));
    document.addEventListener('mousemove', e => this.onMouseMove(e));
    document.addEventListener('mouseup', () => this.onMouseUp());

    // Touch events — drag & pinch
    this.wrapper.addEventListener('touchstart', e => this.onTouchStart(e), { passive: false });
    document.addEventListener('touchmove', e => this.onTouchMove(e), { passive: false });
    document.addEventListener('touchend', e => this.onTouchEnd(e), { passive: false });

    // Handle events
    this.wrapper.querySelectorAll('.overlay-handle').forEach(h => {
      h.addEventListener('mousedown', e => { e.stopPropagation(); this.onHandleMouseDown(e, h.dataset.handle); });
      h.addEventListener('touchstart', e => { e.stopPropagation(); this.onHandleTouchStart(e, h.dataset.handle); }, { passive: false });
    });
  },

  setImage(src) {
    state.overlay.src = src;
    this.img.src = src;
    this.img.onload = () => {
      state.overlay.naturalW = this.img.naturalWidth;
      state.overlay.naturalH = this.img.naturalHeight;
      // Size overlay to ~40% of shorter screen dimension, maintaining aspect ratio
      const vw = window.innerWidth, vh = window.innerHeight;
      const maxDim = Math.min(vw, vh) * 0.55;
      const ratio = state.overlay.naturalH / state.overlay.naturalW;
      state.overlay.w = maxDim;
      state.overlay.h = maxDim * ratio;
      // Center on screen
      state.overlay.x = (vw - state.overlay.w) / 2;
      state.overlay.y = (vh - state.overlay.h) / 2;
      state.overlay.rotation = 0;
      state.overlay.flipH = false;
      state.overlay.flipV = false;
      state.overlay.opacity = 0.5;
      state.overlay.locked = false;
      state.overlay.active = true;
      this.applyState();
      this.wrapper.classList.add('active');
      $('overlay-toolbar').classList.remove('hidden');
      $('opacity-slider').value = 50;
      this.updateOpacitySlider();
    };
  },

  applyState() {
    const o = state.overlay;
    const wrapper = this.wrapper;

    wrapper.style.left = o.x + 'px';
    wrapper.style.top = o.y + 'px';
    wrapper.style.width = o.w + 'px';
    wrapper.style.height = o.h + 'px';

    const scaleX = o.flipH ? -1 : 1;
    const scaleY = o.flipV ? -1 : 1;
    wrapper.style.transform = `rotate(${o.rotation}deg) scale(${scaleX}, ${scaleY})`;

    this.img.style.opacity = o.opacity;
    wrapper.classList.toggle('locked', o.locked);
  },

  updateOpacitySlider() {
    const slider = $('opacity-slider');
    const val = parseInt(slider.value);
    slider.style.setProperty('--val', val + '%');
  },

  setOpacity(value) {
    state.overlay.opacity = value / 100;
    this.img.style.opacity = state.overlay.opacity;
    this.updateOpacitySlider();
  },

  flipH() {
    state.overlay.flipH = !state.overlay.flipH;
    this.applyState();
    showToast('↔ Flipped horizontally');
  },

  flipV() {
    state.overlay.flipV = !state.overlay.flipV;
    this.applyState();
    showToast('↕ Flipped vertically');
  },

  toggleLock() {
    state.overlay.locked = !state.overlay.locked;
    const btn = $('btn-lock-overlay');
    btn.setAttribute('aria-pressed', state.overlay.locked ? 'true' : 'false');
    // Swap lock icon
    const icon = $('icon-lock');
    if (state.overlay.locked) {
      icon.innerHTML = '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>';
      btn.classList.add('active');
      showToast('🔒 Overlay locked');
    } else {
      icon.innerHTML = '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>';
      btn.classList.remove('active');
      showToast('🔓 Overlay unlocked');
    }
    this.applyState();
  },

  reset() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const maxDim = Math.min(vw, vh) * 0.55;
    const ratio = state.overlay.naturalH / state.overlay.naturalW || 1;
    state.overlay.w = maxDim;
    state.overlay.h = maxDim * ratio;
    state.overlay.x = (vw - state.overlay.w) / 2;
    state.overlay.y = (vh - state.overlay.h) / 2;
    state.overlay.rotation = 0;
    state.overlay.flipH = false;
    state.overlay.flipV = false;
    state.overlay.opacity = 0.5;
    state.overlay.locked = false;
    this.applyState();
    $('opacity-slider').value = 50;
    this.updateOpacitySlider();
    showToast('↺ Overlay reset');
  },

  remove() {
    state.overlay.active = false;
    state.overlay.src = '';
    this.img.src = '';
    this.wrapper.classList.remove('active');
    $('overlay-toolbar').classList.add('hidden');
    UI.hideGuides();
    showToast('Overlay removed');
  },

  // ── Drag: Mouse ──────────────────────────────
  onMouseDown(e) {
    if (state.overlay.locked) return;
    if (e.target.classList.contains('overlay-handle')) return;
    e.preventDefault();
    state.drag.active = true;
    state.drag.startX = e.clientX;
    state.drag.startY = e.clientY;
    state.drag.origX = state.overlay.x;
    state.drag.origY = state.overlay.y;
    this.wrapper.style.cursor = 'grabbing';
  },

  onMouseMove(e) {
    if (state.drag.active) {
      const dx = e.clientX - state.drag.startX;
      const dy = e.clientY - state.drag.startY;
      state.overlay.x = state.drag.origX + dx;
      state.overlay.y = state.drag.origY + dy;
      this.applyState();
      this.checkGuides();
    }
    if (state.resize.active) {
      this.handleResize(e.clientX, e.clientY);
    }
    if (state.rotate.active) {
      this.handleRotate(e.clientX, e.clientY);
    }
  },

  onMouseUp() {
    state.drag.active = false;
    state.resize.active = false;
    state.rotate.active = false;
    if (this.wrapper) this.wrapper.style.cursor = 'move';
    UI.hideGuides();
  },

  // ── Handle: Mouse ────────────────────────────
  onHandleMouseDown(e, handle) {
    if (state.overlay.locked) return;
    e.preventDefault();
    if (handle === 'rotate') {
      state.rotate.active = true;
      const rect = this.wrapper.getBoundingClientRect();
      state.rotate.cx = rect.left + rect.width / 2;
      state.rotate.cy = rect.top + rect.height / 2;
      state.rotate.origRotation = state.overlay.rotation;
      state.rotate.startAngle = Math.atan2(e.clientY - state.rotate.cy, e.clientX - state.rotate.cx) * 180 / Math.PI;
    } else {
      state.resize.active = true;
      state.resize.handle = handle;
      state.resize.startX = e.clientX;
      state.resize.startY = e.clientY;
      state.resize.origX = state.overlay.x;
      state.resize.origY = state.overlay.y;
      state.resize.origW = state.overlay.w;
      state.resize.origH = state.overlay.h;
    }
  },

  // ── Touch: Drag + Pinch ──────────────────────
  onTouchStart(e) {
    if (state.overlay.locked) return;
    e.preventDefault();

    if (e.touches.length === 1) {
      const t = e.touches[0];
      // Check if touching a handle
      const handle = t.target.closest('[data-handle]');
      if (handle) return; // handled by onHandleTouchStart

      state.drag.active = true;
      state.drag.startX = t.clientX;
      state.drag.startY = t.clientY;
      state.drag.origX = state.overlay.x;
      state.drag.origY = state.overlay.y;
      state.pinch.active = false;

    } else if (e.touches.length === 2) {
      state.drag.active = false;
      state.pinch.active = true;
      const t1 = e.touches[0], t2 = e.touches[1];
      state.pinch.startDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      state.pinch.origW = state.overlay.w;
      state.pinch.origH = state.overlay.h;
      state.pinch.startAngle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180 / Math.PI;
      state.pinch.origRotation = state.overlay.rotation;
    }
  },

  onTouchMove(e) {
    if (!state.overlay.active) return;
    e.preventDefault();

    if (state.drag.active && e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - state.drag.startX;
      const dy = t.clientY - state.drag.startY;
      state.overlay.x = state.drag.origX + dx;
      state.overlay.y = state.drag.origY + dy;
      this.applyState();
      this.checkGuides();
    }

    if (state.pinch.active && e.touches.length === 2) {
      const t1 = e.touches[0], t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const scale = dist / state.pinch.startDist;
      const newW = clamp(state.pinch.origW * scale, 40, window.innerWidth * 1.5);
      const ratio = state.pinch.origH / state.pinch.origW;
      state.overlay.w = newW;
      state.overlay.h = newW * ratio;

      // Rotation from pinch
      const angle = Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180 / Math.PI;
      state.overlay.rotation = state.pinch.origRotation + (angle - state.pinch.startAngle);

      this.applyState();
    }

    if (state.resize.active) {
      const t = e.touches[0];
      this.handleResize(t.clientX, t.clientY);
    }
    if (state.rotate.active) {
      const t = e.touches[0];
      this.handleRotate(t.clientX, t.clientY);
    }
  },

  onTouchEnd(e) {
    if (e.touches.length === 0) {
      state.drag.active = false;
      state.pinch.active = false;
      state.resize.active = false;
      state.rotate.active = false;
      UI.hideGuides();
    } else if (e.touches.length === 1) {
      // Switched from pinch to single drag
      state.pinch.active = false;
      const t = e.touches[0];
      state.drag.active = true;
      state.drag.startX = t.clientX;
      state.drag.startY = t.clientY;
      state.drag.origX = state.overlay.x;
      state.drag.origY = state.overlay.y;
    }
  },

  // ── Handle: Touch ────────────────────────────
  onHandleTouchStart(e, handle) {
    if (state.overlay.locked) return;
    e.preventDefault();
    const t = e.touches[0];
    if (handle === 'rotate') {
      state.rotate.active = true;
      const rect = this.wrapper.getBoundingClientRect();
      state.rotate.cx = rect.left + rect.width / 2;
      state.rotate.cy = rect.top + rect.height / 2;
      state.rotate.origRotation = state.overlay.rotation;
      state.rotate.startAngle = Math.atan2(t.clientY - state.rotate.cy, t.clientX - state.rotate.cx) * 180 / Math.PI;
    } else {
      state.resize.active = true;
      state.resize.handle = handle;
      state.resize.startX = t.clientX;
      state.resize.startY = t.clientY;
      state.resize.origX = state.overlay.x;
      state.resize.origY = state.overlay.y;
      state.resize.origW = state.overlay.w;
      state.resize.origH = state.overlay.h;
    }
  },

  // ── Resize Logic ─────────────────────────────
  handleResize(cx, cy) {
    const dx = cx - state.resize.startX;
    const dy = cy - state.resize.startY;
    const handle = state.resize.handle;
    const ratio = state.resize.origH / state.resize.origW;
    const minSize = 40;
    let newW = state.resize.origW, newH = state.resize.origH;
    let newX = state.resize.origX, newY = state.resize.origY;

    if (handle === 'se') {
      newW = Math.max(minSize, state.resize.origW + dx);
      newH = newW * ratio;
    } else if (handle === 'sw') {
      newW = Math.max(minSize, state.resize.origW - dx);
      newH = newW * ratio;
      newX = state.resize.origX + state.resize.origW - newW;
    } else if (handle === 'ne') {
      newW = Math.max(minSize, state.resize.origW + dx);
      newH = newW * ratio;
      newY = state.resize.origY + state.resize.origH - newH;
    } else if (handle === 'nw') {
      newW = Math.max(minSize, state.resize.origW - dx);
      newH = newW * ratio;
      newX = state.resize.origX + state.resize.origW - newW;
      newY = state.resize.origY + state.resize.origH - newH;
    }

    state.overlay.w = newW;
    state.overlay.h = newH;
    state.overlay.x = newX;
    state.overlay.y = newY;
    this.applyState();
  },

  // ── Rotate Logic ─────────────────────────────
  handleRotate(cx, cy) {
    const angle = Math.atan2(cy - state.rotate.cy, cx - state.rotate.cx) * 180 / Math.PI;
    state.overlay.rotation = state.rotate.origRotation + (angle - state.rotate.startAngle);
    this.applyState();
  },

  // ── Alignment Guide Snapping ─────────────────
  checkGuides() {
    const o = state.overlay;
    const cx = o.x + o.w / 2;
    const cy = o.y + o.h / 2;
    const vw = window.innerWidth, vh = window.innerHeight;
    const snapRange = 12;

    const snapH = Math.abs(cy - vh / 2) < snapRange;
    const snapV = Math.abs(cx - vw / 2) < snapRange;

    $('guide-center-h').classList.toggle('visible', snapH);
    $('guide-center-v').classList.toggle('visible', snapV);

    if (snapH) state.overlay.y = vh / 2 - o.h / 2;
    if (snapV) state.overlay.x = vw / 2 - o.w / 2;
    if (snapH || snapV) this.applyState();
  }
};

/* ═══════════════════════════════════════════════════
   CAPTURE MANAGER
═══════════════════════════════════════════════════ */
const Capture = {
  canvas: null,
  canvasOverlay: null,
  ctx: null,
  ctxOverlay: null,

  init() {
    this.canvas = $('capture-canvas');
    this.canvasOverlay = $('capture-with-overlay-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.ctxOverlay = this.canvasOverlay.getContext('2d');
  },

  startCountdown() {
    if (state.ui.countdown.active) {
      // Cancel existing
      clearInterval(state.ui.countdown.intervalId);
      state.ui.countdown.active = false;
      $('countdown-display').classList.remove('show');
      $('countdown-display').textContent = '';
      $('btn-capture').classList.remove('countdown-active');
      return;
    }

    const seconds = state.ui.timerSeconds;
    if (seconds === 0) {
      this.capture();
      return;
    }

    state.ui.countdown.active = true;
    $('btn-capture').classList.add('countdown-active');
    let remaining = seconds;

    const tick = () => {
      const display = $('countdown-display');
      display.textContent = remaining;
      display.className = 'show';
      // Re-trigger animation
      void display.offsetWidth;
      display.className = 'show';

      if (remaining === 0) {
        clearInterval(state.ui.countdown.intervalId);
        state.ui.countdown.active = false;
        $('btn-capture').classList.remove('countdown-active');
        display.textContent = '';
        display.className = '';
        this.capture();
      }
      remaining--;
    };

    tick(); // immediate first tick
    state.ui.countdown.intervalId = setInterval(tick, 1000);
  },

  capture() {
    const video = Camera.video;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;

    // ── Canvas 1: photo only ──
    this.canvas.width = vw;
    this.canvas.height = vh;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, vw, vh);

    // Handle mirror
    if (state.camera.mirrored) {
      ctx.save();
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, vw, vh);
    if (state.camera.mirrored) ctx.restore();

    state.ui.capturedDataURL = this.canvas.toDataURL('image/jpeg', 0.95);

    // ── Canvas 2: photo + overlay ──
    this.canvasOverlay.width = vw;
    this.canvasOverlay.height = vh;
    const ctx2 = this.ctxOverlay;
    ctx2.clearRect(0, 0, vw, vh);

    // Draw video
    if (state.camera.mirrored) {
      ctx2.save();
      ctx2.translate(vw, 0);
      ctx2.scale(-1, 1);
    }
    ctx2.drawImage(video, 0, 0, vw, vh);
    if (state.camera.mirrored) ctx2.restore();

    // Draw overlay if active
    if (state.overlay.active && state.overlay.src) {
      const o = state.overlay;
      // Scale overlay position/size from screen to video resolution
      const scaleX = vw / window.innerWidth;
      const scaleY = vh / window.innerHeight;

      const overlayX = o.x * scaleX;
      const overlayY = o.y * scaleY;
      const overlayW = o.w * scaleX;
      const overlayH = o.h * scaleY;
      const cx = overlayX + overlayW / 2;
      const cy = overlayY + overlayH / 2;

      ctx2.save();
      ctx2.translate(cx, cy);
      ctx2.rotate(rad(o.rotation));
      ctx2.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1);
      ctx2.globalAlpha = o.opacity;
      ctx2.drawImage(Overlay.img, -overlayW / 2, -overlayH / 2, overlayW, overlayH);
      ctx2.restore();
    }

    state.ui.capturedWithOverlayDataURL = this.canvasOverlay.toDataURL('image/jpeg', 0.95);

    // Flash effect
    const display = $('countdown-display');
    display.className = 'flash';
    setTimeout(() => { display.className = ''; }, 450);

    // Show preview
    UI.showPreview();
  },

  download(withOverlay = false) {
    const dataURL = withOverlay ? state.ui.capturedWithOverlayDataURL : state.ui.capturedDataURL;
    const a = document.createElement('a');
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.download = `posecam-${ts}.jpg`;
    a.href = dataURL;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('💾 Photo saved!', 'success');
  }
};

/* ═══════════════════════════════════════════════════
   IMAGE IMPORTER
═══════════════════════════════════════════════════ */
const Importer = {
  init() {
    // File input
    $('btn-file-browse').addEventListener('click', () => $('file-input').click());
    $('file-input').addEventListener('change', e => {
      const file = e.target.files[0];
      if (file) this.fromFile(file);
      e.target.value = '';
    });

    // Drop zone
    const dz = $('drop-zone');
    dz.addEventListener('click', () => $('file-input').click());
    dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
    dz.addEventListener('drop', e => {
      e.preventDefault();
      dz.classList.remove('drag-over');
      const file = e.dataTransfer.files[0];
      if (file && file.type.startsWith('image/')) {
        this.fromFile(file);
      } else if (e.dataTransfer.getData('text/uri-list')) {
        this.fromURL(e.dataTransfer.getData('text/uri-list'));
      } else {
        showToast('⚠️ Drop an image file', 'error');
      }
    });

    // URL import
    $('btn-url-import').addEventListener('click', () => {
      const url = $('url-input').value.trim();
      if (url) this.fromURL(url);
      else showToast('⚠️ Enter an image URL', 'error');
    });
    $('url-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') $('btn-url-import').click();
    });

    // Global drag-drop on camera view
    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('drop', e => {
      e.preventDefault();
      // Only handle if modal not open
      if (!$('modal-image-picker').classList.contains('open')) {
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) this.fromFile(file);
      }
    });

    // Load recent history
    this.renderRecent();
  },

  fromFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      const src = e.target.result;
      Overlay.setImage(src);
      this.saveToHistory(src);
      UI.closeModal('modal-image-picker');
      showToast('✅ Pose image loaded', 'success');
    };
    reader.readAsDataURL(file);
  },

  async fromURL(url) {
    // Show loading state
    const btn = $('btn-url-import');
    const origText = btn.textContent;
    btn.textContent = '...';
    btn.disabled = true;

    try {
      // Try direct load first (for same-origin / CORS-enabled images)
      const src = await this.loadImageSrc(url);
      Overlay.setImage(src);
      this.saveToHistory(src);
      UI.closeModal('modal-image-picker');
      showToast('✅ Image imported', 'success');
    } catch (err) {
      // Try CORS proxies
      let loaded = false;
      for (const proxyFn of CORS_PROXIES) {
        try {
          const proxied = proxyFn(url);
          const src = await this.loadImageSrc(proxied);
          Overlay.setImage(src);
          this.saveToHistory(src);
          UI.closeModal('modal-image-picker');
          showToast('✅ Image imported via proxy', 'success');
          loaded = true;
          break;
        } catch (pe) { /* try next proxy */ }
      }
      if (!loaded) {
        showToast('❌ Could not load image. Try a direct image URL or upload from device.', 'error', 4000);
      }
    } finally {
      btn.textContent = origText;
      btn.disabled = false;
    }
  },

  loadImageSrc(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        // Convert to data URL via canvas for reliable cross-origin
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          c.getContext('2d').drawImage(img, 0, 0);
          resolve(c.toDataURL('image/png'));
        } catch (e) {
          // If tainted, use the URL directly (won't be capturable to canvas)
          resolve(url);
        }
      };
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = url;
      // Timeout
      setTimeout(() => reject(new Error('Timeout')), 8000);
    });
  },

  saveToHistory(src) {
    if (!src || src.length > 500000) return; // Skip very large data URLs from storage
    let history = this.getHistory();
    // Remove duplicate
    history = history.filter(item => item !== src);
    history.unshift(src);
    history = history.slice(0, HISTORY_MAX);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch (e) { /* localStorage full */ }
    this.renderRecent();
  },

  getHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    } catch { return []; }
  },

  clearHistory() {
    localStorage.removeItem(HISTORY_KEY);
    this.renderRecent();
    showToast('🗑️ History cleared');
  },

  renderRecent() {
    const history = this.getHistory();
    const section = $('recent-section');
    const grid = $('recent-grid');
    grid.innerHTML = '';

    if (history.length === 0) {
      section.classList.add('hidden');
      return;
    }

    section.classList.remove('hidden');
    history.forEach(src => {
      const img = document.createElement('img');
      img.src = src;
      img.className = 'recent-thumb';
      img.role = 'listitem';
      img.alt = 'Recent overlay';
      img.loading = 'lazy';
      img.addEventListener('click', () => {
        Overlay.setImage(src);
        UI.closeModal('modal-image-picker');
        showToast('✅ Pose image loaded', 'success');
      });
      grid.appendChild(img);
    });
  }
};

/* ═══════════════════════════════════════════════════
   UI MANAGER
═══════════════════════════════════════════════════ */
const UI = {
  previewWithOverlay: false,

  init() {
    // Theme
    const saved = localStorage.getItem('posecam_theme') || 'dark';
    this.setTheme(saved, false);

    // Top bar buttons
    $('btn-theme').addEventListener('click', () => this.toggleTheme());
    $('btn-grid').addEventListener('click', () => this.toggleGrid());
    $('btn-mirror').addEventListener('click', () => Camera.toggleMirror());
    $('btn-flash').addEventListener('click', () => Camera.toggleFlash());
    $('btn-zoom-in').addEventListener('click', () => Camera.zoomIn());
    $('btn-zoom-out').addEventListener('click', () => Camera.zoomOut());

    // Bottom bar
    $('btn-capture').addEventListener('click', () => Capture.startCountdown());
    $('btn-switch-camera').addEventListener('click', () => Camera.switchCamera());
    $('btn-add-overlay').addEventListener('click', () => this.showModal('modal-image-picker'));
    $('btn-settings').addEventListener('click', () => this.showModal('modal-settings'));

    // Timer
    $('btn-timer').addEventListener('click', () => this.toggleTimerPanel());
    document.querySelectorAll('.timer-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        state.ui.timerSeconds = +btn.dataset.seconds;
        document.querySelectorAll('.timer-opt').forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-checked', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-checked', 'true');
        $('btn-timer').classList.toggle('active', state.ui.timerSeconds > 0);
        $('timer-panel').classList.add('hidden');
        state.ui.timerPanelOpen = false;
        showToast(state.ui.timerSeconds > 0 ? `⏱ ${state.ui.timerSeconds}s timer` : 'Timer off');
      });
    });

    // Overlay toolbar
    $('opacity-slider').addEventListener('input', e => {
      Overlay.setOpacity(+e.target.value);
    });
    $('btn-flip-h').addEventListener('click', () => Overlay.flipH());
    $('btn-flip-v').addEventListener('click', () => Overlay.flipV());
    $('btn-lock-overlay').addEventListener('click', () => Overlay.toggleLock());
    $('btn-reset-overlay').addEventListener('click', () => Overlay.reset());
    $('btn-remove-overlay').addEventListener('click', () => Overlay.remove());

    // Modal close buttons
    document.querySelectorAll('[data-close]').forEach(el => {
      el.addEventListener('click', () => this.closeModal(el.dataset.close));
    });

    // Preview actions
    $('btn-retake').addEventListener('click', () => this.closeModal('modal-preview'));
    $('btn-download').addEventListener('click', () => Capture.download(this.previewWithOverlay));
    $('btn-show-photo').addEventListener('click', () => {
      this.previewWithOverlay = false;
      $('preview-image').src = state.ui.capturedDataURL;
      $('btn-show-photo').classList.add('active');
      $('btn-show-overlay-preview').classList.remove('active');
      $('btn-show-photo').setAttribute('aria-pressed', 'true');
      $('btn-show-overlay-preview').setAttribute('aria-pressed', 'false');
    });
    $('btn-show-overlay-preview').addEventListener('click', () => {
      this.previewWithOverlay = true;
      $('preview-image').src = state.ui.capturedWithOverlayDataURL;
      $('btn-show-overlay-preview').classList.add('active');
      $('btn-show-photo').classList.remove('active');
      $('btn-show-overlay-preview').setAttribute('aria-pressed', 'true');
      $('btn-show-photo').setAttribute('aria-pressed', 'false');
    });

    // Settings
    $('btn-clear-history').addEventListener('click', () => Importer.clearHistory());
    $('btn-install-pwa').addEventListener('click', () => PWA.install());

    // Keyboard shortcuts
    document.addEventListener('keydown', e => this.handleKey(e));

    // ESC closes any open modal or timer panel
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (state.ui.timerPanelOpen) { this.closeTimerPanel(); }
        const open = document.querySelector('.modal.open');
        if (open) this.closeModal(open.id);
      }
    });

    // Resize grid canvas
    window.addEventListener('resize', () => this.resizeGrid());

    // Grid canvas initial size
    this.resizeGrid();
    if (state.ui.gridOn) this.drawGrid();
  },

  setTheme(theme, animate = true) {
    state.ui.theme = theme;
    if (animate) {
      document.documentElement.classList.add('theme-transitioning');
      setTimeout(() => document.documentElement.classList.remove('theme-transitioning'), 400);
    }
    document.documentElement.setAttribute('data-theme', theme);
    $('meta-theme').setAttribute('content', theme === 'dark' ? '#0a0a0f' : '#f0f2f8');
    localStorage.setItem('posecam_theme', theme);

    // Update sun/moon icon
    const icon = $('icon-theme');
    if (theme === 'dark') {
      // Show moon
      icon.innerHTML = `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
    } else {
      // Show sun
      icon.innerHTML = `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`;
    }
  },

  toggleTheme() {
    this.setTheme(state.ui.theme === 'dark' ? 'light' : 'dark');
    showToast(state.ui.theme === 'dark' ? '🌙 Dark mode' : '☀️ Light mode');
  },

  toggleGrid() {
    state.ui.gridOn = !state.ui.gridOn;
    const canvas = $('grid-canvas');
    canvas.classList.toggle('visible', state.ui.gridOn);
    $('btn-grid').classList.toggle('active', state.ui.gridOn);
    if (state.ui.gridOn) this.drawGrid();
    showToast(state.ui.gridOn ? '⊞ Grid on' : '⊞ Grid off');
  },

  resizeGrid() {
    const canvas = $('grid-canvas');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    if (state.ui.gridOn) this.drawGrid();
  },

  drawGrid() {
    const canvas = $('grid-canvas');
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = state.ui.theme === 'dark' ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    // Rule of thirds
    for (let i = 1; i <= 2; i++) {
      ctx.moveTo(w * i / 3, 0);
      ctx.lineTo(w * i / 3, h);
      ctx.moveTo(0, h * i / 3);
      ctx.lineTo(w, h * i / 3);
    }
    // Diagonals (subtle)
    ctx.strokeStyle = state.ui.theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.moveTo(0, 0); ctx.lineTo(w, h);
    ctx.moveTo(w, 0); ctx.lineTo(0, h);
    ctx.stroke();
    // Center dot
    ctx.fillStyle = state.ui.theme === 'dark' ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.25)';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 3, 0, Math.PI * 2);
    ctx.fill();
  },

  showModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.classList.add('open');
    // Render recent if image picker
    if (id === 'modal-image-picker') Importer.renderRecent();
  },

  closeModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.classList.remove('open');
  },

  toggleTimerPanel() {
    state.ui.timerPanelOpen = !state.ui.timerPanelOpen;
    $('timer-panel').classList.toggle('hidden', !state.ui.timerPanelOpen);
    $('btn-timer').setAttribute('aria-expanded', state.ui.timerPanelOpen ? 'true' : 'false');
  },

  closeTimerPanel() {
    state.ui.timerPanelOpen = false;
    $('timer-panel').classList.add('hidden');
    $('btn-timer').setAttribute('aria-expanded', 'false');
  },

  showPreview() {
    this.previewWithOverlay = false;
    $('preview-image').src = state.ui.capturedDataURL;
    $('btn-show-photo').classList.add('active');
    $('btn-show-overlay-preview').classList.remove('active');
    this.showModal('modal-preview');
  },

  hideGuides() {
    $('guide-center-h').classList.remove('visible');
    $('guide-center-v').classList.remove('visible');
  },

  updateZoomLabel() {
    $('zoom-label').textContent = state.camera.zoomLevel.toFixed(1).replace('.0', '') + '×';
  },

  handleKey(e) {
    // Don't intercept when typing in inputs
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    switch (e.key.toLowerCase()) {
      case ' ':
      case 'enter':
        e.preventDefault();
        Capture.startCountdown();
        break;
      case 'c':
        Camera.switchCamera();
        break;
      case 'g':
        this.toggleGrid();
        break;
      case 'm':
        Camera.toggleMirror();
        break;
      case 'f':
        Camera.toggleFlash();
        break;
      case 't':
        this.toggleTheme();
        break;
      case 'p':
        this.showModal('modal-image-picker');
        break;
      case 'l':
        if (state.overlay.active) Overlay.toggleLock();
        break;
      case '+':
      case '=':
        Camera.zoomIn();
        break;
      case '-':
        Camera.zoomOut();
        break;
    }
  }
};

/* ═══════════════════════════════════════════════════
   PWA MANAGER
═══════════════════════════════════════════════════ */
const PWA = {
  deferredPrompt: null,

  init() {
    // Register service worker
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(err => {
          console.warn('SW registration failed:', err);
        });
      });
    }

    // Capture install prompt
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      this.deferredPrompt = e;
      // Show install banner after 3s
      setTimeout(() => {
        const banner = $('pwa-banner');
        if (banner) banner.classList.remove('hidden');
      }, 3000);
    });

    // Banner buttons
    $('btn-pwa-install').addEventListener('click', () => this.install());
    $('btn-pwa-dismiss').addEventListener('click', () => {
      $('pwa-banner').classList.add('hidden');
    });

    // Settings install button
    $('btn-install-pwa').addEventListener('click', () => this.install());

    // Installed callback
    window.addEventListener('appinstalled', () => {
      showToast('🎉 PoseCam installed!', 'success');
      $('pwa-banner').classList.add('hidden');
      this.deferredPrompt = null;
    });
  },

  async install() {
    if (!this.deferredPrompt) {
      showToast('ℹ️ App already installed or not available', 'info');
      return;
    }
    this.deferredPrompt.prompt();
    const { outcome } = await this.deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      this.deferredPrompt = null;
    }
  }
};

/* ═══════════════════════════════════════════════════
   APP INIT
═══════════════════════════════════════════════════ */
async function init() {
  // Check WebRTC support
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('startup-screen').querySelector('.spinner').style.display = 'none';
    const err = document.createElement('div');
    err.className = 'startup-error';
    err.textContent = '⚠️ Your browser does not support camera access. Try Chrome, Firefox, or Safari on a modern device.';
    $('startup-screen').appendChild(err);
    return;
  }

  // Init non-camera modules first
  UI.init();
  Overlay.init();
  Capture.init();
  Importer.init();
  PWA.init();

  // Start camera
  const cameraOk = await Camera.init();

  // Hide startup screen
  const startup = $('startup-screen');
  startup.classList.add('hidden');
  setTimeout(() => { startup.style.display = 'none'; }, 600);

  if (cameraOk) {
    showToast('📷 Camera ready', 'success', 1800);
  }
}

document.addEventListener('DOMContentLoaded', init);

// Prevent double-tap zoom on iOS
let lastTap = 0;
document.addEventListener('touchend', e => {
  const now = Date.now();
  if (now - lastTap < 300 && !e.target.closest('button, input, label, a')) {
    e.preventDefault();
  }
  lastTap = now;
}, { passive: false });
