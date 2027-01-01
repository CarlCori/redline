import * as THREE from 'three';

// S5: руки и ноги от первого лица (референс «Утечка»).
// Процедурный low-poly: кисти/рукава + бёдра/голени/ступни, всё крепится к камере.
// Чисто визуальные: не участвуют в коллизиях/физике/фаззинге, в миникарту не попадают.

const SKIN = 0xd9b48f;
const SLEEVE = 0x3a4a5c; // палитра REDLINE: приглушённый городской синий
const PANTS = 0x2c2f36;
const SHOE = 0x1a1c22;

const mat = (color) => new THREE.MeshLambertMaterial({ color });
const mats = [];
const trackMat = (role, color) => { const m = mat(color); mats.push({ role, m }); return m; };
const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);

export function createLimbs(camera) {
  const group = new THREE.Group(); // риг: всё живёт в локальных координатах камеры
  const arms = [];
  const legs = [];

  // рука: плечо → предплечье → кисть
  const makeArm = (side) => {
    const shoulder = new THREE.Group();
    const upper = box(0.09, 0.30, 0.09, trackMat('sleeve', SLEEVE));
    upper.position.y = -0.15;
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -0.30;
    const fore = box(0.08, 0.28, 0.08, trackMat('skin', SKIN));
    fore.position.y = -0.14;
    elbow.add(fore);
    const hand = box(0.09, 0.10, 0.11, trackMat('skin', SKIN));
    hand.position.y = -0.30;
    elbow.add(hand);
    shoulder.add(elbow);
    shoulder.position.set(side * 0.26, -0.32, -0.42);
    group.add(shoulder);
    return { shoulder, elbow, hand, side };
  };

  // нога: бедро → голень → ступня
  const makeLeg = (side) => {
    const hip = new THREE.Group();
    const thigh = box(0.11, 0.42, 0.11, trackMat('pants', PANTS));
    thigh.position.y = -0.21;
    hip.add(thigh);
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    const shin = box(0.09, 0.40, 0.09, trackMat('pants', PANTS));
    shin.position.y = -0.20;
    knee.add(shin);
    const foot = box(0.10, 0.07, 0.22, trackMat('shoe', SHOE));
    foot.position.set(0, -0.42, -0.06);
    knee.add(foot);
    hip.add(knee);
    hip.position.set(side * 0.14, -1.05, -0.10);
    group.add(hip);
    return { hip, knee, foot, side };
  };

  for (const s of [-1, 1]) { arms.push(makeArm(s)); legs.push(makeLeg(s)); }
  camera.add(group);

  let phase = 0; // фаза шага (рад): растёт от пройденного пути
  let bob = 0;   // покачивание тела от скорости

  // целевые позы по состояниям игрока: [плечо.x, локоть.x, бедро.x, колено.x]
  const POSES = {
    ground: { sx: 0, ex: -0.35, hx: 0, kx: 0.15 },
    air:    { sx: -0.5, ex: -0.9, hx: -0.35, kx: 0.7 },
    wall:   { sx: 0.9, ex: -0.4, hx: -0.2, kx: 0.3 },
    hang:   { sx: -2.4, ex: -0.2, hx: -0.1, kx: 0.25 },
    climb:  { sx: -0.6, ex: -0.8, hx: 0, kx: 0.5 },
    vault:  { sx: -1.2, ex: -0.6, hx: -0.3, kx: 0.6 },
    mantle: { sx: -1.6, ex: -0.5, hx: -0.2, kx: 0.4 },
    zip:    { sx: -2.2, ex: -0.15, hx: -0.15, kx: 0.3 },
  };

  const api = {
    applyPalette(p) {
      if (!p) return;
      for (const item of mats) {
        const c = p[item.role];
        if (c != null) item.m.color.setHex(c);
      }
    },
    group, arms, legs,
    get phase() { return phase; },
    setVisible(v) { group.visible = !!v; },
    update(dt, player) {
      const vel = player.vel;
      const speed = vel ? Math.hypot(vel.x, vel.z) : 0;
      const st = player.state || 'ground';
      const sprint = player.sprinting && speed > 5;
      phase += speed * dt * (sprint ? 2.2 : 1.7);
      const sw = Math.sin(phase);
      const sw2 = Math.sin(phase + Math.PI);
      const amp = st === 'ground' ? Math.min(1, speed / 6) * (sprint ? 1.15 : 0.75) : 0;

      // покачивание от скорости (idle-дрожь)
      const targetBob = st === 'ground' ? Math.min(0.05, speed * 0.006) : 0;
      bob += (targetBob - bob) * Math.min(1, 8 * dt);
      group.position.y = -Math.abs(Math.sin(phase)) * bob * 2;

      const t = POSES[st] || POSES.ground;
      let sx = t.sx, ex = t.ex, hx = t.hx, kx = t.kx;
      if (player.sliding) { sx = -1.4; ex = -0.3; }            // подкат: рука у асфальта
      if (player.rollT > 0) { sx = -1.8; ex = -1.0; hx = -0.6; kx = 1.2; } // кувырок

      const k = Math.min(1, 10 * dt);
      for (const a of arms) {
        const armSw = a.side < 0 ? sw : sw2; // руки противофазно ногам
        const tx = sx + armSw * amp * 0.7;
        const tz = a.side * 0.12;
        a.shoulder.rotation.x += (tx - a.shoulder.rotation.x) * k;
        a.shoulder.rotation.z += (tz - a.shoulder.rotation.z) * k;
        const tex = ex - Math.max(0, armSw) * amp * 0.6;
        a.elbow.rotation.x += (tex - a.elbow.rotation.x) * k;
      }
      for (const l of legs) {
        const legSw = l.side < 0 ? sw : sw2;
        const thx = hx + legSw * amp * 0.8;
        l.hip.rotation.x += (thx - l.hip.rotation.x) * k;
        const tkx = kx + Math.max(0, -legSw) * amp * 0.8;
        l.knee.rotation.x += (tkx - l.knee.rotation.x) * k;
      }
    },
  };
  return api;
}