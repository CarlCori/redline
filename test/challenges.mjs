// Смоук S4.2: шаблоны, старт по таймеру, idle-фильтры, стрик.
import { Challenges, CHALLENGES } from "../src/challenges.js";

let fails = 0;
function ok(name, cond) {
  if (cond) { console.log("ok: " + name) }
  else { fails += 1; console.log("FAIL: " + name) }
}

const mem = new Map();
const store = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, v) },
};
const world = { _tallBuildings: [{ top: 50 }], route: "city" };

ok("8 шаблонов с id/title/sec",
  CHALLENGES.length === 8 && CHALLENGES.every((d) => d.id && d.title && typeof d.sec === "number"));

const c = new Challenges(world, store);
const idle = { route: "city", runOn: false, finished: false };
c.tick(0, idle);
const first = c.tick(5000, idle);
ok("вызов стартовал по таймеру", first !== null && typeof first.id === "string");
ok("активный вызов один", c.active !== null);
ok("в забеге не стартовать", c.tick(c.nextAt, { route: "city", runOn: true }) === null);
ok("после финиша не стартовать", c.idle({ route: "city", finished: true }) === false);
ok("в обби не стартовать", c.idle({ route: "obby", runOn: false }) === false);
ok("в городе стартуем", c.idle(idle) === true);

// успех: height (y >= 40)
const c2 = new Challenges(world, store);
let wins = 0;
c2.onWin = () => { wins += 1 }
c2.tick(0, idle);
c2.active = { id: "height", title: "x", sec: 20, t0: 0 };
c2.update(100, { pos: { y: 41 }, grounded: false, _horizLen: () => 0 });
ok("height даёт успех", wins === 1 && c2.streak === 1);
ok("стрик сохранён", store.getItem("redline.streak") === "1");

// провал по таймеру
const c3 = new Challenges(world, null);
let fails2 = 0;
c3.onFail = () => { fails2 += 1 }
c3.active = { id: "air", title: "x", sec: 20, t0: 0 };
c3.update(19000, { pos: { y: 5 }, grounded: false, _horizLen: () => 5 });
c3._check(21000);
ok("таймер проваливает вызов", fails2 === 1 && c3.active === null);

// air: 20 секунд без земли
const c4 = new Challenges(world, null);
let w4 = 0;
c4.onWin = () => { w4 += 1 }
c4.active = { id: "air", title: "x", sec: 20, t0: 0 };
for (let i = 0; i < 1300; i += 1) c4.update(i, { pos: { y: 30 }, grounded: false, _horizLen: () => 9 });
ok("air считается по кадрам в воздухе", w4 === 1);
const c5 = new Challenges(world, null);
c5.active = { id: "air", title: "x", sec: 20, t0: 0 };
for (let k = 0; k < 60; k++) c5.update(k, { pos: { y: 30 }, grounded: true, _horizLen: () => 0 });
ok("земля сбрасывает счётчик air", c5.active !== null);

// провал сбрасывает стрик
const c6 = new Challenges(world, null);
c6.active = { id: 'air', title: 'x', sec: 20, t0: 0 };
c6.streak = 5;
let f6 = 0;
c6.onFail = () => { f6 += 1; };
c6._fail(25000);
ok("провал сбрасывает стрик", c6.streak === 0 && f6 === 1);

console.log("Ошибок нет", fails === 0);
