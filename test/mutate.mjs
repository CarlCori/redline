// Мутационное тестирование REDLINE: ломаем по одной механике в КОПИИ проекта и смотрим, ловит ли `node test/smoke.mjs`.
// Запуск: node test/mutate.mjs [--jobs=3] [--timeout=300] [--only=имя,имя] [--no-fail]
//  KILLED    — тесты упали (мутант пойман)
//  SURVIVED  — тесты прошли (дыра в покрытии)
//  TIMEOUT   — тесты не уложились в лимит (мутант ломает бесконечным циклом; считается пойманным, но это плохо)
//  SKIP      — фрагмент для замены не найден ровно один раз (мутант устарел)
// В репозиторий ничего не пишет (работает в os.tmpdir()). Код возврата 1, если есть SURVIVED (если не --no-fail).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => {
  const eq = process.argv.find((a) => a.startsWith('--' + name + '='));
  if (eq) return eq.slice(name.length + 3);
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const JOBS = Math.max(1, parseInt(arg('jobs', '3'), 10) || 3);
const TIMEOUT_S = parseInt(arg('timeout', '300'), 10) || 300;
const ONLY = arg('only', null);
const NO_FAIL = !!arg('no-fail', false);

// --- мутанты: один — одна сломанная механика ---
export const MUTANTS = [
  // --- физика и паркур ---
  { name: 'gravity', file: 'src/player.js', find: 'gravity: 22,', replace: 'gravity: 0,', note: 'нет гравитации' },
  { name: 'collide', file: 'src/player.js', find: 'this._resolveX(dx);', replace: ';', note: 'стены не толкают по X' },
  { name: 'coyote', file: 'src/player.js', find: 'this.coyote = 0.1;', replace: 'this.coyote = 0;', note: 'нет койот-тайма' },
  { name: 'jumpbuf', file: 'src/player.js', find: "if (input.consume('Space')) this.jumpBuf = 0.12;", replace: "if (input.consume('Space')) this.jumpBuf = 0;", note: 'нет буфера прыжка' },
  { name: 'slide', file: 'src/player.js', find: "if (input.consume('KeyC') && this.rollT <= 0 && this._horizLen() > 4.5) this._startSlide();", replace: "if (input.consume('KeyC') && this.rollT <= 0 && this._horizLen() > 4.5 && false) this._startSlide();", note: 'подкат не включается' },
  { name: 'vault', file: 'src/player.js', find: 'this._tryVault();', replace: ';', note: 'нет авто-веолта' },
  { name: 'wallrun', file: 'src/player.js', find: "this.state = 'wall';", replace: "this.state = 'air';", note: 'нет забега по стене' },
  { name: 'hang', file: 'src/player.js', find: 'if (this.vel.y < -0.5) this._tryLedgeGrab();', replace: 'if (false) this._tryLedgeGrab();', note: 'нет цепляния за уступ в полёте' },
  { name: 'climb', file: 'src/player.js', find: "if ((this.state === 'ground' || this.state === 'air') && wish.lengthSq() > 0) this._tryClimb(wish);", replace: 'if (false) this._tryClimb(wish);', note: 'трубы/лестницы не хватаются' },
  { name: 'zipgrab', file: 'src/player.js', find: 'if (best && best.dist < 2.8) {', replace: 'if (best && best.dist < 0.5) {', note: 'радиус захвата зипа 0.5 м' },
  { name: 'obby_city_floor', file: 'src/player.js', find: 'const inCity = !this.world.obbyWorld && ', replace: 'const inCity = ', note: 'мир-обби снова ловит невидимый пол города' },

  // --- логика забега ---
  { name: 'timer_wall', file: 'src/session.js', find: '      this.runT = (this.nowMs - this.runStart) / 1000;', replace: '      this.runT += dt;', note: 'таймер по стенным часам' },
  { name: 'timer_pause', file: 'src/session.js', find: 'if (paused) return;', replace: 'if (paused) { /* мутация: пауза не держит таймер */ }', note: 'таймер идёт на паузе' },
  { name: 'start_split', file: 'src/world.js', find: 'if (cp.start) return false;', replace: ';', note: 'старт засчитывается как сплит' },
  { name: 'chal_no_fail', file: 'src/challenges.js', find: '    if (now >= ch.t0 + ch.sec * 1000 + 500) this._fail(now)', replace: ';', note: 'таймер не проваливает вызов' },
  { name: 'chal_no_streak_reset', file: 'src/challenges.js', find: '    this.streak = 0', replace: ';', note: 'провал не сбрасывает стрик' },
  { name: 'chal_idle_obby', file: 'src/challenges.js', find: "    return r !== 'obby' && r !== 'obby2'", replace: "    return true;", note: 'вызов стартует в obby' },

  // --- мир ---
  { name: 'zip_landing', file: 'src/world.js', find: 'bIn, course: !!course,', replace: 'bIn: b, course: !!course,', note: 'приземление зипа = конец троса (в воздухе у края)' },
  { name: 'roofs_route', file: 'src/world.js', find: 'r.ok && this._clearLanding(r.cx, r.cz, r.c.top)', replace: 'this._clearLanding(r.cx, r.cz, r.c.top)',
    note: 'маршрут крыш берёт недостижимые крыши', expect: 'survive' }, // эквивалентный: кровель с трубой от земли ~350, фильтр никогда не срабатывает
  { name: 'merge_static', file: 'src/world.js', find: '    this._mergeStatic();', replace: '    /* мутация: статика не слита */;', note: 'статика не сливается в один объект' },

  // --- протокол и релей ---
  { name: 'sane_bounds', file: 'src/protocol.js', find: 'if (Math.abs(s.x) > 5000 || Math.abs(s.z) > 5000 || s.y < -5 || s.y > 400) return false;', replace: 'if (false) return false;', note: 'координаты не проверяются' },
  { name: 'zip_speed', file: 'src/protocol.js', find: 'export const MAX_ZIP_SPEED = 80;', replace: 'export const MAX_ZIP_SPEED = 16;', note: 'зип-скорость клампится к 16' },
  { name: 'net_start', file: 'src/net.js', find: "beginRun() { this.t0 = Date.now(); this.send({ t: 'start' }); }", replace: 'beginRun() { this.t0 = Date.now(); }', note: 'клиент не объявляет старт забега' },
  { name: 'relay_cps', file: 'server/relay.mjs', find: 'if (need && cps < need - 1) return;', replace: ';', note: 'финиш с недобором чекпоинтов засчитывается' },
  { name: 'relay_teleport', file: 'server/relay.mjs', find: 'if (!saneState(m)) return;', replace: 'if (!saneState(m)) return;\n        if (me.last && Math.hypot(m.x - me.last.x, m.z - me.last.z) > 4) return; // мутация: телепорт отбрасывается', note: 'телепорт снова отбрасывается (невидимость после R/зипа)' },

  // --- слепые зоны: main.js в Node не исполняется (ожидаемо SURVIVED) ---
  { name: 'main_keys', file: 'src/main.js', find: 'session.routeKeys((c) => input.consume(c));', replace: '/* мутация: клавиши 1/2 отключены */;', note: 'клавиши 1/2 в main.js (слепая зона тестов)', expect: 'survive' },
  { name: 'main_seed', file: 'src/main.js', find: 'seed: mapSeed(),', replace: 'seed: getSeed(),', note: 'комната по состоянию ГПСЧ вместо сида карты (слепая зона)', expect: 'survive' },
];

const COPY = ['src', 'test', 'server', 'package.json', 'index.html', 'records.html'];
function makeCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-mut-'));
  for (const f of COPY) {
    const src = path.join(ROOT, f);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(dir, f), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
function runNode(args, dir) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}
function runSmoke(dir) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['test/smoke.mjs'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const timer = setTimeout(() => { if (!done) { done = true; try { p.kill('SIGKILL'); } catch {} resolve({ code: -1, out, err, timedOut: true }); } }, TIMEOUT_S * 1000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ code, out, err, timedOut: false }); });
  });
}
const failsOf = (out) => (out.match(/^FAIL.*$/gm) || []).map((s) => s.replace(/\s+/g, ' ').slice(0, 90));

async function runMutant(m, idx, total) {
  const dir = makeCopy();
  try {
    const file = path.join(dir, m.file);
    let s = fs.readFileSync(file, 'utf8');
    const n = s.split(m.find).length - 1;
    if (n !== 1) return { ...m, status: 'SKIP', detail: `найдено ${n} вхождений`, fails: [] };
    fs.writeFileSync(file, s.replace(m.find, m.replace));
    const chk = await runNode(['--check', path.join(dir, m.file)], dir);
    if (chk.code !== 0) return { ...m, status: 'INVALID', detail: 'синтаксическая ошибка после мутации: ' + (chk.err || chk.out).split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 90), fails: [] };
    const t0 = Date.now();
    const r = await runSmoke(dir);
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    const fails = failsOf(r.out);
    let status;
    if (r.timedOut) status = 'TIMEOUT';
    else if (r.code !== 0) status = 'KILLED';
    else status = 'SURVIVED';
    return { ...m, status, detail: `${sec} с, FAIL: ${fails.length}`, fails };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (arg('dry', false)) {
  // только проверка применимости мутантов к текущему дереву (без запуска тестов)
  let bad = 0;
  for (const m of MUTANTS) {
    const n = fs.readFileSync(path.join(ROOT, m.file), 'utf8').split(m.find).length - 1;
    if (n !== 1) { bad++; console.log(`SKIP ${m.name.padEnd(15)} ${m.file}: вхождений ${n}`); }
  }
  console.log(`Мутантов: ${MUTANTS.length}, неприменимых: ${bad}`);
  process.exit(bad ? 1 : 0);
}

// --- базовая линия: без мутаций тесты обязаны быть зелёными ---
const baseDir = makeCopy();
const t0 = Date.now();
const base = await runSmoke(baseDir);
fs.rmSync(baseDir, { recursive: true, force: true });
const baseFails = failsOf(base.out);
console.log(`Базовая линия (без мутаций): ${base.code === 0 ? 'ЗЕЛЁНАЯ' : 'КРАСНАЯ'} (${((Date.now() - t0) / 1000).toFixed(0)} с)${baseFails.length ? ' — ' + baseFails.slice(0, 3).join(' | ') : ''}`);
if (base.code !== 0) console.log('  ⚠ База уже красная: вердикты KILLED недостоверны, сначала починить тесты/код.');

let list = MUTANTS;
if (ONLY && typeof ONLY === 'string') {
  const names = ONLY.split(',').map((s) => s.trim());
  list = MUTANTS.filter((m) => names.includes(m.name));
}
console.log(`Мутантов: ${list.length}, параллельно: ${JOBS}, таймаут: ${TIMEOUT_S} с (база ${((Date.now() - t0) / 1000).toFixed(0)} с)\n`);

const results = new Array(list.length);
let next = 0, done = 0;
async function worker() {
  while (true) {
    const i = next++;
    if (i >= list.length) return;
    const res = await runMutant(list[i], i, list.length);
    results[i] = res;
    done++;
    const mark = res.status === 'KILLED' ? '✓' : res.status === 'SURVIVED' ? '✗' : '·';
    console.log(`${mark} [${String(done).padStart(2)}/${list.length}] ${res.status.padEnd(8)} ${res.name.padEnd(15)} ${res.note}  (${res.detail})${res.fails.length ? '  ← ' + res.fails.slice(0, 2).join(' | ') : ''}`);
  }
}
await Promise.all(Array.from({ length: Math.min(JOBS, list.length) }, worker));

const cnt = results.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});
console.log('\n=== ИТОГ ===');
for (const r of results) {
  if (r.status !== 'SURVIVED') continue;
  console.log(`SURVIVED: ${r.name.padEnd(15)} ${r.note}${r.expect === 'survive' ? '  (ожидаемо)' : '  ⚠ ДЫРА В ТЕСТАХ'}`);
}
console.log(`KILLED ${cnt.KILLED || 0} · SURVIVED ${cnt.SURVIVED || 0} · TIMEOUT ${cnt.TIMEOUT || 0} · INVALID ${cnt.INVALID || 0} · SKIP ${cnt.SKIP || 0} из ${list.length}`);
const unexpected = results.filter((r) => r.status === 'SURVIVED' && r.expect !== 'survive').length;
if (unexpected) console.log(`\nНеожиданных выживших мутантов: ${unexpected}`);
process.exit(!NO_FAIL && unexpected > 0 ? 1 : 0);
