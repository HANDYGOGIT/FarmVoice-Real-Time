// Simple Three.js audio-reactive visual for OpenAI Realtime demo
// Loads Three as an ES module from a CDN, exposes init on window.
import * as THREE from 'https://unpkg.com/three@0.176.0/build/three.module.js';

function createRenderer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);
  return renderer;
}

function createScene() {
  const scene = new THREE.Scene();
  const light = new THREE.DirectionalLight(0xffffff, 1.0);
  light.position.set(2, 3, 4);
  scene.add(light);
  scene.add(new THREE.AmbientLight(0x88aaff, 0.5));
  return scene;
}

function createCamera(container) {
  const camera = new THREE.PerspectiveCamera(
    60,
    container.clientWidth / container.clientHeight,
    0.1,
    100
  );
  camera.position.set(0, 0, 3.25);
  return camera;
}

function createMesh() {
  const geometry = new THREE.IcosahedronGeometry(1, 4);
  const material = new THREE.MeshStandardMaterial({
    color: 0x66ccff,
    roughness: 0.3,
    metalness: 0.2,
    emissive: 0x112244,
    emissiveIntensity: 0.25,
    wireframe: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.basePositions = geometry.attributes.position.array.slice();
  return mesh;
}

export function initVisual(analyser) {
  const container = document.getElementById('viz');
  if (!container) return;

  const scene = createScene();
  const camera = createCamera(container);
  const renderer = createRenderer(container);

  const mesh = createMesh();
  scene.add(mesh);

  const clock = new THREE.Clock();
  const timeData = new Uint8Array(analyser.frequencyBinCount);

  function onResize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', onResize);

  function animate() {
    requestAnimationFrame(animate);

    analyser.getByteTimeDomainData(timeData);
    let sum = 0;
    for (let i = 0; i < timeData.length; i++) {
      const v = (timeData[i] - 128) / 128; // -1..1
      sum += Math.abs(v);
    }
    const level = Math.min(1, (sum / timeData.length) * 2.5); // 0..~1

    // Subtle reactive deformation
    const pos = mesh.geometry.attributes.position;
    const base = mesh.userData.basePositions;
    for (let i = 0; i < pos.count; i++) {
      const ix = i * 3;
      const x = base[ix + 0];
      const y = base[ix + 1];
      const z = base[ix + 2];
      const len = Math.sqrt(x * x + y * y + z * z) || 1;
      const nrmx = x / len, nrmy = y / len, nrmz = z / len;
      const bulge = 1.0 + level * 0.35;
      pos.array[ix + 0] = nrmx * bulge;
      pos.array[ix + 1] = nrmy * bulge;
      pos.array[ix + 2] = nrmz * bulge;
    }
    pos.needsUpdate = true;

    // Idle rotation + slight wobble
    const t = clock.getElapsedTime();
    mesh.rotation.y = t * 0.3;
    mesh.rotation.x = Math.sin(t * 0.2) * 0.1;

    renderer.render(scene, camera);
  }

  onResize();
  animate();
}

// Expose to non-module script
window.__oaiInitVisual = initVisual;


