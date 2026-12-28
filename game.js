(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d', { alpha: false });

  // ---------------------------------------------------------------------------
  // World constants — one plain green baseplate floating in open sky, with a
  // single crash-test dummy standing in front of the player.
  // ---------------------------------------------------------------------------
  const PLATE = 28;                       // half-size of the green floor
  const RIM = 0.8;                        // slim frame around the floor
  const EDGE = PLATE + RIM;
  const EYE = 1.65;
  const WALK_SPEED = 4.4;
  const SPRINT_SPEED = 7.4;
  const JUMP_V = 6.4;
  const GRAVITY = 18;
  const BASE_FOV = 66;
  const SPRINT_FOV = 74;
  const NEAR = 0.08;
  const LIMIT = PLATE - 0.2;
  const PLAYER_R = 0.34;

  // Dummy standing directly ahead of the spawn point (player starts at z=10.5).
  const DUMMY = { x: 0, z: 4.3, r: 0.55 };

  const COLORS = {
    skyTop: '#a7bac7',
    floor: '#7fa973',
    rim: '#69905f'
  };
  const FLOOR_RGB = [127, 169, 115];
  const RIM_RGB = [105, 144, 95];
  const FOG_RGB = [226, 234, 234];
  const FOG_START = 13;
  const FOG_END = 54;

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

  // Screen-space depth-fog gradient for the flat floor. For a floor pixel below
  // the horizon, view depth is  z = camY * focal / ((y - horizonY) * cosP), so
  // the fog fade toward the horizon is a smooth vertical gradient with no tile
  // seams or banding.
  function floorFogGradient(baseRgb) {
    const cosPNow = Math.cos(state.pitch);
    const horizonY = H * 0.5 + focal * Math.tan(state.pitch);
    const span = focal * camY / cosPNow;          // y - horizonY = span / depth
    const yNear = horizonY + span / FOG_START;    // depth = FOG_START (base colour)
    const yFar = horizonY + span / FOG_END;       // depth = FOG_END (full haze)
    const total = yNear - horizonY;
    const g = ctx.createLinearGradient(0, horizonY, 0, yNear);
    const fogCss = 'rgb(' + FOG_RGB[0] + ',' + FOG_RGB[1] + ',' + FOG_RGB[2] + ')';
    const tFar = (yFar - horizonY) / total;
    g.addColorStop(0, fogCss);
    g.addColorStop(tFar, fogCss);
    const STOPS = 14;
    for (let i = 1; i < STOPS; i++) {
      const y = yFar + (yNear - yFar) * (i / STOPS);
      const depth = span / (y - horizonY);
      let t = (depth - FOG_START) / (FOG_END - FOG_START);
      t = clamp(t, 0, 1);
      t = t * t * (3 - 2 * t);
      const r = Math.round(baseRgb[0] + (FOG_RGB[0] - baseRgb[0]) * t);
      const gr = Math.round(baseRgb[1] + (FOG_RGB[1] - baseRgb[1]) * t);
      const b = Math.round(baseRgb[2] + (FOG_RGB[2] - baseRgb[2]) * t);
      g.addColorStop((y - horizonY) / total, 'rgb(' + r + ',' + gr + ',' + b + ')');
    }
    g.addColorStop(1, 'rgb(' + baseRgb[0] + ',' + baseRgb[1] + ',' + baseRgb[2] + ')');
    return g;
  }

  function drawFloor() {
    // One solid green sheet (inside) plus a slim darker rim around it. Both are
    // single clipped quads filled with a depth-fog gradient — no checker, no
    // studs, no seams.
    fillFloorQuad(-EDGE, -EDGE, EDGE, EDGE, 0, floorFogGradient(RIM_RGB));
    fillFloorQuad(-PLATE, -PLATE, PLATE, PLATE, 0, floorFogGradient(FLOOR_RGB));
  }

  // ---------------------------------------------------------------------------
  // Crash-test dummy — a proper articulated 3D model (head, torso, pelvis,
  // thighs, shins, feet, arms, hands) built from shaded spheres and capsules,
  // projected with the same camera and painter-sorted far-to-near. It wobbles,
  // tips over and springs back when you bump it.
  // ---------------------------------------------------------------------------
  const DUMMY_PAL = {
    body: { light: '#ffe391', base: '#f7c03c', dark: '#cf9222', edge: '#40331a', spec: 'rgba(255,255,255,0.45)' },
    joint: { light: '#b7c0c9', base: '#8a939d', dark: '#4a525b', edge: '#17191d', spec: 'rgba(255,255,255,0.40)' },
    boot: { light: '#9aa3ae', base: '#5f6670', dark: '#2a3036', edge: '#111418', spec: 'rgba(255,255,255,0.35)' },
    visor: { base: '#0f1319', edge: '#07090e' },
    eye: { base: '#6fd6ff', edge: '#2d7ea6' }
  };
  const dummy = { leanX: 0, leanZ: 0, velX: 0, velZ: 0, lastHit: -10, fallDirX: 0, fallDirZ: 1, fall: 0 };
  const parts = [];

  // Dummy-local -> world, shearing by the lean so the whole figure tips over.
  function dw(ux, uy, uz) {
    return [DUMMY.x + ux + dummy.leanX * uy, uy, DUMMY.z + uz + dummy.leanZ * uy];
  }

  // How squarely the dummy's front (+Z) faces the camera: 1 = face on, 0 = side.
  function facingFactor(px, pz) {
    const dx = camX - px, dz = camZ - pz;
    const d = Math.hypot(dx, dz);
    return d > 0.0001 ? dz / d : 0;
  }

  // Shaded sphere with a specular highlight.
  function drawBall(sx, sy, r, palName, specular) {
    const p = DUMMY_PAL[palName];
    const g = ctx.createRadialGradient(sx - r * 0.35, sy - r * 0.45, r * 0.05, sx, sy, r * 1.05);
    g.addColorStop(0, p.light);
    g.addColorStop(0.5, p.base);
    g.addColorStop(1, p.dark);
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, TAU);
    ctx.fillStyle = g;
    ctx.fill();
    if (specular) {
      const sg = ctx.createRadialGradient(sx - r * 0.3, sy - r * 0.4, r * 0.02, sx - r * 0.22, sy - r * 0.28, r * 0.35);
      sg.addColorStop(0, p.spec);
      sg.addColorStop(0.55, 'rgba(255,255,255,0)');
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, TAU); ctx.fillStyle = sg; ctx.fill();
    }
    ctx.lineWidth = Math.max(1.2, Math.min(5, r * 0.12));
    ctx.strokeStyle = p.edge;
    ctx.stroke();
  }

  // Shaded capsule between two projected points with elliptical end-caps and a
  // specular band, giving a real 3D-cylinder read.
  function drawCapsule(x1, y1, r1, x2, y2, r2, palName) {
    const p = DUMMY_PAL[palName];
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return;
    const avgR = (r1 + r2) * 0.5;

    // Axis normal, oriented toward the upper-left light source.
    let nx = -dy / len, ny = dx / len;
    if (nx * -0.5 + ny * -0.866 < 0) { nx = -nx; ny = -ny; }

    // Dark contour
    ctx.lineCap = 'round';
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = avgR * 2 + Math.max(1.5, Math.min(5, avgR * 0.12));
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // Shaded cylindrical body (light -> dark across the normal)
    const mx = (x1 + x2) * 0.5, my = (y1 + y2) * 0.5;
    const g = ctx.createLinearGradient(mx + nx * avgR, my + ny * avgR, mx - nx * avgR, my - ny * avgR);
    g.addColorStop(0, p.light);
    g.addColorStop(0.45, p.base);
    g.addColorStop(1, p.dark);
    ctx.strokeStyle = g;
    ctx.lineWidth = avgR * 2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // Specular band along the lit side
    const sg = ctx.createLinearGradient(mx + nx * avgR * 0.6, my + ny * avgR * 0.6, mx - nx * avgR * 0.2, my - ny * avgR * 0.2);
    sg.addColorStop(0, p.spec);
    sg.addColorStop(0.5, 'rgba(255,255,255,0)');
    ctx.strokeStyle = sg;
    ctx.lineWidth = Math.max(1.5, avgR * 0.45);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // End caps (elliptical, foreshortened by how side-on the capsule is)
    const sideOn = Math.abs(dy) / len;              // 1 = vertical (cap edge-on), 0 = horizontal (cap face-on)
    const squash = 0.3 + 0.7 * sideOn;
    const drawCap = (cx, cy, r) => {
      const cg = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.04, cx, cy, r * 1.0);
      cg.addColorStop(0, p.light);
      cg.addColorStop(0.5, p.base);
      cg.addColorStop(1, p.dark);
      ctx.beginPath(); ctx.ellipse(cx, cy, r, r * squash, 0, 0, TAU); ctx.fillStyle = cg; ctx.fill();
      ctx.lineWidth = Math.max(1, r * 0.08); ctx.strokeStyle = p.edge; ctx.stroke();
    };
    drawCap(x1, y1, r1);
    drawCap(x2, y2, r2);
  }

  function pushBall(w, r, palName, bias, face) {
    camSpace(w[0], w[1], w[2], P0);
    const z = P0.z;
    if (z < NEAR + 0.12) return;
    const rs = focal * r / z;
    const sx = W * 0.5 + P0.x * focal / z;
    const sy = H * 0.5 - P0.y * focal / z;
    if (rs < 0.35 || sx < -rs - 40 || sx > W + rs + 40 || sy < -rs - 40 || sy > H + rs + 40) return;
    parts.push({
      z: z - (bias || 0),
      draw() { drawBall(sx, sy, rs, palName, true); if (face !== undefined && rs > 3) drawFace(sx, sy, rs, face); }
    });
  }

  function pushCapsule(w1, w2, r, palName, bias) {
    camSpace(w1[0], w1[1], w1[2], P0);
    camSpace(w2[0], w2[1], w2[2], P1);
    let x1 = P0.x, y1 = P0.y, z1 = P0.z;
    let x2 = P1.x, y2 = P1.y, z2 = P1.z;
    if (z1 < NEAR && z2 < NEAR) return;
    if (z1 < NEAR || z2 < NEAR) {
      const t = (NEAR - z1) / (z2 - z1);
      if (z1 < NEAR) { x1 += (x2 - x1) * t; y1 += (y2 - y1) * t; z1 = NEAR; }
      else { x2 += (x1 - x2) * t; y2 += (y1 - y2) * t; z2 = NEAR; }
    }
    const r1 = Math.min(focal * r / Math.max(z1, NEAR), 700);
    const r2 = Math.min(focal * r / Math.max(z2, NEAR), 700);
    const sx1 = W * 0.5 + x1 * focal / z1, sy1 = H * 0.5 - y1 * focal / z1;
    const sx2 = W * 0.5 + x2 * focal / z2, sy2 = H * 0.5 - y2 * focal / z2;
    const margin = Math.max(r1, r2) + 40;
    if ((sx1 < -margin && sx2 < -margin) || (sx1 > W + margin && sx2 > W + margin)) return;
    if ((sy1 < -margin && sy2 < -margin) || (sy1 > H + margin && sy2 > H + margin)) return;
    parts.push({
      z: (z1 + z2) * 0.5 - (bias || 0),
      draw() { drawCapsule(sx1, sy1, r1, sx2, sy2, r2, palName); }
    });
  }

  // Visor face with glowing sensor eyes and a mouth slit.
  function drawFace(sx, sy, r, facing) {
    if (facing < 0.12) return;
    const w = Math.max(0.22, facing);
    const vw = r * 0.66 * w;
    const vh = r * 0.26;
    const vx = sx, vy = sy - r * 0.02;
    // Dark visor
    const vg = ctx.createRadialGradient(vx - vw * 0.3, vy - vh * 0.35, vw * 0.05, vx, vy, Math.max(vw, vh) * 1.1);
    vg.addColorStop(0, DUMMY_PAL.visor.base);
    vg.addColorStop(1, DUMMY_PAL.visor.edge);
    ctx.beginPath(); ctx.ellipse(vx, vy, vw, vh, 0, 0, TAU); ctx.fillStyle = vg; ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.05); ctx.strokeStyle = DUMMY_PAL.visor.edge; ctx.stroke();
    // Eyes
    const ew = Math.max(1.5, vw * 0.26), eh = Math.max(1.6, vh * 0.5);
    ctx.fillStyle = DUMMY_PAL.eye.base;
    ctx.beginPath(); ctx.ellipse(vx - vw * 0.37, vy, ew, eh, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(vx + vw * 0.37, vy, ew, eh, 0, 0, TAU); ctx.fill();
    // Eye glint
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath(); ctx.ellipse(vx - vw * 0.37, vy - eh * 0.28, ew * 0.4, eh * 0.4, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(vx + vw * 0.37, vy - eh * 0.28, ew * 0.4, eh * 0.4, 0, 0, TAU); ctx.fill();
    // Mouth slit
    ctx.fillStyle = '#0b0e13';
    ctx.beginPath(); ctx.ellipse(vx, vy + vh * 0.22, vw * 0.18, vh * 0.09, 0, 0, TAU); ctx.fill();
  }

  function drawDummyShadow() {
    camSpace(DUMMY.x, 0, DUMMY.z, P0);
    if (P0.z < 0.45) return;
    const horiz = Math.hypot(camX - DUMMY.x, camZ - DUMMY.z);
    const squash = clamp(camY / Math.max(0.7, horiz), 0.1, 1.25);
    const rx = focal * 0.72 / P0.z;
    const ry = rx * squash;
    const sx = W * 0.5 + P0.x * focal / P0.z;
    const sy = H * 0.5 - P0.y * focal / P0.z;
    ctx.fillStyle = 'rgba(30,56,30,0.22)';
    ctx.beginPath(); ctx.ellipse(sx, sy, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(30,56,30,0.16)';
    ctx.beginPath(); ctx.ellipse(sx, sy, rx * 0.6, ry * 0.6, 0, 0, TAU); ctx.fill();
  }

  function drawDummy() {
    if (Math.abs(camX - DUMMY.x) > 60 || Math.abs(camZ - DUMMY.z) > 60) return;
    drawDummyShadow();
    parts.length = 0;
    const facing = facingFactor(DUMMY.x, DUMMY.z);

    // Subtle idle breathing sway when standing still.
    const idle = Math.sin(state.time * 1.6) * 0.018 * (1 - Math.min(1, dummy.fall));

    // Head & neck
    pushBall(dw(0, 1.82, 0), 0.24, 'body', 0, facing);
    pushCapsule(dw(0, 1.60, 0), dw(0, 1.80, 0), 0.062, 'joint', 0.02);

    // Torso & pelvis
    pushCapsule(dw(0, 1.22, 0), dw(0, 1.60, 0), 0.21, 'body');
    pushCapsule(dw(0, 0.96, 0), dw(0, 1.22, 0), 0.17, 'body');

    // Legs (thigh + shin + boot)
    for (let s = -1; s <= 1; s += 2) {
      const hx = s * 0.10 + idle;
      pushCapsule(dw(hx, 1.00, 0), dw(s * 0.105, 0.60, 0.02), 0.115, 'body');     // thigh
      pushCapsule(dw(s * 0.105, 0.60, 0.02), dw(s * 0.10, 0.16, 0.02), 0.092, 'body'); // shin
      pushBall(dw(s * 0.105, 0.60, 0.02), 0.088, 'joint', 0.04);                  // knee
      pushCapsule(dw(s * 0.10, 0.085, 0.04), dw(s * 0.10, 0.00, 0.28), 0.098, 'boot', 0.02); // boot
    }

    // Arms (shoulder + upper arm + forearm + hand)
    for (let s = -1; s <= 1; s += 2) {
      const sh = dw(s * 0.32, 1.50, 0);
      const el = dw(s * 0.45, 1.18, 0.04);
      const wr = dw(s * 0.49, 0.90, 0.10);
      pushBall(dw(s * 0.30, 1.53, 0), 0.10, 'joint', 0.04);                      // shoulder
      pushCapsule(sh, el, 0.082, 'body');                                        // upper arm
      pushBall(el, 0.084, 'joint', 0.05);                                        // elbow
      pushCapsule(el, wr, 0.072, 'body');                                        // forearm
      pushBall(dw(s * 0.50, 0.84, 0.115), 0.086, 'body', 0.02);                  // hand
    }

    parts.sort((a, b) => b.z - a.z);
    for (let i = 0; i < parts.length; i++) parts[i].draw();
  }

  function render() {
    camX = state.px;
    camY = EYE + state.jumpH + state.bobY;
    camZ = state.pz;
    cosY = Math.cos(state.yaw); sinY = Math.sin(state.yaw);
    cosP = Math.cos(state.pitch); sinP = Math.sin(state.pitch);
    focal = (H * 0.5) / Math.tan((state.fov * Math.PI / 180) * 0.5);

    ctx.save();
    if (Math.abs(state.roll) > 0.0002) {
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(state.roll);
      ctx.translate(-W * 0.5, -H * 0.5);
    }
    drawSky();
    drawFloor();
    drawDummy();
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

  function playThud(strength) {
    if (!soundOn || !audioCtx || audioCtx.state !== 'running') return;
    try {
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(130, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.13);
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.2 * strength, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + 0.19);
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

    // Dummy collision — blocks the player and rocks the dummy on impact.
    const minDist = DUMMY.r + PLAYER_R;
    const ddx = state.px - DUMMY.x, ddz = state.pz - DUMMY.z;
    const ddist = Math.hypot(ddx, ddz);
    if (ddist < minDist) {
      let nxv, nzv;
      if (ddist > 0.0001) { nxv = ddx / ddist; nzv = ddz / ddist; }
      else { nxv = 0; nzv = 1; }
      state.px = DUMMY.x + nxv * minDist;
      state.pz = DUMMY.z + nzv * minDist;
      const vn = state.vx * nxv + state.vz * nzv;
      if (vn < 0) {
        state.vx -= vn * nxv;
        state.vz -= vn * nzv;
        const impact = -vn;
        if (impact > 0.35) {
          // Knock the dummy back a little
          dummy.velX += -nxv * impact * 0.06;
          dummy.velZ += -nzv * impact * 0.06;
          // Tip it over in the hit direction
          dummy.fallDirX = -nxv;
          dummy.fallDirZ = -nzv;
          dummy.fall = Math.max(dummy.fall, clamp(impact / 3.0, 0, 1));
          if (impact > 1.8 && state.time - dummy.lastHit > 0.3) {
            dummy.lastHit = state.time;
            playThud(clamp(impact / 4.5, 0.35, 1));
          }
        }
      }
    }

    // Recover the dummy: tip toward the hit direction, then spring upright.
    const tgtX = dummy.fallDirX * dummy.fall;
    const tgtZ = dummy.fallDirZ * dummy.fall;
    dummy.velX += ((tgtX - dummy.leanX) * 9 - 5.5 * dummy.velX) * dt;
    dummy.velZ += ((tgtZ - dummy.leanZ) * 9 - 5.5 * dummy.velZ) * dt;
    dummy.leanX += dummy.velX * dt;
    dummy.leanZ += dummy.velZ * dt;
    dummy.leanX = clamp(dummy.leanX, -0.92, 0.92);
    dummy.leanZ = clamp(dummy.leanZ, -0.92, 0.92);
    dummy.fall = Math.max(0, dummy.fall - dt * 2.2);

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
    dummy,
    get started() { return started; },
    get locked() { return pointerLocked; }
  };
})();
