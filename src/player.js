import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Контроллер паркура: бег/ускорение, прыжки, кувырок, веолт (прыжок через
// препятствие), заbeg по стенам с ограниченной энергией и замедлением, подъём
// по стене, цепляние за уступы с подтягиванием, прыжок с уступа (выше/дальше),
// зиплайн. Коллизии: AABB игрока против точных боксов/цилиндров мира.
// ---------------------------------------------------------------------------

export const CFG = {
  radius: 0.35,
  height: 1.8,
  eye: 1.62,
  walk: 4.6,
  sprint: 9.0,
  accelGround: 55,
  accelAir: 14,
  friction: 9,
  gravity: 22,
  jump: 8.1,
  edgeJumpBonus: 1.15,   // прыжок с края уступа — выше и дальше
  maxFall: 42,
  wallMax: 3.5,          // энергия бега по стене (сек)
  wallRegen: 3.0,
  wallDrain: 0.6,
  wallUpDrain: 1.3,
  wallUpSpeed: 5.2,
  wallMinSpeed: 2.2,
  wallMinRun: 5.0,          // мин. скорость для входа в забег по стене
  gripMax: 5.0,
  climbSpeed: 3.4,
  climbGrip: 4.5,          // сила хвата на уступе
  rollTime: 0.62,
  slideDecay: 0.10,        // подкат держит скорость дольше бега
  slideBoost: 1.6,         // рывок при входе в подкат
  slideMax: 15.0,
  slideMinSpeed: 2.0,
  slideTime: 2.6,
  rollImpact: 10,        // скорость приземления для авто-кувырка
};

const tmp = new THREE.Vector3();

export class Player {
  constructor(world) {
    this.world = world;
    this.pos = world.spawn.clone();
    this.vel = new THREE.Vector3();
    this.yaw = world.spawnYaw;
    this.pitch = 0;
    this.state = 'ground';       // ground|air|wall|hang|mantle|vault|zip
    this.grounded = true;
    this.height = CFG.height;
    this.energy = CFG.wallMax;
    this.sprinting = false;
    this.rollT = 0;
    this.rollSpin = 0;
    this.sliding = false; this.slideT = 0;
    this._jumped = false; this._slid = false; this._walled = false; this._zipped = false;
    this.wallCooldown = 0;
    this.climbCooldown = 0;
    this.respawnCount = 0;
    this.coyote = 0;
    this.jumpBuf = 0;
    this._grabLock = new Map(); // коллайдер -> сколько секунд нельзя хватать снова
    this.sfx = null;      // колбэк звука, ставит main.js
    this._stepDist = 0;
    this.wallContact = null;
    this.wall = null;            // {nx, nz, c, s, tangent}
    this.hang = null;
    this.gripT = 0;
    this.vault = null;
    this.mantle = null;
    this.zip = null;
    this._lastImpact = 0;
    this._respawn();
  }

  _respawn(randomize = false) {
    this.respawnCount++;
    if (randomize && this.world.randomSpawn) this.world.randomSpawn();
    else if (this.world.courseSpawn) this.world.spawn.copy(this.world.courseSpawn);
    this.pos.copy(this.world.spawn);
    if (this.world.courseSpawn && !randomize) this.yaw = 0;
    this.vel.set(0, 0, 0);
    this.state = 'ground';
    this.grounded = true;
    this.height = CFG.height;
    this.rollT = 0; this.rollSpin = 0;
    this.sliding = false; this.slideT = 0;
    this._jumped = false; this._slid = false; this._walled = false; this._zipped = false;
    this.wall = null; this.hang = null; this.vault = null; this.climb = null;
    this._grabLock.clear(); this.climbCooldown = 0; this.wallCooldown = 0;
    this.mantle = null; this.zip = null;
    this.energy = CFG.wallMax;
  }

  get eyeHeight() {
    if (this.state === 'hang') return 1.5;
    if (this.sliding) return 0.55;
    if (this.rollT > 0) return 0.78;
    return CFG.eye;
  }

  _horizLen() { return Math.hypot(this.vel.x, this.vel.z); }

  _wishDir(input) {
    const f = input.isDown('KeyW') ? 1 : 0;
    const b = input.isDown('KeyS') ? 1 : 0;
    const l = input.isDown('KeyA') ? 1 : 0;
    const r = input.isDown('KeyD') ? 1 : 0;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // forward = (-sin, 0, -cos), right = (cos, 0, -sin)
    const x = -sin * (f - b) + cos * (r - l);
    const z = -cos * (f - b) - sin * (r - l);
    const v = new THREE.Vector3(x, 0, z);
    if (v.lengthSq() > 0) v.normalize();
    return v;
  }

  update(dt, input) {
    this.wallCooldown = Math.max(0, this.wallCooldown - dt);
    if (this._thudT > 0) this._thudT = Math.max(0, this._thudT - dt);
    this.coyote = Math.max(0, this.coyote - dt);
    if (this.pos.y < -30) { this._respawn(false); return; } // упал за край мира
    this.jumpBuf = Math.max(0, this.jumpBuf - dt);
    if (this._grabLock.size) {
      for (const [k, v] of this._grabLock) {
        const n = v - dt;
        if (n <= 0) this._grabLock.delete(k); else this._grabLock.set(k, n);
      }
    }
    this.climbCooldown = Math.max(0, this.climbCooldown - dt);
    if (input.consume('KeyR')) this._respawn(false); // респавн на курсе
    if (input.consume('KeyT')) {                      // побегать по городу
      if (this.world.randomSpawn) this.world.randomSpawn();
      this._respawn(true);
    }

    const wish = this._wishDir(input);
    this._lastWish = wish;
    const sprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    this.sprinting = sprint && wish.lengthSq() > 0;

    switch (this.state) {
      case 'ground': this._ground(dt, input, wish, sprint); break;
      case 'air':    this._air(dt, input, wish); break;
      case 'wall':   this._wall(dt, input, wish); break;
      case 'hang':   this._hang(dt, input); break;
      case 'mantle': this._mantle(dt); break;
      case 'vault':  this._vault(dt, input); break;
      case 'zip':    this._zip(dt, input); break;
      case 'climb':  this._climb(dt, input); break;
    }

    // забраться по трубе/лестнице
    if ((this.state === 'ground' || this.state === 'air') && wish.lengthSq() > 0) this._tryClimb(wish);

    // схватить зиплайн (в свободном состоянии)
    if ((this.state === 'air' || this.state === 'ground') && input.consume('KeyE')) {
      this._tryZip();
    }
  }

  // ---------------- земля ----------------

  _ground(dt, input, wish, sprint) {
    this.energy = Math.min(CFG.wallMax, this.energy + CFG.wallRegen * dt);

    if (this.rollT > 0) {
      this.rollT -= dt;
      this.rollSpin = Math.max(0, this.rollT / CFG.rollTime);
      if (this.rollT <= 0) this.height = CFG.height;
    }

    // подкат: скользим по поверхности, скорость гаснет постепенно
    if (this.sliding) {
      this.slideT -= dt;
      const sp = this._horizLen();
      // подкат идёт до конца; отпускание C его не прерывает — только скорость, таймер или прыжок
      if (sp < CFG.slideMinSpeed || this.slideT <= 0) this._endSlide();
      this.vel.x *= Math.max(0, 1 - CFG.slideDecay * dt);
      this.vel.z *= Math.max(0, 1 - CFG.slideDecay * dt);
      this.vel.y -= CFG.gravity * dt;
      this._rampPull(dt);
      if (input.consume('Space')) { this._endSlide(); this._jump(); return; }
      this._moveAndCollide(dt);
      this._footsteps(dt);
      return;
    }

    const maxS = sprint ? CFG.sprint : CFG.walk;
    if (wish.lengthSq() > 0) {
      const accel = CFG.accelGround * (this.rollT > 0 ? 0.4 : 1);
      // разгон ограничен сверху: моментум (прыжок, стена, зип) не гасим за кадр
      const wl = Math.hypot(wish.x, wish.z);
      const wx = wish.x / wl, wz = wish.z / wl;
      const proj0 = this.vel.x * wx + this.vel.z * wz;
      const add = Math.min(accel * dt, Math.max(0, maxS - proj0));
      const proj = proj0 + add;
      // боковая составляющая гасится быстро — иначе руль «по мыльному паркету»
      const pk = Math.max(0, 1 - 14 * dt);
      const perpX = this.vel.x - wx * proj0;
      const perpZ = this.vel.z - wz * proj0;
      this.vel.x = wx * proj + perpX * pk;
      this.vel.z = wz * proj + perpZ * pk;
      const s = this._horizLen();
      if (s > maxS) {
        // сход к maxS с постоянным временем (одинаково на любом FPS)
        const k = Math.max(maxS / s, Math.pow(0.5, dt / 1.0));
        this.vel.x *= k; this.vel.z *= k;
      }
    } else {
      const f = Math.max(0, 1 - (this.rollT > 0 ? 1.2 : CFG.friction) * dt);
      this.vel.x *= f; this.vel.z *= f;
    }
    this.vel.y -= CFG.gravity * dt;
    this._rampPull(dt);

    if (input.consume('Space')) { this._jump(); return; }
    if (input.consume('KeyC') && this.rollT <= 0 && this._horizLen() > 4.5) this._startSlide();

    // автоматический веолт: низкое препятствие впереди на бегу
    if (this.rollT <= 0 && this._horizLen() > 3.2) { this._tryVault(); if (this.state === 'vault') return; }

    this._moveAndCollide(dt);
    if (this.grounded) this._footsteps(dt);
    // забег по стене: только если явно давим в стену (иначе сносит с курса)
    if (this.wallContact && !this.wallContact.c.noMantle && this.wallCooldown <= 0 && (this._runSpeed || 0) > CFG.wallMinRun
      && wish.dot(tmp.set(this.wallContact.nx, 0, this.wallContact.nz)) < -0.3) {
      this._enterWall();
      return;
    }
    if (this.grounded) return;
    // сорвались с края
    this.state = 'air';
    this.coyote = 0.1;
  }

  _jump() {
    this._jumped = true;
    this._endSlide();
    this.vel.y = CFG.jump;
    this._sfx('jump', 0.7);
    // прыжок с края уступа: выше и дальше
    const wish = this._lastWish;
    if (wish && wish.lengthSq() > 0 && this._edgeAhead(wish)) {
      this.vel.y *= CFG.edgeJumpBonus;
    }
    if (this.rollT > 0) { this.rollT = 0; this.height = CFG.height; }
    this.state = 'air';
    this.grounded = false;
  }

  _edgeAhead(wish) {
    const px = this.pos.x + wish.x * (CFG.radius + 0.4);
    const pz = this.pos.z + wish.z * (CFG.radius + 0.4);
    for (const c of this.world.query(px - 0.1, pz - 0.1, px + 0.1, pz + 0.1)) {
      if (c.t === 'b' && !(px >= c.minX - 0.1 && px <= c.maxX + 0.1 && pz >= c.minZ - 0.1 && pz <= c.maxZ + 0.1)) continue;
      if (c.t === 'c' && Math.hypot(px - c.x, pz - c.z) > c.r + 0.1) continue;
      if (c.top >= this.pos.y - 0.15 && c.top <= this.pos.y + 0.15) return false;
    }
    return true; // впереди пустота — край
  }

  _footsteps(dt) {
    const sp = this._horizLen();
    if (sp < 1.2) { this._stepDist = 0; return; }
    this._stepDist += sp * dt;
    const stride = this.sliding ? 1.6 : (sp > 6 ? 2.5 : 2.0);
    if (this._stepDist >= stride) {
      this._stepDist = 0;
      this._sfx('step', Math.min(1, sp / 9) * 0.9, this._surf || 'asphalt');
    }
  }

  _startRoll() {
    this._sfx('roll', 0.9);
    this.rollT = CFG.rollTime;
    this.rollSpin = 1;          // прогресс для вращения камеры
    this.height = 0.95;
    this.sliding = false;
    const s = this._horizLen();
    if (s < 4) {                // инерция: кувырок не должен останавливать
      const d = this.vel.lengthSq() > 0.01
        ? this.vel.clone().setY(0).normalize()
        : new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)).multiplyScalar(-1);
      const k = 5.5 / Math.max(1, s);
      this.vel.x = d.x * Math.max(s, 4);
      this.vel.z = d.z * Math.max(s, 4);
    }
  }

  _startSlide() {
    this._slid = true;
    this.sliding = true;
    this._sfx('slide', 0.8);
    // рывок вперёд: подкат должен быть быстрее бега, иначе он бессмысленен
    const s = this._horizLen();
    if (s > 0.5) {
      const k = Math.min(CFG.slideMax / s, CFG.slideBoost);
      this.vel.x *= k; this.vel.z *= k;
    }
    this.slideT = CFG.slideTime;
    this.height = 0.85;
    this.rollT = 0; this.rollSpin = 0;
  }

  _endSlide() {
    if (!this.sliding) return;
    this.sliding = false;
    this.slideT = 0;
    this.height = CFG.height;
  }

  // ---------------- веолт (прыжок через препятствие) ----------------

  _tryVault() {
    const s = this._horizLen();
    const dir = tmp.set(this.vel.x / s, 0, this.vel.z / s).clone();
    const px = this.pos.x + dir.x * (CFG.radius + 0.55);
    const pz = this.pos.z + dir.z * (CFG.radius + 0.55);
    for (const c of this.world.query(px - 0.25, pz - 0.25, px + 0.25, pz + 0.25)) {
      if (!(px + 0.25 > c.minX && px - 0.25 < c.maxX && pz + 0.25 > c.minZ && pz - 0.25 < c.maxZ)) continue;
      if (c.t === 'p') continue;              // скат крыши — по нему ходим, не перепрыгиваем
      if (c.t === 'r') continue;              // рампа — по ней ходим и катимся
      if (c.t === 'l') continue;              // труба/лестница — за неё лазаем
      if (c.t === 'c') {
        const dx = px - c.x, dz = pz - c.z;
        if (dx * dx + dz * dz > (c.r + 0.25) * (c.r + 0.25)) continue;
      }
      if (c.top >= this.pos.y + 0.35 && c.top <= this.pos.y + 1.4 && c.bottom < this.pos.y + 0.3) {
        this.vault = { c, top: c.top, dir, t: 0 };
        this.state = 'vault';
        this.grounded = false;
        return;
      }
    }
  }

  _vault(dt, input) {
    const v = this.vault;
    v.t += dt;
    const s = Math.max(this._horizLen(), 4.0);
    this.vel.x = v.dir.x * s;
    this.vel.z = v.dir.z * s;
    this.vel.y = 0;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y = v.top + 0.02;

    const c = v.c;
    // «после препятствия» = сместились за его дальнюю грань вдоль направления прыжка
    const cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    const hx = (c.maxX - c.minX) / 2, hz = (c.maxZ - c.minZ) / 2;
    const ext = Math.abs(v.dir.x) * hx + Math.abs(v.dir.z) * hz;
    const along = (this.pos.x - cx) * v.dir.x + (this.pos.z - cz) * v.dir.z;
    const past = along > ext + 0.1;
    if (v.t > 0.7 || past || input.consume('Space')) {
      this.state = 'air';
      this.vel.y = 0;
      this.vault = null;
    }
  }

  // ---------------- воздух ----------------

  _air(dt, input, wish) {
    if (input.consume('Space')) this.jumpBuf = 0.12; // нажатие чуть раньше приземления
    this.vel.y -= CFG.gravity * dt;
    // свист при длинном свободном падении
    if (this.vel.y < -13) {
      this._fallT = (this._fallT || 0) + dt;
      if (this._fallT > 0.9 && !this._fallSfx) { this._fallSfx = true; this._sfx('fall', 0.7); }
    } else { this._fallT = 0; this._fallSfx = false; }
    if (this.vel.y < -CFG.maxFall) this.vel.y = -CFG.maxFall;
    if (wish.lengthSq() > 0) {
      // разгон в воздухе ограничен скоростью спринта: банни-хоп не разгоняет
      const s = this._horizLen();
      const cap = CFG.sprint;
      if (s < cap) {
        const add = Math.min(CFG.accelAir * dt, cap - s);
        this.vel.x += wish.x * add;
        this.vel.z += wish.z * add;
      }
    }

    // соскальзывание с рампы в воздухе: тяга вниз по уклону (иначе скорость не растёт)
    if (this.vel.y <= 0.5 && this._rampUnder(true)) this._rampPull(dt);

    this._moveAndCollide(dt);

    // забег по стене: нужен явный нажим в стену
    if (this.wallContact && this.wallCooldown <= 0 && (this._runSpeed || 0) > CFG.wallMinRun
      && wish.dot(tmp.set(this.wallContact.nx, 0, this.wallContact.nz)) < -0.3) {
      this._enterWall();
      return;
    }

    if (this.grounded) {
      this.state = 'ground';
      if (this._lastImpact > CFG.rollImpact) this._startRoll(); // жёсткое приземление — кувырок
      if (this.jumpBuf > 0) { this.jumpBuf = 0; this._jump(); }
      return;
    }
    if (this.coyote > 0 && this.jumpBuf > 0) { this.jumpBuf = 0; this.coyote = 0; this._jump(); return; }

    // цепляние за уступ при падении
    if (this.vel.y < -0.5) this._tryLedgeGrab();
  }

  // ---------------- заbeg по стене ----------------

  _enterWall() {
    this._walled = true;
    this._sfx('wall', 0.7);
    this._endSlide();
    const { nx, nz, c } = this.wallContact;
    const n = new THREE.Vector3(nx, 0, nz);
    let tangent = (this._runDir && this._runDir.lengthSq() > 0 ? this._runDir.clone() : this.vel.clone());
    tangent.y = 0;
    tangent.addScaledVector(n, -tangent.dot(n));
    if (tangent.lengthSq() < 0.25) {
      tangent.set(-nz, 0, nx);
      if (this.vel.dot(tangent) < 0) tangent.negate();
    }
    this.state = 'wall';
    this.wall = { nx, nz, c, s: Math.max(this._runSpeed || 0, CFG.wallMinSpeed), tangent: tangent.normalize() };
    this.grounded = false;
  }

  _wall(dt, input, wish) {
    const w = this.wall;
    const n = tmp.set(w.nx, 0, w.nz);
    const climbing = wish.dot(n) < -0.2; // бежим вверх по стене

    // завершение подъёма: ноги над верхом стены — замах на крышу
    if (climbing && this.pos.y + 0.2 >= w.c.top) {
      this._mountTop();
      return;
    }

    if (!this._wallNear()) { this._detachWall(0.12); return; }

    this.energy -= (climbing ? CFG.wallUpDrain : CFG.wallDrain) * dt;
    if (this.energy <= 0) { this.energy = 0; this._detachWall(0.45); return; }

    // подъём гасит боковой снос (иначе уезжаешь вдоль стены и слетаешь с угла);
    // отрыв по w.s — только не при подъёме: поднимаемся ровно до потолка энергии
    if (climbing) { w.s *= Math.max(0, 1 - 2.5 * dt); if (w.s < 0.4) w.s = 0.4; }
    else w.s *= Math.max(0, 1 - 0.5 * dt);
    if (!climbing && w.s < CFG.wallMinSpeed) { this._detachWall(0.3); return; }

    // направление вдоль стены
    const tan = wish.clone();
    tan.y = 0;
    tan.addScaledVector(n, -tan.dot(n));
    if (tan.lengthSq() > 0.05) w.tangent = tan.normalize();

    this.vel.x = w.tangent.x * w.s;
    this.vel.z = w.tangent.z * w.s;
    this.vel.y = climbing ? CFG.wallUpSpeed : -0.4;

    if (input.consume('Space')) { this._wallJump(); return; }

    this._moveAndCollide(dt);

    if (this.grounded) { this.state = 'ground'; this.wall = null; return; }
    // за уступы при подъёме не цепляемся — выше уже ждёт mountTop
    if (!climbing && this._tryLedgeGrab()) return;
    if (!this._wallNear()) this._detachWall(0.12);
  }

  _wallNear() {
    const w = this.wall;
    const px = this.pos.x - w.nx * (CFG.radius + 0.25);
    const pz = this.pos.z - w.nz * (CFG.radius + 0.25);
    for (const c of this.world.query(px - 0.05, pz - 0.05, px + 0.05, pz + 0.05)) {
      if (c.t === 'r') continue;                  // рампа — не стена для воллрана
      if (c.t === 'b' && !(px >= c.minX - 0.05 && px <= c.maxX + 0.05 && pz >= c.minZ - 0.05 && pz <= c.maxZ + 0.05)) continue;
      if (this.pos.y < c.top && this.pos.y + this.height > c.bottom) {
        if (c.t === 'b') return true;
        const d = Math.hypot(px - c.x, pz - c.z);
        if (d <= c.r + 0.1) return true;
      }
    }
    return false;
  }

  _wallJump() {
    const w = this.wall;
    this.vel.x = w.nx * (2.2 + w.s * 0.15);
    this.vel.z = w.nz * (2.2 + w.s * 0.15);
    this.vel.y = 7.0;
    this.state = 'air';
    this.wall = null;
    this.wallCooldown = 0.3;
    this.energy = Math.max(0, this.energy - 0.3);
  }

  _detachWall(push) {
    const w = this.wall;
    this.vel.x = w.tangent.x * w.s * 0.75 + w.nx * push;
    this.vel.z = w.tangent.z * w.s * 0.75 + w.nz * push;
    this.state = 'air';
    this.wall = null;
    this.wallCooldown = 0.3;
  }

  _mountTop() {
    const w = this.wall;
    this.pos.y = w.c.top + 0.05;
    this.vel.set(
      w.tangent.x * w.s - w.nx * 1.3,
      4.4,
      w.tangent.z * w.s - w.nz * 1.3
    );
    this.state = 'air';
    this.wall = null;
    this.wallCooldown = 0.35;
  }

  // ---------------- уступ: цепляние и подтягивание ----------------

  _tryLedgeGrab() {
    if (this.state !== 'air' && this.state !== 'wall') return false;
    const feet = this.pos.y;
    const minTop = feet + 0.35;
    const reach = feet + 2.15;
    const ext = CFG.radius + 0.4;
    for (const c of this.world.query(
      this.pos.x - ext, this.pos.z - ext, this.pos.x + ext, this.pos.z + ext
    )) {
      if (c.t === 'p') continue;                 // по скату не цепляемся
      if (c.t === 'r') continue;                 // по рампе не цепляемся
      if (c.t === 'l') continue;                 // за трубу — отдельное состояние
      if (c.noMantle) continue;                  // перекладина: только подкат
      if (this._grabLock.get(c)) continue;       // только что сорвались с этого уступа
      if (c.top < minTop || c.top > reach) continue;
      if (c.bottom > feet + 2.1) continue; // уступ выше вытянутых рук
      if (c.t === 'b') {
        const cx = THREE.MathUtils.clamp(this.pos.x, c.minX, c.maxX);
        const cz = THREE.MathUtils.clamp(this.pos.z, c.minZ, c.maxZ);
        const dx = this.pos.x - cx, dz = this.pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 > ext * ext) continue;
        if (d2 < 1e-8) {
          // стоим прямо под уступом: цепляемся, если идём по стене
          if (!this.wall) continue;
          this._grab(c, this.pos.x, this.pos.z, new THREE.Vector3(this.wall.nx, 0, this.wall.nz));
          return true;
        }
        this._grab(c, cx, cz);
        return true;
      } else if (c.t === 'c') {
        const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d > ext + c.r || d < 1e-6) continue;
        const cx = c.x + (dx / d) * c.r;
        const cz = c.z + (dz / d) * c.r;
        this._grab(c, cx, cz);
        return true;
      }
    }
    return false;
  }

  // ---------------- труба / лестница ----------------

  _tryClimb(wish) {
    if (this.climbCooldown > 0) return false;
    const feet = this.pos.y;
    const ext = CFG.radius + 0.55;
    for (const c of this.world.query(
      this.pos.x - ext, this.pos.z - ext, this.pos.x + ext, this.pos.z + ext
    )) {
      if (c.t !== 'l') continue;
      if (this._grabLock.get(c)) continue; // не хватает ту же трубу сразу после срыва
      if (c.top < feet + 0.7 || c.bottom > feet + 1.8) continue;
      const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
      const rr = c.r + CFG.radius + 0.3;
      if (dx * dx + dz * dz > rr * rr) continue;
      // захват осознанный: движемся в сторону трубы, а не просто пробегаем мимо
      const d0 = Math.max(1e-4, Math.hypot(dx, dz));
      if (wish.x * (-dx / d0) + wish.z * (-dz / d0) < 0.25) continue;
      const d = Math.max(1e-4, Math.hypot(dx, dz));
      this.state = 'climb';
      this._sfx('climb', 0.8);
      this.climb = { c, ax: dx / d, az: dz / d };
      this.pos.x = c.x + (dx / d) * (c.r + CFG.radius * 0.55);
      this.pos.z = c.z + (dz / d) * (c.r + CFG.radius * 0.55);
      this.vel.set(0, 0, 0);
      this.gripT = Math.min(24, (c.top - c.bottom) / CFG.climbSpeed + 2.5);
      this.wall = null;
      this.hang = null;
      return true;
    }
    return false;
  }

  _climb(dt, input) {
    const cl = this.climb;
    if (!cl) { this.state = 'air'; return; }
    const c = cl.c;
    const up = input.isDown('KeyW') ? 1 : (input.isDown('KeyS') ? -1 : 0);
    this.vel.set(0, up * CFG.climbSpeed * (up < 0 ? 0.6 : 1), 0);
    this.gripT -= dt * (up > 0 ? 1 : 0.35);
    this.energy = Math.max(0, this.gripT / CFG.climbGrip * CFG.wallMax);

    // на верху трубы можно сразу взять зип (учебный зип курса начинается со столба)
    if (input.consume('KeyE')) {
      this._tryZip();
      if (this.state === 'zip') return;
    }

    if (input.consume('Space')) {          // отпустить и отпрыгнуть
      this.vel.set(cl.ax * 2.2, 2.6, cl.az * 2.2);
      this.state = 'air';
      this._grabLock.set(c, 0.8);
      this.climb = null;
      this.climbCooldown = 0.3;
      return;
    }
    this._moveAndCollide(dt);
    if (this.pos.y >= c.top - 0.25) {      // встали наверх
      this.pos.y = c.top + 0.05;
      this.vel.set(0, 0, 0);
      this.state = 'ground';
      this.grounded = true;
      this.climb = null;
      this.climbCooldown = 0.25;
      return;
    }
    if (this.gripT <= 0 || this.pos.y <= c.bottom + 0.05) {
      this.state = 'air';
      this._grabLock.set(c, 2.5);          // силы кончились — сразу обратно не лезем
      this.climb = null;
      this.climbCooldown = 0.3;
    }
  }

  _sfx(name, vol = 1, surf) {
    if (this.sfx) this.sfx(name, vol, surf);
  }

  // удар о стену: только на бегу и не чаще раза в 0.4 с
  _wallThud() {
    const sp = this._horizLen();
    if (sp < 5.5) return;
    this._thudT = Math.max(0, this._thudT || 0);
    if (this._thudT > 0) return;
    this._thudT = 0.4;
    this._sfx('wall', Math.min(1, sp / 12) * 0.8);
  }

  _grab(c, cx, cz, hint) {
    this.state = 'hang';
    this._sfx('grab', 0.7);
    const away = hint
      ? hint.clone().normalize()
      : new THREE.Vector3(this.pos.x - cx, 0, this.pos.z - cz).normalize();
    if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
    this.pos.x = cx + away.x * (CFG.radius + 0.05);
    this.pos.z = cz + away.z * (CFG.radius + 0.05);
    this.pos.y = c.top - 1.55;
    this.vel.set(0, 0, 0);
    this.hang = { c, away, under: !!hint };
    this.gripT = CFG.gripMax;
    this.wall = null;
    this.wallCooldown = 0.2;
  }

  _hang(dt, input) {
    this.gripT -= dt;
    this.energy = Math.min(CFG.wallMax, this.energy + CFG.wallRegen * 0.5 * dt);
    if (this.gripT <= 0) { this._release(); return; }

    if (input.consume('Space')) {
      // прыжок с уступа: дальше и выше обычного прыжка с поверхности
      this.vel.copy(this.hang.away).multiplyScalar(4.8);
      this.vel.y = CFG.jump * 0.95;
      this.state = 'air';
      this.hang = null;
      this.wallCooldown = 0.25;
      return;
    }
    if (input.isDown('KeyW')) {
      // под уступом отодвигаемся от стены, иначе — втягиваемся к уступу
      const to = this.pos.clone()
        .addScaledVector(this.hang.away, this.hang.under ? 0.4 : -0.75);
      to.y = this.hang.c.top + 0.02;
      this.mantle = { t: 0, from: this.pos.clone(), to };
      this.state = 'mantle';
    }
  }

  _release() {
    this.vel.set(0, 0, 0);
    this.state = 'air';
    if (this.hang && this.hang.c) this._grabLock.set(this.hang.c, 1.5);
    this.hang = null;
    this.wallCooldown = 0.3;
  }

  _mantle(dt) {
    const m = this.mantle;
    m.t += dt;
    const k = Math.min(1, m.t / 0.45);
    const e = k * k * (3 - 2 * k);
    this.pos.lerpVectors(m.from, m.to, e);
    if (k >= 1) {
      this.state = 'ground';
      this.vel.set(0, 0, 0);
      this.grounded = true;
      this._sfx('mantle', 0.6);
      this.hang = null;
      this.mantle = null;
      this.energy = Math.min(CFG.wallMax, this.energy + 0.5);
    }
  }

  // ---------------- зиплайн ----------------

  _tryZip() {
    this._zipped = true;
    const hand = this.pos.clone();
    hand.y += 1.6;
    const best = this.world.nearestZip(hand);
    if (best && best.dist < 2.8) {
      this.state = 'zip';
      this._sfx('zip', 0.9);
      this.zip = { zip: best.zip, t: best.t / best.zip.len, speed: Math.max(2.5, this._horizLen() * 0.5) };
      this.vel.set(0, 0, 0);
      this.wall = null;
      this.hang = null;
      this.climb = null;
      this.rollT = 0;
      this.height = CFG.height;
    }
  }

  _zip(dt, input) {
    const z = this.zip;
    const zip = z.zip;
    // ускорение вдоль линии гравитацией
    z.speed += -CFG.gravity * zip.dir.y * dt;
    z.speed *= (1 - 0.05 * dt);
    if (z.speed < 1.2) z.speed = 1.2;
    z.t += z.speed * dt / zip.len;

    if (z.t >= 1 || z.t <= 0) {
      // приезд в конец линии
      const atEnd = z.t >= 1;
      const land = atEnd ? (zip.bIn || zip.b) : (zip.aIn || zip.a);
      this.pos.set(land.x, land.y, land.z);
      this.vel.copy(zip.dir).multiplyScalar(z.speed * (atEnd ? 1 : -1));
      this.vel.y = 0;
      this.state = 'air';
      this.grounded = false;
      this.zip = null;
      this.wallCooldown = 0.2;
      return;
    }

    const p = zip.a.clone().addScaledVector(zip.dir, z.t * zip.len);
    this.pos.set(p.x, p.y - 1.75, p.z);
    this.vel.set(0, 0, 0);

    if (input.consume('Space')) {
      // прыжок с зиплайна
      this.vel.copy(zip.dir).multiplyScalar(z.speed);
      this.vel.y += 3.5;
      this.state = 'air';
      this.zip = null;
      this.wallCooldown = 0.2;
    } else if (input.consume('KeyE')) {
      this.vel.copy(zip.dir).multiplyScalar(z.speed);
      this.state = 'air';
      this.zip = null;
      this.wallCooldown = 0.2;
    }
  }

  // ---------------- перемещение и коллизии ----------------

  // едем на движущейся платформе обби: перенос вместе с ней
  _rideDyn() {
    if (!this.grounded) return;
    const R = CFG.radius;
    for (const c of this.world.query(this.pos.x - R - 0.2, this.pos.z - R - 0.2,
      this.pos.x + R + 0.2, this.pos.z + R + 0.2)) {
      if (c.t !== 'b' || (!c.moveDx && !c.moveDz)) continue;
      if (Math.abs(c.top - this.pos.y) > 0.35) continue;
      if (this.pos.x + R <= c.minX || this.pos.x - R >= c.maxX) continue;
      if (this.pos.z + R <= c.minZ || this.pos.z - R >= c.maxZ) continue;
      this.pos.x += c.moveDx;
      this.pos.z += c.moveDz;
      return;
    }
  }

  _moveAndCollide(dt) {
    this.wallContact = null;
    this._rideDyn();

    // скорость до столкновений — для входа в забег по стене
    this._runSpeed = Math.hypot(this.vel.x, this.vel.z);
    this._runDir = new THREE.Vector3(this.vel.x, 0, this.vel.z);

    const dx = this.vel.x * dt;
    const dz = this.vel.z * dt;
    const dy = this.vel.y * dt;

    this.pos.x += dx;
    this.pos.z += dz;
    this._resolveX(dx);
    this._resolveZ(dz);
    this._resolveY(dy, dt);
  }

  _overlapY(c) {
    return this.pos.y < c.top && this.pos.y + this.height > c.bottom;
  }

  _overlapXZ(c, pad = 0) {
    const R = CFG.radius + pad;
    if (c.t === 'c') {
      const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
      const rr = c.r + pad;
      return dx * dx + dz * dz <= rr * rr;
    }
    return this.pos.x + R > c.minX && this.pos.x - R < c.maxX &&
           this.pos.z + R > c.minZ && this.pos.z - R < c.maxZ;
  }

  // выталкивание по минимальному проникновению; 0 = откат (слишком глубоко)
  _pushOutX(c, dx) {
    const R = CFG.radius;
    const dLeft  = this.pos.x - (c.minX - R); // насколько зашли с -X
    const dRight = (c.maxX + R) - this.pos.x; // насколько зашли с +X
    let left = dLeft <= dRight;
    if (dx > 0 && dLeft < 0.6) left = true;   // неглубокий вход — против движения
    else if (dx < 0 && dRight < 0.6) left = false;
    if (left ? dLeft > 1.0 : dRight > 1.0) return 0; // глубокое проникновение — откат
    this.pos.x = left ? c.minX - R : c.maxX + R;
    return left ? -1 : 1;
  }

  // центр глубоко внутри блока (глубокое проникновение) — такой позиции быть не должно
  _deepInside() {
    const R = CFG.radius;
    for (const c of this.world.query(this.pos.x - R - 1.2, this.pos.z - R - 1.2,
      this.pos.x + R + 1.2, this.pos.z + R + 1.2)) {
      if (c.t !== 'b' || !this._overlapY(c)) continue;
      const penX = Math.min(this.pos.x + R - c.minX, c.maxX - (this.pos.x - R));
      const penZ = Math.min(this.pos.z + R - c.minZ, c.maxZ - (this.pos.z - R));
      if (penX > 1.2 && penZ > 1.2) return true;
    }
    return false;
  }

  _resolveX(dx) {
    if (dx === 0) return;
    const x0 = this.pos.x;
    const R2 = CFG.radius;
    for (const c of this.world.query(
      Math.min(this.pos.x - R2, this.pos.x + dx - R2), this.pos.z - R2,
      Math.max(this.pos.x + R2, this.pos.x + dx + R2), this.pos.z + R2
    )) {
      if (this.state === 'vault' && this.vault && c === this.vault.c) continue;
      // подъём по стене проходит карнизы и отливы — иначе бьёт по голове на 6 м
      if (this.state === 'wall' && this.vel.y > 0.1 && c.t === 'b' && c.top - c.bottom < 0.7) continue;
      if (c.t === 'p') {
        const surf = this._roofSurface(c);
        if (this.pos.y >= surf - 0.35) continue;            // стоим на скате
        if (this.grounded && surf - this.pos.y <= 0.5) { this.pos.y = surf; continue; } // шаг вверх по скату
        if (!this._overlapY(c)) continue;
        if (this.pos.x + CFG.radius > c.minX && this.pos.x - CFG.radius < c.maxX &&
            this.pos.z + CFG.radius > c.minZ && this.pos.z - CFG.radius < c.maxZ) {
          const nx = this._pushOutX(c, dx);
          if (nx !== 0) this.vel.x = 0;
        }
        continue;
      }
      if (c.t === 'r') {
        const surf = this._rampSurface(c);
        // рампа — пол только под своей проекцией: сетка отдаёт и далёкие рампы
        const onR = this.pos.x > c.minX - 0.4 && this.pos.x < c.maxX + 0.4 &&
          this.pos.z > c.minZ - 0.4 && this.pos.z < c.maxZ + 0.4;
        if (onR && this.pos.y >= surf - 0.35) continue;     // стоим на рампе
        // шаг вверх по рампе: допуск пропорционален смещению за кадр
        if (onR && this.grounded && surf - this.pos.y <= 0.35 + Math.abs(dx) * 1.5) { this.pos.y = surf; continue; }
        if (!this._overlapY(c)) continue;
        if (this.pos.x + CFG.radius > c.minX && this.pos.x - CFG.radius < c.maxX &&
            this.pos.z + CFG.radius > c.minZ && this.pos.z - CFG.radius < c.maxZ) {
          const nx = this._pushOutX(c, dx);
          if (nx !== 0) this.vel.x = 0;
        }
        continue;
      }
      if (!this._overlapY(c)) continue;
      if (c.t === 'b') {
        if (!(this.pos.x + R2 > c.minX && this.pos.x - R2 < c.maxX &&
              this.pos.z + R2 > c.minZ && this.pos.z - R2 < c.maxZ)) continue;
        // step-up: мелкие перепады (бордюры, полки) перешагиваются
        const step = c.top - this.pos.y;
        if (this.grounded && step > 0.001 && step <= 0.32) {
          this.pos.y = c.top;
          continue;
        }
        const nx = this._pushOutX(c, dx);
        if (nx === 0) continue;
        this._wallThud();
        this.vel.x = 0;
        this.wallContact = { nx, nz: 0, c };
      }
    }
    // цилиндры (деревья, столбы)
    for (const c of this.world.query(
      this.pos.x - R2 - 1, this.pos.z - R2 - 1, this.pos.x + R2 + 1, this.pos.z + R2 + 1
    )) {
      if (c.t !== 'c') continue;
      if (!this._overlapY(c)) continue;
      const ddx = this.pos.x - c.x, ddz = this.pos.z - c.z;
      const d = Math.hypot(ddx, ddz);
      const minD = R2 + c.r;
      if (d < minD && d > 1e-6) {
        const nx = ddx / d, nz = ddz / d;
        this.pos.x = c.x + nx * minD;
        this.pos.z = c.z + nz * minD;
        if (nx * dx < 0) { this.vel.x = 0; this.wallContact = { nx, nz: 0, c }; }
        if (nz * dx < 0) { this.vel.z = 0; this.wallContact = { nx: 0, nz, c }; }
      }
    }
    // глубокое проникновение откатываем: игрок не должен оказаться внутри здания
    if (this._deepInside()) this.pos.x = x0;
  }

  _pushOutZ(c, dz) {
    const R = CFG.radius;
    const dNear = this.pos.z - (c.minZ - R);
    const dFar  = (c.maxZ + R) - this.pos.z;
    let near = dNear <= dFar;
    if (dz > 0 && dNear < 0.6) near = true;
    else if (dz < 0 && dFar < 0.6) near = false;
    if (near ? dNear > 1.0 : dFar > 1.0) return 0;
    this.pos.z = near ? c.minZ - R : c.maxZ + R;
    return near ? -1 : 1;
  }

  _resolveZ(dz) {
    if (dz === 0) return;
    const R2 = CFG.radius;
    for (const c of this.world.query(
      this.pos.x - R2, Math.min(this.pos.z - R2, this.pos.z + dz - R2),
      this.pos.x + R2, Math.max(this.pos.z + R2, this.pos.z + dz + R2)
    )) {
      if (this.state === 'vault' && this.vault && c === this.vault.c) continue;
      // подъём по стене проходит карнизы и отливы — иначе бьёт по голове на 6 м
      if (this.state === 'wall' && this.vel.y > 0.1 && c.t === 'b' && c.top - c.bottom < 0.7) continue;
      if (c.t === 'p') {
        const surf = this._roofSurface(c);
        if (this.pos.y >= surf - 0.35) continue;            // стоим на скате
        if (this.grounded && surf - this.pos.y <= 0.5) { this.pos.y = surf; continue; } // шаг вверх по скату
        if (!this._overlapY(c)) continue;
        if (this.pos.x + CFG.radius > c.minX && this.pos.x - CFG.radius < c.maxX &&
            this.pos.z + CFG.radius > c.minZ && this.pos.z - CFG.radius < c.maxZ) {
          const nz = this._pushOutZ(c, dz);
          if (nz !== 0) this.vel.z = 0;
        }
        continue;
      }
      if (c.t === 'r') {
        const surf = this._rampSurface(c);
        const onR = this.pos.x > c.minX - 0.4 && this.pos.x < c.maxX + 0.4 &&
          this.pos.z > c.minZ - 0.4 && this.pos.z < c.maxZ + 0.4;
        if (onR && this.pos.y >= surf - 0.35) continue;     // стоим на рампе
        if (onR && this.grounded && surf - this.pos.y <= 0.35 + Math.abs(dz) * 1.5) { this.pos.y = surf; continue; }
        if (!this._overlapY(c)) continue;
        if (this.pos.x + CFG.radius > c.minX && this.pos.x - CFG.radius < c.maxX &&
            this.pos.z + CFG.radius > c.minZ && this.pos.z - CFG.radius < c.maxZ) {
          const nz = this._pushOutZ(c, dz);
          if (nz !== 0) this.vel.z = 0;
        }
        continue;
      }
      if (!this._overlapY(c)) continue;
      if (c.t === 'b') {
        if (!(this.pos.x + R2 > c.minX && this.pos.x - R2 < c.maxX &&
              this.pos.z + R2 > c.minZ && this.pos.z - R2 < c.maxZ)) continue;
        const step = c.top - this.pos.y;
        if (this.grounded && step > 0.001 && step <= 0.32) {
          this.pos.y = c.top;
          continue;
        }
        const nz = this._pushOutZ(c, dz);
        if (nz === 0) continue;
        this.vel.z = 0;
        this.wallContact = { nx: 0, nz, c };
      }
    }
  }

  // высота поверхности скатной крыши в точке игрока
  // высота рампы под ногами
  _rampSurface(c) { return this.world.rampAt(c, this.pos.x, this.pos.z); }

  // рампа, на которой стоим (если стоит)
  _rampUnder(air = false) {
    const R2 = CFG.radius;
    // в воздухе тяга работает, пока скат ещё рядом: на скорости игрок «летит» над рампой
    const hi = air ? 0.6 : 0.35;
    const lo = air ? 1.4 : 0.4;
    for (const c of this.world.query(this.pos.x - R2, this.pos.z - R2, this.pos.x + R2, this.pos.z + R2)) {
      if (c.t !== 'r') continue;
      if (!this._overlapXZ(c, 0.1)) continue;
      const surf = this._rampSurface(c);
      if (surf <= this.pos.y + hi && surf > this.pos.y - lo) return c;
    }
    return null;
  }

  // подкат по рампе: тяга вниз по уклону (g·sin θ)
  _rampPull(dt) {
    const c = this._rampUnder();
    if (!c) return;
    const len = c.axis === 'x' ? (c.maxX - c.minX) : (c.maxZ - c.minZ);
    const k = Math.abs(c.y1 - c.y0) / Math.max(0.001, len);
    if (k < 0.02) return;
    const sign = Math.sign(c.y0 - c.y1); // вниз от вершины к низу
    const a = CFG.gravity * 1.15 * k / Math.sqrt(1 + k * k);
    if (c.axis === 'x') this.vel.x += sign * a * dt;
    else this.vel.z += sign * a * dt;
  }

  _roofSurface(c) {
    const dx = Math.abs(this.pos.x - c.x) / c.hw;
    const dz = Math.abs(this.pos.z - c.z) / c.hd;
    const m = Math.min(1, Math.max(dx, dz));
    return c.peak - m * (c.peak - c.eave);
  }

  _resolveY(dy, dt) {
    const prevY = this.pos.y;
    this.pos.y += dy;
    const wasGrounded = this.grounded;
    this.grounded = false;
    this._lastImpact = 0;
    const R2 = CFG.radius;

    if (dy <= 0) {
      let best = -Infinity;
      let bestSurf = 'asphalt';
      let bestPad = 0; // пружина (обби): подброс при приземлении
      for (const c of this.world.query(
        this.pos.x - R2, this.pos.z - R2, this.pos.x + R2, this.pos.z + R2
      )) {
        if (this.state === 'vault' && this.vault && c === this.vault.c) continue;
        if (this.state === 'climb' && c.t === 'b' && c.top - c.bottom < 0.7) continue;
        if (this.state === 'wall' && this.vel.y > 0.1 && c.t === 'b' && c.top - c.bottom < 0.7) continue;
        if (c.t === 'p') {
          if (!this._overlapXZ(c, 0.2)) continue;
          const surf = this._roofSurface(c);
          if (surf <= prevY + 0.02) { if (surf > best) { best = surf; bestSurf = 'roof'; } } // приземление на скат
          else if (wasGrounded && surf - prevY <= 0.55) { if (surf > best) { best = surf; bestSurf = 'roof'; } }
          continue;
        }
        if (c.t === 'r') {
          if (!this._overlapXZ(c, 0.2)) continue;
          const surf = this._rampSurface(c);
          if (surf <= prevY + 0.02) { if (surf > best) { best = surf; bestSurf = c.surf || 'concrete'; } }
          else if (wasGrounded && surf - prevY <= 0.55) { if (surf > best) { best = surf; bestSurf = c.surf || 'concrete'; } }
          continue;
        }
        if (!(this.pos.y < c.top && this.pos.y + this.height > c.bottom)) continue;
        if (!this._overlapXZ(c)) continue;
        if (prevY >= c.top - 0.001 && c.top > best) {
          best = c.top;
          bestSurf = c.surf || 'asphalt';
          bestPad = c.pad || 0;
        }
      }
      const inCity = !this.world.obbyWorld && Math.abs(this.pos.x) < 1040 && Math.abs(this.pos.z) < 1040;
      if (inCity && this.pos.y < 0 && prevY >= -0.001) best = Math.max(best, 0);
      if (best > -Infinity && this.pos.y <= best + 1e-6) {
        this._lastImpact = -dy / dt;
        this._sfx(this._lastImpact > CFG.rollImpact ? 'hardland' : 'land',
                  Math.min(1, this._lastImpact / 16));
        this.pos.y = best;
        this.vel.y = 0;
        this.grounded = true;
        this._surf = bestSurf;
        if (bestPad) { // пружина: не приземляемся, а подбрасываем
          this.vel.y = bestPad;
          this.grounded = false;
          this.state = 'air';
        }
      }
    } else {
      for (const c of this.world.query(
        this.pos.x - R2, this.pos.z - R2, this.pos.x + R2, this.pos.z + R2
      )) {
        if (this.state === 'vault' && this.vault && c === this.vault.c) continue;
        if (this.state === 'climb' && c.t === 'b' && c.top - c.bottom < 0.7) continue;
        if (this.state === 'wall' && this.vel.y > 0.1 && c.t === 'b' && c.top - c.bottom < 0.7) continue;
        if (!(this.pos.y + this.height > c.bottom && this.pos.y < c.top)) continue;
        if (!this._overlapXZ(c)) continue;
        if (prevY + this.height <= c.bottom + 0.001) {
          this.pos.y = c.bottom - this.height;
          this.vel.y = Math.min(this.vel.y, 0);
        }
      }
    }
  }
}
