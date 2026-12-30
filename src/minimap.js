// Миникарта: «радар» с центром на игроке, север сверху.
// Фон — канвас города, нарисованный один раз; поверх — маркеры маршрута, зипы, игроки.
import { CITY_HALF, drawCityMap } from './mapdata.js';

export const MAP_RADIUS = 130; // радиус обзора в метрах

// проекция «мир → пиксели канваса»:+x вправо (восток), +z вниз (юг)
export function project(wx, wz, px, pz, size, radius = MAP_RADIUS) {
  const k = size / 2 / radius;
  return { mx: size / 2 + (wx - px) * k, my: size / 2 + (wz - pz) * k, k };
}

// фон города: канвас рисуется один раз той же функцией, что и текстура земли
function buildCityCanvas(size = 512, world) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  drawCityMap(c.getContext('2d'), size, world, { radar: true });
  return c;
}

export function createMinimap(world, canvas, opts = {}) {
  const radius = opts.radius || MAP_RADIUS;
  const g = canvas.getContext('2d');
  const city = buildCityCanvas(opts.citySize || 512, world);
  const ck = city.width / (CITY_HALF * 2);     // пикселей на метр в фоновом канвасе
  const W = () => canvas.width;
  const H = () => canvas.height;

  const draw = (player, session, net, routeLabel, duelPoint) => {
    const size = Math.min(W(), H());
    if (!size) return;
    const px = player.pos.x, pz = player.pos.z;
    const k = size / 2 / radius;

    // окно города вокруг игрока
    const sw = (radius * 2) * ck;
    const sx = (px + CITY_HALF) * ck - sw / 2;
    const sy = (pz + CITY_HALF) * ck - sw / 2;
    g.clearRect(0, 0, W(), H());
    g.drawImage(city, sx, sy, sw, sw, 0, 0, size, size);

    const at = (wx, wz) => project(wx, wz, px, pz, size, radius);
    const inside = (p, m = 8) => p.mx > m && p.mx < size - m && p.my > m && p.my < size - m;

    // зипы в радиусе
    g.strokeStyle = '#ffd27f';
    g.lineWidth = 1.5;
    for (const z of world.ziplines) {
      const a = at(z.a.x, z.a.z), b = at(z.b.x, z.b.z);
      if (!inside(a, 0) && !inside(b, 0)) continue;
      g.beginPath(); g.moveTo(a.mx, a.my); g.lineTo(b.mx, b.my); g.stroke();
    }

    // другие игроки
    if (net && net.others) {
      g.fillStyle = '#8affc1';
      for (const o of net.others.values()) {
        const p = at(o.cur.x, o.cur.z);
        if (!inside(p, 2)) continue;
        g.beginPath(); g.arc(p.mx, p.my, 3, 0, Math.PI * 2); g.fill();
      }
    }

    // текущая цель маршрута: ромб, а вне радиуса — стрелка на краю
    const cp = session && world.checkpoints[world.cpIndex];
    if (cp) {
      const p = at(cp.x, cp.z);
      g.fillStyle = '#ffc53d';
      if (inside(p, 6)) {
        g.beginPath();
        g.moveTo(p.mx, p.my - 5); g.lineTo(p.mx + 4, p.my); g.lineTo(p.mx, p.my + 5); g.lineTo(p.mx - 4, p.my);
        g.closePath(); g.fill();
      } else {
        const ang = Math.atan2(p.my - size / 2, p.mx - size / 2);
        const r = size / 2 - 8;
        const ex = size / 2 + Math.cos(ang) * r, ey = size / 2 + Math.sin(ang) * r;
        g.beginPath();
        g.moveTo(ex + Math.cos(ang) * 6, ey + Math.sin(ang) * 6);
        g.lineTo(ex + Math.cos(ang + 2.5) * 6, ey + Math.sin(ang + 2.5) * 6);
        g.lineTo(ex + Math.cos(ang - 2.5) * 6, ey + Math.sin(ang - 2.5) * 6);
        g.closePath(); g.fill();
      }
    }

    // активности: площадь курса и старта крыш, вход в обби
    const pin = (wx, wz, label, color) => {
      const p = at(wx, wz);
      if (!inside(p, 10)) return;
      g.fillStyle = color;
      g.beginPath(); g.arc(p.mx, p.my, 8, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#12161c';
      g.font = 'bold 11px sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(label, p.mx, p.my + 0.5);
    };
    pin(190, 200, '1·2', '#e8eef5');
    pin(262, 181, '3', '#a98bff');

    // дуэль: точка-цель (оранжевый круг)
    if (duelPoint) {
      const p = at(duelPoint.x, duelPoint.z);
      if (inside(p, 4)) {
        g.fillStyle = '#ff8a7a';
        g.beginPath(); g.arc(p.mx, p.my, 6, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#12161c';
        g.font = 'bold 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('Д', p.mx, p.my + 0.5);
      }
    }

    // игрок: треугольник по курсу
    const c = size / 2;
    g.save();
    g.translate(c, c);
    g.rotate(player.yaw);
    g.fillStyle = '#4fd2ff';
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5, 7); g.lineTo(0, 4); g.lineTo(-5, 7); g.closePath(); g.fill();
    g.restore();

    // север и подпись маршрута
    g.fillStyle = '#9fb0c2';
    g.font = 'bold 11px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'top';
    g.fillText('N', size / 2, 4);
    if (routeLabel) {
      g.textBaseline = 'bottom';
      g.fillText(routeLabel, size / 2, size - 4);
    }
  };

  return { draw, radius };
}
