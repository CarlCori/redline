import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITY_HALF, CELL, CELLS, PLAZA_CELL, OBBY_CELL, drawCityMap } from './mapdata.js';
import { OBBY, buildObby, OBBY2, buildObbyWorld, makePortal } from './obby.js';

// ---------------------------------------------------------------------------
// Город 2x2 км: кварталы 125 м (дорога 15 м + блок 110 м), от 1-этажных домов
// до небоскрёбов ~320 м. Коллизии: точные AABB-боксы + вертикальные цилиндры,
// broadenphase — равномерная сетка.
// ---------------------------------------------------------------------------

// детерминированный ГСЧ (xorshift32) — карта воспроизводима по ?seed=
let _seed = (Date.now() % 1000000) | 1;
export function setSeed(v) { _seed = (Math.abs(v | 0) % 1000000) || 1; }
export function mapSeed() { return _mapSeed; }
export function getSeed() { return (_seed >>> 0) % 1000000 || 1; }

// seed, которым построена карта: запоминается до прокрутки ГСЧ, чтобы
// записанные результаты можно было повторить через ?seed=
let _mapSeed = getSeed();
function rnd() {
  _seed ^= _seed << 13; _seed ^= _seed >>> 17; _seed ^= _seed << 5;
  return ((_seed >>> 0) % 1000000) / 1000000;
}
const R = (a, b) => a + rnd() * (b - a);

// Тайл фасада: 12 м в ширину и 8 этажей (24 м) в высоту — 32 окна, каждое светится
// независимо, поэтому зажжённые окна не выстраиваются колонной этаж-за-этажом.
function facadeTexture(base, trim) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  const warm = ['#ffd27f', '#f7c05a', '#ffe6ad'];
  const cool = ['#cfe6ff', '#a9c9e8'];
  for (let f = 0; f < 8; f++) {
    const y0 = f * 32;
    for (let col = 0; col < 4; col++) {
      const lit = rnd() < 0.2;                        // ~20% окон горят
      const ww = 30 + Math.floor(rnd() * 3) * 5;      // ширина окна varies
      const x = col * 64 + 12 + (40 - ww) / 2;
      if (lit) {
        g.fillStyle = rnd() < 0.75 ? warm[Math.floor(rnd() * 3)] : cool[Math.floor(rnd() * 2)];
      } else {
        g.fillStyle = rnd() < 0.5 ? '#1c2733' : '#26313d';
      }
      g.fillRect(x, y0 + 5, ww, 17);
      if (lit) {
        g.fillStyle = 'rgba(255,255,255,0.14)';
        g.fillRect(x, y0 + 5, ww, 3);
        if (rnd() < 0.4) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x, y0 + 14, ww, 8); }
      } else {
        g.fillStyle = 'rgba(255,255,255,0.06)';
        g.fillRect(x, y0 + 5, ww, 3);
      }
      g.fillStyle = trim;
      g.fillRect(x - 2, y0 + 22, ww + 4, 2);
    }
    g.fillStyle = trim;
    g.fillRect(0, y0 + 26, 256, 3);
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.fillRect(0, y0 + 29, 256, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function scaleBoxUVs(geo, w, h, d, offU = 0, offV = 0) {
  // тайл фасада = 12 м по ширине и 24 м по высоте (8 этажей); смещения — чтобы
  // рисунок окон не совпадал у соседних зданий
  const uv = geo.attributes.uv;
  const scales = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = scales[f];
    const vu = f === 2 || f === 3 ? 12 : 24; // крыша/низ — по 12 м
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * su / 12 + offU, uv.getY(idx) * sv / vu + offV);
    }
  }
  uv.needsUpdate = true;
}

export class World {
  // opts.obbyWorld — отдельный мир за порталом: без города, лава везде (S2b)
  constructor(opts = {}) {
    this.obbyWorld = !!opts.obbyWorld;
    this.group = new THREE.Group();
    this.portals = [];     // арки: вход в мир-обби и выход обратно
    this.spinners = [];    // меши, которые крутятся каждый кадр (диск портала)
    this.colliders = [];
    this.dyn = [];          // динамические платформы обби: мигание и движение
    this.killY = null;      // ниже этой высоты — смерть (только у обби)
    this.killBox = null;    // план обби: лава только внутри, на подходе к рампе безопасно
    this.ziplines = [];
    this.spawn = new THREE.Vector3(190, 0, 250);
    this.spawnYaw = 0;
    this.courseSpawn = new THREE.Vector3(190, 0, 250); // старт и респавн на курсе // смотрит на -Z, в сторону площади с курсом
    this.grid = new Map();
    this.cellSize = 50;
    this._slabs = [];
    this._escCands = [];  // фасады высоток под пожарные лестницы
    this._plats = [];     // площадки пожарок (визуал — решётка)
    this._rails = [];     // поручни: только вид, без коллайдеров
    this.escapes = [];    // метаданные пожарок — для тестов
    this._roofs = [];     // кровли: для выбора горки
    this.slides = [];
    this.beacons = [];                        // S4.1: маяки-коллекции
    this.beaconMeshes = [];     // горки-скаты — метаданные для тестов
    this._trunks = [];
    this._canopies = [];
    this._tallBuildings = [];
    this._manualZips = [];
    this._poles = 0;      // стойки зиплайнов на кровлях
    this._propCount = 0;   // венткоробки/кондиционеры/трубы на кровлях
    this._towers = [];                       // основания водонапорных башен (для проверки свободной кровли)
    this._zipAnchors = [];
  }

  _initBuckets() {
    this._wallBuckets = new Map();
    this._roofBucket = [];
    // общие материалы: без них three.js создаёт новый по каждому мешу
    this._ladderMat = new THREE.MeshLambertMaterial({ color: 0xc2cad4 });
    this._pipeMat = new THREE.MeshLambertMaterial({ color: 0x8d959f });
    this._hvacMat = new THREE.MeshLambertMaterial({ color: 0x9aa3ab });   // венткоробки/кондиционеры
    this._tankMat = new THREE.MeshLambertMaterial({ color: 0x7d5c3c });   // бак водонапорной башни
    this._legMat = new THREE.MeshLambertMaterial({ color: 0x4d545c });
  }

  build() {
    _mapSeed = getSeed();
    this._initBuckets();
    if (this.obbyWorld) return this._buildObbyWorld();
    this._pickParks();
    this._ground();
    this._city();
    this._course();
    this._obby();
    this._ziplines();
    this._instancing();
    this._mergeBuildings();
    this._mergeStatic();
    this._buildRoutes();
    this._fireEscapes();
    this._slides();       // нужны точки roofRoute — после _buildRoutes()
    this._buildGrid();         // сетка запросов — после всех коллайдеров
    this._instancingEscapes();
    this._instancingSlides();
    this._beacons();
    return this;
  }

  _pickParks() {
    this._parks = new Set();
    for (let i = 0; i < CELLS; i++) {
      for (let j = 0; j < CELLS; j++) {
        if (i === 9 && j === 9) continue; // там площадь с курсом паркура
        if (i === OBBY_CELL[0] && j === OBBY_CELL[1]) continue; // там обби-квартал
        if (rnd() < 0.1) this._parks.add(i + ':' + j);
      }
    }
  }

  // ---------------- коллизии ----------------

  addBox(minX, minZ, maxX, maxZ, top, bottom = 0, surf = 'asphalt') {
    const c = { t: 'b', minX, minZ, maxX, maxZ, bottom, top, surf };
    this.colliders.push(c);
    return c;                    // созданный коллайдер — чтобы помечать свои (например, esc)
  }

  addCylinder(x, z, r, top, bottom = 0, surf = 'asphalt') {
    this.colliders.push({
      t: 'c', x, z, r, bottom, top, surf,
      minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
    });
  }

  // рампа: поверхность линейна от y0 до y1 вдоль оси (axis)
  addRamp(minX, minZ, maxX, maxZ, y0, y1, axis = 'x', surf = 'concrete') {
    const c = {
      t: 'r', minX, minZ, maxX, maxZ, axis, y0, y1, surf,
      bottom: Math.min(y0, y1), top: Math.max(y0, y1),
      x: (minX + maxX) / 2, z: (minZ + maxZ) / 2,
    };
    this.colliders.push(c);
    return c;
  }

  // высота рампы в точке (x, z)
  rampAt(c, x, z) {
    const t = c.axis === 'x'
      ? (x - c.minX) / Math.max(0.001, c.maxX - c.minX)
      : (z - c.minZ) / Math.max(0.001, c.maxZ - c.minZ);
    return c.y0 + (c.y1 - c.y0) * Math.min(1, Math.max(0, t));
  }

  // скатная крыша (одноэтажки): поверхность = конус с квадратным основанием
  addRoofSlope(x, z, hw, hd, eave, peak) {
    this.colliders.push({
      t: 'p', x, z, hw, hd, eave, peak, surf: 'roof',
      minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd,
      bottom: eave, top: peak,
    });
  }

  // труба или лестница на стене: по ней можно забраться на крышу
  addClimber(x, z, bottom, top, ladder = false) {
    const r = 0.34;
    const c = {
      t: 'l', x, z, r, bottom, top, surf: 'metal',
      minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r,
    };
    this.colliders.push(c);
    return c;
    if (ladder) {
      const g = new THREE.BoxGeometry(0.5, top - bottom, 0.1);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * (top - bottom) / 0.5);
      uv.needsUpdate = true;
      const m = new THREE.Mesh(g, this._ladderMat);
      m.position.set(x, (bottom + top) / 2, z);
      this.group.add(m);
    } else {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, top - bottom, 8), this._pipeMat);
      pipe.position.set(x, (bottom + top) / 2, z);
      this.group.add(pipe);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), this._pipeMat);
      cap.position.set(x, top + 0.06, z);
      this.group.add(cap);
    }
  }

  _buildGrid() {
    const cs = this.cellSize;
    this.grid.clear();          // идемпотентно: вызов повторяется после новых коллайдеров
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const x0 = Math.floor(c.minX / cs), x1 = Math.floor(c.maxX / cs);
      const z0 = Math.floor(c.minZ / cs), z1 = Math.floor(c.maxZ / cs);
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const key = x * 100000 + z;
          let arr = this.grid.get(key);
          if (!arr) { arr = []; this.grid.set(key, arr); }
          arr.push(i);
        }
      }
    }
  }

  // динамическая платформа: kind 'blink' (вкл/выкл) или 'move' (ездит по синусу)
  addDyn(c, dyn) {
    const d = { ...dyn, c, hw: (c.maxX - c.minX) / 2, hd: (c.maxZ - c.minZ) / 2 };
    c.dyn = d; // ссылка назад: потребители видят, что коллайдер динамический
    this.dyn.push(d);
    return d;
  }

  // тик динамических платформ: вызывается из main loop до player.update
  tickDyn(dt, t) {
    for (const d of this.dyn) {
      const c = d.c;
      if (d.kind === 'blink') {
        const cycle = d.onT + d.offT;
        const on = ((t + d.phase) % cycle) < d.onT;
        if (on !== (c.on !== false)) {
          c.on = on;
          if (c.mesh) c.mesh.visible = on;
        }
      } else if (d.kind === 'move') {
        const w = (t + d.phase) * (Math.PI * 2 / d.period);
        const nx = d.x + (d.dx || 0) * Math.sin(w);
        const nz = d.z + (d.dz || 0) * Math.sin(w);
        c.moveDx = nx - c.x;
        c.moveDz = nz - c.z;
        c.x = nx;
        c.z = nz;
        c.minX = nx - d.hw;
        c.maxX = nx + d.hw;
        c.minZ = nz - d.hd;
        c.maxZ = nz + d.hd;
        if (c.mesh) { c.mesh.position.x = nx; c.mesh.position.z = nz; }
      }
    }
    for (const d of this.spinners) d.rotation.z += dt * 0.9;   // диск портала
  }

  query(minX, minZ, maxX, maxZ) {
    const cs = this.cellSize;
    const out = new Set();
    const x0 = Math.floor(minX / cs), x1 = Math.floor(maxX / cs);
    const z0 = Math.floor(minZ / cs), z1 = Math.floor(maxZ / cs);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const arr = this.grid.get(x * 100000 + z);
        if (arr) for (const i of arr) out.add(this.colliders[i]);
      }
    }
    // динамические: всегда проверяются (их максимум несколько), в сетку города не кладём
    for (const d of this.dyn) {
      const c = d.c;
      if (c.on === false) continue;
      if (c.maxX < minX || c.minX > maxX || c.maxZ < minZ || c.minZ > maxZ) continue;
      out.add(c);
    }
    return out;
  }

  // ---------------- земля ----------------

  isPark(i, j) { return this._parks.has(i + ':' + j); }

  _ground() {
    const S = 2048;
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    drawCityMap(c.getContext('2d'), S, this, { rand: rnd }); // общая рисовка города (см. mapdata.js)

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(CITY_HALF * 2, CITY_HALF * 2),
      new THREE.MeshLambertMaterial({ map: tex })
    );
    plane.rotation.x = -Math.PI / 2;
    this.group.add(plane);
  }

  // ---------------- здания ----------------

  _facadeMaterials() {
    this.facadeMats = [];
    const variants = [
      ['#8a94a0', '#5d6771'], ['#6d7b8c', '#46525f'],
      ['#9a8f7f', '#6b6254'], ['#75808a', '#4c565f'],
    ];
    this._roofMat = new THREE.MeshLambertMaterial({ color: 0x3f4348 });
    const mats = variants.map(([base, trim]) =>
      new THREE.MeshLambertMaterial({ map: facadeTexture(base, trim) }));
    this.facadeMats = mats;
    return mats;
  }

  // вырезать группы граней из бокса (BoxGeometry: 6 групп по 6 индексов)
  static _subGeo(geo, groups) {
    const idx = [];
    for (const g of groups) idx.push(...geo.index.array.slice(g * 6, g * 6 + 6));
    const out = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) out.setAttribute(name, geo.attributes[name].clone());
    out.setIndex(idx);
    return out;
  }

  _addBuilding(x, z, w, d, h, mats) {
    h = Math.max(3, Math.round(h / 3) * 3); // кратно этажу — окна не режет крыша
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = mats[Math.floor(rnd() * mats.length)];
    // фасады и крыши сливаются в несколько мешей по материалам (draw calls ↓)
    // случайное смещение рисунка: offV — целое число этажей, чтобы окна не резались
    scaleBoxUVs(geo, w, h, d, rnd(), Math.floor(rnd() * 8) / 8);
    const walls = World._subGeo(geo, [0, 1, 4, 5]);
    walls.translate(x, h / 2, z);
    if (!this._wallBuckets.has(mat)) this._wallBuckets.set(mat, []);
    this._wallBuckets.get(mat).push(walls);
    const roof = World._subGeo(geo, [2]);
    roof.translate(x, h / 2, z);
    this._roofBucket.push(roof);
    geo.dispose();

    this.addBox(x - w / 2, z - d / 2, x + w / 2, z + d / 2, h, 0, 'roof'); // кровля здания
    this.colliders[this.colliders.length - 1].roof = true; // крыша — точка маршрута

    // декор и препятствия на кровле: венткоробки, кондиционеры, водонапорная башня
    if (h >= 9) this._roofProps(x, z, w, d, h);

    // архитектурные уступы (bands) — точки цепляния для восхождения наверх
    if (h <= 4.5) {
      // меньше двух этажей — скатная крыша: по ней можно забраться и прыгнуть к соседу
      const rise = Math.min(3.2, Math.max(1.6, Math.min(w, d) * 0.28));
      const geo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1, false, Math.PI / 4);
      geo.scale(w, rise, d);
      const mesh = new THREE.Mesh(geo, this._roofMat);
      mesh.position.set(x, h + rise / 2, z);
      this.group.add(mesh);
      this.addRoofSlope(x, z, w / 2, d / 2, h, h + rise);
    }

    // способ забраться на крышу
    if (h >= 6 && h <= 12 && rnd() < 0.55) {
      const side = rnd() < 0.5 ? 1 : -1;   // лестница на low-rise
      this.addClimber(x + R(-w * 0.25, w * 0.25), z + side * (d / 2 + 0.22), 0, h - 0.35, true);
    } else if (h > 12) {
      if (rnd() < 0.45) {                   // трубы на высотках
        const side = rnd() < 0.5 ? 1 : -1;
        this.addClimber(x + side * (w / 2 + 0.14), z + R(-w * 0.22, w * 0.22), 0, h - 0.5, false);
        if (rnd() < 0.4) {
          const side2 = -side;
          this.addClimber(x + side2 * (w / 2 + 0.14), z + R(-w * 0.22, w * 0.22), 0, h - 0.5, false);
        }
      }
    }

    if (h > 20) {
      let y = 6;
      while (y < h - 3) {
        this._addSlab(x, z, w + 1.2, d + 1.2, y); // уступ ровно по линии этажа
        y += 3 * (rnd() < 0.5 ? 3 : 4);   // 9 или 12 м
      }
    }
    if (h > 35) {
      this._tallBuildings.push({ x, z, top: h, hw: w / 2, hd: d / 2 });
    }
    if (h >= 28 && h <= 96) this._escCands.push({ x, z, w, d, h });
    this._roofs.push({ x, z, hw: w / 2, hd: d / 2, top: h, w, d }); // 9-32 этажа
    if (h >= 6) {
      this._zipAnchors.push({ x, z, top: h, hw: w / 2, hd: d / 2 });
    }
  }

  _addSlab(x, z, w, d, top) {
    const t = 0.22;
    this._slabs.push({ x, y: top - t / 2, z, sx: w, sy: t, sz: d });
    this.addBox(x - w / 2, z - d / 2, x + w / 2, z + d / 2, top, top - t);
  }

  _city() {
    const mats = this._facadeMaterials();
    for (let i = 0; i < CELLS; i++) {
      for (let j = 0; j < CELLS; j++) {
        const x0 = -CITY_HALF + i * CELL + 7.5;
        const z0 = -CITY_HALF + j * CELL + 7.5;
        const size = CELL - 15; // 110
        if (i === 9 && j === 9) continue; // площадь с курсом паркура
        if (i === OBBY_CELL[0] && j === OBBY_CELL[1]) continue; // там обби-квартал
        const cx = x0 + size / 2, cz = z0 + size / 2;
        const dc = Math.hypot(cx, cz);

        if (this._parks.has(i + ':' + j)) { // парк
          const n = Math.floor(R(14, 30));
          for (let k = 0; k < n; k++) {
            this._tree(x0 + R(4, size - 4), z0 + R(4, size - 4));
          }
          this._crates(x0 + R(10, size - 14), z0 + R(10, size - 14));
          continue;
        }

        const place = (bx, bz, w, d, h) =>
          this._addBuilding(bx, bz, Math.min(w, size), Math.min(d, size), h, mats);

        if (dc < 380) {
          // центр: небоскрёбы вплотную — между ними 7-10 м, прыжок с высокой крыши на соседнюю
          if (rnd() < 0.45) {
            place(cx, cz, size * R(0.72, 0.92), size * R(0.72, 0.92),
                  Math.max(60, R(120, 320) * (1 - (dc / 380) * 0.4)));
          } else {
            const gap = R(7, 10), w = (size - gap) / 2;
            place(x0 + w / 2, cz, w, size * R(0.8, 1.0),
                  Math.max(60, R(100, 300) * (1 - (dc / 380) * 0.4)));
            place(x0 + w + gap + w / 2, cz, w, size * R(0.8, 1.0),
                  Math.max(50, R(70, 240) * (1 - (dc / 380) * 0.4)));
          }
        } else if (dc < 720) {
          // среднеэтажки: сетка 2x2 с проходами 6-9 м
          const gap = R(6, 9), w = (size - gap) / 2;
          for (let a = 0; a < 2; a++) {
            for (let b = 0; b < 2; b++) {
              if (rnd() < 0.07) continue;
              place(x0 + a * (w + gap) + w / 2, z0 + b * (w + gap) + w / 2, w, w, R(16, 85));
            }
          }
          if (rnd() < 0.5) this._tree(x0 + R(2, size - 2), z0 + size + 1.5);
        } else {
          // окраина: низкие дома 3x2 с проходами 6-9 м
          const gap = R(6, 9), w = (size - 2 * gap) / 3;
          for (let a = 0; a < 3; a++) {
            for (let b = 0; b < 2; b++) {
              if (rnd() < 0.12) continue;
              const floors = 1 + Math.floor(R(0, 2.4));
              place(x0 + a * (w + gap) + w / 2, z0 + b * (w + gap) + w / 2, w, w, floors * 3);
            }
          }
          if (rnd() < 0.6) this._tree(x0 + R(2, size - 2), z0 - 1.5);
        }
      }
    }

    // деревья вдоль дорог (ближе к центру)
    for (let k = 0; k <= CELLS; k++) {
      const L = -CITY_HALF + k * CELL;
      if (Math.abs(L) > 620) continue;
      for (let t = -960; t <= 960; t += 38) {
        if (Math.abs(t) > 620) continue;
        if (rnd() < 0.45) continue;
        const off = 8.2 * (rnd() < 0.5 ? 1 : -1);
        this._tree(L + off, t);
        this._tree(t, L - off);
      }
    }
  }

  // Декор и препятствия на кровле: венткоробки, кондиционеры, водонапорная башня
  // с лестницей. Всё — коллайдеры с поверхностью 'roof': на них можно запрыгнуть
  // и спрыгнуть с них к соседней крыше, кровля перестаёт быть плоской.
  _roofProps(x, z, w, d, h) {
    const m = 1.8;                       // отступ от края кровли
    const iw = w - m * 2, id = d - m * 2;
    if (iw < 4 || id < 4) return;
    const taken = [];
    const free = (px, pz, pw, pd) => taken.every((t) =>
      Math.abs(t.x - px) > (t.w + pw) / 2 + 0.6 || Math.abs(t.z - pz) > (t.d + pd) / 2 + 0.6);

    // водонапорная башня — редко, только на просторной кровле
    if (iw > 9 && id > 9 && rnd() < 0.16) {
      const tx = x + R(-iw / 2 + 2.6, iw / 2 - 2.6), tz = z + R(-id / 2 + 2.6, id / 2 - 2.6);
      const legH = 3.4, r = 1.9, tankH = 3.2, top = h + legH + tankH;
      const lr = r * 0.58;                    // опоры — под дном бака, не торчат наружу
      const legs = [[-lr, -lr], [lr, -lr], [lr, lr], [-lr, lr]];
      for (const [ox, oz] of legs) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, legH, 0.2), this._legMat);
        leg.position.set(tx + ox, h + legH / 2, tz + oz);
        this.group.add(leg);
        this.addBox(tx + ox - 0.1, tz + oz - 0.1, tx + ox + 0.1, tz + oz + 0.1, h + legH, h, 'roof');
      }
      for (let i = 0; i < 4; i++) {           // связи между опорами на середине высоты
        const [ax, az] = legs[i], [bx, bz] = legs[(i + 1) % 4];
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(Math.abs(bx - ax), 0.16), 0.13, Math.max(Math.abs(bz - az), 0.16)),
          this._legMat);
        bar.position.set(tx + (ax + bx) / 2, h + legH * 0.58, tz + (az + bz) / 2);
        this.group.add(bar);
      }
      const dish = new THREE.Mesh(new THREE.ConeGeometry(r * 0.92, 0.8, 12), this._tankMat);
      dish.rotation.x = Math.PI;              // днище: конус вниз, смыкается с баком
      dish.position.set(tx, h + legH - 0.18, tz);
      this.group.add(dish);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.92, tankH, 12), this._tankMat);
      tank.position.set(tx, h + legH + tankH / 2, tz);
      this.group.add(tank);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 1.02, 0.7, 12), this._legMat);
      cap.position.set(tx, top + 0.35, tz);
      this.group.add(cap);
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, h + legH - 0.4, 8), this._legMat);
      pipe.position.set(tx, (h + legH - 0.4) / 2, tz);       // стояк от кровли к днищу
      this.group.add(pipe);
      this.addCylinder(tx, tz, r, top, h + legH, 'roof');    // сверху башни стоять можно
      this.addCylinder(tx, tz, 0.2, h + 1.4, h);             // стояк — обхватить
      this.addClimber(tx + r + 0.2, tz, h, top - 0.3, true); // лестница по башне
      this._towers.push({ x: tx, z: tz, r: r + 1.4, top });
      taken.push({ x: tx, z: tz, w: r * 2 + 1, d: r * 2 + 1 });
    }

    // венткоробки и кондиционеры
    const n = 1 + Math.floor(Math.min(iw, id) / 7);
    for (let i = 0; i < n; i++) {
      const kind = rnd();
      const pw = kind < 0.45 ? 1.9 : 1.1;      // венткоробка или кондиционер
      const pd = kind < 0.45 ? 1.4 : 0.8;
      const ph = kind < 0.45 ? 1.15 : 0.8;
      const px = x + R(-iw / 2 + pw / 2, iw / 2 - pw / 2);
      const pz = z + R(-id / 2 + pd / 2, id / 2 - pd / 2);
      if (!free(px, pz, pw, pd)) continue;
      const box = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), this._hvacMat);
      box.position.set(px, h + ph / 2, pz);
      this.group.add(box);
      if (kind < 0.45) {                       // воронка вентиляции сверху
        const vent = new THREE.Mesh(new THREE.CylinderGeometry(pw * 0.3, pw * 0.34, 0.35, 8), this._legMat);
        vent.position.set(px, h + ph + 0.17, pz);
        this.group.add(vent);
      }
      this.addBox(px - pw / 2, pz - pd / 2, px + pw / 2, pz + pd / 2, h + ph, h, 'roof');
      this._propCount++;
      taken.push({ x: px, z: pz, w: pw, d: pd });
    }

    // вентиляционная труба — декор, но на неё можно запрыгнуть
    if (rnd() < 0.5) {
      const px = x + R(-iw / 2, iw / 2), pz = z + R(-id / 2, id / 2);
      if (free(px, pz, 0.5, 0.5)) {
        const ph = R(0.8, 1.6);
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, ph, 8), this._pipeMat);
        pipe.position.set(px, h + ph / 2, pz);
        this.group.add(pipe);
        this.addCylinder(px, pz, 0.2, h + ph, h, 'roof');
      }
    }
  }

  _tree(x, z) {
    const h = R(2.6, 4.2);
    this._trunks.push({ x, y: h / 2, z, sx: 1, sy: h, sz: 1 });
    const r = R(1.4, 2.4);
    this._canopies.push({
      x, y: h + r * 0.7, z, sx: r, sy: r, sz: r,
      color: new THREE.Color().setHSL(R(0.25, 0.36), R(0.4, 0.6), R(0.28, 0.42)),
    });
    this.addCylinder(x, z, 0.32, h); // ствол — точный цилиндр
  }

  _crates(x, z) {
    const n = 2 + Math.floor(R(0, 2.4));
    for (let i = 0; i < n; i++) {
      const s = R(0.9, 1.2);
      const cx = x + i * (s + 0.4), cz = z + R(-0.6, 0.6);
      this._crate(cx, cz, s);
    }
  }

  _crate(x, z, s) {
    this._slabs.push({ x, y: s / 2, z, sx: s, sy: s, sz: s });
    this.addBox(x - s / 2, z - s / 2, x + s / 2, z + s / 2, s);
  }

  // ---------------- учебный курс рядом со спавном ----------------

  // маршрут по крышам: ближайшие крыши от площади курса
  // слить все фасады/крыши в несколько мешей
  _mergeBuildings() {
    for (const [mat, list] of this._wallBuckets) {
      const merged = mergeGeometries(list, false);
      if (merged) this.group.add(new THREE.Mesh(merged, mat));
    }
    this._wallBuckets.clear();
    if (this._roofBucket.length) {
      const merged = mergeGeometries(this._roofBucket, false);
      if (merged) this.group.add(new THREE.Mesh(merged, this._roofMat));
    }
    this._roofBucket = [];
  }

  // общий проход: слить все простые статичные меши по материалу
  _mergeStatic() {
    const buckets = new Map();
    const kill = [];
    const walk = (parent) => {
      for (const child of [...parent.children]) {
        if (child.isGroup) { walk(child); continue; }
        if (!child.isMesh || child.isInstancedMesh || Array.isArray(child.material)) continue;
        if (!['BoxGeometry', 'CylinderGeometry', 'ConeGeometry'].includes(child.geometry.type)) continue;
        child.updateMatrixWorld(true);
        const g = child.geometry.clone();
        g.applyMatrix4(child.matrixWorld);
        const key = child.material.uuid;
        if (!buckets.has(key)) buckets.set(key, { mat: child.material, geos: [] });
        buckets.get(key).geos.push(g);
        kill.push(child);
      }
    };
    walk(this.group);
    for (const m of kill) m.parent.remove(m);
    let made = 0;
    for (const { mat, geos } of buckets.values()) {
      const merged = mergeGeometries(geos, false);
      if (merged) { this.group.add(new THREE.Mesh(merged, mat)); made++; }
    }
    return made;
  }

  // крыша достижима: на неё ведёт труба/лестница до самого верха, либо приземляется
  // зип, либо рядом есть уже достижимая крыша (переход с кровли на кровлю)
  _roofReach() {
    const roofs = this.colliders.filter(c => c.roof && c.top >= 7);
    const pipes = this.colliders.filter(c => c.t === 'l');
    // прилёт зипа — только конец bIn: с конца aIn зип улетает, а не приземляется
    const land = this.ziplines.filter((z) => !z.obby).map((z) => z.bIn).filter(Boolean);
    const ok = roofs.map((c) => {
      const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2, hw = (c.maxX - c.minX) / 2, hd = (c.maxZ - c.minZ) / 2;
      // труба считается только та, что идёт от земли: труба на верхних этажах на крышу не выводит
      // хват держит ~24 с (≈80 м подъёма): труба длиннее — на крышу с улицы не лезешь
      const pipe = pipes.some((q) => q.bottom < 1 && q.top >= c.top - 0.8 && q.top - q.bottom <= 78
        && Math.abs(q.x - cx) <= hw + 1.5 && Math.abs(q.z - cz) <= hd + 1.5);
      const zip = land.some((q) => Math.abs(q.y - c.top) < 3 && q.x >= c.minX - 0.5 && q.x <= c.maxX + 0.5 && q.z >= c.minZ - 0.5 && q.z <= c.maxZ + 0.5);
      return { c, cx, cz, hw, hd, pipe, zip, ok: pipe || zip };
    });
    // переходы кровля→кровля: сосед по высоте (|Δh| ≤ 1.5 м) и в 2.5 м по зазору
    for (let round = 0; round < 6; round++) {
      let moved = false;
      for (const r of ok) {
        if (r.ok) continue;
        const near = ok.some((q) => q.ok && q !== r
          && Math.abs(q.c.top - r.c.top) <= 1.5
          && Math.abs(q.cx - r.cx) <= q.hw + r.hw + 2.5 && Math.abs(q.cz - r.cz) <= q.hd + r.hd + 2.5);
        if (near) { r.ok = true; moved = true; }
      }
      if (!moved) break;
    }
    return ok;
  }

  _buildRoutes() {
    // маршрут: только достижимые кровли, без декора в центре (башня не на чекпоинте)
    const good = this._roofReach().filter(r => r.ok && this._clearLanding(r.cx, r.cz, r.c.top));
    // сначала крыши, на которые можно забраться по трубе; если их мало — добавляем остальные достижимые
    const pick = (arr, n) => arr
      .map(r => ({ r, c: r.c, d: Math.hypot(r.cx - 190, r.cz - 200) }))
      .sort((a, b) => a.d - b.d).slice(0, n);
    const withPipe = pick(good.filter(r => r.pipe), 6);
    const rest = pick(good.filter(r => !r.pipe && !withPipe.some(w => w.r === r)), 6 - withPipe.length);
    const near = [...withPipe, ...rest].sort((a, b) => a.d - b.d);
    // гарантия: на каждой крыше маршрута есть труба у фасада — забраться можно всегда
    let added = 0;
    for (const { c, r } of near) {
      if (r.pipe) continue;
      // недостижимую крышу трубой «лечить» не будем — маршрут её и так не берёт
      if (!r.ok) continue;
      const hw = (c.maxX - c.minX) / 2, hd = (c.maxZ - c.minZ) / 2;
      const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
      if (c.top > 78) continue; // такую трубу с земли не вылезти — крыша достижима зипом
      for (const [ox, oz] of [[hw + 0.25, 0], [0, hd + 0.25], [-hw - 0.25, 0], [0, -hd - 0.25],
        [hw * 0.5 + hw * 0.5 + 0.25, hd + 0.25], [-hw - 0.25, -hd - 0.25], [hw + 0.25, hd + 0.25]]) {
        if (!this._clearLanding(cx + ox, cz + oz, c.top)) continue;
        this.addClimber(cx + ox, cz + oz, 0, c.top - 0.3); // труба от земли до кровли — забраться можно с улицы
        r.pipe = true;
        added++;
        break;
      }
    }
    if (added) this._buildGrid(); // новые коллайдеры должны попасть в сетку запросов
    const pts = [{ x: 190, z: 200, y: 0, r: 6, hint: 'Старт маршрута по крышам', start: true }];
    for (const { c, r } of near) {
      const how = r.pipe ? 'ищи трубу' : (r.zip ? 'прилетай зипом' : 'переход с соседней крыши');
      pts.push({ x: (c.minX + c.maxX) / 2, z: (c.minZ + c.maxZ) / 2, y: c.top, r: 5, hint: `Крыша ${c.top.toFixed(0)} м — ${how}` });
    }
    pts.push({ x: 190, z: 200, y: 0, r: 6, hint: 'Финиш: вернись на площадь' });
    this.roofRoute = pts;
    this.courseRoute = this.checkpoints;
  }

  // мир-обби: своя трасса, лава повсюду, города нет
  _buildObbyWorld() {
    this.obby2Route = buildObbyWorld(this);   // свой портал на входе уже внутри
    this.setRoute('obby2');
    this._buildGrid();
    return this;
  }

  setRoute(name) {
    this.route = name;
    if (this.obbyWorld) {
      this.checkpoints = this.obby2Route;
      this.killY = OBBY2.killY;
      this.killBox = null;      // лава под всей ареной, «безопасного подхода» нет
      this.resetCourse();
      return this;
    }
    this.checkpoints = name === 'roofs' ? this.roofRoute
      : (name === 'obby' && this.obbyRoute ? this.obbyRoute : this.courseRoute);
    this.killY = name === 'obby' ? OBBY.killY : null;
    // лава лежит внутри арены: на подходе (улица, входная рампа) не убиваем
    this.killBox = name === 'obby'
      ? { minX: OBBY.x0, maxX: OBBY.x1, minZ: OBBY.z0, maxZ: OBBY.z1 } : null;
    this.resetCourse();
  }

  // обби-квартал: полоса препятствий в своей клетке города (координаты — из OBBY)
  _obby() {
    this.obbyRoute = buildObby(this);
    // портал в мир-обби: на улице у входа в обби-квартал (западнее рампы)
    makePortal(this, 243, 0, 181, 0, 'obby2', ['ПОРТАЛ', '→ мир-обби', 'жми E']);
  }

  // пройден ли следующий чекпоинт курса
  passCheckpoint(pos) {
    const cp = this.checkpoints[this.cpIndex];
    if (!cp) return false;
    if (Math.hypot(pos.x - cp.x, pos.z - cp.z) < cp.r
      && Math.abs(pos.y - (cp.y + 1.2)) < 2.6) {
      this.cpIndex++;
      if (cp.start) return false; // точка старта — не сплит и не финиш
      return true;
    }
    return false;
  }

  resetCourse() { this.cpIndex = 0; }

  _course() {
    // площадь (i=9, j=9): внутренность x,z в [132.5, 242.5]
    const wallMat = new THREE.MeshLambertMaterial({ color: 0x9aa0a8 });

    const box = (x, y, z, sx, sy, sz, mat = wallMat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
      m.position.set(x, y, z);
      this.group.add(m);
      this.addBox(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, y + sy / 2, y - sy / 2);
    };

    // 1) низкая стена для прыжка через препятствие (vault)
    box(150, 0.55, 200, 7, 1.1, 0.5);
    // 2) ящики для кувырка/веолта
    this._crate(160, 205, 1.1);
    this._crate(161.4, 205.3, 1.0);
    this._crate(160.6, 205.1, 0.95); // верхний — приземление с кувырком
    this._slabs[this._slabs.length - 1].y = 2.1 + 0.475;
    // (пересоздаём коллайдер верха: проще добавить бокс поверх)
    this.addBox(160.6 - 0.475, 205.1 - 0.475, 160.6 + 0.475, 205.1 + 0.475, 2.55, 2.1);

    // 3) лестница платформ-уступов: цепляние + подтягивание + прыжки между ними
    box(172, 0.6, 196, 4, 1.2, 4);
    box(178, 1.3, 188, 3.4, 2.6, 3.4);
    box(184, 2.0, 180, 3.4, 4.0, 3.4);

    // 4) высокая стена для забга по стене и подъёма вверх
    box(196, 4, 168, 12, 8, 1.5);
    // уступ-полка на стене для практики цепляния
    this._addSlab(196, 168, 13.2, 2.7, 5.0);

    // 5) узкая балка на высоте (прыжок + приземление)
    box(158, 2.85, 168, 14, 0.3, 0.7);


    // низкие перекладины: под них нужно подкатиться (C), стоя не пройти
    const bar = (cx, cz, alongX) => {
      const t = 0.45, half = 5.5;
      const before = this.colliders.length;
      if (alongX) this.addBox(cx - half, cz - t, cx + half, cz + t, 1.55, 1.25);
      else this.addBox(cx - t, cz - half, cx + t, cz + half, 1.55, 1.25);
      this.colliders[before].noMantle = true; // перекладину нельзя перелезть или схватить за край — только подкат C
      const m = new THREE.Mesh(new THREE.BoxGeometry(alongX ? half * 2 : t * 2, 0.3, alongX ? t * 2 : half * 2), this._roofMat);
      m.position.set(cx, 1.4, cz);
      this.group.add(m);
    };
    bar(190, 205, true);   // прямо на маршруте курса
    bar(65, -125, true);
    bar(-310, 190, false);
    bar(430, -430, true);

    // указатели маршрутов: доска с canvas-текстурой у спавна и стрелка к обби.
    // Коллайдера нет — указатель не должен мешать маршруту; стойки только визуальные.
    const sign = (x, z, yaw, lines, w, h, cw, ch) => {
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d');
      g.fillStyle = '#161c24';
      g.fillRect(0, 0, cw, ch);
      g.strokeStyle = '#ffc53d';
      g.lineWidth = 6;
      g.strokeRect(3, 3, cw - 6, ch - 6);
      g.fillStyle = '#eef3f8';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const fs = Math.min(34, (ch / lines.length) * 0.78);
      g.font = `bold ${fs}px sans-serif`;
      lines.forEach((t, i) => g.fillText(t, cw / 2, ch * (i + 0.5) / lines.length));
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: tex }));
      m.position.set(x, 2.6, z);
      m.rotation.y = yaw; // 0 — лицом на +Z, к спавну (190, 250)
      this.group.add(m);
      for (const sx of [-w / 2 + 0.3, w / 2 - 0.3]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.6, 0.12), this._roofMat);
        leg.position.set(x + Math.cos(yaw) * sx, 1.3, z - Math.sin(yaw) * sx);
        this.group.add(leg);
      }
    };
    sign(190, 243.5, 0, ['1 КУРС', '2 КРЫШИ — старт здесь', '3 ОББИ — восток'], 6, 1.6, 512, 128);
    sign(238, 190, -Math.PI / 2, ['→ ОББИ'], 2.4, 1.2, 256, 128); // у восточного края площади


    // маршрут курса: чекпоинты для обучения и тайм-атака
    this.cpIndex = 0;
    this.route = 'course';
    this.checkpoints = [
      { x: 150, z: 200, y: 0, r: 3.5, hint: 'Перепрыгни низкую стену (беги вперёд)', start: true },
      { x: 161, z: 205, y: 0, r: 3.5, hint: 'Ящики: кувырок на жёстком приземлении' },
      { x: 172, z: 196, y: 0, r: 3.0, hint: 'Уступы: подбеги и нажми W у борта' },
      { x: 178, z: 188, y: 1.3, r: 3.0, hint: 'Выше: W подтягивается, Space — отпрыгнуть' },
      { x: 184, z: 180, y: 2.0, r: 3.0, hint: 'Ещё выше — цепляйся за верхний уступ' },
      { x: 190, z: 205, y: 0, r: 4.0, hint: 'Низкая перекладина: подкатись клавишей C' },
      { x: 158, z: 168, y: 0, r: 4.0, hint: 'Балка на высоте: прыжок и приземление' },
      { x: 196, z: 172, y: 0, r: 5.0, hint: 'Высокая стена: забег по стене (Shift + W у стены)' },
      { x: 222, z: 158, y: 0, r: 5.0, hint: 'Финиш: лезь на столб (W) и жми E — зиплайн' },
    ];

    // 6) столбы для зиплайна
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x555c66 });
    const pole = (x, z, h) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, h, 10), poleMat);
      m.position.set(x, h / 2, z);
      this.group.add(m);
      this.addCylinder(x, z, 0.42, h);
      return new THREE.Vector3(x, h - 0.25, z);
    };
    let a = pole(210, 215, 14);
    let b = pole(234, 158, 11);
    let aOn = { x: 210, z: 215, top: 14 }, bOn = { x: 234, z: 158, top: 11 };
    if (b.y > a.y) { const t = a; a = b; b = t; const o = aOn; aOn = bOn; bOn = o; }
    // лестница на стартовом столбе: без неё зип с 14 м с земли не взять
    this.addClimber(a.x + 0.45, a.z, 0, a.y - 0.15, true);
    this._manualZips.push({ a, b, A: aOn, B: bOn, course: true }); // учебный: приземление на землю в парке
  }

  // ---------------- зиплайны ----------------

  _ziplines() {
    // между высокими зданиями
    // сначала высотки: тросы между небоскрёбами, а не между одноэтажками
    const tall = this._zipAnchors.slice().sort((p, q) => q.top - p.top);
    const used = new Map();
    const anchors = (A, B) => {
      const dx = B.x - A.x, dz = B.z - A.z;
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len, uz = dz / len;
      // расстояние до грани по лучу (опорная функция — не то, что нужно)
      const edge = (o) => 1 / Math.max(Math.abs(ux) / o.hw, Math.abs(uz) / o.hd) + 0.4;
      const eA = edge(A), eB = edge(B);
      // якорь — на СТОЙКЕ внутри кровли, а не свисающий с края: подошёл к столбу,
      // взял трос и поехал. Стойка стоит на кровле, якорь на её верху.
      const POLE = 2.6;
      let a = new THREE.Vector3(A.x + ux * (eA - 1.3), A.top + POLE, A.z + uz * (eA - 1.3));
      let aOn = A;
      let b = new THREE.Vector3(B.x - ux * (eB - 1.3), B.top + POLE, B.z - uz * (eB - 1.3));
      let bOn = B;
      // всегда едем под гору: старший конец всегда a; здания меняются вместе с концами
      if (b.y > a.y) { const t = a; a = b; b = t; const o = aOn; aOn = bOn; bOn = o; }
      return { a, b, span: a.distanceTo(b), A: aOn, B: bOn };
    };
    let made = 0;
    for (let i = 0; i < tall.length && made < 90; i++) {
      if ((used.get(i) || 0) >= 2) continue;
      const A = tall[i];
      const cands = [];
      for (let j = 0; j < tall.length; j++) {
        if (i === j || (used.get(j) || 0) >= 2) continue;
        const d = Math.hypot(A.x - tall[j].x, A.z - tall[j].z);
        if (d < 22 || d > 115) continue;
        if (Math.abs(A.top - tall[j].top) < 3) continue; // нужен перепад, иначе трос плоский
        // тянем к высоткам: фантазия «небоскрёбы + тросы», а не между одноэтажками
        const score = d - Math.min(A.top, tall[j].top) * 1.2;
        cands.push([score, j]);
      }
      cands.sort((p, q) => p[0] - q[0]);
      for (const [, j] of cands) {
        const pair = anchors(A, tall[j]);
        const { a, b, span, A: aOn, B: bOn } = pair; // концы и здания согласованы
        if (span < 14 || span > 120) continue;
        // стойка обязана стоять на чистой части кровли: не в венткоробке, не под башней,
        // иначе игрок не подойдёт к тросу
        if (!this._clearLanding(a.x, a.z, A.top) || !this._clearLanding(b.x, b.z, bOn.top)) continue;
        used.set(i, (used.get(i) || 0) + 1);
        used.set(j, (used.get(j) || 0) + 1);
        made++;
        this._manualZips.push({ a, b, A: aOn, B: bOn });
        break;
      }
    }

    // создаём линии
    const cableMat = new THREE.MeshLambertMaterial({ color: 0x59e0ec });
    const anchorMat = new THREE.MeshLambertMaterial({ color: 0xffc14d });
    const poleMat = new THREE.MeshLambertMaterial({ color: 0x555c66 });
    const up = new THREE.Vector3(0, 1, 0);
    // стойка на кровле: труба + основание + крюк с тросом
    const pole = (p, roofY) => {
      this._poles++;
      const h = p.y - roofY;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, h, 8), poleMat);
      post.position.set(p.x, roofY + h / 2, p.z);
      this.group.add(post);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.5), poleMat);
      base.position.set(p.x, roofY + 0.04, p.z);
      this.group.add(base);
    };
    for (const { a, b, A, B, course } of this._manualZips) {
      const len = a.distanceTo(b);
      if (len < 8) continue;
      const dir = b.clone().sub(a).normalize();
      // точка на кровле: идём внутрь от края, но не дальше 2.4 м — иначе трос недосягаем
      const inward = (P, C, top) => {
        const dx = C.x - P.x, dz = C.z - P.z;
        const d = Math.hypot(dx, dz) || 1;
        const ux = dx / d, uz = dz / d;
        for (let k = 0.6; k <= 2.4 + 1e-6; k += 0.45) {
          const px = P.x + ux * k, pz = P.z + uz * k;
          if (this._clearLanding(px, pz, top)) return new THREE.Vector3(px, top + 0.05, pz);
        }
        return null; // рядом со стойкой нет чистого места — такой трос не ставим
      };
      // учебный зип курса: старт — верх столба, приземление на землю в парке
      const aIn = course ? a.clone() : inward(a, A, A.top);
      const bIn = course
        ? new THREE.Vector3(B.x + (B.x - b.x) / (Math.hypot(B.x - b.x, B.z - b.z) || 1) * 2, 0.05,
                            B.z + (B.z - b.z) / (Math.hypot(B.x - b.x, B.z - b.z) || 1) * 2)
        : inward(b, B, B.top);
      if (!aIn || !bIn) continue; // трос, который нельзя взять или на который нельзя прилететь, не строим
      // трос — тонкий цилиндр, а не hairline: его реально видно
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, len, 6), cableMat);
      cable.position.copy(a).add(b).multiplyScalar(0.5);
      cable.quaternion.setFromUnitVectors(up, dir);
      this.group.add(cable);
      for (const p of [a, b]) {
        const anchor = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), anchorMat);
        anchor.position.copy(p);
        this.group.add(anchor);
      }
      // стойки ставим на кровли обоих зданий (учебный зип курса — на земле)
      if (!course) { pole(a, A.top); pole(b, B.top); }
      // точки приземления на кровлях (внутрь здания, на уровне крыши)
      this.ziplines.push({ a, b, dir, len, aIn, bIn, course: !!course,
        aTop: A.top, bTop: B.top }); // кровли концов — стойки стоят на них
    }
  }

  // место на кровле свободно: нет декора (венткоробка, башня, труба) поверх
  _clearLanding(px, pz, top) {
    for (const t of this._towers) {                        // footprint башни занят целиком
      if (Math.hypot(px - t.x, pz - t.z) < t.r) return false;
    }
    for (const c of this.colliders) {
      if (c.roof || c.t === 'l') continue;                 // сама кровля и лестницы — не мешают
      if (c.top < top - 0.3 || c.top > top + 2.4) continue;
      if (c.t === 'c') {
        if (Math.hypot(px - c.x, pz - c.z) < c.r + 0.8) return false;
      } else if (px > c.minX - 0.8 && px < c.maxX + 0.8 && pz > c.minZ - 0.8 && pz < c.maxZ + 0.8) {
        return false;
      }
    }
    return true;
  }

  // ---------------- случайный спавн ----------------

  _blocked(x, z, r = 0.9) {
    for (const c of this.query(x - r, z - r, x + r, z + r)) {
      if (c.top < 0.5 || c.bottom > 1.8) continue;
      if (c.t === 'c') {
        if (Math.hypot(x - c.x, z - c.z) < c.r + r) return true;
      } else if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) {
        return true;
      }
    }
    return false;
  }

  // случайная точка на улице (середина дороги), чтобы не провалиться в здание
  randomSpawn() {
    for (let tries = 0; tries < 300; tries++) {
      const axis = rnd() < 0.5;
      const k = 1 + Math.floor(rnd() * (CELLS - 2));
      const L = -CITY_HALF + k * CELL;
      const t = R(-920, 920);
      const x = axis ? L : t;
      const z = axis ? t : L;
      if (this._blocked(x, z)) continue;
      this.spawn.set(x, 0.05, z);
      this.spawnYaw = R(0, Math.PI * 2);
      return this.spawn;
    }
    this.spawn.set(190, 0, 250);
    this.spawnYaw = 0;
    return this.spawn;
  }

  nearestZip(point) {
    let best = null;
    for (const zip of this.ziplines) {
      const t = THREE.MathUtils.clamp(point.clone().sub(zip.a).dot(zip.dir), 0, zip.len);
      const p = zip.a.clone().addScaledVector(zip.dir, t);
      const d = point.distanceTo(p);
      if (!best || d < best.dist) best = { zip, t, dist: d };
    }
    return best;
  }

  // ---------------- инстансинг уступов/деревьев ----------------

  // решётка пожарок: canvas 64x64, диагональные штрихи — без файлов
  _gratingMat() {
    if (this._platMat) return this._platMat;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#3a3f45'; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#23272b'; g.lineWidth = 2;
    for (let i = -64; i < 128; i += 8) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke();
      g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this._platMat = new THREE.MeshLambertMaterial({ map: tex });
    return this._platMat;
  }

  // сторона фасада занята трубой (лип-граб) — берём следующую по кругу
  _escSideBusy(b, dir) {
    const hw = b.w / 2, hd = b.d / 2;
    const px = dir === 2 ? b.x + hw : dir === 3 ? b.x - hw : b.x;
    const pz = dir === 0 ? b.z + hd : dir === 1 ? b.z - hd : b.z;
    for (const c of this.colliders) {
      if (c.t !== 'l') continue;
      if (Math.abs(c.x - px) < 2.0 && Math.abs(c.z - pz) < 2.0) return true;
    }
    return false;
  }

  // здание уже имеет способ подъёма (труба) или точку маршрута крыш — не трогаем
  _escBlocked(b) {
    for (const c of this.colliders) {
      if (c.t !== 'l') continue;
      if (Math.abs(c.x - b.x) <= b.w / 2 + 0.6 && Math.abs(c.z - b.z) <= b.d / 2 + 0.6) return true;
    }
    for (const p of this.roofRoute) {
      if (Math.abs(p.x - b.x) <= b.w / 2 + 2 && Math.abs(p.z - b.z) <= b.d / 2 + 2) return true;
    }
    return false;
  }

  // пожарные лестницы: честный подъём по фасаду без воллрана (~20% высоток 28-96 м)
  // Марш идёт снаружи площадки (вылет 1.2...2.2 м) — иначе он упирается в плиту
  // следующей площадки. Шаг по фасаду = длина марша (3.0 м), перепад = этаж (3 м),
  // уклон 1.0. Максимум 10 площадок и 40 пожарок на город.
  _fireEscapes() {
    const FLOOR = 3.2;   // шаг по фасаду = длина марша
    const RISE = 3.0;    // перепад между площадками: уклон 0.94, всегда < 1.0
    let made = 0;
    for (const b of this._escCands) {
      if (made >= 40) break;
      if (this._escBlocked(b)) continue;
      if (rnd() > 0.2) continue;                  // ~20% доступных фасадов
      let dir = -1;
      const start = Math.floor(rnd() * 4);        // сторону — со своей, далее по кругу
      for (let k = 0; k < 4; k++) {
        const d2 = (start + k) % 4;
        if (!this._escSideBusy(b, d2)) { dir = d2; break; }
      }
      if (dir < 0) continue;
      const span = dir < 2 ? b.w : b.d;
      const n = Math.min(10, Math.floor((span - 3.2) / FLOOR), Math.floor((b.h - 2.4) / RISE));
      if (n < 2) continue;
      const hw = b.w / 2, hd = b.d / 2;
      const P = (a, off) => (dir === 0 ? { x: b.x + a, z: b.z + hd + off }
        : dir === 1 ? { x: b.x - a, z: b.z - hd - off }
        : dir === 2 ? { x: b.x + hw + off, z: b.z + a }
        : { x: b.x - hw - off, z: b.z - a });
      const ax = dir < 2 ? 'x' : 'z';
      const back = dir === 1 || dir === 3;   // ось идёт против a — y0/y1 меняются местами
      const A0 = -(n * FLOOR) / 2 + 1.6;    // лента центрируется по фасаду
      const box = (a0, a1, off0, off1, top) => {   // площадка: 3.2 м вдоль фасада, вылет 0...1.2
        const p0 = P(a0, off0), p1 = P(a1, off1);
        const pc = this.addBox(Math.min(p0.x, p1.x), Math.min(p0.z, p1.z),
          Math.max(p0.x, p1.x), Math.max(p0.z, p1.z), top, top - 0.08, 'metal');
        pc.esc = made;                 // площадка пожарки: не кровельный декор
        const q = P((a0 + a1) / 2, (off0 + off1) / 2);
        this._plats.push({ x: q.x, y: top - 0.04, z: q.z, sx: dir < 2 ? a1 - a0 : off1 - off0, sy: 0.08, sz: dir < 2 ? off1 - off0 : a1 - a0 });
        this._rails.push({ x: P((a0 + a1) / 2, off1 - 0.03).x, y: top + 0.5, z: P((a0 + a1) / 2, off1 - 0.03).z,
          sx: dir < 2 ? a1 - a0 : 0.05, sy: 1.0, sz: dir < 2 ? 0.05 : a1 - a0 });
      };
      const march = (a0, a1, ya, yb) => {   // марш: 1.0 м по вылету, уклон <= 1.0
        const p0 = P(a0, 1.2), p1 = P(a1, 2.2);
        const c = this.addRamp(Math.min(p0.x, p1.x), Math.min(p0.z, p1.z),
          Math.max(p0.x, p1.x), Math.max(p0.z, p1.z),
          back ? yb : ya, back ? ya : yb, ax, 'metal');
        c.esc = made;
      };
      // марши образуют непрерывную ленту: подъём одним W, съезд — подкатом вниз
      for (let k = 0; k < n; k++) {
        march(A0 + k * FLOOR, A0 + (k + 1) * FLOOR, RISE * k, RISE * (k + 1));
        box(A0 + (k + 1) * FLOOR - 1.6, A0 + (k + 1) * FLOOR + 1.6, 0, 1.2, RISE * (k + 1));
      }
      this.escapes.push({ x: b.x, z: b.z, w: b.w, d: b.d, h: b.h, dir, plats: n, top: RISE * n, A0, FLOOR, RISE });
      made++;
    }
  }

  // площадки пожарок (решётка) и поручни — два инстанс-меша на весь город
  // ---------- S3.2: горки-скаты ----------
  // полосатая текстура «скользкая горка» — canvas, без файлов
  _slideMat() {
    if (this._slideMatCache) return this._slideMatCache;
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = '#e0b400'; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = '#1c1c1c'; g.lineWidth = 9;
    for (let i = -64; i < 128; i += 22) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke(); }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 10);
    this._slideMatCache = new THREE.MeshLambertMaterial({ map: tex });
    return this._slideMatCache;
  }

  // самая длинная свободная полоса от края крыши вдоль стороны (шаг 5 м)
  _freeLen(r, ax, s) {
    const half = ax === 'x' ? r.hw : r.hd;
    const edge = ax === 'x' ? r.x + s * half : r.z + s * half;
    let len = 0;
    for (let L = 5; L <= 95; L += 5) {
      const far = edge + s * L;
      const lo = Math.min(edge, far), hi = Math.max(edge, far);
      const px0 = ax === 'x' ? lo : r.x - 1.85, px1 = ax === 'x' ? hi : r.x + 1.85;
      const pz0 = ax === 'x' ? r.z - 1.85 : lo, pz1 = ax === 'x' ? r.z + 1.85 : hi;
      let bad = false;
      for (const q of this._roofs) {
        if (q === r) continue;
        if (!(px0 < q.x + q.hw && px1 > q.x - q.hw && pz0 < q.z + q.hd && pz1 > q.z - q.hd)) continue;
        if (Math.abs(q.x - r.x) < r.hw + q.hw && Math.abs(q.z - r.z) < r.hd + q.hd) continue; // тот же дом
        bad = true; break;
      }
      if (!bad) {
        for (const q of this._escCands) {
          if (px0 < q.x + q.w / 2 + 0.6 && px1 > q.x - q.w / 2 - 0.6 && pz0 < q.z + q.d / 2 + 0.6 && pz1 > q.z - q.d / 2 - 0.6) { bad = true; break; }
        }
      }
      if (bad) break;
      len = L;
    }
    return len;
  }

  // горка: 60-90 м, уклон 0.3-0.5, верх на кровле, низ на улице + выкат 6 м
  _makeSlide(r, side) {
    const [ax, s] = side;
    const fl = this._freeLen(r, ax, s);
    if (fl < 60) return false;
    const L = Math.min(90, Math.max(60, Math.round(r.top / 0.45 / 5) * 5), Math.floor(fl / 5) * 5);
    if (L < 60) return false;
    const half = ax === 'x' ? r.hw : r.hd;
    const edge = ax === 'x' ? r.x + s * half : r.z + s * half;
    const far = edge + s * L;
    const lo = Math.min(edge, far), hi = Math.max(edge, far);
    {   // выкат должен быть чистым, иначе пробуем другую сторону
      const fe = far + s * 6;
      const a0 = ax === 'z' ? r.x - 1.85 : Math.min(far, fe), a1 = ax === 'z' ? r.x + 1.85 : Math.max(far, fe);
      const b0 = ax === 'z' ? Math.min(far, fe) : r.z - 1.85, b1 = ax === 'z' ? Math.max(far, fe) : r.z + 1.85;
      let dirty = false;
      for (const c of this._slideBad) if (a0 < c.maxX && a1 > c.minX && b0 < c.maxZ && b1 > c.minZ) { dirty = true; break; }
      if (dirty) return false;
    }
    const up = s > 0 ? r.top : 0.2, dn = s > 0 ? 0.2 : r.top;   // y0 привязан к min-координате
    const c = ax === 'z'
      ? this.addRamp(r.x - 1.5, lo, r.x + 1.5, hi, up, dn, 'z', 'asphalt')
      : this.addRamp(lo, r.z - 1.5, hi, r.z + 1.5, up, dn, 'x', 'asphalt');
    c.slide = this.slides.length;
    // носок: ровная площадка 3x2 на краю крыши (ровный вход на горку)
    const n0 = edge - s * 2, n1 = edge;
    this.addBox(ax === 'z' ? r.x - 1.5 : Math.min(n0, n1), ax === 'z' ? Math.min(n0, n1) : r.z - 1.5,
      ax === 'z' ? r.x + 1.5 : Math.max(n0, n1), ax === 'z' ? Math.max(n0, n1) : r.z + 1.5,
      r.top + 0.05, r.top - 0.25, 'concrete').slide = this.slides.length;
    const farEnd = far + s * 6;                 // плоский выкат 6 м у подножия
    const vlo = Math.min(far, farEnd), vhi = Math.max(far, farEnd);
    this.addBox(ax === 'z' ? r.x - 1.5 : vlo, ax === 'z' ? vlo : r.z - 1.5,
      ax === 'z' ? r.x + 1.5 : vhi, ax === 'z' ? vhi : r.z + 1.5, 0.2, 0, 'asphalt').slide = this.slides.length;
    // боковые бортики — коллайдеры сегментами, чтобы игрок не слетал с трассы
    const segs = Math.ceil(L / 15), seg = L / segs;
    for (let i = 0; i < segs; i++) {
      const t0 = i * seg, t1 = (i + 1) * seg;
      const c0 = edge + s * t0, c1 = edge + s * t1;
      const y0 = up + (dn - up) * (t0 / L), y1 = up + (dn - up) * (t1 / L);
      const h = Math.max(y0, y1) + 0.35;
      const s0 = Math.min(c0, c1), s1 = Math.max(c0, c1);
      for (const side2 of [-1, 1]) {
        const a0 = ax === 'z' ? r.x + side2 * 1.5 : s0;
        const a1 = ax === 'z' ? r.x + side2 * 1.5 + side2 * 0.35 : s1;
        const b0 = ax === 'z' ? s0 : r.z + side2 * 1.5;
        const b1 = ax === 'z' ? s1 : r.z + side2 * 1.5 + side2 * 0.35;
        this.addBox(Math.min(a0, a1), Math.min(b0, b1), Math.max(a0, a1), Math.max(b0, b1), h, 0, 'metal').slide = this.slides.length;
      }
    }
    // доступ на кровлю: лестница-труба на противоположной стороне (если своей не было)
    const climbs = [...this.colliders].filter((q) => q.t === 'l');
    const hasClimb = climbs.some((q) => Math.abs(q.top - r.top) < 0.6
      && q.x > r.x - r.hw - 2 && q.x < r.x + r.hw + 2 && q.z > r.z - r.hd - 2 && q.z < r.z + r.hd + 2);
    if (!hasClimb) {
      const oax = ax === 'z' ? 'x' : 'z', os = -s;
      const ohalf = oax === 'x' ? r.hw : r.hd;
      const lx = oax === 'x' ? r.x + os * (ohalf - 0.25) : r.x;
      const lz = oax === 'x' ? r.z : r.z + os * (ohalf - 0.25);
      this.addClimber(lx, lz, 0, r.top, true).slide = this.slides.length;
    }
    this._slideSign(r, ax, s);
    this.slides.push({ x: r.x, z: r.z, top: r.top, ax, s, lo, hi, far, L, up: r.top, dn: 0.2, w: r.w, d: r.d });
    return true;
  }

  // указатель на кровле: «ГОРКА →» (canvas-доска, коллайдера нет)
  _slideSign(r, ax, s) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#161c24'; g.fillRect(0, 0, 256, 128);
    g.strokeStyle = '#ffc53d'; g.lineWidth = 6; g.strokeRect(3, 3, 250, 122);
    g.fillStyle = '#eef3f8'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 40px sans-serif';
    g.fillText(ax === 'z' ? (s > 0 ? 'ГОРКА +Z ↓' : 'ГОРКА -Z ↓') : (s > 0 ? 'ГОРКА +X ↓' : 'ГОРКА -X ↓'), 128, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const yaw = ax === 'z' ? (s > 0 ? Math.PI : 0) : (s > 0 ? -Math.PI / 2 : Math.PI / 2);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.3), new THREE.MeshLambertMaterial({ map: tex }));
    m.position.set(r.x, r.top + 1.5, r.z);
    m.rotation.y = yaw;
    this.group.add(m);
    for (const sx of [-1.0, 1.0]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), this._roofMat);
      leg.position.set(r.x + Math.cos(yaw) * sx, r.top + 0.75, r.z - Math.sin(yaw) * sx);
      this.group.add(leg);
    }
  }

  // 3 горки у площади: крыши 18-32 м, кольцо 80-320 м, по одной на сектор
  _slides() {
    const cx = 190, cz = 200;
    // препятствия у подножия: всё, что стоит на земле и выше 1 м
    this._slideBad = [...this.colliders].filter((c) => c.t !== 'r' && c.top > 1.0 && c.bottom <= 8);
    const cands = [];
    for (const r of this._roofs) {
      if (r.top < 18 || r.top > 32) continue;
      const ox = r.x - cx, oz = r.z - cz, dist = Math.hypot(ox, oz);
      if (dist < 80 || dist > 320) continue;
      let fl = 0;
      for (const [ax, s] of [['z', 1], ['z', -1], ['x', 1], ['x', -1]]) fl = Math.max(fl, this._freeLen(r, ax, s));
      if (fl < 60) continue;
      cands.push({ r, ox, oz, dist, fl });
    }
    const used = [];
    const take = (r) => {
      for (const side of [['z', 1], ['z', -1], ['x', 1], ['x', -1]]) if (this._makeSlide(r, side)) { used.push(r); return true; }
      return false;
    };
    for (const [dz, dx] of [[-1, 0], [1, 0], [0, 1]]) {          // север, юг, восток
      const list = cands.filter((c) => c.ox * dx + c.oz * dz >= 0.5 * c.dist)
        .sort((a, b) => (b.fl - a.fl) || (a.dist - b.dist));
      for (const c of list) { if (used.includes(c.r)) continue; if (take(c.r)) break; }
    }
    for (const c of [...cands].sort((a, b) => (b.fl - a.fl) || (a.dist - b.dist))) {
      if (this.slides.length >= 3 || used.includes(c.r)) continue;
      if (this.slides.some((q) => Math.hypot(q.x - c.r.x, q.z - c.r.z) < 90)) continue;
      take(c.r);
    }
  }

  // ---------- S4.1: маяки-коллекции ----------
  // 16 фиксированных точек (id b1..b16); координаты берутся из фич города, порядок стабилен
  _beacons() {
    const B = [];
    const add = (id, x, y, z) => {
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) B.push({ id, x, y, z });
    };
    // b1-b4: верхушки водонапорных башен
    for (let i = 0; i < 4 && i < this._towers.length; i++) add(`b${i + 1}`, this._towers[i].x, this._towers[i].top + 0.5, this._towers[i].z);
    // b5-b7: концы зипов (неучебные)
    let n = 4;
    for (const z of this.ziplines) {
      if (n >= 7) break;
      if (z.course) continue;
      add(`b${++n}`, z.a.x, z.a.y + 0.5, z.a.z);
    }
    // b8-b9: крышa маршрута «крыши»
    const rr = this.roofRoute || [];
    if (rr.length > 3) { add('b8', rr[1].x, rr[1].y + 1.2, rr[1].z); add('b9', rr[3].x, rr[3].y + 1.2, rr[3].z); }
    // b10-b11: вторая площадка двух пожарок
    let e = 0;
    for (let i = 0; i < this.escapes.length && e < 2; i++) {
      const ps = [...this.colliders].filter((c) => c.t === 'b' && c.esc === i && c.top > 3).sort((a, b) => a.top - b.top);
      if (ps.length < 2) continue;
      const p = ps[1];
      add(`b${10 + e}`, (p.minX + p.maxX) / 2, p.top + 0.6, (p.minZ + p.maxZ) / 2);
      e++;
    }
    // b12-b13: обби-квартал — у портала и на его рампе
    const po = this.portals[0];
    if (po) add('b12', po.x, po.y + 1.6, po.z);
    const ramp = [...this.colliders].find((c) => c.t === 'r' && Math.hypot((c.minX + c.maxX) / 2 - 243, (c.minZ + c.maxZ) / 2 - 181) < 20);
    if (ramp) add('b13', (ramp.minX + ramp.maxX) / 2, ramp.top + 0.6, (ramp.minZ + ramp.maxZ) / 2);
    // b14: самая высокая крыша города
    let mx = null;
    for (const b of this._tallBuildings) if (!mx || b.top > mx.top) mx = b;
    if (mx) add('b14', mx.x, mx.top + 1.2, mx.z);
    // b15-b16: верхушки самых высоких труб (труднодоступные углы)
    const pipes = [...this.colliders].filter((c) => c.t === 'l' && c.top > 40).sort((a, b) => b.top - a.top);
    for (let i = 0; i < 2 && i < pipes.length; i++) add(`b${15 + i}`, pipes[i].x, pipes[i].top + 0.4, pipes[i].z);
    this.beacons = B;

    // визуал: светящийся цилиндр + вращающийся ромб
    const glow = new THREE.MeshBasicMaterial({ color: 0x4fd2ff });
    this.beaconMeshes = [];
    for (const b of B) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 1.2, 8), glow);
      col.position.set(b.x, b.y, b.z);
      const dia = new THREE.Mesh(new THREE.OctahedronGeometry(0.3), glow);
      dia.position.set(b.x, b.y + 0.85, b.z);
      this.group.add(col);
      this.group.add(dia);
      this.beaconMeshes.push({ col, dia, id: b.id });
    }
  }

  // ромбы маяков вращаются; собранные скрываются
  tickBeacons(t) {
    if (!this.beaconMeshes) return;
    for (const m of this.beaconMeshes) {
      if (!m.col.visible) continue;
      m.dia.rotation.y = t * 2.2;
      m.dia.rotation.x = t * 1.3;
    }
  }

  setBeaconTaken(id) {
    for (const m of this.beaconMeshes || []) if (m.id === id) m.col.visible = false;
  }

  _instancingSlides() {
    const mat = this._slideMat();
    const dark = new THREE.MeshLambertMaterial({ color: 0x23272b });
    for (const s of this.slides) {
      const ang = Math.atan((s.up - s.dn) / s.L);
      const len = Math.hypot(s.L, s.up - s.dn);
      const mid = (s.lo + s.hi) / 2;
      const midY = (s.up + s.dn) / 2 + 0.12;
      const tilt = s.s > 0 ? -ang : ang;
      const ramp = new THREE.Mesh(s.ax === 'z' ? new THREE.BoxGeometry(3, 0.24, len) : new THREE.BoxGeometry(len, 0.24, 3), mat);
      if (s.ax === 'z') { ramp.position.set(s.x, midY, mid); ramp.rotation.x = tilt; }
      else { ramp.position.set(mid, midY, s.z); ramp.rotation.z = tilt; }
      this.group.add(ramp);
      for (const side of [-1, 1]) { // бортики 0.3 м — только вид
        const b = new THREE.Mesh(s.ax === 'z' ? new THREE.BoxGeometry(0.3, 0.3, len) : new THREE.BoxGeometry(len, 0.3, 0.3), dark);
        if (s.ax === 'z') { b.position.set(s.x + 1.5 * side, midY + 0.27, mid); b.rotation.x = tilt; }
        else { b.position.set(mid, midY + 0.27, s.z + 1.5 * side); b.rotation.z = tilt; }
        this.group.add(b);
      }
      const farC = s.s > 0 ? s.hi : s.lo;   // выкат у подножия
      const vm = farC + s.s * 3;
      const out = new THREE.Mesh(s.ax === 'z' ? new THREE.BoxGeometry(3, 0.2, 6) : new THREE.BoxGeometry(6, 0.2, 3), mat);
      if (s.ax === 'z') out.position.set(s.x, 0.1, vm); else out.position.set(vm, 0.1, s.z);
      this.group.add(out);
      const nose = new THREE.Mesh(s.ax === 'z' ? new THREE.BoxGeometry(3, 0.06, 2) : new THREE.BoxGeometry(2, 0.06, 3), dark);
      const nc = (s.s > 0 ? s.lo : s.hi) - s.s;   // носок на кровле, внутрь здания
      if (s.ax === 'z') nose.position.set(s.x, s.top + 0.03, nc); else nose.position.set(nc, s.top + 0.03, s.z);
      this.group.add(nose);
    }
  }

  _instancingEscapes() {
    if (!this._plats.length) return;
    const m = new THREE.Matrix4();
    const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this._gratingMat(), this._plats.length);
    this._plats.forEach((q, i) => {
      m.makeScale(q.sx, q.sy, q.sz); m.setPosition(q.x, q.y, q.z); pm.setMatrixAt(i, m);
    });
    pm.instanceMatrix.needsUpdate = true;
    this.group.add(pm);
    const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: 0x23272b }), this._rails.length);
    this._rails.forEach((q, i) => {
      m.makeScale(q.sx, q.sy, q.sz); m.setPosition(q.x, q.y, q.z); rm.setMatrixAt(i, m);
    });
    rm.instanceMatrix.needsUpdate = true;
    this.group.add(rm);
  }

  _instancing() {
    const slabMat = new THREE.MeshLambertMaterial({ color: 0x6f7378 });
    const slabMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), slabMat, this._slabs.length);
    const m = new THREE.Matrix4();
    this._slabs.forEach((s, i) => {
      m.makeScale(s.sx, s.sy, s.sz);
      m.setPosition(s.x, s.y, s.z);
      slabMesh.setMatrixAt(i, m);
    });
    slabMesh.instanceMatrix.needsUpdate = true;
    this.group.add(slabMesh);

    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5b4632 });
    const trunkMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.3, 1, 7), trunkMat, this._trunks.length);
    this._trunks.forEach((t, i) => {
      m.makeScale(t.sx, t.sy, t.sz);
      m.setPosition(t.x, t.y, t.z);
      trunkMesh.setMatrixAt(i, m);
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    this.group.add(trunkMesh);

    const canopyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const canopyMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), canopyMat, this._canopies.length);
    this._canopies.forEach((t, i) => {
      m.makeScale(t.sx, t.sy, t.sz);
      m.setPosition(t.x, t.y, t.z);
      canopyMesh.setMatrixAt(i, m);
      canopyMesh.setColorAt(i, t.color);
    });
    canopyMesh.instanceMatrix.needsUpdate = true;
    if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
    this.group.add(canopyMesh);
  }
}
