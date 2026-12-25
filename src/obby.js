import * as THREE from 'three';

// обби-квартал: клетка города (i=10, j=9) — полоса препятствий над лавой
export const OBBY = { x0: 257.5, x1: 367.5, z0: 132.5, z1: 242.5, floorY: 3, killY: 1.2 };

const mat = (c) => new THREE.MeshLambertMaterial({ color: c });

function lavaTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#3b1f5e';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 2 + Math.random() * 9;
    g.fillStyle = Math.random() < 0.5 ? '#5b2f8f' : '#1f8f8f';
    g.globalAlpha = 0.25 + Math.random() * 0.4;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

// доска-указатель (как городские из S1), без коллайдера
function board(world, x, z, yaw, lines, w, h, cw, ch, color = '#ffc53d', y0 = 0) {
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  g.fillStyle = '#161c24';
  g.fillRect(0, 0, cw, ch);
  g.strokeStyle = color;
  g.lineWidth = 6;
  g.strokeRect(3, 3, cw - 6, ch - 6);
  g.fillStyle = '#eef3f8';
  g.font = 'bold ' + Math.min(34, (ch / lines.length) * 0.78) + 'px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((t, i) => g.fillText(t, cw / 2, (ch / lines.length) * (i + 0.5)));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  plane.position.set(x, y0 + 2.6 + h / 2, z);
  plane.rotation.y = yaw;
  world.group.add(plane);
  const legMat = mat(0x3f4348);
  for (const dx of [-w / 2 + 0.3, w / 2 - 0.3]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.6, 0.12), legMat);
    leg.position.set(x + Math.cos(yaw) * dx, y0 + 1.3, z - Math.sin(yaw) * dx);
    world.group.add(leg);
  }
}

// плита-платформа: обычный бокс (без roof:true), сверху y. Метка obby — чтобы проверка
// декора кровель не приняла плиту за венткоробку.
function mkPlat(world, cps) {
  return (cx, cz, w, d, y, mat_, opts = {}) => {
    const c = { t: 'b', minX: cx - w / 2, minZ: cz - d / 2, maxX: cx + w / 2, maxZ: cz + d / 2,
      top: y, bottom: y - 0.45, surf: 'concrete', obby: true };
    world.colliders.push(c);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, d), mat_);
    mesh.position.set(cx, y - 0.225, cz);
    world.group.add(mesh);
    c.mesh = mesh;
    if (opts.dyn) world.addDyn(c, opts.dyn);
    if (opts.cp !== false) {
      c.cpIndex = cps.length;
      cps.push({ x: cx, z: cz, y, r: opts.r || 2.5, hint: opts.hint || 'Прыгай дальше' });
    }
    return c;
  };
}

// зиплайн: столбы, трос, якоря; y якорей = top + 2.6, входы = top + 0.05 (как в городе)
function mkZip(world) {
  const post = (x, z, top) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.6, 8), mat(0x555c66));
    m.position.set(x, top + 1.3, z);
    world.group.add(m);
  };
  return (ax, az, aTop, bx, bz, bTop, tag = {}) => {
    const a = new THREE.Vector3(ax, aTop + 2.6, az);
    const b = new THREE.Vector3(bx, bTop + 2.6, bz);
    const dir = b.clone().sub(a);
    const len = dir.length();
    dir.normalize();
    post(ax, az, aTop);
    post(bx, bz, bTop);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, len, 6), mat(0xc9d2dc));
    cable.position.copy(a).add(b).multiplyScalar(0.5);
    cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    world.group.add(cable);
    for (const p of [a, b]) {
      const anchor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), mat(0xffc53d));
      anchor.position.copy(p);
      world.group.add(anchor);
    }
    world.ziplines.push({
      a, b, dir, len, obby: true, course: false, ...tag,
      aIn: new THREE.Vector3(ax, aTop + 0.05, az),
      bIn: new THREE.Vector3(bx, bTop + 0.05, bz),
      aTop, bTop,
    });
  };
}

// подъём вверх: лестница у края площадки + площадка приземления наверху.
// Лестница — единственный способ подняться на десятки метров: зип катит только вниз.
// dir: 0 = +x, 1 = -x, 2 = +z, 3 = -z
function lift(world, plat, px, pz, y, up, dir, mat_, opts = {}) {
  const hw = 1.7;
  const lx = dir === 0 ? px + hw + 0.5 : dir === 1 ? px - hw - 0.5 : px;
  const lz = dir === 2 ? pz + hw + 0.5 : dir === 3 ? pz - hw - 0.5 : pz;
  world.addClimber(lx, lz, y, y + up, true);
  // площадка приземления накрывает верх лестницы: встали наверху — можно шагнуть вперёд
  const nx = dir === 0 ? lx + 1.2 : dir === 1 ? lx - 1.2 : px;
  const nz = dir === 2 ? lz + 1.2 : dir === 3 ? lz - 1.2 : pz;
  return plat(nx, nz, 3.4, 3.4, y + up, mat_, { hint: `Лестница: +${up} м`, ...opts });
}

export function buildObby(world) {
  const g = world.group;
  const M = {
    rim: mat(0x6b6f76), plat: mat(0x4a4e55), beam: mat(0x8d6a3f),
    blink: mat(0x2f9e8f), move: mat(0xc9803a), pad: mat(0x5fbf4a), ramp: mat(0x5a6068),
  };
  const cps = [];

  const plat = mkPlat(world, cps);

  // 0) арена: бортик по периметру + парапет, внутри — лава
  const rim = (x0, z0, x1, z1) => {
    const c = { t: 'b', minX: x0, minZ: z0, maxX: x1, maxZ: z1, top: OBBY.floorY, bottom: 0, surf: 'concrete' };
    world.colliders.push(c);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, OBBY.floorY, z1 - z0), M.rim);
    mesh.position.set((x0 + x1) / 2, OBBY.floorY / 2, (z0 + z1) / 2);
    g.add(mesh);
  };
  rim(OBBY.x0, OBBY.z0, 265.5, OBBY.z1);      // западный (сюда ведёт рампа входа)
  rim(359.5, OBBY.z0, OBBY.x1, OBBY.z1);      // восточный
  rim(265.5, OBBY.z0, 359.5, 140.5);          // южный
  rim(265.5, 234.5, 359.5, OBBY.z1);          // северный
  // парапет снаружи, чтобы не свалиться с бортика в город (кроме входа)
  const parapet = (x0, z0, x1, z1) => world.addBox(x0, z0, x1, z1, OBBY.floorY + 0.6, OBBY.floorY, 'concrete');
  parapet(OBBY.x0, OBBY.z0, OBBY.x0 + 0.4, 177);
  parapet(OBBY.x0, 185, OBBY.x0 + 0.4, OBBY.z1);
  parapet(OBBY.x1 - 0.4, OBBY.z0, OBBY.x1, OBBY.z1);
  parapet(OBBY.x0, OBBY.z1 - 0.4, OBBY.x1, OBBY.z1);
  parapet(OBBY.x0, OBBY.z0, OBBY.x1, OBBY.z0 + 0.4);

  // лава: плоскость на y=0.8, без коллайдера (смерть по killY)
  const lava = new THREE.Mesh(new THREE.PlaneGeometry(OBBY.x1 - OBBY.x0, OBBY.z1 - OBBY.z0),
    new THREE.MeshLambertMaterial({ map: lavaTexture() }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.set((OBBY.x0 + OBBY.x1) / 2, 0.8, (OBBY.z0 + OBBY.z1) / 2);
  g.add(lava);

  // вход: рампа с улицы на бортик + доска «ОББИ»
  const rl = OBBY.x0 - 9, rw = 3; // рампа 9 м, подъём 3 м → 18.4°
  world.addRamp(rl, 178, OBBY.x0, 184, 0, OBBY.floorY, 'x');
  const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(OBBY.x0 - rl, OBBY.floorY), 0.3, rw), M.ramp);
  rampMesh.position.set((rl + OBBY.x0) / 2, OBBY.floorY / 2, 181);
  rampMesh.rotation.z = Math.atan2(OBBY.floorY, OBBY.x0 - rl);
  g.add(rampMesh);
  board(world, rl - 2.5, 186, -Math.PI / 2, ['ОББИ', '→ полоса препятствий', 'клавиша 3'], 4, 1.6, 384, 128, '#a98bff');

  // 1) «Разминка»: платформы 3.4×3.4, разрывы ~3.1
  plat(261.5, 181, 7, 8, 3.0, M.plat, { hint: 'Старт обби — жми E на плите' });
  cps[0].start = true;
  plat(269.5, 181, 3.4, 3.4, 3.3, M.plat, { cp: false });
  plat(276, 181, 3.4, 3.4, 3.5, M.plat);
  plat(282.5, 181, 3.4, 3.4, 3.7, M.plat);
  plat(289, 181, 3.4, 3.4, 3.9, M.plat, { hint: 'Балки: узкие, поворачивай' });

  // 2) «Балки»: 0.6×8, повороты, рампа вниз
  plat(295, 178.5, 8, 1.4, 4.2, M.beam);
  plat(296.5, 172.5, 1.4, 8, 4.5, M.beam);
  plat(290, 167, 8, 1.4, 4.8, M.beam, { hint: 'Рампа вниз: подкатись (C)' });
  world.addRamp(278, 165.5, 286, 168.5, 3.4, 4.8, 'x'); // высокая к балке, съезжаем к платформе
  plat(275, 167, 3.4, 3.4, 3.4, M.plat);

  // 3) «Исчезающие плиты»: blink 1.4 вкл / 1.0 выкл, фазы 0 / 0.5 / 1.0
  plat(275, 173.5, 3, 3, 3.6, M.blink, { cp: false, dyn: { kind: 'blink', onT: 1.4, offT: 1.0, phase: 0 } });
  plat(275, 179.5, 3, 3, 3.8, M.blink, { dyn: { kind: 'blink', onT: 1.4, offT: 1.0, phase: 0.5 } });
  plat(278.5, 185, 3, 3, 4.0, M.blink, { dyn: { kind: 'blink', onT: 1.4, offT: 1.0, phase: 1.0 } });
  plat(285, 185, 3, 3, 4.2, M.blink, { dyn: { kind: 'blink', onT: 1.4, offT: 1.0, phase: 0.5 } });

  // 4) «Платформы»: движимые + пружина
  plat(291.5, 185, 3, 3, 4.4, M.move, { dyn: { kind: 'move', x: 291.5, z: 185, y: 4.4, dz: 1.5, period: 5, phase: 0 } });
  plat(298, 185, 3.4, 3.4, 4.6, M.plat);
  plat(304.5, 185, 3, 3, 4.8, M.move, { dyn: { kind: 'move', x: 304.5, z: 185, y: 4.8, dx: 1.5, period: 5, phase: 1.0 }, hint: 'Плита подкатывается: прыгай в близкой фазе' });
  plat(311, 185, 3.4, 3.4, 5.0, M.plat);
  plat(317, 189, 3.4, 3.4, 5.2, M.plat);

  // 5) «Пропасть»: два зипа подряд + балка-мостик
  const zip = mkZip(world);
  // зип катит только под гору (как в городе): принимающая плита ниже
  plat(323.5, 189, 3.4, 3.4, 5.4, M.plat, { hint: 'Зип: подходи и жми E' });
  // площадка приземления широкая: на зипах съезжаешь быстро
  plat(338, 202, 12, 12, 3.4, M.plat, { hint: 'Тормози (C) — площадка большая' });
  zip(323.5, 189, 5.4, 338, 202, 3.4);
  plat(330, 192, 3.4, 3.4, 3.6, M.plat);
  plat(330, 186, 8, 1.4, 3.8, M.beam, { hint: 'Мостик: узко и высоко над лавой' });

  // 6) «Финиш»: пружина поднимает на верхний этаж, дальше — узкие прыжки
  const pad2 = plat(330, 181, 3, 3, 4.0, M.pad, { hint: 'Пружина: подбросит вверх' });
  pad2.pad = 17;
  plat(330, 173, 5, 5, 9.0, M.plat);
  plat(336, 169, 3.4, 3.4, 8.6, M.plat);
  plat(342, 169, 2.6, 2.6, 8.4, M.plat);
  plat(350, 169, 8, 8, 7.0, M.rim, { hint: 'Финиш обби' });
  cps[cps.length - 1].finish = true;

  // «покатайся»: подъём-рампа с южного бортика и горка вниз
  plat(298, 146, 4, 4, 3.0, M.plat, { cp: false });
  world.addRamp(294, 145, 312, 151, 3.0, 10.3, 'x'); // 18 м, уклон 22° — разгон подкатом
  plat(315, 148, 4, 4, 10.3, M.plat, { cp: false, hint: 'Горка: съезжай на подкате (C)' });
  world.addRamp(294, 152, 312, 157, 3.0, 10.3, 'x'); // вторая горка: съезжаем вниз к площадке
  plat(292, 154.5, 4, 4, 3.0, M.plat, { cp: false });
  plat(297, 146.5, 3.4, 3.4, 2.9, M.plat, { cp: false });

  return cps;
}

// ---------------- мир-обби (S2b): отдельный мир за порталом ----------------
// Тот же обби, но без города: 2000×2000 м, лава везде, три секции на разной высоте.
// Цель — не красота, а длина: 60 чекпоинтов, на которых можно зависнуть на полчаса.

export const OBBY2 = { killY: -1.0, lavaY: -2.5, size: 2000, cps: 60 };

function portalTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#0d1016';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 5; i++) {
    g.strokeStyle = i % 2 ? '#3ddc84' : '#2f7fd6';
    g.lineWidth = 7;
    g.beginPath();
    g.arc(64, 64, 9 + i * 11, i * 0.8, i * 0.8 + 4.4);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// портал-арка: вход и выход между городом и миром-обби. Срабатывает по «E» в радиусе r.
export function makePortal(world, x, y, z, yaw, to, lines) {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.rotation.y = yaw;
  const frame = mat(0x2a3140);
  for (const sx of [-1.7, 1.7]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5, 0.5), frame);
    post.position.set(sx, 2.5, 0);
    grp.add(post);
  }
  const top = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.45, 0.5), frame);
  top.position.set(0, 5, 0);
  grp.add(top);
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(1.55, 24),
    new THREE.MeshBasicMaterial({ map: portalTexture(), side: THREE.DoubleSide })
  );
  disc.position.set(0, 2.5, 0.03);
  grp.add(disc);
  world.spinners.push(disc);          // крутится в world.tickDyn
  world.group.add(grp);
  // доска сбоку от арки, чтобы её не перекрывала
  if (lines) {
    board(world, x + Math.cos(yaw) * 3.4, z - Math.sin(yaw) * 3.4, yaw, lines, 3.4, 1.4, 320, 128, '#3ddc84', y);
  }
  const p = { x, y, z, r: 2.5, to, yaw };   // радиус 2.5 м — как в ТЗ, зипы рядом не задевает
  world.portals.push(p);
  return p;
}

export function buildObbyWorld(world) {
  const g = world.group;
  const M = {
    rim: mat(0x6b6f76), plat: mat(0x4a4e55), beam: mat(0x8d6a3f),
    blink: mat(0x2f9e8f), move: mat(0xc9803a),
  };
  const cps = [];
  const plat = mkPlat(world, cps);

  // лава: коллайдера нет — падение ниже killY = смерть, респавн на последний чекпоинт
  const deep = new THREE.Mesh(new THREE.PlaneGeometry(OBBY2.size, OBBY2.size), mat(0x11151c));
  deep.rotation.x = -Math.PI / 2;
  deep.position.y = OBBY2.lavaY - 8;
  g.add(deep);
  const lt = lavaTexture();
  lt.repeat.set(40, 40);
  const lava = new THREE.Mesh(
    new THREE.PlaneGeometry(OBBY2.size, OBBY2.size),
    new THREE.MeshLambertMaterial({ map: lt })
  );
  lava.rotation.x = -Math.PI / 2;
  lava.position.y = OBBY2.lavaY;
  g.add(lava);

  // змейка: ряды вдоль X (шаг 6.5), между рядами сдвиг 7 м по Z, направление чередуется.
  // Δy 0.2 — плиту можно шагнуть без прыжка; зазор 3.1 м — прыжок в спринте.
  const serp = (x0, z0, lens, y0, dy = 0.2, step = 6.5) => {
    const pts = [];
    let x = x0, z = z0, y = y0, dir = 1;
    for (const n of lens) {
      for (let i = 0; i < n; i++) { pts.push([x, z, y]); x += dir * step; y += dy; }
      x -= dir * step;
      z += 7;
      dir = -dir;
    }
    return pts;
  };

  // лестницы между секциями: по 14 м за подход, площадка приземления сверху
  const stairs = (from, n, up) => {
    let cx = from[0], cz = from[1], cy = from[2];
    for (let k = 0; k < n; k++) {
      const c = lift(world, plat, cx, cz, cy, up, 0, M.rim, { cp: false });
      cx = (c.minX + c.maxX) / 2;
      cz = (c.minZ + c.maxZ) / 2;
      cy = c.top;
    }
    return [cx, cz, cy];
  };

  // вертолёт у портала: сюда выходим из города, чекпоинтом не считается
  plat(-6.5, 0, 7, 7, 10, M.rim, { cp: false });
  makePortal(world, -6.5, 10, 0, 0, 'city', ['ПОРТАЛ', '→ город', 'жми E']);

  // §1 «Разминка»: 20 плит, две мигают, одна ездит
  const s1 = serp(0, 0, [7, 7, 6], 10);
  s1.forEach(([x, z, y], i) => {
    if (i === 0) {
      plat(x, z, 3.4, 3.4, y, M.plat, { hint: 'Старт мира-обби: 60 чекпоинтов' });
      cps[0].start = true;
      return;
    }
    if (i === 5 || i === 12) {
      plat(x, z, 3.2, 3.2, y, M.blink, {
        dyn: { kind: 'blink', onT: 1.4, offT: 1.0, phase: i === 5 ? 0.2 : 0.9 },
        hint: 'Мигающая плита: жди включения',
      });
      return;
    }
    if (i === 16) {
      plat(x, z, 3.2, 3.2, y, M.move, {
        dyn: { kind: 'move', x, z, y, dx: 1.2, period: 5, phase: 0.5 },
        hint: 'Ездящая плита: прыгай в близкой фазе',
      });
      return;
    }
    plat(x, z, 3.4, 3.4, y, M.plat);
  });

  // §2 «Конвейер»: ездящие плиты, 20 чекпоинтов
  const up2 = stairs(s1[s1.length - 1], 3, 14);
  board(world, up2[0] + 3.2, up2[1] - 3.2, 0, ['§2 КОНВЕЙЕР', 'плиты едут', 'жди фазу'], 3.4, 1.4, 320, 128, '#c9803a', up2[2]);
  const s2 = serp(up2[0] + 6.5, up2[1], [7, 7, 6], up2[2]);
  s2.forEach(([x, z, y], i) => {
    if (i === 4 || i === 15) {
      plat(x, z, 3.2, 3.2, y, M.blink, {
        dyn: { kind: 'blink', onT: 1.3, offT: 1.1, phase: i === 4 ? 0.0 : 0.7 },
        hint: 'Мигающая плита',
      });
      return;
    }
    if (i % 3 === 1) {
      const dz = i % 2 === 0;
      const dyn = dz
        ? { kind: 'move', x, z, y, dz: 1.2, period: 5, phase: i * 0.3 }
        : { kind: 'move', x, z, y, dx: 1.2, period: 5, phase: i * 0.3 };
      plat(x, z, 3.2, 3.2, y, M.move, { dyn, hint: 'Ездящая плита: прыгай в близкой фазе' });
      return;
    }
    plat(x, z, 3.4, 3.4, y, M.plat);
  });

  // §3 «Небо»: узкие балки над лавой, финиш наверху
  const up3 = stairs(s2[s2.length - 1], 4, 13);
  board(world, up3[0] + 3.2, up3[1] - 3.2, 0, ['§3 НЕБО', 'узкие балки', 'финиш наверху'], 3.4, 1.4, 320, 128, '#2f9e8f', up3[2]);
  // балка 1.4 м широкая: шаг 5.5 даёт зазор 4.1 м — в пределах требования ≤ 4.2 м
  const s3 = serp(up3[0] + 5.5, up3[1], [7, 7, 6], up3[2], 0.2, 5.5);
  s3.forEach(([x, z, y], i) => {
    const last = i === s3.length - 1;
    if (last) {
      plat(x, z, 8, 8, y, M.rim, { hint: 'Финиш мира-обби', r: 4 });
      cps[cps.length - 1].finish = true;
      return;
    }
    if (i === 4 || i === 9 || i === 14) {
      plat(x, z, 1.4, 3.4, y, M.blink, {
        dyn: { kind: 'blink', onT: 1.2, offT: 1.0, phase: i * 0.35 },
        hint: 'Мигающая балка',
      });
      return;
    }
    plat(x, z, 1.4, 3.4, y, M.beam, { hint: 'Узкая балка: тормози (C)' });
  });

  world.courseSpawn = new THREE.Vector3(s1[0][0], s1[0][2] + 0.1, s1[0][1]);
  world.courseSpawnYaw = -Math.PI / 2;   // взгляд вдоль трассы (+X)
  return cps;
}
