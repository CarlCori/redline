import * as THREE from 'three';

// Рендер-обвязка: WebGL-контекст, сцена, камера и свет. Вынесено из main.js.
export function createSceneRig(app, opts) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = opts.shadows !== false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fb4d9);
  scene.fog = new THREE.Fog(0x8fb4d9, 260, 1500);

  const camera = new THREE.PerspectiveCamera(opts.fov, window.innerWidth / window.innerHeight, 0.1, 2400);
  camera.rotation.order = 'YXZ';

  const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x5c5f52, 0.95);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2df, 1.15);
  sun.position.set(400, 700, 250);
  scene.add(sun);
  // тени в ограниченном радиусе вокруг игрока — дешёво и видно только рядом
  sun.castShadow = opts.shadows !== false;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 420;
  const SHADOW_R = 70; // радиус зоны теней, м
  sun.shadow.camera.left = -SHADOW_R;
  sun.shadow.camera.right = SHADOW_R;
  sun.shadow.camera.top = SHADOW_R;
  sun.shadow.camera.bottom = -SHADOW_R;
  sun.shadow.bias = -0.0008;
  scene.add(sun.target);

  function resize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }

  // звёзды: ~300 точек на сфере радиуса 900 м, видны только ночью
  const starCount = 300;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const b = Math.random() * Math.PI * 0.5;
    const r = 900;
    starPos[i * 3] = r * Math.cos(a) * Math.cos(b);
    starPos[i * 3 + 1] = r * Math.sin(b);
    starPos[i * 3 + 2] = r * Math.sin(a) * Math.cos(b);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, fog: false });
  const stars = new THREE.Points(starGeo, starMat);
  stars.visible = false;
  scene.add(stars);

  const sunOffset = [120, 200, 80];

  // солнце и зона теней следуют за игроком
  function followSun(pos) {
    sun.position.set(pos.x + sunOffset[0], pos.y + sunOffset[1], pos.z + sunOffset[2]);
    sun.target.position.set(pos.x, pos.y, pos.z);
    sun.target.updateMatrixWorld();
  }

  return { renderer, scene, camera, sun, hemi, stars, resize, followSun, sunOffset };
}

// палитра дня/ночи — единственный источник чисел, проверяется тестом
export function todPalette(mode) {
  if (mode === 'night') {
    return {
      bg: 0x0d1322, fog: 0x0d1322, fogNear: 160, fogFar: 1100,
      hemiSky: 0x243255, hemiGround: 0x0f1218, hemiIntensity: 0.35,
      sunColor: 0x9db8ff, sunIntensity: 0.45,
      sunOffset: [-250, 350, -180],
      emissive: 0x6a6a6a,
      starsVisible: true,
    };
  }
  return {
    bg: 0x8fb4d9, fog: 0x8fb4d9, fogNear: 260, fogFar: 1500,
    hemiSky: 0xbfd6ff, hemiGround: 0x5c5f52, hemiIntensity: 0.95,
    sunColor: 0xfff2df, sunIntensity: 1.15,
    sunOffset: [120, 200, 80],
    emissive: 0x000000,
    starsVisible: false,
  };
}

// применить палитру дня/ночи к ригу и миру (мир не трогаем)
export function applyTod(rig, world, mode) {
  const p = todPalette(mode);
  const scene = rig.scene;
  const sun = rig.sun;
  scene.background = new THREE.Color(p.bg);
  scene.fog.color.set(p.fog);
  scene.fog.near = p.fogNear;
  scene.fog.far = p.fogFar;
  if (rig.hemi) {
    rig.hemi.color.set(p.hemiSky);
    rig.hemi.groundColor.set(p.hemiGround);
    rig.hemi.intensity = p.hemiIntensity;
  }
  sun.color.set(p.sunColor);
  sun.intensity = p.sunIntensity;
  rig.sunOffset.length = 0;
  rig.sunOffset.push(p.sunOffset[0], p.sunOffset[1], p.sunOffset[2]);
  // фасадные материалы: emissiveMap = map, emissive не нулевое ночью
  const mats = world && world.facadeMats;
  if (Array.isArray(mats)) {
    for (const m of mats) {
      if (mode === 'night') {
        m.emissiveMap = m.map;
        m.emissive.setHex(p.emissive);
        m.needsUpdate = true;
      } else {
        m.emissiveMap = null;
        m.emissive.setHex(0x000000);
        m.needsUpdate = true;
      }
    }
  }
  // звёзды
  if (rig.stars) rig.stars.visible = p.starsVisible;
  return p;
}
