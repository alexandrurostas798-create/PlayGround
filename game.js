(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });

  // ---------------------------------------------------------------------------
  // World constants — one flat, checkered, studded baseplate floating in open
  // sky. Nothing else.
  // ---------------------------------------------------------------------------
  const PLATE = 28;                       // half-size of the tiled area
  const TILE = 2;                         // checker tile size
  const SIDE = (PLATE * 2) / TILE;        // number of tiles per side
  const RIM = 0.8;                        // frame width around the tiles
  const EDGE = PLATE + RIM;
  const STUD_R = 0.40;
  const STUD_H = 0.30;
  const EYE = 1.65;
  const WALK_SPEED = 4.4;
  const SPRINT_SPEED = 7.4;
  const JUMP_V = 6.4;
  const GRAVITY = 18;
  const BASE_FOV = 66;
  const SPRINT_FOV = 74;
  const NEAR = 0.08;
  const LIMIT = PLATE - 0.2;

  const COLORS = {
    skyTop: '#a7bac7',
    tileA: '#8ab27c',
    tileB: '#7a9f6d',
    rim: '#577a4f',
    studSide: '#64895a',
    studTop: '#95bb84'
  };
  const FOG_RGB = [226, 234, 234];
  const RAMP_STEPS = 16;
  const FOG_START = 13;
  const FOG_END = 54;

  // Depth-fog colour ramps, precomputed once (avoids a full-screen fog pass).
  function makeRamp(hex) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const out = [];
    for (let i = 0; i < RAMP_STEPS; i++) {
      const t = i / (RAMP_STEPS - 1);
      out.push('rgb(' + Math.round(r + (FOG_RGB[0] - r) * t) + ',' +
        Math.round(g + (FOG_RGB[1] - g) * t) + ',' +
        Math.round(b + (FOG_RGB[2] - b) * t) + ')');
    }
    return out;
  }
  const RAMP = {
    tileA: makeRamp(COLORS.tileA),
    tileB: makeRamp(COLORS.tileB),
    rim: makeRamp(COLORS.rim),
    studSide: makeRamp(COLORS.studSide),
    studTop: makeRamp(COLORS.studTop)
  };
  function fogLevel(depth) {
    let t = (depth - FOG_START) / (FOG_END - FOG_START);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    t = t * t * (3 - 2 * t);
    return Math.round(t * (RAMP_STEPS - 1));
  }

  // Pre-build tiles & studs (one stud centered on every tile).
  const tiles = [];
  const studs = [];
  for (let iz = 0; iz < SIDE; iz++) {
    for (let ix = 0; ix < SIDE; ix++) {
      const x0 = -PLATE + ix * TILE;
      const z0 = -PLATE + iz * TILE;
      const cx = x0 + TILE / 2;
      const cz = z0 + TILE / 2;
      tiles.push({
        x0, z0, x1: x0 + TILE, z1: z0 + TILE, cx, cz,
        ramp: ((ix + iz) & 1) === 0 ? RAMP.tileA : RAMP.tileB
      });
      studs.push({ x: cx, z: cz });
    }
  }

  // Stylised clouds placed by world azimuth/elevation so the sky turns with you.
  const clouds = [
    { az: -2.95, el: 0.17, s: 1.00, a: 0.42 },
    { az: -2.15, el: 0.31, s: 1.40, a: 0.50 },
    { az: -1.30, el: 0.22, s: 1.05, a: 0.40 },
    { az: -0.62, el: 0.36, s: 1.35, a: 0.46 },
    { az: 0.10, el: 0.24, s: 0.95, a: 0.44 },
    { az: 0.78, el: 0.33, s: 1.50, a: 0.50 },
    { az: 1.52, el: 0.18, s: 0.90, a: 0.38 },
    { az: 2.20, el: 0.30, s: 1.25, a: 0.46 },
    { az: 2.95, el: 0.21, s: 1.05, a: 0.42 }
  ];

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const state = {
    px: 0, pz: 10.5,               // player position on the plate
    vx: 0, vz: 0,                  // horizontal velocity
    yaw: 0, pitch: -0.085,         // look angles (yaw 0 looks toward -Z)
    roll: 0,                       // subtle strafe camera tilt
    jumpH: 0, vy: 0, grounded: true,
    bobPhase: 0, bobY: 0, bobAmt: 0,
    fov: BASE_FOV, time: 0
  };

  const keys = Object.create(null);
  const joy = { x: 0, y: 0, active: false, id: null };
  let sprintHeld = false;
  let started = false;
  let pointerLocked = false;
  let lookId = null, lookX = 0, lookY = 0;
  let mouseDrag = null;

  const FINE_POINTER = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

  // ---------------------------------------------------------------------------
  // Canvas sizing + cached sky assets
  // ---------------------------------------------------------------------------
  let W = 1, H = 1, DPR = 1;
  let skyCanvas = null;
  const SKY_PAD = 90;
  let sunSprite = null;

  function buildSkyAssets() {
    // Static gradient sky, pre-rendered once so each frame is a fast blit.
    skyCanvas = document.createElement('canvas');
    skyCanvas.width = Math.max(1, Math.round((W + SKY_PAD * 2) * DPR));
    skyCanvas.height = Math.max(1, Math.round((H + SKY_PAD * 2) * DPR));
    const sc = skyCanvas.getContext('2d');
    sc.setTransform(DPR, 0, 0, DPR, 0, 0);
    const sw = W + SKY_PAD * 2, sh = H + SKY_PAD * 2;
    const g = sc.createLinearGradient(0, 0, 0, sh);
    g.addColorStop(0, COLORS.skyTop);
    g.addColorStop(0.45, '#c5d3da');
    g.addColorStop(0.8, '#e1e8e7');
    g.addColorStop(1, '#e9eeeb');
    sc.fillStyle = g;
    sc.fillRect(0, 0, sw, sh);

    if (!sunSprite) {
      sunSprite = document.createElement('canvas');
      sunSprite.width = 256; sunSprite.height = 256;
      const c = sunSprite.getContext('2d');
      const rg = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      rg.addColorStop(0, 'rgba(255,251,238,0.72)');
      rg.addColorStop(0.38, 'rgba(255,248,230,0.27)');
      rg.addColorStop(1, 'rgba(255,248,230,0)');
      c.fillStyle = rg;
      c.fillRect(0, 0, 256, 256);
    }
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, window.innerWidth);
    H = Math.max(1, window.innerHeight);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    buildSkyAssets();
  }

  // ---------------------------------------------------------------------------
  // Camera maths: yaw + pitch rotation, near-plane clipping, projection.
  // yaw = 0 faces -Z, +yaw turns right; +pitch looks up.
  // ---------------------------------------------------------------------------
  let camX = 0, camY = EYE, camZ = 0;
  let cosY = 1, sinY = 0, cosP = 1, sinP = 0;
  let focal = 600;
  const TMP = { x: 0, y: 0, z: 0 };
  const P0 = { x: 0, y: 0, z: 0 };
  const P1 = { x: 0, y: 0, z: 0 };
  const poly = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  // Scratch buffers for polygon clipping (max 8 verts after one near-plane clip).
  const clipInX = new Float64Array(4), clipInY = new Float64Array(4), clipInZ = new Float64Array(4);
  const clipOutX = new Float64Array(8), clipOutY = new Float64Array(8), clipOutZ = new Float64Array(8);

  function camSpace(x, y, z, out) {
    const dx = x - camX;
    const dy = y - camY;
    const dz = z - camZ;
    const rx = dx * cosY + dz * sinY;
    const rzf = dx * sinY - dz * cosY;
    out.x = rx;
    out.y = dy * cosP - rzf * sinP;
    out.z = rzf * cosP + dy * sinP;
    return out;
  }

  // Filled world quad clipped against the near plane (no holes, no popping).
  function fillFloorQuad(x0, z0, x1, z1, y, fill) {
    camSpace(x0, y, z0, TMP); clipInX[0] = TMP.x; clipInY[0] = TMP.y; clipInZ[0] = TMP.z;
    camSpace(x1, y, z0, TMP); clipInX[1] = TMP.x; clipInY[1] = TMP.y; clipInZ[1] = TMP.z;
    camSpace(x1, y, z1, TMP); clipInX[2] = TMP.x; clipInY[2] = TMP.y; clipInZ[2] = TMP.z;
    camSpace(x0, y, z1, TMP); clipInX[3] = TMP.x; clipInY[3] = TMP.y; clipInZ[3] = TMP.z;

    let m = 0;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) & 3;
      const az = clipInZ[i], bz = clipInZ[j];
      const ain = az >= NEAR, bin = bz >= NEAR;
      if (ain) {
        clipOutX[m] = clipInX[i]; clipOutY[m] = clipInY[i]; clipOutZ[m] = az; m++;
      }
      if (ain !== bin) {
        const t = (NEAR - az) / (bz - az);
        clipOutX[m] = clipInX[i] + (clipInX[j] - clipInX[i]) * t;
        clipOutY[m] = clipInY[i] + (clipInY[j] - clipInY[i]) * t;
        clipOutZ[m] = NEAR; m++;
      }
    }
    if (m < 3) return;

    ctx.beginPath();
    for (let i = 0; i < m; i++) {
      const z = clipOutZ[i];
      const sx = W * 0.5 + clipOutX[i] * focal / z;
      const sy = H * 0.5 - clipOutY[i] * focal / z;
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function projectDir(az, el) {
    const ce = Math.cos(el), se = Math.sin(el);
    const dx = Math.sin(az) * ce, dy = se, dz = -Math.cos(az) * ce;
    const rx = dx * cosY + dz * sinY;
    const rzf = dx * sinY - dz * cosY;
    const up = dy * cosP - rzf * sinP;
    const depth = rzf * cosP + dy * sinP;
    if (depth <= 0.08) return null;
    return { x: W * 0.5 + focal * rx / depth, y: H * 0.5 - focal * up / depth };
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------
  function drawSky() {
    ctx.drawImage(skyCanvas, -SKY_PAD, -SKY_PAD, W + SKY_PAD * 2, H + SKY_PAD * 2);

    // Warm sun haze
    const sun = projectDir(-0.58, 0.42);
    if (sun && sun.x > -420 && sun.x < W + 420 && sun.y > -420 && sun.y < H + 420) {
      const rr = Math.max(W, H) * 0.30;
      ctx.drawImage(sunSprite, sun.x - rr, sun.y - rr, rr * 2, rr * 2);
    }

    // Stylised flat clouds
    const k = clamp(focal / 620, 0.62, 1.5);
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const p = projectDir(c.az + state.time * 0.0055, c.el);
      if (!p) continue;
      if (p.x < -180 || p.x > W + 180 || p.y < -120 || p.y > H + 120) continue;
      const s = c.s * k;
      ctx.fillStyle = 'rgba(255,255,255,' + c.a + ')';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 56 * s, 11 * s, 0, 0, TAU);
      ctx.ellipse(p.x + 34 * s, p.y - 8 * s, 34 * s, 11 * s, 0, 0, TAU);
      ctx.ellipse(p.x - 30 * s, p.y + 3 * s, 30 * s, 8 * s, 0, 0, TAU);
      ctx.fill();
    }
  }

  const visibleStuds = [];

  function drawStud(s) {
    const rb = s.rb, rt = s.rt;
    const ryB = rb * 0.42, ryT = rt * 0.42;

    // Contact shadow only for big, close studs
    if (rb > 13) {
      ctx.beginPath();
      ctx.ellipse(s.bx + rb * 0.06, s.by + ryB * 0.25, rb * 1.03, ryB * 0.95, 0, 0, TAU);
      ctx.fillStyle = 'rgba(43,72,40,0.18)';
      ctx.fill();
    }

    // Cylinder side (front skirt)
    ctx.beginPath();
    ctx.moveTo(s.tx - rt, s.ty);
    ctx.lineTo(s.bx - rb, s.by);
    ctx.ellipse(s.bx, s.by, rb, ryB, 0, Math.PI, 0, true);
    ctx.lineTo(s.tx + rt, s.ty);
    ctx.ellipse(s.tx, s.ty, rt, ryT, 0, 0, Math.PI, false);
    ctx.closePath();
    ctx.fillStyle = s.side;
    ctx.fill();

    // Top face
    ctx.beginPath();
    ctx.ellipse(s.tx, s.ty, rt, ryT, 0, 0, TAU);
    ctx.fillStyle = s.top;
    ctx.fill();

    // Highlight only where it reads
    if (rt > 4.5) {
      ctx.beginPath();
      ctx.ellipse(s.tx - rt * 0.16, s.ty - ryT * 0.2, rt * 0.56, ryT * 0.46, 0, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fill();
    }
  }

  function drawBaseplate(tanX, tanY) {
    // Frame strips around the tiled area (fog-tinted by distance).
    camSpace(0, 0, -PLATE - RIM * 0.5, TMP);
    fillFloorQuad(-EDGE, -EDGE, EDGE, -PLATE, 0, RAMP.rim[fogLevel(TMP.z)]);
    camSpace(0, 0, PLATE + RIM * 0.5, TMP);
    fillFloorQuad(-EDGE, PLATE, EDGE, EDGE, 0, RAMP.rim[fogLevel(TMP.z)]);
    camSpace(-PLATE - RIM * 0.5, 0, 0, TMP);
    fillFloorQuad(-EDGE, -PLATE, -PLATE, PLATE, 0, RAMP.rim[fogLevel(TMP.z)]);
    camSpace(PLATE + RIM * 0.5, 0, 0, TMP);
    fillFloorQuad(PLATE, -PLATE, EDGE, PLATE, 0, RAMP.rim[fogLevel(TMP.z)]);

    // Checker tiles — slightly overlapped so no background shows through seams.
    const E = 0.012;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      camSpace(t.cx, 0, t.cz, TMP);
      if (TMP.z < -3) continue;
      if (TMP.z > 2.5) {
        if (TMP.x > TMP.z * tanX + 3 || TMP.x < -TMP.z * tanX - 3) continue;
        if (TMP.y > TMP.z * tanY + 3 || TMP.y < -TMP.z * tanY - 3) continue;
      }
      fillFloorQuad(t.x0 - E, t.z0 - E, t.x1 + E, t.z1 + E, 0, t.ramp[fogLevel(TMP.z)]);
    }

    // Studs (collect visible ones, paint far to near)
    visibleStuds.length = 0;
    for (let i = 0; i < studs.length; i++) {
      const st = studs[i];
      camSpace(st.x, 0, st.z, P0);
      if (P0.z < 0.3) continue;
      if (P0.x > P0.z * tanX + 1.4 || P0.x < -P0.z * tanX - 1.4) continue;
      if (P0.y > P0.z * tanY + 1.4 || P0.y < -P0.z * tanY - 1.4) continue;
      const rb = focal * STUD_R / P0.z;
      if (rb < 0.45) continue;
      camSpace(st.x, STUD_H, st.z, P1);
      if (P1.z < NEAR + 0.02) continue;
      const lv = fogLevel(P0.z);
      visibleStuds.push({
        bx: W * 0.5 + P0.x * focal / P0.z,
        by: H * 0.5 - P0.y * focal / P0.z,
        rb,
        tx: W * 0.5 + P1.x * focal / P1.z,
        ty: H * 0.5 - P1.y * focal / P1.z,
        rt: focal * STUD_R / P1.z,
        depth: P0.z,
        side: RAMP.studSide[lv],
        top: RAMP.studTop[lv]
      });
    }
    visibleStuds.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < visibleStuds.length; i++) drawStud(visibleStuds[i]);
  }

  function render() {
    camX = state.px;
    camY = EYE + state.jumpH + state.bobY;
    camZ = state.pz;
    cosY = Math.cos(state.yaw); sinY = Math.sin(state.yaw);
    cosP = Math.cos(state.pitch); sinP = Math.sin(state.pitch);
    focal = (H * 0.5) / Math.tan((state.fov * Math.PI / 180) * 0.5);
    const tanX = (W * 0.5) / focal;
    const tanY = (H * 0.5) / focal;

    ctx.save();
    if (Math.abs(state.roll) > 0.0002) {
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(state.roll);
      ctx.translate(-W * 0.5, -H * 0.5);
    }
    drawSky();
    drawBaseplate(tanX, tanY);
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Sound — tiny synthesized footstep thumps (no assets).
  // ---------------------------------------------------------------------------
  let soundOn = true;
  let audioCtx = null;
  let noiseBuf = null;

  function initAudio() {
    if (audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audioCtx = new AC();
      const len = Math.max(1, Math.floor(audioCtx.sampleRate * 0.13));
      noiseBuf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 2.4);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    } catch (_) { audioCtx = null; }
  }

  function resumeAudio() {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  function playStep(strength) {
    if (!soundOn || !audioCtx || audioCtx.state !== 'running' || !noiseBuf) return;
    try {
      const t = audioCtx.currentTime;
      const src = audioCtx.createBufferSource();
      src.buffer = noiseBuf;
      src.playbackRate.value = 0.82 + Math.random() * 0.28;
      const filt = audioCtx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = 230 + Math.random() * 110;
      filt.Q.value = 0.7;
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.15 * strength, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      src.connect(filt); filt.connect(gain); gain.connect(audioCtx.destination);
      src.start(t);
    } catch (_) { /* audio is optional */ }
  }

  // ---------------------------------------------------------------------------
  // Input
  // ---------------------------------------------------------------------------
  function applyLook(dx, dy, sens) {
    state.yaw += dx * sens;
    if (state.yaw > Math.PI) state.yaw -= TAU;
    else if (state.yaw < -Math.PI) state.yaw += TAU;
    state.pitch = clamp(state.pitch - dy * sens * 0.82, -1.02, 1.02);
  }

  function tryJump() {
    if (!started || !state.grounded) return;
    state.grounded = false;
    state.vy = JUMP_V;
  }

  function clearInputs() {
    for (const k in keys) keys[k] = false;
    sprintHeld = false;
    sprintBtn.classList.remove('active');
    joy.active = false; joy.x = 0; joy.y = 0;
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
    }
    if (e.repeat) return;
    keys[e.code] = true;
    if (e.code === 'Space') tryJump();
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', clearInputs);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearInputs(); });

  function requestLock() {
    // Narrow / touch-first layouts use the on-screen joystick instead of mouse lock.
    if (!FINE_POINTER || window.innerWidth <= 760 || pointerLocked || !started) return;
    try {
      const p = canvas.requestPointerLock && canvas.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (_) { /* pointer lock is optional — drag look still works */ }
  }

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === canvas;
    document.body.classList.toggle('locked', pointerLocked);
    if (!pointerLocked) mouseDrag = null;
  });
  document.addEventListener('pointerlockerror', () => { pointerLocked = false; });

  document.addEventListener('mousemove', (e) => {
    if (pointerLocked && started) applyLook(e.movementX || 0, e.movementY || 0, 0.0021);
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    if (!started) return;
    if (e.pointerType === 'mouse') {
      if (pointerLocked) return;
      e.preventDefault();
      mouseDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
      document.body.classList.add('dragging');
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    } else if (lookId === null) {
      e.preventDefault();
      lookId = e.pointerId;
      lookX = e.clientX; lookY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId === lookId) {
      const dx = e.clientX - lookX, dy = e.clientY - lookY;
      lookX = e.clientX; lookY = e.clientY;
      applyLook(dx, dy, 0.0044);
    } else if (mouseDrag && e.pointerId === mouseDrag.id) {
      const dx = e.clientX - mouseDrag.x, dy = e.clientY - mouseDrag.y;
      mouseDrag.x = e.clientX; mouseDrag.y = e.clientY;
      mouseDrag.moved += Math.abs(dx) + Math.abs(dy);
      applyLook(dx, dy, 0.0040);
    }
  });

  function endPointer(e) {
    if (e.pointerId === lookId) lookId = null;
    if (mouseDrag && e.pointerId === mouseDrag.id) {
      const wasClick = e.type === 'pointerup' && mouseDrag.moved < 6;
      mouseDrag = null;
      document.body.classList.remove('dragging');
      if (wasClick) requestLock();
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  // --- Virtual joystick (mobile) ---
  const joystick = document.getElementById('joystick');
  const stick = document.getElementById('stick');
  const sprintBtn = document.getElementById('sprintBtn');
  let stickTravel = 34;

  function setStick(dx, dy, animate) {
    stick.style.transition = animate ? 'transform .16s cubic-bezier(.2,.8,.2,1)' : 'none';
    stick.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
  }

  function updateJoystick(e) {
    const r = joystick.getBoundingClientRect();
    const cx = r.left + r.width * 0.5;
    const cy = r.top + r.height * 0.5;
    stickTravel = r.width * 0.28;
    let dx = e.clientX - cx, dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > stickTravel) { dx = dx / len * stickTravel; dy = dy / len * stickTravel; }
    setStick(dx, dy, false);
    joy.x = dx / stickTravel;
    joy.y = dy / stickTravel;
  }

  joystick.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (joy.active) return;
    joy.active = true; joy.id = e.pointerId;
    joystick.classList.add('active');
    try { joystick.setPointerCapture(e.pointerId); } catch (_) {}
    updateJoystick(e);
  });
  joystick.addEventListener('pointermove', (e) => {
    if (joy.active && e.pointerId === joy.id) { e.preventDefault(); updateJoystick(e); }
  });
  function releaseJoystick(e) {
    if (!joy.active || e.pointerId !== joy.id) return;
    joy.active = false; joy.id = null; joy.x = 0; joy.y = 0;
    joystick.classList.remove('active');
    setStick(0, 0, true);
  }
  joystick.addEventListener('pointerup', releaseJoystick);
  joystick.addEventListener('pointercancel', releaseJoystick);
  joystick.addEventListener('lostpointercapture', releaseJoystick);

  sprintBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sprintHeld = true;
    sprintBtn.classList.add('active');
    try { sprintBtn.setPointerCapture(e.pointerId); } catch (_) {}
  });
  function releaseSprint() { sprintHeld = false; sprintBtn.classList.remove('active'); }
  sprintBtn.addEventListener('pointerup', releaseSprint);
  sprintBtn.addEventListener('pointercancel', releaseSprint);
  sprintBtn.addEventListener('lostpointercapture', releaseSprint);

  // --- Start screen ---
  const promptEl = document.getElementById('startPrompt');
  document.getElementById('playBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    if (started) return;
    started = true;
    initAudio();
    resumeAudio();
    promptEl.classList.add('hidden');
    requestLock();
  });

  // --- Sound toggle ---
  const soundBtn = document.getElementById('soundBtn');
  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    soundBtn.classList.toggle('off', !soundOn);
    soundBtn.classList.toggle('sound-on', soundOn);
    soundBtn.setAttribute('aria-pressed', String(soundOn));
    if (soundOn) { initAudio(); resumeAudio(); }
  });

  // ---------------------------------------------------------------------------
  // Simulation (fixed 90 Hz substeps so movement stays real-time at any FPS)
  // ---------------------------------------------------------------------------
  function update(dt) {
    state.time += dt;

    // Gather input (keyboard + joystick)
    let f = 0, s = 0;
    if (started) {
      f += (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
      s += (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
      const jm = Math.hypot(joy.x, joy.y);
      if (jm > 0.14) {
        const k = Math.min(1, (jm - 0.14) / 0.70) / jm;
        f += -joy.y * k;
        s += joy.x * k;
      }
    }
    const mag = Math.hypot(f, s);
    if (mag > 1) { f /= mag; s /= mag; }
    const moving = started && mag > 0.02;

    const wantSprint = moving && ((keys.ShiftLeft || keys.ShiftRight) || sprintHeld);
    const maxSpeed = wantSprint ? SPRINT_SPEED : WALK_SPEED;

    const sy = Math.sin(state.yaw), cy = Math.cos(state.yaw);
    const tvx = (f * sy + s * cy) * maxSpeed;
    const tvz = (-f * cy + s * sy) * maxSpeed;

    // Smooth acceleration + quick, clean stopping
    const rate = Math.hypot(tvx, tvz) > 0.05 ? 22 : 16;
    const k = 1 - Math.exp(-rate * dt);
    state.vx += (tvx - state.vx) * k;
    state.vz += (tvz - state.vz) * k;
    if (!moving && Math.hypot(state.vx, state.vz) < 0.03) { state.vx = 0; state.vz = 0; }

    // Integrate with plate boundary
    let nx = state.px + state.vx * dt;
    let nz = state.pz + state.vz * dt;
    if (nx > LIMIT) { nx = LIMIT; if (state.vx > 0) state.vx = 0; }
    else if (nx < -LIMIT) { nx = -LIMIT; if (state.vx < 0) state.vx = 0; }
    if (nz > LIMIT) { nz = LIMIT; if (state.vz > 0) state.vz = 0; }
    else if (nz < -LIMIT) { nz = -LIMIT; if (state.vz < 0) state.vz = 0; }
    state.px = nx; state.pz = nz;

    const speed = Math.hypot(state.vx, state.vz);

    // Jump physics
    if (!state.grounded) {
      state.jumpH += state.vy * dt;
      state.vy -= GRAVITY * dt;
      if (state.jumpH <= 0) {
        state.jumpH = 0; state.vy = 0; state.grounded = true;
        if (soundOn) playStep(1.35);
      }
    }

    // Head bob + footsteps
    const groundFrac = state.grounded ? Math.min(1, speed / WALK_SPEED) : 0;
    state.bobAmt += (groundFrac - state.bobAmt) * (1 - Math.exp(-10 * dt));
    if (state.grounded && speed > 0.45) {
      const freq = 1.05 + Math.min(1, speed / SPRINT_SPEED) * 0.6;
      const before = Math.floor(state.bobPhase / Math.PI);
      state.bobPhase += dt * TAU * freq;
      if (Math.floor(state.bobPhase / Math.PI) !== before) {
        playStep(Math.min(1.25, 0.72 + speed / SPRINT_SPEED * 0.5));
      }
    }
    state.bobY = Math.sin(state.bobPhase) * 0.042 * state.bobAmt;

    // Subtle strafe tilt + sprint FOV kick
    const targetRoll = -s * 0.018 * Math.min(1, speed / WALK_SPEED);
    state.roll += (targetRoll - state.roll) * (1 - Math.exp(-9 * dt));
    const targetFov = BASE_FOV + (wantSprint && speed > WALK_SPEED * 0.85 ? SPRINT_FOV - BASE_FOV : 0);
    state.fov += (targetFov - state.fov) * (1 - Math.exp(-7 * dt));
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------
  const STEP = 1 / 90;
  let last = performance.now();
  let accumulator = 0;

  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt < 0) dt = 0;
    if (dt > 0.5) dt = 0.5;         // stay real-time even on very slow devices
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && steps < 45) {
      update(STEP);
      accumulator -= STEP;
      steps++;
    }
    if (steps === 45) accumulator = 0;
    render();
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', resize);
  resize();
  render();
  requestAnimationFrame(frame);

  // Small debug hook (useful for automated checks; harmless in play).
  window.__baseplate = {
    state,
    get started() { return started; },
    get locked() { return pointerLocked; }
  };
})();
