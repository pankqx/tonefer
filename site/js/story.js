// The 3D scroll story (colours: "Moss", a forest at night): a phone turns, pairs with a laptop, streams encrypted packets to it,
// then slides straight into its screen. Everything is driven by how far you've scrolled
// through <section class="story">, from p = 0 (top) to p = 1 (end).

import * as THREE from '../vendor/three.module.js';
import { LaptopScreen, PhoneScreen, ITEMS, keyboardCanvas, logoCanvas } from './screens.js';

const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Keyframes: [[p, value], ...] where value is a number or an array. Returns p => value.
function track(list) {
  return (p) => {
    if (p <= list[0][0]) return list[0][1];
    for (let i = 0; i < list.length - 1; i++) {
      const [p0, v0] = list[i];
      const [p1, v1] = list[i + 1];
      if (p <= p1) {
        const t = ease((p - p0) / (p1 - p0 || 1));
        return Array.isArray(v0) ? v0.map((a, j) => lerp(a, v1[j], t)) : lerp(v0, v1, t);
      }
    }
    return list[list.length - 1][1];
  };
}

// When each item is sent: [start, end] in p.
const SEND = ITEMS.map((_, i) => (i < 4 ? [0.43 + i * 0.042, 0.43 + i * 0.042 + 0.034] : [0.668, 0.752]));
const LID_TILT = -0.24;

function roundedShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function roundedPlane(w, h, r) {
  const g = new THREE.ShapeGeometry(roundedShape(w, h, r), 10);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + h / 2) / h);
  return g;
}

function radialTexture(inner = 'rgba(0,0,0,.85)') {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, inner); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function start({ canvas, stage, section, reduced = false, onReady = () => {} }) {
  await Promise.all(['400', '500', '600'].map((w) => document.fonts.load(`${w} 20px "Plex Mono"`))).catch(() => {});

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x0b1511, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x16291f, 9, 22);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);

  // ---------------------------------------------------------------- light
  scene.add(new THREE.HemisphereLight(0xbfe0c4, 0x0b1511, 0.38));
  const key = new THREE.DirectionalLight(0xe9f0e5, 1.0); key.position.set(2, 5, 4);       // moonlight
  const rimSage = new THREE.DirectionalLight(0x8fc79a, 2.8); rimSage.position.set(-5, 2.5, -4);
  const rimLantern = new THREE.DirectionalLight(0xf2bb68, 2.2); rimLantern.position.set(5, 1.5, -3);
  scene.add(key, rimSage, rimLantern);

  const metal = new THREE.MeshPhysicalMaterial({ color: 0x2a302c, metalness: 0.9, roughness: 0.34, clearcoat: 0.25, clearcoatRoughness: 0.4 });
  const phoneMetal = new THREE.MeshPhysicalMaterial({ color: 0x141b17, metalness: 0.6, roughness: 0.38, clearcoat: 0.35, clearcoatRoughness: 0.3 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x050607, metalness: 0, roughness: 0.06, clearcoat: 1 });
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x060a08, roughness: 0.5, metalness: 0 });
  // How much each surface reflects the studio around it.
  [[metal, 0.5], [phoneMetal, 0.12], [glass, 0.3]].forEach(([m, k]) => { m.envMap = env; m.envMapIntensity = k; });

  const laptopScreen = new LaptopScreen(THREE);
  const phoneScreen = new PhoneScreen(THREE);
  const logoTex = new THREE.CanvasTexture(logoCanvas('#a7cfa9'));
  logoTex.colorSpace = THREE.SRGBColorSpace;

  // ---------------------------------------------------------------- laptop
  const laptop = new THREE.Group();
  const base = new THREE.Mesh(new THREE.RoundedBoxGeometry(3.2, 0.11, 2.15, 4, 0.05), metal);
  const kbTex = new THREE.CanvasTexture(keyboardCanvas());
  kbTex.colorSpace = THREE.SRGBColorSpace;
  kbTex.anisotropy = 8;
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(3.02, 2.01), new THREE.MeshStandardMaterial({ map: kbTex, roughness: 0.72, metalness: 0.35 }));
  deck.rotation.x = -Math.PI / 2;
  deck.position.y = 0.0566;
  const hinge = new THREE.Group();
  hinge.position.set(0, 0.092, -1.04);
  const lid = new THREE.Mesh(new THREE.RoundedBoxGeometry(3.2, 2.1, 0.07, 4, 0.03), metal);
  lid.position.y = 1.05;
  const bezel = new THREE.Mesh(new THREE.PlaneGeometry(3.12, 2.02), bezelMat);
  bezel.position.set(0, 1.05, 0.0356);
  const screenMat = new THREE.MeshBasicMaterial({ map: laptopScreen.texture, toneMapped: false });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.96, 1.85), screenMat);
  screen.position.set(0, 1.08, 0.0372);
  const lidLogo = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.46), new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, toneMapped: false, depthWrite: false }));
  lidLogo.position.set(0, 1.05, -0.0362);
  lidLogo.rotation.y = Math.PI;
  const screenLight = new THREE.PointLight(0xbfe0c4, 0, 4.5, 2);
  screenLight.position.set(0, 1.0, 0.9);
  const ripple = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.9, 1.6, 0.95), transparent: true, opacity: 0, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  ripple.position.set(0, 1.08, 0.045);
  hinge.add(lid, bezel, screen, lidLogo, screenLight, ripple);
  laptop.add(base, deck, hinge);
  scene.add(laptop);

  // ---------------------------------------------------------------- phone
  const phone = new THREE.Group();
  const bodyW = 0.76, bodyH = 1.56, bev = 0.014;
  const bodyGeo = new THREE.ExtrudeGeometry(roundedShape(bodyW - bev * 2, bodyH - bev * 2, 0.1), { depth: 0.056, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 4, curveSegments: 14 });
  bodyGeo.translate(0, 0, -0.028);
  const body = new THREE.Mesh(bodyGeo, phoneMetal);
  const front = new THREE.Mesh(roundedPlane(0.735, 1.535, 0.1), bezelMat);
  front.position.z = 0.0425;
  const phoneScreenMat = new THREE.MeshBasicMaterial({ map: phoneScreen.texture, toneMapped: false });
  const pScreen = new THREE.Mesh(roundedPlane(0.7, 1.48, 0.08), phoneScreenMat);
  pScreen.position.z = 0.0432;
  const bump = new THREE.Mesh(new THREE.RoundedBoxGeometry(0.28, 0.32, 0.024, 3, 0.011), phoneMetal);
  bump.position.set(-0.19, 0.54, -0.052);
  const lensGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.022, 32);
  const lensMat = new THREE.MeshStandardMaterial({ color: 0x040405, roughness: 0.18, metalness: 0.2, envMap: env, envMapIntensity: 0.15 });
  [0.61, 0.47].forEach((y) => {
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(-0.19, y, -0.064);
    phone.add(lens);
  });
  const backLogo = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ map: logoTex, transparent: true, toneMapped: false, depthWrite: false }));
  backLogo.position.set(0, -0.08, -0.0425);
  backLogo.rotation.y = Math.PI;
  const btn = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.2, 0.03), phoneMetal);
  btn.position.set(0.385, 0.25, 0);
  phone.add(body, front, pScreen, bump, backLogo, btn);
  scene.add(phone);


  // ---------------------------------------------------------------- sky (a dome that always meets the floor at the horizon)
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vDir = w.xyz - cameraPosition; vec4 p = projectionMatrix * viewMatrix * w; gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 top = vec3(0.035, 0.07, 0.056);       // #091211
        vec3 high = vec3(0.055, 0.11, 0.086);      // #0e1c16
        vec3 mist = vec3(0.08, 0.16, 0.125);       // #142920
        vec3 ground = vec3(0.045, 0.085, 0.066);   // #0b1611
        vec3 c = mix(mist, high, smoothstep(0.0, 0.14, h));
        c = mix(c, top, smoothstep(0.14, 0.6, h));
        c = mix(c, ground, smoothstep(0.0, -0.1, h));
        c += vec3(0.95, 0.64, 0.32) * exp(-abs(h) * 42.0) * 0.2;   // a thin lantern glow along the horizon
        // the moon: a soft pale disc with a wide halo
        vec3 moon = normalize(vec3(0.07, 0.12, -0.99));
        float m = max(dot(d, moon), 0.0);
        c += vec3(0.6, 0.76, 0.62) * pow(m, 60.0) * 0.12;     // wide, soft moonlight
        c += vec3(0.8, 0.88, 0.78) * pow(m, 1400.0) * 0.35;   // the halo right around it
        c = mix(c, vec3(0.93, 0.96, 0.9), smoothstep(0.99966, 0.99976, m));
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(40, 32, 16), skyMat);
  sky.renderOrder = -1;
  scene.add(sky);

  // ---------------------------------------------------------------- floor, shadow, dust
  const floorY = -1.008;
  const gridMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false,
    uniforms: { uColor: { value: new THREE.Color('#a7cfa9') }, uOpacity: { value: 0.0 }, uTime: { value: 0 } },
    vertexShader: 'varying vec2 vXZ; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vXZ = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; uniform float uTime; varying vec2 vXZ;
      float grid(vec2 p, float s, float w){ vec2 q = p / s; vec2 g = abs(fract(q - 0.5) - 0.5) / (fwidth(q) * w); return 1.0 - min(min(g.x, g.y), 1.0); }
      void main(){
        float d = length(vXZ * vec2(1.0, 1.3));
        float fade = smoothstep(10.0, 1.2, d);
        float pulse = 0.5 + 0.5 * sin(d * 2.2 - uTime * 1.6);
        float g = grid(vXZ, 0.5, 1.0) * 0.45 + grid(vXZ, 2.5, 1.4) * 0.6;
        gl_FragColor = vec4(uColor * (0.75 + pulse * 0.25), g * fade * uOpacity);
      }`,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), gridMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = floorY;
  scene.add(floor);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 3.6), new THREE.MeshBasicMaterial({ map: radialTexture(), transparent: true, depthWrite: false, opacity: 0 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = floorY + 0.003;
  scene.add(shadow);

  const DUST = 900;
  const dustGeo = new THREE.BufferGeometry();
  const dp = new Float32Array(DUST * 3);
  const ds = new Float32Array(DUST);
  for (let i = 0; i < DUST; i++) {
    dp[i * 3] = (Math.random() - 0.5) * 22;
    dp[i * 3 + 1] = (Math.random() - 0.5) * 12;
    dp[i * 3 + 2] = -Math.random() * 14 + 3;
    ds[i] = Math.random();
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(ds, 1));
  const dustMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uSage: { value: new THREE.Color('#a7cfa9') }, uMoon: { value: new THREE.Color('#e9f0e5') }, uLantern: { value: new THREE.Color('#f2bb68') } },
    vertexShader: `attribute float aSeed; uniform float uTime; uniform float uPx; varying float vA; varying float vS;
      void main(){ vec3 p = position; float fly = step(0.9, aSeed);
        p.y = mod(p.y + uTime * (0.03 + aSeed * 0.06) + 6.0, 12.0) - 6.0;
        p.x += sin(uTime * (0.2 + fly * 0.5) + aSeed * 40.0) * (0.2 + fly * 0.35);
        p.z += cos(uTime * 0.3 * fly + aSeed * 20.0) * 0.3 * fly;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (1.0 + aSeed * 2.2 + fly * 3.0) * uPx * (7.0 / -mv.z); gl_Position = projectionMatrix * mv;
        float twinkle = 0.55 + 0.45 * sin(uTime * (1.5 + aSeed * 3.0) + aSeed * 60.0);
        vA = mix(0.14 + 0.42 * aSeed, 0.9 * twinkle, fly); vS = aSeed; }`,
    fragmentShader: `uniform vec3 uSage; uniform vec3 uMoon; uniform vec3 uLantern; varying float vA; varying float vS;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA;
        vec3 c = vS > 0.9 ? uLantern : mix(uSage, uMoon, step(0.7, vS)); gl_FragColor = vec4(c, a); }`,
  });
  scene.add(new THREE.Points(dustGeo, dustMat));

  // ---------------------------------------------------------------- packets (encrypted chunks in flight)
  const N = 84;
  const packets = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }), N);
  packets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  packets.frustumCulled = false;
  scene.add(packets);
  const seeds = Array.from({ length: N }, (_, i) => ({
    off: i / N + Math.random() * 0.03, lane: i % 3,
    j: new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 0.5),
    size: 0.03 + Math.random() * 0.035, spin: Math.random() * TAU, orbit: 0.62 + Math.random() * 0.4, tilt: (Math.random() - 0.5) * 1.2,
  }));
  const COL = {
    sage: new THREE.Color(0.85, 1.45, 0.88), blossom: new THREE.Color(1.75, 0.8, 0.58), lantern: new THREE.Color(2.0, 1.15, 0.32),
  };
  // the "link": a dotted beam between the two screens
  const LINK = 90;
  const linkGeo = new THREE.BufferGeometry();
  const lp = new Float32Array(LINK * 3);
  const lt = new Float32Array(LINK);
  for (let i = 0; i < LINK; i++) lt[i] = i / (LINK - 1);
  linkGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3));
  linkGeo.setAttribute('aT', new THREE.BufferAttribute(lt, 1));
  const linkMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uI: { value: 0 }, uDir: { value: 1 }, uColor: { value: new THREE.Color(0.7, 1.2, 0.72) }, uPx: { value: 1 } },
    vertexShader: 'attribute float aT; varying float vT; uniform float uPx; void main(){ vT = aT; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = 3.2 * uPx * (7.0 / -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: `uniform float uTime; uniform float uI; uniform float uDir; uniform vec3 uColor; varying float vT;
      void main(){ float d = length(gl_PointCoord - 0.5); float dash = smoothstep(0.55, 0.0, abs(fract(vT * 9.0 - uTime * 1.4 * uDir) - 0.5) * 2.0);
        float a = smoothstep(0.5, 0.1, d) * uI * (0.25 + dash) * sin(vT * 3.14159); gl_FragColor = vec4(uColor, a); }`,
  });
  const link = new THREE.Points(linkGeo, linkMat);
  link.frustumCulled = false;
  scene.add(link);
  // a soft glow around every packet (cheaper and steadier than a bloom pass)
  const haloGeo = new THREE.BufferGeometry();
  const hp = new Float32Array(N * 3), hc = new Float32Array(N * 3), hs = new Float32Array(N);
  haloGeo.setAttribute('position', new THREE.BufferAttribute(hp, 3));
  haloGeo.setAttribute('aColor', new THREE.BufferAttribute(hc, 3));
  haloGeo.setAttribute('aSize', new THREE.BufferAttribute(hs, 1));
  const haloMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 800 } },
    vertexShader: 'attribute vec3 aColor; attribute float aSize; uniform float uScale; varying vec3 vC; void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.4) * 0.6; gl_FragColor = vec4(vC, a); }',
  });
  const halos = new THREE.Points(haloGeo, haloMat);
  halos.frustumCulled = false;
  scene.add(halos);
  const GLOW = { sage: [0.62, 0.8, 0.63], blossom: [0.9, 0.62, 0.52], lantern: [0.95, 0.7, 0.36] };

  // ---------------------------------------------------------------- post
  // Quality steps down by itself on slow machines: 2 = sharp, 1 = fewer pixels, 0 = fewest pixels.
  let quality = 2;

  // ---------------------------------------------------------------- layout
  let W = 1, H = 1, narrow = false, camK = 1;
  let K = null;

  function buildKeys() {
    const xk = narrow ? 0.5 : 1;
    const P = (x, y, z) => [x * xk, y, z];
    return {
      phonePos: track([
        [0.0, narrow ? [0, 1.2, 6] : P(1.3, 0.02, 1.7)], [0.05, narrow ? [0, 1.2, 6] : P(1.22, 0.06, 1.7)],
        [0.22, P(0.92, -0.22, 1.35)], [0.36, P(0.92, -0.22, 1.35)],
        [0.43, P(2.15, 0.0, 0.85)], [0.6, P(2.15, 0.0, 0.85)],
        [0.665, [0, 0.12, 0.6]], [1.0, P(-0.45, -0.5, 1.45)],
      ]),
      phoneRot: track([
        [0.0, [0.06, -0.5, 0.05]], [0.07, [0.06, -0.5, 0.05]],
        [0.22, [0.0, 0.42 - TAU, 0.03]], [0.36, [0.0, 0.42 - TAU, 0.03]],
        [0.43, [0.04, -0.5 - TAU, 0.03]], [0.6, [0.04, -0.5 - TAU, 0.03]],
        [0.67, [LID_TILT, Math.PI - 2 * TAU, 0]], [0.765, [LID_TILT, Math.PI - 2 * TAU, 0]],
        [0.85, [0.04, 0.32 - 2 * TAU, -0.03]], [1.0, [0.04, 0.32 - 2 * TAU, -0.03]],
      ]),
      lapPos: track([
        [0.0, P(0.4, -4.2, -1.6)], [0.05, P(0.4, -4.2, -1.6)], [0.17, [0, -0.95, -0.2]], [0.38, [0, -0.95, -0.2]],
        [0.43, P(-0.15, -0.95, -0.7)], [0.6, P(-0.15, -0.95, -0.7)], [0.665, [0, -0.95, -0.2]], [0.84, [0, -0.95, -0.2]],
        [1.0, P(0.55, -0.95, -0.45)],
      ]),
      lapRot: track([
        [0.0, [0.5, 0.9]], [0.05, [0.5, 0.9]], [0.17, [0, 0]], [0.38, [0, 0]], [0.43, [0, 0.3]], [0.6, [0, 0.3]],
        [0.665, [0, 0]], [0.84, [0, 0]], [1.0, [0, -0.4]],
      ]),
      cam: track([
        [0.0, [0, 0.3, 6.4, 0, 0.0, 0]], [0.06, [0, 0.35, 6.6, 0, 0, 0]],
        [0.17, [0, 1.35, 7.6, 0, -0.4, -0.4]], [0.25, [0.0, 0.55, 6.4, -0.2, 0.05, -0.4]], [0.36, [0.0, 0.55, 6.4, -0.2, 0.05, -0.4]],
        [0.44, [0.9, 1.45, 7.7, 0.35, -0.1, -0.3]], [0.6, [1.5, 1.2, 7.4, 0.35, -0.1, -0.3]],
        [0.68, [0, 0.62, 5.9, -0.45, 0.12, -0.9]], [0.78, [0, 0.55, 5.6, -0.45, 0.12, -0.9]],
        [0.86, [2.0, 1.4, 7.3, 0.05, -0.15, -0.3]], [1.0, [2.5, 1.75, 7.2, 0.05, -0.2, -0.3]],
      ]),
    };
  }

  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    const aspect = W / H;
    narrow = aspect < 0.95;
    camK = narrow ? clamp(1.3 / aspect, 1, 2.5) : 1;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(quality === 2 ? Math.min(dpr, narrow ? 1.5 : 1.75) : quality === 1 ? Math.min(dpr, 1.25) : Math.min(dpr, 0.8));
    renderer.setSize(W, H, false);
    camera.aspect = aspect;
    camera.fov = narrow ? 40 : 34;
    if (narrow) camera.setViewOffset(W, H, 0, H * 0.17, W, H);
    else camera.setViewOffset(W, H, -W * 0.085, 0, W, H);
    camera.updateProjectionMatrix();
    scene.fog.near = 9 * camK; scene.fog.far = 22 * camK;
    const px = renderer.getPixelRatio();
    dustMat.uniforms.uPx.value = px;
    linkMat.uniforms.uPx.value = px;
    haloMat.uniforms.uScale.value = (H * px) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    K = buildKeys();
  }
  resize();
  let rw = W;
  let rh = H;
  window.addEventListener('resize', () => {
    // Mobile browsers resize the viewport while the URL bar slides; ignore small height changes.
    if (stage.clientWidth !== rw || Math.abs(stage.clientHeight - rh) > 140) { rw = stage.clientWidth; rh = stage.clientHeight; resize(); }
  });

  // ---------------------------------------------------------------- overlays (chapter text, rail, packet log)
  const overlays = [...stage.querySelectorAll('[data-range]')].map((el) => {
    const [a, b] = el.dataset.range.split(',').map(Number);
    return { el, a, b, o: -1 };
  });
  const railItems = [...stage.querySelectorAll('[data-chapter]')].map((el) => ({ el, at: el.dataset.chapter.split(',').map(Number) }));
  const rail = stage.querySelector('.rail');
  const log = stage.querySelector('.hud-log');
  const hudSpeed = stage.querySelector('.hud-speed');
  let logClock = 0;
  const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[(Math.random() * 16) | 0]).join('');

  function updateOverlays(p, dt, active, speed) {
    for (const ov of overlays) {
      const fin = smooth(ov.a, ov.a + 0.022, p);
      const fout = ov.b >= 1 ? 1 : 1 - smooth(ov.b - 0.022, ov.b, p);
      const o = Math.round(fin * fout * 100) / 100;
      if (o !== ov.o) {
        ov.o = o;
        ov.el.style.setProperty('--o', o);
        ov.el.classList.toggle('is-on', o > 0.5);
        ov.el.style.visibility = o <= 0 ? 'hidden' : 'visible';
      }
    }
    if (rail) rail.style.setProperty('--p', p.toFixed(4));
    railItems.forEach(({ el, at }) => el.classList.toggle('is-active', p >= at[0] && p < at[1]));
    if (log && active) {
      logClock += dt;
      if (logClock > 0.11) {
        logClock = 0;
        const it = ITEMS[active.i];
        const name = (it.name || 'note.txt').padEnd(15).slice(0, 15);
        const total = it.k === 'note' ? 1 : it.k === 'photo' ? 1 : it.ext === 'ZIP' ? 612 : 2;
        const chunk = Math.max(1, Math.ceil(active.pr * total));
        const li = document.createElement('li');
        li.innerHTML = `<b class="${active.dir}">${active.dir === 'up' ? '↑' : '↓'}</b> seal ${name} <i>${String(chunk).padStart(3, '0')}/${String(total).padStart(3, '0')}</i> ${hex(6)}…${hex(4)} <em>ok</em>`;
        log.prepend(li);
        while (log.children.length > 7) log.lastChild.remove();
      }
    }
    if (hudSpeed) hudSpeed.textContent = speed.toFixed(1);
  }

  // ---------------------------------------------------------------- input
  let mx = 0, my = 0, smx = 0, smy = 0;
  window.addEventListener('pointermove', (e) => { mx = (e.clientX / innerWidth) * 2 - 1; my = (e.clientY / innerHeight) * 2 - 1; }, { passive: true });

  const scrollP = () => {
    const r = section.getBoundingClientRect();
    return clamp(-r.top / Math.max(1, r.height - innerHeight));
  };

  // ---------------------------------------------------------------- frame
  const v = new THREE.Vector3();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3(), nrm = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e3 = new THREE.Euler(), sc = new THREE.Vector3();
  const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3();
  let p = scrollP();
  let time = 0;
  let last = performance.now();
  let speed = 0;
  let running = true;

  const bez = (a, c, b, t, out) => out.set(
    (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x,
    (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y,
    (1 - t) * (1 - t) * a.z + 2 * (1 - t) * t * c.z + t * t * b.z,
  );

  function itemsFor(view, pp) {
    const out = [];
    ITEMS.forEach((item, i) => {
      const [s, e] = SEND[i];
      const pr = clamp((pp - s) / (e - s));
      const sender = item.o === view;
      const isNote = item.k === 'note';
      if (sender) {
        if (pp > s) out.push({ item, t: clamp((pp - s) / 0.006), progress: isNote ? undefined : pr });
      } else if (pr >= 1) {
        out.push({ item, t: clamp((pp - e) / 0.01) });
      }
    });
    return out;
  }

  // Average frame time over ~45 smooth frames; if it's slow, step quality down once and measure again.
  let qSum = 0, qN = 0;
  function adapt(raw) {
    if (quality === 0 || raw > 0.25 || document.hidden) return; // ignore pauses and throttled tabs
    qSum += raw; qN++;
    if (qN < 45) return;
    const avg = qSum / qN;
    qSum = 0; qN = 0;
    if (avg > 0.034) { quality--; resize(); }
  }

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    const dt = Math.min(0.05, raw);
    last = now;
    adapt(raw);
    time += dt;
    const target = scrollP();
    p += (target - p) * (1 - Math.exp(-dt * 7));
    if (Math.abs(target - p) < 0.00005) p = target;

    smx += (mx - smx) * (1 - Math.exp(-dt * 3));
    smy += (my - smy) * (1 - Math.exp(-dt * 3));
    const idle = reduced ? 0 : 1 - smooth(0.015, 0.09, p);

    // laptop
    const lp = K.lapPos(p);
    const lr = K.lapRot(p);
    laptop.position.set(lp[0], lp[1], lp[2]);
    laptop.rotation.set(lr[0], lr[1], 0);
    const open = ease(smooth(0.165, 0.235, p));
    hinge.rotation.x = lerp(Math.PI / 2, LID_TILT, open);
    const power = smooth(0.205, 0.25, p);
    const rise = smooth(0.05, 0.17, p);
    lidLogo.material.opacity = 1 - open * 0.6;
    lidLogo.material.color.setScalar(1.2 + Math.sin(time * 2) * 0.25);

    // active transfer (for packets, speed and the log)
    let active = null;
    ITEMS.forEach((it, i) => {
      const [s, e] = SEND[i];
      if (p > s && p < e) active = { i, pr: (p - s) / (e - s), dir: it.o === 'phone' ? 'up' : 'down' };
    });
    const targetSpeed = active ? (ITEMS[active.i].ext === 'ZIP' ? 31 : 17) + Math.sin(time * 3.1) * 3 + Math.sin(time * 7.3) * 1.2 : 0;
    speed += (targetSpeed - speed) * (1 - Math.exp(-dt * 4));
    if (speed < 0.05) speed = 0;

    // screens
    const scanning = p > 0.235 && p < 0.31;
    const scanned = smooth(0.297, 0.315, p);
    const rip = clamp((p - 0.752) / 0.05);
    laptopScreen.draw({
      power, mode: p < 0.33 ? 'pair' : 'chat', scan: scanning ? (time * 0.55) % 1 : 0, scanned,
      items: itemsFor('laptop', p), speed, ripple: rip,
    });
    phoneScreen.draw({
      mode: p < 0.16 ? 'welcome' : p < 0.322 ? 'scan' : 'chat', scan: (time * 0.7) % 1, scanned,
      items: itemsFor('phone', p),
    });
    const flash = rip > 0 && rip < 1 ? Math.pow(1 - rip, 2) : 0;
    screenMat.color.setScalar(1 + flash * 0.9);
    screenLight.intensity = power * (1.4 + flash * 6);
    ripple.material.opacity = flash;
    ripple.scale.setScalar(0.05 + ease(rip) * 1.3);

    // where the laptop screen is in the world
    laptop.updateMatrixWorld(true);
    screen.getWorldPosition(B);
    nrm.set(0, 0, 1).applyQuaternion(screen.getWorldQuaternion(q));

    // phone
    const pp = K.phonePos(p);
    const pr = K.phoneRot(p);
    phone.position.set(pp[0], pp[1], pp[2]);
    phone.rotation.set(pr[0], pr[1], pr[2]);
    let pScale = 1;
    // slide into the screen (0.69 → 0.752), vanish, then come back out (0.765 → 0.85)
    const slideIn = ease(smooth(0.672, 0.752, p));
    const comeOut = ease(smooth(0.765, 0.85, p));
    if (p > 0.665 && p < 0.765) {
      const front = A.copy(B).addScaledVector(nrm, lerp(0.95, 0.03, slideIn));
      phone.position.lerp(front, smooth(0.665, 0.69, p));
      pScale = lerp(1, 0.32, slideIn) * (1 - smooth(0.738, 0.752, p));
    } else if (p >= 0.765 && p < 0.85) {
      A.copy(B).addScaledVector(nrm, 0.05);
      phone.position.lerpVectors(A, phone.position, comeOut);
      pScale = comeOut;
    } else if (p >= 0.752 && p < 0.765) {
      pScale = 0;
    }
    if (idle > 0) {
      phone.rotation.y += Math.sin(time * 0.6) * 0.22 * idle;
      phone.rotation.x += Math.sin(time * 0.43) * 0.05 * idle;
      phone.position.y += Math.sin(time * 0.9) * 0.06 * idle;
    }
    phone.scale.setScalar(Math.max(pScale, 0.0001));
    phone.visible = pScale > 0.001;
    backLogo.material.color.setScalar(1.3 + Math.sin(time * 2.4) * 0.3);

    // floor + shadow
    gridMat.uniforms.uOpacity.value = 0.09 + rise * 0.13; // a very faint grid
    gridMat.uniforms.uTime.value = time;
    shadow.position.x = laptop.position.x;
    shadow.position.z = laptop.position.z + 0.05;
    shadow.rotation.z = laptop.rotation.y;
    shadow.material.opacity = rise * 0.9;
    dustMat.uniforms.uTime.value = reduced ? 0 : time;

    // packets
    phone.updateMatrixWorld(true);
    pScreen.getWorldPosition(A);
    const dist = A.distanceTo(B);
    Cc.copy(A).add(B).multiplyScalar(0.5);
    Cc.y += 0.5 + dist * 0.22;
    Cc.z += 0.35;
    const keyI = smooth(0.262, 0.275, p) * (1 - smooth(0.305, 0.318, p));
    let upI = 0, downI = 0;
    if (active) {
      const k = smooth(0, 0.12, active.pr) * (1 - smooth(0.88, 1, active.pr));
      if (active.dir === 'up') upI = k; else downI = k;
    }
    const zipBoost = p > 0.66 && p < 0.76 ? 1.35 : 1;
    const flow = reduced ? 0.25 : 0.55;
    for (let i = 0; i < N; i++) {
      const s = seeds[i];
      let inten = 0;
      let col = COL.sage;
      let glow = GLOW.sage;
      let t;
      if (s.lane === 2) { // laptop → phone: the pairing key, or replies
        inten = Math.max(keyI, downI);
        col = keyI > downI ? COL.lantern : COL.blossom;
        glow = keyI > downI ? GLOW.lantern : GLOW.blossom;
        t = 1 - ((time * flow + s.off) % 1);
      } else {
        inten = upI;
        t = (time * flow * zipBoost + s.off) % 1;
      }
      let scale = 0;
      if (inten > 0.001) {
        bez(A, Cc, B, t, v);
        const bulge = Math.sin(t * Math.PI);
        v.addScaledVector(s.j, bulge);
        scale = s.size * inten * Math.pow(bulge, 0.35) * (p > 0.66 && p < 0.76 ? 0.8 : 1);
      }
      if (idle > 0.01 && scale === 0 && i % 2 === 0) { // halo of packets circling the phone in the hero
        const a = time * 0.35 * (s.lane === 1 ? -1 : 1) + s.off * TAU;
        v.set(Math.cos(a) * s.orbit, Math.sin(a * 2) * 0.12 + Math.sin(a) * s.tilt * 0.7, Math.sin(a) * s.orbit * 0.8).add(phone.position);
        scale = s.size * 0.75 * idle;
        col = s.lane === 0 ? COL.sage : s.lane === 1 ? COL.blossom : COL.lantern;
        glow = s.lane === 0 ? GLOW.sage : s.lane === 1 ? GLOW.blossom : GLOW.lantern;
      }
      e3.set(time * 1.3 + s.spin, time * 0.9 + s.spin, 0);
      q.setFromEuler(e3);
      sc.setScalar(scale);
      m4.compose(v, q, sc);
      packets.setMatrixAt(i, m4);
      packets.setColorAt(i, col);
      hp[i * 3] = v.x; hp[i * 3 + 1] = v.y; hp[i * 3 + 2] = v.z;
      hc[i * 3] = glow[0]; hc[i * 3 + 1] = glow[1]; hc[i * 3 + 2] = glow[2];
      hs[i] = scale * 7;
    }
    haloGeo.attributes.position.needsUpdate = true;
    haloGeo.attributes.aColor.needsUpdate = true;
    haloGeo.attributes.aSize.needsUpdate = true;
    packets.instanceMatrix.needsUpdate = true;
    if (packets.instanceColor) packets.instanceColor.needsUpdate = true;

    // link beam
    const linkI = Math.max(keyI, upI, downI) * 0.9;
    linkMat.uniforms.uI.value = linkI;
    linkMat.uniforms.uTime.value = time;
    linkMat.uniforms.uDir.value = upI >= downI && upI >= keyI ? 1 : -1;
    linkMat.uniforms.uColor.value.copy(keyI > 0.01 ? COL.lantern : downI > upI ? COL.blossom : COL.sage).multiplyScalar(0.7);
    if (linkI > 0.001) {
      for (let i = 0; i < LINK; i++) {
        bez(A, Cc, B, lt[i], v);
        lp[i * 3] = v.x; lp[i * 3 + 1] = v.y; lp[i * 3 + 2] = v.z;
      }
      linkGeo.attributes.position.needsUpdate = true;
    }

    // camera
    const c = K.cam(p);
    camTgt.set(c[3], c[4], c[5]);
    camPos.set(c[0], c[1], c[2]).sub(camTgt).multiplyScalar(camK).add(camTgt);
    if (!narrow && !reduced) { camPos.x += smx * 0.35; camPos.y -= smy * 0.18; }
    camera.position.copy(camPos);
    camera.lookAt(camTgt);
    sky.position.copy(camPos);

    renderer.render(scene, camera);
    updateOverlays(p, dt, active, speed);
  }

  // Only render while the story is on screen.
  const io = new IntersectionObserver(([entry]) => {
    const want = entry.isIntersecting;
    if (want && !running) { running = true; last = performance.now(); requestAnimationFrame(frame); }
    running = want;
  }, { rootMargin: '100px' });
  io.observe(section);

  requestAnimationFrame((t) => { last = t; frame(t); onReady(); });
  return { renderer };
}
