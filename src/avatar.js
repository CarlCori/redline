// Блочный аватар бегуна в духе Roblox: куб-голова с лицом, торс, две руки, две ноги.
// Ноги и руки качаются при беге, в воздухе руки летят вверх.
import * as THREE from 'three';

const SKIN = 0xf2c14e;                       // классический жёлтый Roblox
const SHIRTS = [0x2f6fdb, 0xd84f4f, 0x3aa76d, 0xe0a63c, 0x8a5fd0, 0x2fb3b3];
const PANTS = 0x2b3a55;

function faceTexture() {
  if (typeof document === 'undefined' || !document.createElement) return null;
  try {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#f2c14e'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#1d1d1d';
    g.beginPath(); g.ellipse(44, 52, 7, 10, 0, 0, Math.PI * 2); g.fill();   // глаза
    g.beginPath(); g.ellipse(84, 52, 7, 10, 0, 0, Math.PI * 2); g.fill();
    g.lineWidth = 6; g.strokeStyle = '#1d1d1d';
    g.beginPath(); g.arc(64, 66, 26, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke(); // улыбка
    return new THREE.CanvasTexture(c);
  } catch { return null; }
}

function nameTag(text) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  try {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    if (!g) return null;
    g.font = 'bold 34px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.75)';
    g.strokeText(text, 128, 32);
    g.fillStyle = '#fff';
    g.fillText(text, 128, 32);
    const tex = new THREE.CanvasTexture(c);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
    sp.scale.set(1.6, 0.4, 1);
    return sp;
  } catch { return null; }
}

export function shirtColor(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return SHIRTS[Math.abs(h) % SHIRTS.length];
}

// аватар ~1.7 м: голова 0.42, торс 0.72×0.62, руки и ноги 0.62
export function buildAvatar(id, name, withTag = true) {
  const group = new THREE.Group();
  const shirt = new THREE.MeshLambertMaterial({ color: shirtColor(id) });
  const skin = new THREE.MeshLambertMaterial({ color: SKIN });
  const pants = new THREE.MeshLambertMaterial({ color: PANTS });

  const legH = 0.62, torsoH = 0.62, headS = 0.42;
  const legY = legH / 2;
  const hipY = legH;
  const shoulderY = hipY + torsoH;

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.72, torsoH, 0.36), shirt);
  torso.position.y = hipY + torsoH / 2;
  group.add(torso);

  const headMat = faceTexture()
    ? new THREE.MeshLambertMaterial({ map: faceTexture() })
    : skin;
  const head = new THREE.Mesh(new THREE.BoxGeometry(headS, headS, headS), headMat);
  head.position.y = shoulderY + headS / 2 + 0.04;
  group.add(head);

  // руки крепятся к плечам, поэтому вертятся вокруг плеча, а не вокруг центра
  const arms = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Object3D();
    pivot.position.set(s * (0.72 / 2 + 0.13), shoulderY - 0.02, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.62, 0.24), skin);
    arm.position.y = -0.31;
    pivot.add(arm);
    group.add(pivot);
    arms.push(pivot);
  }
  const legs = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Object3D();
    pivot.position.set(s * 0.19, hipY, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.26, legH, 0.26), pants);
    leg.position.y = -legH / 2;
    pivot.add(leg);
    group.add(pivot);
    legs.push(pivot);
  }

  const tag = withTag ? nameTag(name || 'бегун') : null;
  if (tag) { tag.position.y = shoulderY + headS + 0.45; group.add(tag); }

  let phase = 0;
  return {
    group,
    height: shoulderY + headS + 0.04,
    // spd — скорость в м/с, air — в воздухе
    update(dt, spd, air) {
      phase += dt * (1.4 + Math.min(spd, 12) * 0.85);
      const amp = air ? 0.35 : Math.min(spd / 7, 1) * 0.7;
      const s = Math.sin(phase * 3.1);
      const c = Math.cos(phase * 3.1);
      arms[0].rotation.x = air ? -2.3 : s * amp;
      arms[1].rotation.x = air ? -2.3 : -s * amp;
      legs[0].rotation.x = air ? -0.5 : c * amp;
      legs[1].rotation.x = air ? 0.4 : -c * amp;
      torso.rotation.z = air ? 0 : Math.sin(phase * 6.2) * 0.03 * amp;
    },
  };
}
