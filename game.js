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

  // ---------------------------------------------------------------------------
  // Gun — first-person weapon, drawn procedurally (no images).
  // ---------------------------------------------------------------------------
  const GUN = {
    ammoMax: 12,
    cooldown: 0.13,
    range: 44,
    kick: 0.55,
    reloadTime: 1.1,
    bobSpeed: 1.05
  };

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
  // ---------------------------------------------------------------------------
  // Software 3D pipeline — everything is built from vertices & faces, then
  // projected and rasterized as filled polygons. No images, no circle/ellipse
  // "draws."
  // ---------------------------------------------------------------------------
  function v3(x, y, z) { return { x, y, z }; }
  function sub(a, b) { return v3(a.x - b.x, a.y - b.y, a.z - b.z); }
  function cross(a, b) { return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
  function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function normalize(a) { const m = Math.hypot(a.x, a.y, a.z) || 1; return v3(a.x / m, a.y / m, a.z / m); }

  const LIGHT = normalize(v3(0.4, -0.8, 0.5));

  // Scale -> rotate(yaw,pitch,roll) -> translate a local point to world.
  function xform(lx, ly, lz, wx, wy, wz, rx, ry, rz, sx, sy, sz, out) {
    let x = lx * sx, y = ly * sy, z = lz * sz;
    if (rz) { const c = Math.cos(rz), s = Math.sin(rz); const nx = x * c - y * s; y = x * s + y * c; x = nx; }
    if (rx) { const c = Math.cos(rx), s = Math.sin(rx); const ny = y * c - z * s; z = y * s + z * c; y = ny; }
    if (ry) { const c = Math.cos(ry), s = Math.sin(ry); const nz = z * c - x * s; x = z * s + x * c; z = nz; }
    out.x = x + wx; out.y = y + wy; out.z = z + wz;
  }

  // Rotate only a direction vector (camera yaw/pitch, no translation).
  function rotDir(dx, dy, dz, out) {
    const rx = dx * cosY + dz * sinY;
    const rzf = dx * sinY - dz * cosY;
    out.x = rx;
    out.y = dy * cosP - rzf * sinP;
    out.z = rzf * cosP + dy * sinP;
  }

  // World -> camera space.
  function toCam(x, y, z, out) {
    const dx = x - camX, dy = y - camY, dz = z - camZ;
    const rx = dx * cosY + dz * sinY;
    const rzf = dx * sinY - dz * cosY;
    out.x = rx;
    out.y = dy * cosP - rzf * sinP;
    out.z = rzf * cosP + dy * sinP;
  }

  // Camera-space point -> screen.
  function proj(x, y, z, out) {
    out.sx = W * 0.5 + focal * x / z;
    out.sy = H * 0.5 - focal * y / z;
    out.depth = z;
  }

  function mixColor(hex, t) {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    const k = Math.max(0, Math.min(1, t));
    return 'rgb(' + Math.round(r * k) + ',' + Math.round(g * k) + ',' + Math.round(b * k) + ')';
  }

  // Filled polygon (flat shaded).
  function drawPoly(pts, shade) {
    if (pts.length < 3) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].sx, pts[0].sy);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
    ctx.closePath();
    ctx.fillStyle = shade;
    ctx.fill();
  }

  // A model = local vertices + triangle faces (vertex indices + normal).
  function mesh(verts, faces, base) { return { verts, faces, base }; }

  // Axis-aligned box centered at origin, half-extents w/h/d.
  function buildBox(w, h, d) {
    const v = [
      v3(-w, -h, -d), v3(w, -h, -d), v3(w, h, -d), v3(-w, h, -d),
      v3(-w, -h, d), v3(w, -h, d), v3(w, h, d), v3(-w, h, d)
    ];
    const f = [
      { i: [0, 1, 2] }, { i: [0, 2, 3] },   // back
      { i: [4, 6, 5] }, { i: [4, 7, 6] },   // front
      { i: [0, 4, 7] }, { i: [0, 7, 3] },   // left
      { i: [1, 5, 6] }, { i: [1, 6, 2] },   // right
      { i: [0, 5, 4] }, { i: [0, 1, 5] },   // bottom
      { i: [3, 2, 6] }, { i: [3, 6, 7] }    // top
    ];
    return mesh(v, f);
  }

  // Cylinder centered at origin, axis along Y, radius r, height h.
  function buildCyl(r, h, segs) {
    const v = [], f = [], hr = h * 0.5;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * TAU;
      v.push(v3(Math.cos(a) * r, -hr, Math.sin(a) * r));
      v.push(v3(Math.cos(a) * r, hr, Math.sin(a) * r));
    }
    const top = segs * 2, bot = top + 1;
    v.push(v3(0, hr, 0));   // top cap center
    v.push(v3(0, -hr, 0));  // bottom cap center
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const am = ((i + 0.5) / segs) * TAU;
      f.push({ i: [i * 2, j * 2, j * 2 + 1] });
      f.push({ i: [i * 2, j * 2 + 1, i * 2 + 1] });
      f.push({ i: [i * 2 + 1, j * 2 + 1, top] });
      f.push({ i: [j * 2, i * 2, bot] });
    }
    return mesh(v, f);
  }

  const boxMesh = buildBox(0.5, 0.5, 0.5);
  const cylMesh = buildCyl(0.5, 1.0, 10);

  // Draw a mesh at world position (wx,wy,wz) with rotation (rx,ry,rz) and scale (sx,sy,sz).
  function drawMesh(m, wx, wy, wz, rx, ry, rz, sx, sy, sz, base) {
    const world = [];
    for (let i = 0; i < m.verts.length; i++) {
      const lv = m.verts[i];
      const w = v3();
      xform(lv.x, lv.y, lv.z, wx, wy, wz, rx, ry, rz, sx, sy, sz, w);
      world.push(w);
    }
    const faces = [];
    for (let fi = 0; fi < m.faces.length; fi++) {
      const idx = m.faces[fi].i;
      const a = world[idx[0]], b = world[idx[1]], c = world[idx[2]];
      const ca = v3(), cb = v3(), cc = v3();
      toCam(a.x, a.y, a.z, ca); toCam(b.x, b.y, b.z, cb); toCam(c.x, c.y, c.z, cc);
      if (ca.z <= NEAR || cb.z <= NEAR || cc.z <= NEAR) continue;
      const wn = normalize(cross(sub(b, a), sub(c, a)));
      const cn = v3(); rotDir(wn.x, wn.y, wn.z, cn);
      if (cn.z >= 0) continue;          // backface cull (camera looks +Z)
      const depth = (ca.z + cb.z + cc.z) / 3;
      const shine = Math.max(0, dot(wn, LIGHT));
      faces.push({ depth, ca, cb, cc, shade: mixColor(base || m.base, 0.22 + 0.78 * shine) });
    }
    faces.sort((a, b) => b.depth - a.depth);
    const screen = [v3(), v3(), v3()];
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      proj(f.ca.x, f.ca.y, f.ca.z, screen[0]);
      proj(f.cb.x, f.cb.y, f.cb.z, screen[1]);
      proj(f.cc.x, f.cc.y, f.cc.z, screen[2]);
      drawPoly(screen, f.shade);
    }
  }

  const dummy = { leanX: 0, leanZ: 0, velX: 0, velZ: 0, lastHit: -10, fallDirX: 0, fallDirZ: 1, fall: 0 };

  // Dummy-local -> world, shearing by the lean so the whole figure tips over.
  function dw(ux, uy, uz) {
    return [DUMMY.x + ux + dummy.leanX * uy, uy, DUMMY.z + uz + dummy.leanZ * uy];
  }

  const C_BODY = '#f7c03c';
  const C_JOINT = '#8a939d';
  const C_BOOT = '#5f6670';
  const C_VISOR = '#1a1e25';

  function drawDummy() {
    if (Math.abs(camX - DUMMY.x) > 60 || Math.abs(camZ - DUMMY.z) > 60) return;
    drawDummyShadow();
    const idle = Math.sin(state.time * 1.6) * 0.018 * (1 - Math.min(1, dummy.fall));
    const B = boxMesh, Cy = cylMesh;

    // Head & neck
    drawMesh(B, dw(0, 1.82, 0)[0], dw(0, 1.82, 0)[1], dw(0, 1.82, 0)[2], 0, 0, 0, 0.24, 0.24, 0.24, C_BODY);
    drawMesh(Cy, dw(0, 1.70, 0)[0], dw(0, 1.70, 0)[1], dw(0, 1.70, 0)[2], 0, 0, 0, 0.062, 0.10, 0.062, C_JOINT);
    // Visor plate on the front of the head
    drawMesh(B, dw(0, 1.82, 0.235)[0], dw(0, 1.82, 0.235)[1], dw(0, 1.82, 0.235)[2], 0, 0, 0, 0.17, 0.095, 0.02, C_VISOR);

    // Torso & pelvis
    drawMesh(B, dw(0, 1.34, 0)[0], dw(0, 1.34, 0)[1], dw(0, 1.34, 0)[2], 0, 0, 0, 0.22, 0.38, 0.16, C_BODY);
    drawMesh(B, dw(0, 1.06, 0)[0], dw(0, 1.06, 0)[1], dw(0, 1.06, 0)[2], 0, 0, 0, 0.20, 0.26, 0.14, C_BODY);

    // Legs (thigh + shin + boot)
    for (let s = -1; s <= 1; s += 2) {
      const hx = s * 0.10 + idle;
      drawMesh(Cy, dw(hx, 1.00, 0)[0], dw(hx, 1.00, 0)[1], dw(hx, 1.00, 0)[2], 0, 0, 0, 0.105, 0.42, 0.105, C_BODY);
      drawMesh(Cy, dw(s * 0.105, 0.60, 0.02)[0], dw(s * 0.105, 0.60, 0.02)[1], dw(s * 0.105, 0.60, 0.02)[2], 0, 0, 0, 0.086, 0.44, 0.086, C_BODY);
      drawMesh(B, dw(s * 0.105, 0.60, 0.02)[0], dw(s * 0.105, 0.60, 0.02)[1], dw(s * 0.105, 0.60, 0.02)[2], 0, 0, 0, 0.088, 0.088, 0.088, C_JOINT);
      drawMesh(B, dw(s * 0.10, 0.085, 0.14)[0], dw(s * 0.10, 0.085, 0.14)[1], dw(s * 0.10, 0.085, 0.14)[2], 0, 0, 0, 0.11, 0.10, 0.28, C_BOOT);
    }

    // Arms (upper arm + forearm + hand)
    for (let s = -1; s <= 1; s += 2) {
      const sh = dw(s * 0.30, 1.46, 0);
      const el = dw(s * 0.44, 1.16, 0.04);
      drawMesh(Cy, sh[0], sh[1], sh[2], 0, 0, 0, 0.078, 0.34, 0.078, C_BODY);
      drawMesh(B, dw(s * 0.30, 1.53, 0)[0], dw(s * 0.30, 1.53, 0)[1], dw(s * 0.30, 1.53, 0)[2], 0, 0, 0, 0.10, 0.10, 0.10, C_JOINT);
      drawMesh(Cy, el[0], el[1], el[2], 0, 0, 0, 0.068, 0.32, 0.068, C_BODY);
      drawMesh(B, dw(s * 0.49, 0.96, 0.10)[0], dw(s * 0.49, 0.96, 0.10)[1], dw(s * 0.49, 0.96, 0.10)[2], 0, 0, 0, 0.086, 0.086, 0.09, C_BODY);
    }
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

  const gun = {
    ammo: GUN.ammoMax,
    reloading: 0,
    recoil: 0,
    bobPhase: 0,
    fire: 0,
    cooldown: 0,
    shake: 0
  };

  // ---------------------------------------------------------------------------
  // Gun — first-person weapon (built from projected polygons, no images).
  // ---------------------------------------------------------------------------
  function updateGun(dt) {
    if (gun.cooldown > 0) gun.cooldown = Math.max(0, gun.cooldown - dt);
    if (gun.fire > 0) gun.fire = Math.max(0, gun.fire - dt * 10);
    if (gun.shake > 0) gun.shake = Math.max(0, gun.shake - dt * 14);

    // Recoil springs back to idle
    gun.recoil += (0 - gun.recoil) * (1 - Math.exp(-18 * dt));

    // Walking bob
    const speed = Math.hypot(state.vx, state.vz);
    const groundFrac = state.grounded ? Math.min(1, speed / WALK_SPEED) : 0;
    gun.bobPhase += dt * TAU * GUN.bobSpeed * (1 + Math.min(1, speed / SPRINT_SPEED) * 0.6) * groundFrac;
    gun.bobY = Math.sin(gun.bobPhase) * (10 * state.bobAmt);

    // Reload
    if (gun.reloading > 0) {
      gun.reloading -= dt;
      if (gun.reloading <= 0) {
        gun.reloading = 0;
        gun.ammo = GUN.ammoMax;
      }
    }
  }

  function playGunshot() {
    if (!soundOn || !audioCtx || audioCtx.state !== 'running') return;
    try {
      const t = audioCtx.currentTime;
      // Noise burst (crack)
      const len = Math.floor(audioCtx.sampleRate * 0.09);
      const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
      const src = audioCtx.createBufferSource(); src.buffer = buf;
      const filt = audioCtx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 5200;
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.55, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      src.connect(filt); filt.connect(gain); gain.connect(audioCtx.destination);
      src.start(t);
      // Low thump
      const osc = audioCtx.createOscillator(); osc.type = 'sine';
      osc.frequency.setValueAtTime(95, t); osc.frequency.exponentialRampToValueAtTime(36, t + 0.12);
      const g2 = audioCtx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g2); g2.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + 0.22);
    } catch (_) { /* audio optional */ }
  }

  function startReload() {
    if (gun.reloading > 0 || gun.ammo >= GUN.ammoMax) return;
    gun.reloading = GUN.reloadTime;
  }

  function shootDummy() {
    const dx = Math.sin(state.yaw), dz = -Math.cos(state.yaw);
    const tx = DUMMY.x - state.px, tz = DUMMY.z - state.pz;
    const dist = Math.hypot(tx, tz);
    if (dist > GUN.range || dist < 0.0001) return;
    const align = (dx * tx + dz * tz) / dist;
    if (align < 0.62) return; // must be facing the dummy
    const impact = 4.5;
    const nx = tx / dist, nz = tz / dist;
    dummy.velX += nx * impact * 0.07;
    dummy.velZ += nz * impact * 0.07;
    dummy.fallDirX = nx; dummy.fallDirZ = nz;
    dummy.fall = Math.max(dummy.fall, 0.55);
    dummy.lastHit = state.time;
    playThud(0.9);
  }

  function fireGun() {
    if (!started) return;
    if (gun.reloading > 0 || gun.cooldown > 0) return;
    if (gun.ammo <= 0) { startReload(); return; }
    gun.ammo--;
    gun.cooldown = GUN.cooldown;
    gun.recoil += GUN.kick;
    gun.shake = 6;
    gun.fire = 1;
    playGunshot();
    shootDummy();
  }

  function drawGun() {
    const C_BODY = '#b8b8b8';
    const C_DARK = '#5c5c5c';

    let gx = W * 0.80;
    let gy = H * 0.93;
    gy -= gun.recoil * H * 0.11;   // kick upward
    gy += gun.bobY;                 // walk bob
    if (gun.shake > 0) {
      gx += (Math.random() - 0.5) * gun.shake * 3;
      gy += (Math.random() - 0.5) * gun.shake * 3;
    }

    ctx.save();
    ctx.translate(gx, gy);

    // Drawn as built filled polygons (rectangles), no gradients or strokes.
    const rect = (x, y, cw, ch, rot, shade) => {
      const c = Math.cos(rot), s = Math.sin(rot);
      const pts = [];
      const corners = [[-cw / 2, -ch / 2], [cw / 2, -ch / 2], [cw / 2, ch / 2], [-cw / 2, ch / 2]];
      for (let k = 0; k < 4; k++) {
        const ox = corners[k][0], oy = corners[k][1];
        pts.push({ sx: x + ox * c - oy * s, sy: y + ox * s + oy * c, depth: 1 });
      }
      drawPoly(pts, shade);
    };

    // Grip (held in hand)
    rect(6, 0, 30, 62, 0.05, C_BODY);
    // Slide
    rect(-34, -52, 42, 26, -0.08, C_DARK);
    // Barrel pointing toward center
    rect(-66, -60, 26, 10, -0.10, C_DARK);
    // Muzzle tip
    rect(-76, -64, 10, 8, -0.10, '#242424');

    // Muzzle flash (polygon, no arcs)
    if (gun.fire > 0.02) {
      const f = gun.fire;
      const x = -66 - 14, y = -60;
      const pts = [
        { sx: x, sy: y - 8 * f },
        { sx: x - 24 * f, sy: y - 5 * f },
        { sx: x - 28 * f, sy: y },
        { sx: x - 24 * f, sy: y + 5 * f },
        { sx: x, sy: y + 8 * f }
      ];
      ctx.beginPath();
      ctx.moveTo(pts[0].sx, pts[0].sy);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].sx, pts[i].sy);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,255,200,' + (0.9 * f) + ')';
      ctx.fill();
      ctx.fillStyle = 'rgba(255,140,40,' + (0.45 * f) + ')';
      ctx.beginPath();
      ctx.moveTo(pts[1].sx, pts[1].sy);
      ctx.lineTo(pts[2].sx, pts[2].sy);
      ctx.lineTo(pts[3].sx, pts[3].sy);
      ctx.lineTo(pts[4].sx, pts[4].sy);
      ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fill();
    }

    // Ammo counter
    ctx.fillStyle = 'rgba(16,16,16,0.8)';
    ctx.font = 'bold 12px "Roboto Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(gun.reloading > 0 ? 'RELOADING' : gun.ammo + '/' + GUN.ammoMax, 44, 44);

    ctx.restore();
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
    drawGun();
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
    if (e.code === 'KeyR') startReload();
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
  canvas.addEventListener('click', (e) => { if (started) fireGun(); });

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

    // Gun: recoil spring, walk bob, reload timer
    updateGun(dt);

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
    gun,
    get started() { return started; },
    get locked() { return pointerLocked; }
  };
})();
