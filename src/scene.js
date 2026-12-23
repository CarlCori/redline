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

  scene.add(new THREE.HemisphereLight(0xbfd6ff, 0x5c5f52, 0.95));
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

  // солнце и зона теней следуют за игроком
  function followSun(pos) {
    sun.position.set(pos.x + 120, pos.y + 200, pos.z + 80);
    sun.target.position.set(pos.x, pos.y, pos.z);
    sun.target.updateMatrixWorld();
  }

  return { renderer, scene, camera, sun, resize, followSun };
}
