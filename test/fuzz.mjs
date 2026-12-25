// Геометрический фаззинг мира REDLINE: N сидов, инварианты «ничего не висит, всё достижимо».
// Запуск: node test/fuzz.mjs [N=100] [startSeed=1]
// Код возврата 1 — есть нарушения. В репозиторий ничего не пишет.
//
// Инварианты:
//  I1  коллайдеры конечны и корректны (min<max, top>bottom, r>0)
//  I2  опоры водонапорной башни касаются бака (top == bottom бака) и кровли (bottom == top кровли), 4/4
//  I3  бак башни не выходит за контур кровли (запас >= 0.5 м)
//  I4  у башни есть лестница (кровля → бак-0.3) и стояк (кровля → +1.4)
//  I5  оба конца троса — над кровлей на стойке (y == top кровли + 2.6), концы на разных кровлях
//  I6  точки приземления (aIn/bIn) — на кровле, в чистом месте (без декора), до троса <= 2.8 м; стойка в чистом месте
//  I7  трос под гору (a.y > b.y), len == |a-b|, dir — единичный и вниз
//  I8  (предупреждение) трос не проходит сквозь объём здания
//  I9  маршрут крыш: 6 крыш, каждая достижима честно (труба / зип-прилёт с достижимой крыши / переход по кровле |Δh|<=1.5)
//  I10 точки маршрута крыш — на кровле и в чистом месте
//  I11 курс: 9 чекпоинтов, первый start, площадь без зданий, шаги <= 90 м, точка старта свободна
//  I12 декор кровель стоит на кровле (bottom == top кровли), а не висит/не режет фасад
//  I13 мир детерминирован (тот же сид → тот же набор коллайдеров)
//  I14 (предупреждение) декор не пересекает точку маршрута/стойку/приземление зипа

const fakeCtx = () => ({ fillStyle: '', strokeStyle: '', lineWidth: 0, font: '', textAlign: '', textBaseline: '', fillRect() {}, strokeRect() {}, clearRect() {}, fillText() {}, measureText: () => ({ width: 0 }), beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {}, fill() {}, stroke() {}, setLineDash() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} });
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx() }) };
const { World, setSeed } = await import('../src/world.js');

const N = parseInt(process.argv[2] || '100', 10);
const START = parseInt(process.argv[3] || '1', 10);
const EPS = 0.06;
const POLE = 2.6, LEG_H = 3.4, TANK_R = 1.9;

const st = { seeds: 0, colliders: 0, towers: 0, zips: 0, props: 0, roofs: 0, routeRoofs: 0, ms: 0, ownDip: 0 };
const viol = [];
const warn = [];
const add = (seed, code, msg) => viol.push({ seed, code, msg });
const warnAdd = (seed, code, msg) => warn.push({ seed, code, msg });

const inRect = (c, x, z, m = 0) => x >= c.minX - m && x <= c.maxX + m && z >= c.minZ - m && z <= c.maxZ + m;

// Честная достижимость кровель: труба до верха → зип (только прилёт, a→b) → переход по кровле (|Δh| <= 1.6, зазор <= 2.5 м)
function honestReach(w) {
  const roofs = w.colliders.filter((c) => c.t === 'b' && c.roof);
  const pipes = w.colliders.filter((c) => c.t === 'l' && c.bottom < 1);
  const nodes = roofs.map((c) => ({
    c, x0: c.minX, x1: c.maxX, z0: c.minZ, z1: c.maxZ, top: c.top,
    ok: pipes.some((p) => p.top >= c.top - 0.8 && p.x > c.minX - 1.5 && p.x < c.maxX + 1.5 && p.z > c.minZ - 1.5 && p.z < c.maxZ + 1.5),
    why: 'труба',
  }));
  const at = (x, z, y) => nodes.find((n) => x >= n.x0 - 0.6 && x <= n.x1 + 0.6 && z >= n.z0 - 0.6 && z <= n.z1 + 0.6 && Math.abs(y - n.top) < 3);
  const zipE = [];
  for (const z of w.ziplines) {
    if (z.course) continue;
    const A = at(z.aIn.x, z.aIn.z, z.aTop), B = at(z.bIn.x, z.bIn.z, z.bTop);
    if (A && B && A !== B) zipE.push([A, B]);
  }
  // пары «переход по кровле»: сначала сортируем по высоте, потом близкие по высоте проверяем на близость
  const sorted = nodes.slice().sort((a, b) => a.top - b.top);
  const walk = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].top - sorted[i].top <= 1.6; j++) {
      const a = sorted[i], b = sorted[j];
      if (a.x0 <= b.x1 + 2.5 && b.x0 <= a.x1 + 2.5 && a.z0 <= b.z1 + 2.5 && b.z0 <= a.z1 + 2.5) walk.push([a, b]);
    }
  }
  for (let r = 0; r < 12; r++) {
    let mv = false;
    for (const [A, B] of zipE) if (A.ok && !B.ok) { B.ok = true; B.why = `зип с ${A.top.toFixed(0)} м`; mv = true; }
    for (const [a, b] of walk) {
      if (a.ok && !b.ok) { b.ok = true; b.why = `кровля ${a.top.toFixed(0)} м`; mv = true; }
      if (b.ok && !a.ok) { a.ok = true; a.why = `кровля ${b.top.toFixed(0)} м`; mv = true; }
    }
    if (!mv) break;
  }
  return nodes;
}

// Быстрая копия world._clearLanding: та в цикле по коллайдерам ещё и перебирает башни (O(N*T)), для фаззинга слишком медленно
function mkClear(w) {
  const towers = w._towers || [];
  const decor = w.colliders.filter((c) => !c.roof && c.t !== 'l');
  return (px, pz, top) => {
    for (let i = 0; i < towers.length; i++) if (Math.hypot(px - towers[i].x, pz - towers[i].z) < towers[i].r) return false;
    for (let i = 0; i < decor.length; i++) {
      const c = decor[i];
      if (c.top < top - 0.3 || c.top > top + 2.4) continue;
      if (c.t === 'c') { if (Math.hypot(px - c.x, pz - c.z) < c.r + 0.8) return false; }
      else if (px > c.minX - 0.8 && px < c.maxX + 0.8 && pz > c.minZ - 0.8 && pz < c.maxZ + 0.8) return false;
    }
    return true;
  };
}

function checksum(w) {
  let s = w.colliders.length * 1e6;
  for (const c of w.colliders) s += (c.top || 0) * 1.37 + (c.minX ?? c.x ?? 0) * 0.011 + (c.minZ ?? c.z ?? 0) * 0.007;
  for (const z of w.ziplines) s += z.len;
  return s.toFixed(3);
}

function checkSeed(seed) {
  setSeed(seed);
  const w = new World().build();
  const C = w.colliders;
  st.seeds++; st.colliders += C.length;
  const clear = mkClear(w);

  // I1 — числа
  let bad = 0;
  for (const c of C) {
    const ns = c.t === 'c' || c.t === 'l' ? [c.x, c.z, c.r, c.bottom, c.top] : [c.minX, c.maxX, c.minZ, c.maxZ, c.bottom, c.top];
    if (ns.some((v) => !Number.isFinite(v))) { bad++; continue; }
    if (c.t === 'b' && (c.maxX <= c.minX || c.maxZ <= c.minZ)) bad++;
    if ((c.t === 'c' || c.t === 'l') && c.r <= 0) bad++;
  }
  if (bad) add(seed, 'I1', `коллайдеров с NaN/вырожденных: ${bad}`);

  const roofs = C.filter((c) => c.t === 'b' && c.roof);
  st.roofs += roofs.length;

  // I2–I4 — водонапорные башни
  const tanks = C.filter((c) => c.t === 'c' && Math.abs(c.r - TANK_R) < 0.02 && c.bottom > 1);
  st.towers += tanks.length;
  for (const t of tanks) {
    const h = t.bottom - LEG_H; // расчётная высота кровли под баком
    const roof = roofs.find((r) => inRect(r, t.x, t.z) && Math.abs(r.top - h) < EPS);
    if (!roof) { add(seed, 'I2', `бак (${t.x.toFixed(1)},${t.z.toFixed(1)}) y=${t.bottom.toFixed(1)}: под опорами нет кровли на h=${h.toFixed(1)}`); continue; }
    const margin = Math.min(t.x - TANK_R - roof.minX, roof.maxX - t.x - TANK_R, t.z - TANK_R - roof.minZ, roof.maxZ - t.z - TANK_R);
    if (margin < 0.5) add(seed, 'I3', `бак (${t.x.toFixed(1)},${t.z.toFixed(1)}) выходит за кровлю: запас ${margin.toFixed(1)} м`);
    const lr = TANK_R * 0.58;
    let legs = 0;
    for (const [ox, oz] of [[-lr, -lr], [lr, -lr], [lr, lr], [-lr, lr]]) {
      const px = t.x + ox, pz = t.z + oz;
      if (C.some((c) => c.t === 'b' && Math.abs(c.maxX - c.minX - 0.2) < 0.03 && Math.abs(c.maxZ - c.minZ - 0.2) < 0.03
        && Math.abs((c.minX + c.maxX) / 2 - px) < 0.03 && Math.abs((c.minZ + c.maxZ) / 2 - pz) < 0.03
        && Math.abs(c.top - t.bottom) < EPS && Math.abs(c.bottom - roof.top) < EPS)) legs++;
    }
    if (legs !== 4) add(seed, 'I2', `башня (${t.x.toFixed(1)},${t.z.toFixed(1)}): опор, касающихся бака и кровли — ${legs}/4`);
    const lad = C.some((c) => c.t === 'l' && Math.abs(c.x - (t.x + TANK_R + 0.2)) < 0.03 && Math.abs(c.z - t.z) < 0.03
      && Math.abs(c.bottom - roof.top) < EPS && Math.abs(c.top - (t.top - 0.3)) < EPS && inRect(roof, c.x, c.z));
    if (!lad) add(seed, 'I4', `башня (${t.x.toFixed(1)},${t.z.toFixed(1)}): нет лестницы по баку (кровля → бак-0.3)`);
    const riser = C.some((c) => c.t === 'c' && Math.abs(c.r - 0.2) < 0.02 && Math.hypot(c.x - t.x, c.z - t.z) < 0.02
      && Math.abs(c.bottom - roof.top) < EPS && Math.abs(c.top - (roof.top + 1.4)) < EPS);
    if (!riser) add(seed, 'I4', `башня (${t.x.toFixed(1)},${t.z.toFixed(1)}): нет стояка (кровля → +1.4)`);
  }

  // I5–I8 — зиплайны
  st.zips += w.ziplines.length;
  for (let k = 0; k < w.ziplines.length; k++) {
    const z = w.ziplines[k], tag = `зип#${k}`;
    if (z.course) {
      // учебный зип курса: старт с земли либо с верху столба, к которому ведёт лестница,
      // иначе подсказка «E» на финише врёт
      const ladderToTop = C.some((c) => c.t === 'l' && c.bottom < 1 && c.top >= z.aIn.y - 0.6
        && Math.hypot(c.x - z.aIn.x, c.z - z.aIn.z) < 1.4);
      if (z.aIn.y > 0.2 && !ladderToTop) add(seed, 'I6', `${tag} (курс): старт зипа (${z.aIn.y.toFixed(2)} м) недостижим — нет лестницы`);
      if (Math.abs(z.bIn.y - 0.05) > 0.02) add(seed, 'I6', `${tag} (курс): приземление не на земле (y ${z.bIn.y.toFixed(2)})`);
      continue;
    }
    if (z.obby) {
      // обби-зип: якоря на плитах квартала, а не на кровлях города
      const onPlat = (px, pz, top) => C.some((c) => c.t === 'b' && px > c.minX - 0.01 && px < c.maxX + 0.01 &&
        pz > c.minZ - 0.01 && pz < c.maxZ + 0.01 && Math.abs(c.top - top) < 0.06);
      if (!onPlat(z.a.x, z.a.z, z.aTop) || !onPlat(z.b.x, z.b.z, z.bTop)) add(seed, 'I5', `${tag} (обби): якорь не над плитой`);
      if (Math.abs(z.a.y - (z.aTop + POLE)) > 0.03 || Math.abs(z.b.y - (z.bTop + POLE)) > 0.03) add(seed, 'I5', `${tag} (обби): якорь не на верху стойки (+${POLE})`);
      if (!(z.a.y > z.b.y + 0.5)) add(seed, 'I7', `${tag} (обби): не под гору (${z.a.y.toFixed(1)} → ${z.b.y.toFixed(1)})`);
      if (Math.abs(z.len - z.a.distanceTo(z.b)) > 0.05 || Math.abs(z.dir.length() - 1) > 0.01 || z.dir.y >= 0) add(seed, 'I7', `${tag} (обби): len/dir не согласованы`);
      if (Math.abs(z.aIn.y - (z.aTop + 0.05)) > 0.02 || Math.abs(z.bIn.y - (z.bTop + 0.05)) > 0.02) add(seed, 'I6', `${tag} (обби): точка входа не на плите`);
      continue;
    }
    const ra = roofs.find((r) => inRect(r, z.a.x, z.a.z) && Math.abs(r.top - z.aTop) < EPS);
    const rb = roofs.find((r) => inRect(r, z.b.x, z.b.z) && Math.abs(r.top - z.bTop) < EPS);
    if (!ra || !rb) { add(seed, 'I5', `${tag}: конец троса не над кровлей (a=${!!ra}, b=${!!rb})`); continue; }
    if (ra === rb) add(seed, 'I5', `${tag}: оба конца на одной кровле`);
    if (Math.abs(z.a.y - (z.aTop + POLE)) > 0.03 || Math.abs(z.b.y - (z.bTop + POLE)) > 0.03) add(seed, 'I5', `${tag}: якорь не на верху стойки (+${POLE})`);
    if (!(z.a.y > z.b.y + 0.5)) add(seed, 'I7', `${tag}: не под гору (${z.a.y.toFixed(1)} → ${z.b.y.toFixed(1)})`);
    if (Math.abs(z.len - z.a.distanceTo(z.b)) > 0.05 || Math.abs(z.dir.length() - 1) > 0.01 || z.dir.y >= 0) add(seed, 'I7', `${tag}: len/dir не согласованы (len ${z.len.toFixed(1)})`);
    if (!clear(z.a.x, z.a.z, z.aTop) || !clear(z.b.x, z.b.z, z.bTop)) add(seed, 'I6', `${tag}: стойка в декоре`);
    for (const [P, R, top, nm] of [[z.aIn, ra, z.aTop, 'aIn'], [z.bIn, rb, z.bTop, 'bIn']]) {
      if (Math.abs(P.y - (top + 0.05)) > 0.02) add(seed, 'I6', `${tag}: ${nm} не на уровне кровли (${P.y.toFixed(2)} вместо ${(top + 0.05).toFixed(2)})`);
      if (!inRect(R, P.x, P.z)) add(seed, 'I6', `${tag}: ${nm} вне кровли`);
      if (!clear(P.x, P.z, top)) add(seed, 'I6', `${tag}: ${nm} в декоре (венткоробка/башня/труба)`);
    }
    // grab в игре меряется от кисти (1.6 м над точкой приземления), меряем так же
    const toEnd = (P, E) => Math.hypot(P.x - E.x, P.y + 1.6 - E.y, P.z - E.z);
    const dA = toEnd(z.aIn, z.a), dB = toEnd(z.bIn, z.b);
    if (dA > 2.8 || dB > 2.8) add(seed, 'I6', `${tag}: до троса ${dA.toFixed(2)}/${dB.toFixed(2)} м > 2.8 — не достать`);
    // I8 — трос сквозь ЧУЖОЙ дом (предупреждение); уход под свою же кровлю у края считается отдельно (ownDip)
    for (let t = 0.08; t < 0.95; t += 0.05) {
      const px = z.a.x + (z.b.x - z.a.x) * t, py = z.a.y + (z.b.y - z.a.y) * t, pz = z.a.z + (z.b.z - z.a.z) * t;
      for (const c of w.query(px - 0.3, pz - 0.3, px + 0.3, pz + 0.3)) {
        if (c.t !== 'b' || !c.roof) continue;
        if (!(px > c.minX && px < c.maxX && pz > c.minZ && pz < c.maxZ && py < c.top - 0.3)) continue;
        if (c === ra || c === rb) { st.ownDip++; continue; }
        warnAdd(seed, 'I8', `${tag}: трос проходит сквозь дом ${c.top.toFixed(0)} м на t=${t.toFixed(2)}`);
        break;
      }
    }
  }

  // I12 — декор на кровлях стоит на кровле
  for (const c of C) {
    if (c.t === 'b' && !c.roof && !c.obby && c.esc === undefined && c.slide === undefined && c.bottom > 5 && c.maxX - c.minX <= 4 && c.maxZ - c.minZ <= 4) {
      const r = roofs.find((r) => c.minX >= r.minX - 0.01 && c.maxX <= r.maxX + 0.01 && c.minZ >= r.minZ - 0.01 && c.maxZ <= r.maxZ + 0.01 && Math.abs(r.top - c.bottom) < 0.05);
      if (r) st.props++; else add(seed, 'I12', `венткоробка (${c.minX.toFixed(1)},${c.minZ.toFixed(1)}) bottom=${c.bottom.toFixed(2)}: нет кровли под ней`);
    } else if (c.t === 'c' && c.r < 0.3 && c.bottom > 5) {
      const r = roofs.find((r) => inRect(r, c.x, c.z) && Math.abs(r.top - c.bottom) < 0.05);
      if (r) st.props++; else add(seed, 'I12', `труба/стояк (${c.x.toFixed(1)},${c.z.toFixed(1)}) bottom=${c.bottom.toFixed(2)}: нет кровли под ней`);
    }
  }

  // I9–I10 — маршрут по крышам
  w.setRoute('roofs');
  const rc = w.checkpoints;
  if (rc.length < 6 || rc.length > 10) add(seed, 'I9', `крыши: чекпоинтов ${rc.length}`);
  const nodes = honestReach(w);
  const offReach = w._roofReach();
  const seen = new Set();
  for (let i = 1; i < rc.length - 1; i++) {
    const cp = rc[i], key = `${cp.x.toFixed(1)},${cp.z.toFixed(1)}`;
    if (seen.has(key)) add(seed, 'I9', `крыши: дубль чекпоинта ${key}`);
    seen.add(key);
    st.routeRoofs++;
    const node = nodes.find((n) => cp.x >= n.x0 && cp.x <= n.x1 && cp.z >= n.z0 && cp.z <= n.z1 && Math.abs(n.top - cp.y) < 0.6);
    if (!node) { add(seed, 'I10', `крыши: чекпоинт ${key} не на кровле`); continue; }
    if (!node.ok) add(seed, 'I9', `крыши: ${cp.y.toFixed(0)} м (${key}) без пути наверх (${node.why || 'нет трубы/зипа/перехода'})`);
    if (!clear(cp.x, cp.z, cp.y)) add(seed, 'I10', `крыши: чекпоинт ${key} в декоре`);
    const off = offReach.find((q) => Math.abs(q.cx - cp.x) < 0.6 && Math.abs(q.cz - cp.z) < 0.6);
    if (off && off.ok && !node.ok) add(seed, 'I9', `крыши: _roofReach считает ${cp.y.toFixed(0)} м достижимой, а пути нет`);
  }

  // I11 — курс
  w.setRoute('course');
  const cc = w.checkpoints;
  if (cc.length !== 9) add(seed, 'I11', `курс: чекпоинтов ${cc.length}`);
  if (!cc[0] || !cc[0].start) add(seed, 'I11', 'курс: у первого чекпоинта нет пометки start');
  for (const cp of cc) if (!cp.hint) add(seed, 'I11', `курс: у чекпоинта ${cp.x},${cp.z} нет подсказки`);
  for (let i = 1; i < cc.length; i++) {
    const d = Math.hypot(cc[i].x - cc[i - 1].x, cc[i].z - cc[i - 1].z);
    if (d > 90) add(seed, 'I11', `курс: между CP${i} и CP${i + 1} ${d.toFixed(0)} м`);
  }
  const plaza = { x0: 133.5, x1: 241.5, z0: 133.5, z1: 241.5 };
  const intr = roofs.find((r) => r.minX < plaza.x1 && r.maxX > plaza.x0 && r.minZ < plaza.z1 && r.maxZ > plaza.z0);
  if (intr) add(seed, 'I11', `курс: здание ${intr.top.toFixed(0)} м залезает на площадь`);
  const sp = w.courseSpawn;
  const blocked = C.some((c) => (c.t === 'b' && sp.x > c.minX - 0.4 && sp.x < c.maxX + 0.4 && sp.z > c.minZ - 0.4 && sp.z < c.maxZ + 0.4 && c.top > 0.2 && c.bottom < 1.5)
    || (c.t === 'c' && c.bottom < 1 && Math.hypot(sp.x - c.x, sp.z - c.z) < c.r + 0.4));
  if (blocked) add(seed, 'I11', 'курс: точка старта занята коллайдером');
}

const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const seed = START + i;
  checkSeed(seed);
  // I13 — детерминизм (каждый 10-й сид собираем дважды)
  if (i % 10 === 0) {
    setSeed(seed); const a = checksum(new World().build());
    setSeed(seed); const b = checksum(new World().build());
    if (a !== b) add(seed, 'I13', `мир не детерминирован: ${a} != ${b}`);
  }
}
st.ms = Date.now() - t0;

const byCode = {};
for (const v of viol) (byCode[v.code] ||= []).push(v);
const warnBy = {};
for (const v of warn) (warnBy[v.code] ||= []).push(v);

console.log(`Сидов: ${st.seeds} (${START}..${START + N - 1}), ${(st.ms / 1000).toFixed(1)} с (${(st.ms / st.seeds).toFixed(0)} мс/город)`);
console.log(`Проверено: коллайдеров ${st.colliders} (~${Math.round(st.colliders / st.seeds)}/город), кровель ${st.roofs}, башен-баков ${st.towers}, тросов ${st.zips}, декора ${st.props}, крыш маршрута ${st.routeRoofs}`);
console.log(`Трос у своего края уходит под кровлю (визуально, не ошибка): ${st.ownDip} сэмплов`);
// SL1-3: горки-скаты (S3.2)
setSeed(12345);
const wf = new World().build();
for (let i = 0; i < wf.slides.length; i++) {
  const sl = wf.slides[i];
  const c = [...wf.colliders].find((q) => q.t === 'r' && q.slide === i);
  if (!c) { viol.push(`SL3: горка ${i}: нет рампы`); continue; }
  const len = Math.hypot(c.maxX - c.minX, c.maxZ - c.minZ);
  if (len < 59 || len > 91) viol.push(`SL1: горка ${i}: длина ${len.toFixed(1)} вне 60-90`);
  if (Math.abs(c.y1 - c.y0) / len > 0.6) viol.push(`SL2: горка ${i}: уклон ${(Math.abs(c.y1 - c.y0) / len).toFixed(2)} > 0.6`);
  const hiY = sl.s > 0 ? c.y0 : c.y1;
  const onRoof = Math.abs(hiY - sl.top) < 0.1 && wf._roofs.some((r) => Math.abs(r.top - sl.top) < 0.1 &&
    Math.abs(r.x - sl.x) < r.hw + 1 && Math.abs(r.z - sl.z) < r.hd + 1);
  if (!onRoof) viol.push(`SL3: горка ${i}: верх ${hiY.toFixed(2)} не на кровле (${sl.top})`);
  // трасса не должна резать чужие дома и декор
  for (let k = 0; k <= 8; k++) {
    const t = sl.lo + (sl.hi - sl.lo) * k / 8;
    const px = sl.ax === 'z' ? sl.x : t, pz = sl.ax === 'z' ? t : sl.z;
    for (const q of wf.query(px, pz, 3.4, 3.4)) {
      if (q.slide !== undefined || q.t === 'r') continue;
      if (q.roof || (q.t !== 'b' && q.top > 0.5)) viol.push(`SL1: горка ${i}: помеха ${q.t} top=${q.top.toFixed(1)} на t=${k}`);
    }
  }
}

console.log(`\nОшибок: ${viol.length}; предупреждений: ${warn.length}`);
const show = (list, head) => {
  if (!list.length) return;
  const seeds = new Set(list.map((x) => x.seed));
  console.log(`\n${head} — ${list.length} на ${seeds.size} сидах (${[...seeds].slice(0, 12).join(',')}${seeds.size > 12 ? ',…' : ''}):`);
  const n = Math.min(list.length, 5);
  for (let i = 0; i < n; i++) console.log(`  seed ${list[i].seed} [${list[i].code}] ${list[i].msg}`);
  if (list.length > n) console.log(`  … ещё ${list.length - n}`);
};
for (const code of Object.keys(byCode).sort()) show(byCode[code], `FAIL ${code}`);
for (const code of Object.keys(warnBy).sort()) show(warnBy[code], `WARN ${code}`);
console.log(viol.length === 0 ? '\nФАЗЗИНГ: НАРУШЕНИЙ НЕТ' : `\nФАЗЗИНГ: ${viol.length} НАРУШЕНИЙ`);
process.exit(viol.length === 0 ? 0 : 1);
