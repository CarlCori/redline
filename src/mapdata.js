// Геометрия города и рисовка «карты» — общие для текстуры земли и миникарты
export const CITY_HALF = 1000; // город 2×2 км: координаты от -1000 до 1000
export const CELL = 125;       // клетка квартала
export const CELLS = 16;       // клеток по каждой оси
export const PLAZA_CELL = [9, 9];    // площадь курса и старта крыш
export const OBBY_CELL = [10, 9];    // клетка обби, восточнее площади

// Рисуёт город в канвас size×size. radar=true — тёмная палитра для миникарты
// (без разметки дорог и крапин травы), иначе — палитра текстуры земли.
export function drawCityMap(g, size, world, opts = {}) {
  const radar = !!opts.radar;
  const rand = opts.rand || Math.random;
  const px = (v) => (v + CITY_HALF) / (CITY_HALF * 2) * size;
  const sc = size / (CITY_HALF * 2);

  g.fillStyle = radar ? '#2f3237' : '#3a3d42'; // асфальт
  g.fillRect(0, 0, size, size);

  for (let i = 0; i < CELLS; i++) {
    for (let j = 0; j < CELLS; j++) {
      const x0 = -CITY_HALF + i * CELL, z0 = -CITY_HALF + j * CELL;
      const isPark = world ? world.isPark(i, j) : false;
      const rx = px(x0 + 6.5), rz = px(z0 + 6.5);
      const rw = (CELL - 13) * sc;
      if (!radar) {
        g.fillStyle = '#8f9296'; // тротуар по периметру блока
        g.fillRect(px(x0 + 5), px(z0 + 5), (CELL - 10) * sc, (CELL - 10) * sc);
      }
      let inner = isPark ? '#4d7a43' : '#7d8085';
      if (radar) {
        inner = '#4a4e55'; // квартал
        if (i === PLAZA_CELL[0] && j === PLAZA_CELL[1]) inner = '#6b5b3a';
        if (i === OBBY_CELL[0] && j === OBBY_CELL[1]) inner = '#5a3aa8';
        if (isPark) inner = '#3d5a38';
      }
      g.fillStyle = inner;
      g.fillRect(rx, rz, rw, rw);
      if (isPark && !radar) {
        // травяная крапина, чтобы парк не был плоским пятном
        for (let k = 0; k < 900; k++) {
          g.fillStyle = rand() < 0.5 ? '#5b8c4c' : '#3f6636';
          g.fillRect(rx + rand() * rw, rz + rand() * rw, 3, 3);
        }
      }
    }
  }

  if (radar) return;
  // разметка по осевым линиям дорог
  g.strokeStyle = 'rgba(230,230,230,0.75)';
  g.lineWidth = 2;
  g.setLineDash([14, 18]);
  for (let k = 0; k <= CELLS; k++) {
    const L = px(-CITY_HALF + k * CELL);
    g.beginPath(); g.moveTo(L, 0); g.lineTo(L, size); g.stroke();
    g.beginPath(); g.moveTo(0, L); g.lineTo(size, L); g.stroke();
  }
}
