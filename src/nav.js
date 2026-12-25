import * as THREE from 'three';

// Навигация курса: кольца-чекпоинты, маяк, стрелка и подпись.
// Вынесено из main.js — здесь вся геометрия и вся арифметика углов.
export function createNav({ scene, world: worldIn, player, navEl, arrowEl, navText, cpHintEl }) {
  // world подменяется при переходе через портал — поэтому let, а не параметр
  let world = worldIn;
  const ringGeo = new THREE.TorusGeometry(1.5, 0.08, 8, 28);
  const beaconGeo = new THREE.CylinderGeometry(0.5, 0.5, 60, 10, 1, true);
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0x3ddc84, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false,
  });

  // маяк у следующего чекпоинта: видно издалека, на крышах без него ориентироваться мучительно
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.visible = false;
  scene.add(beacon);

  let rings = [];

  function buildRings() {
    for (const r of rings) scene.remove(r);
    rings = world.checkpoints.map((cp) => {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x3ddc84 }));
      m.position.set(cp.x, cp.y + 1.2, cp.z);
      scene.add(m);
      return m;
    });
  }

  // пройденный чекпоинт меняет цвет своего кольца
  function markPassed(index) {
    const r = rings[index];
    if (r) r.material.color.set(0x8affc1);
  }

  function updateNav() {
    const cpIndex = world.cpIndex;
    const cp = world.checkpoints[cpIndex];
    if (!cp) { navEl.classList.add('hidden'); beacon.visible = false; return; }
    navEl.classList.remove('hidden');

    const dx = cp.x - player.pos.x, dz = cp.z - player.pos.z;
    const dist = Math.hypot(dx, dz);
    const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const to = new THREE.Vector3(dx, 0, dz);
    const ang = Math.atan2(to.dot(right), to.dot(fwd));
    arrowEl.style.transform = `rotate(${ang}rad)`;

    navText.textContent = `Чекпоинт ${cpIndex + 1}/${world.checkpoints.length} · ${dist.toFixed(0)} м`;
    // если чекпоинт далеко, а рядом зиплайн — подсказываем его
    if (dist > 60) {
      const hand = player.pos.clone(); hand.y += 1.6;
      const zip = world.nearestZip(hand);
      if (zip && zip.dist < 30) navText.textContent += ` · зиплайн ${zip.dist.toFixed(0)} м (E)`;
    }

    beacon.position.set(cp.x, cp.y + 30, cp.z);
    beacon.visible = true;
    cpHintEl.textContent = cp.hint;
    cpHintEl.classList.remove('hidden');
  }

  // другой мир: кольца строятся заново по его чекпоинтам
  const setWorld = (w) => { world = w; buildRings(); };

  return { buildRings, markPassed, updateNav, setWorld };
}
