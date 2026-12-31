// S12: доворот камеры к следующему чекпоинту — чистая функция.
// aimAt(pos, target) -> { yaw, pitch }

export function aimAt(pos, target) {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const dy = target.y - pos.y;
  const yaw = Math.atan2(-dx, -dz); // камера: вперёд = (-sin, 0, -cos)
  const horiz = Math.hypot(dx, dz);
  const pitch = Math.atan2(dy, horiz); // clamped by caller
  return { yaw, pitch };
}

export function shortestDelta(a, b) {
  const d = b - a;
  return ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
}

export function lerpYaw(a, b, t) {
  return a + shortestDelta(a, b) * t;
}
