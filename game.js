/* =========================================================================
   ONE SHOT FADER ── 一発勝負PA
   Three.js (local vendor) + Web Audio API / no build step / no dependencies
   ========================================================================= */
import * as THREE from './vendor/three.module.min.js';

/* ------------------------------------------------------------------ utils */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));

const DB_LO = 68;
const DB_HI = 122;
const DB_SPAN = DB_HI - DB_LO;
const valueToDb = (v) => DB_LO + v * DB_SPAN;
const dbToValue = (db) => (db - DB_LO) / DB_SPAN;
const dbToPct = (db) => clamp((db - DB_LO) / DB_SPAN, 0, 1) * 100;

const BPM = 142;
const BAR_DUR = (60 / BPM) * 4;     // 1.69s
const LOCK_BAR = 4.5;               // ここまでに離さないと自動確定
const JUDGE_BAR = 8.5;              // 判定
const CROWD_COUNT = 186;

/* ---------------------------------------------------------------- track
   ライブ音源: Suno「ONE SHOT DROP」(pich4to)。
   offset は、曲のドロップ（27.5s）がゲーム内のサビ頭 bar 6（6×BAR_DUR≒10.14s）に
   重なるように選んだ再生開始位置。曲はループ再生する。
   読み込みに失敗したときだけ、従来のシンセ演奏にフォールバックする。 */
const TRACK = {
  url: './audio/one-shot-drop.mp3',
  title: 'ONE SHOT DROP',
  artist: 'pich4to',
  offset: 17.36,
  dropAt: 27.5,
  gain: 0.9,
};

/* ------------------------------------------------------------------ stages */
const STAGES = [
  {
    name: '新木場 WAREHOUSE',
    sub: 'CAP 800 / 天井 5m / 反射多め',
    min: 93, max: 108,
    spikes: [{ start: 6, end: 10, amount: 7 }],
    quirk: 'サビ頭で +7dB 跳ねる。天井が低く低音が返る。',
    hint: '+7dB を見越して、サビ前の音量を決めろ。',
  },
  {
    name: '渋谷 O-EAST',
    sub: 'CAP 1300 / フロア全面 / 中箱',
    min: 95, max: 110,
    spikes: [{ start: 6, end: 10, amount: 9 }],
    quirk: 'サビでベースが重なり +9dB。跳ね幅がデカい。',
    hint: '+9dB を引いた位置が正解。攻めるならギリギリ。',
  },
  {
    name: '下北沢 THREE',
    sub: 'CAP 250 / 小箱 / 天井低し',
    min: 88, max: 104,
    spikes: [{ start: 6, end: 10, amount: 5 }],
    quirk: '小箱なので +5dB しか跳ねない。そのぶん窓が狭い。',
    hint: '+5dB。窓は狭いが跳ね幅も小さい。',
  },
  {
    name: '幕張メッセ HALL',
    sub: 'CAP 6000 / 大箱 / 残響長し',
    min: 90, max: 106,
    spikes: [{ start: 6, end: 10, amount: 11 }],
    quirk: '広い会場は音が減衰。サビで +11dB 一気に来る。',
    hint: '+11dB。低く見積もると一気に耳破壊ライン。',
  },
  {
    name: '日本武道館',
    sub: 'CAP 10000 / 天上高し / 本番',
    min: 96, max: 108,
    spikes: [
      { start: 6, end: 10, amount: 12 },
      { start: 7.5, end: 10, amount: 3 },
    ],
    quirk: 'サビで +12dB、さらに半小節後に +3dB の追い打ち。',
    hint: '+12dB と +3dB。合計 +15dB が本当のピーク。',
  },
];

/* ------------------------------------------------------------------ state */
const G = {
  phase: 'title',         // title | armed | locked | result
  value: 0,
  locked: false,
  stage: STAGES[0],
  lastStage: -1,
  baseDb: DB_LO,
  boost: 0,
  peakDb: 0,
  songTime: 0,
  perf0: 0,
  judged: false,
  score: 0,
  best: 0,
  earsTotal: 0,
  paTitle: '見習い',
  chaos: 0,               // 0..1 破壊演出の強さ
  hype: 0,                // 0..1 盛り上がり
  bored: 0,
  rainbow: 0,
  shake: 0,
  dropFired: false,
};

/* ============================================================== RENDERER */
const canvas = document.getElementById('stage-canvas');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  });
} catch (err) {
  document.body.innerHTML =
    '<div style="color:#fff;font-family:monospace;padding:40px">WebGL を初期化できませんでした。<br>別のブラウザで開いてください。</div>';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.38;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x04030a);
scene.fog = new THREE.FogExp2(0x08060f, 0.0085);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(0, 7.2, 26.5);
camera.lookAt(0, 3.6, -6);

/* ------------------------------------------------------------------ lights */
scene.add(new THREE.AmbientLight(0x3a4a78, 1.35));
const hemi = new THREE.HemisphereLight(0x8fb2ff, 0x1a0e22, 0.9);
scene.add(hemi);

// 客席ブラインダー（観客を照らす）
const blinders = [];
for (const bx of [-7, 7]) {
  const b = new THREE.PointLight(0xffd2a8, 210, 50, 1.8);
  b.position.set(bx, 7, 8);
  scene.add(b);
  blinders.push(b);
}

const spotColors = [0xff2f8e, 0x34e5ff, 0xb6ff3c, 0xffb020];
const spots = [];
const beams = [];
const trussY = 12.2;

for (let i = 0; i < 4; i++) {
  const x = -10.5 + i * 7;
  const spot = new THREE.SpotLight(spotColors[i], 130, 70, 0.34, 0.55, 1.3);
  spot.position.set(x, trussY, -12.5);
  spot.target.position.set(x * 0.5, 1.2, -2);
  scene.add(spot);
  scene.add(spot.target);
  spots.push({ light: spot, baseX: x, color: new THREE.Color(spotColors[i]), phase: i * 1.7 });

  const beamMat = new THREE.MeshBasicMaterial({
    color: spotColors[i],
    transparent: true,
    opacity: 0.045,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(2.6, 15, 20, 1, true), beamMat);
  beam.position.set(x, trussY - 7.5, -12.5);
  scene.add(beam);
  beams.push({ mesh: beam, mat: beamMat, spot });
}

const stageWash1 = new THREE.PointLight(0x7a2bff, 60, 45, 1.6);
stageWash1.position.set(-8, 6, -16);
scene.add(stageWash1);
const stageWash2 = new THREE.PointLight(0xff2f8e, 55, 45, 1.6);
stageWash2.position.set(8, 6, -16);
scene.add(stageWash2);

/* ------------------------------------------------------------------- floor */
const floorMat = new THREE.MeshStandardMaterial({ color: 0x0a0b12, roughness: 0.38, metalness: 0.7 });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), floorMat);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const grid = new THREE.GridHelper(120, 60, 0x1d3557, 0x121c2e);
grid.position.y = 0.012;
grid.material.transparent = true;
grid.material.opacity = 0.5;
scene.add(grid);

/* ------------------------------------------------------------------- stage */
const stageGroup = new THREE.Group();
scene.add(stageGroup);

const stageMat = new THREE.MeshStandardMaterial({ color: 0x15161f, roughness: 0.72, metalness: 0.35 });
const deck = new THREE.Mesh(new THREE.BoxGeometry(30, 1.6, 12), stageMat);
deck.position.set(0, 0.8, -16);
stageGroup.add(deck);

const edgeGlow = new THREE.Mesh(
  new THREE.BoxGeometry(30, 0.13, 0.13),
  new THREE.MeshBasicMaterial({ color: 0x34e5ff, toneMapped: false })
);
edgeGlow.position.set(0, 1.62, -10.03);
stageGroup.add(edgeGlow);

// ステージ上のモニタースピーカー
for (const sx of [-6.5, 6.5]) {
  const mon = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.95, 1.1), new THREE.MeshStandardMaterial({ color: 0x111219, roughness: 0.85 }));
  mon.position.set(sx, 2.1, -11.6);
  mon.rotation.y = sx > 0 ? -0.5 : 0.5;
  stageGroup.add(mon);
}

// DJ ブース
const booth = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.1, 1.6), new THREE.MeshStandardMaterial({ color: 0x1b1c26, roughness: 0.6, metalness: 0.4 }));
booth.position.set(0, 2.15, -15.2);
stageGroup.add(booth);

/* -------------------------------------------------------------- LED WALL */
const ledCanvas = document.createElement('canvas');
ledCanvas.width = 1024;
ledCanvas.height = 512;
const ledCtx = ledCanvas.getContext('2d');
const ledTex = new THREE.CanvasTexture(ledCanvas);
ledTex.colorSpace = THREE.SRGBColorSpace;
ledTex.minFilter = THREE.LinearFilter;
const ledWall = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 13),
  new THREE.MeshBasicMaterial({ map: ledTex, toneMapped: false })
);
ledWall.position.set(0, 7.9, -22.1);
stageGroup.add(ledWall);

const ledSeed = Array.from({ length: 40 }, () => Math.random());
let ledAccum = 0;

function drawLed(time, level, mode, name) {
  const W = ledCanvas.width;
  const H = ledCanvas.height;
  ledCtx.fillStyle = '#05030b';
  ledCtx.fillRect(0, 0, W, H);

  // バー
  const bars = 40;
  const bw = W / bars;
  for (let i = 0; i < bars; i++) {
    const s = ledSeed[i];
    const h = (0.16 + 0.84 * Math.abs(Math.sin(i * 0.61 + time * (2.4 + s * 3) + s * 9))) * H * 0.6 * (0.4 + level * 0.85);
    const y = H - h;
    const g = ledCtx.createLinearGradient(0, H, 0, y);
    if (mode === 'chaos') {
      g.addColorStop(0, 'rgba(255,40,40,0.95)');
      g.addColorStop(1, 'rgba(255,200,60,0.9)');
    } else if (mode === 'hype') {
      g.addColorStop(0, `hsla(${(i * 9 + time * 90) % 360},100%,60%,0.95)`);
      g.addColorStop(1, `hsla(${(i * 9 + time * 90 + 60) % 360},100%,70%,0.9)`);
    } else {
      g.addColorStop(0, 'rgba(70,40,180,0.8)');
      g.addColorStop(1, 'rgba(52,229,255,0.85)');
    }
    ledCtx.fillStyle = g;
    ledCtx.fillRect(i * bw + 2, y, bw - 4, h);
  }

  // 会場名
  ledCtx.textAlign = 'center';
  ledCtx.textBaseline = 'middle';
  ledCtx.font = 'bold 62px ui-monospace, Menlo, monospace';
  ledCtx.fillStyle = mode === 'chaos' ? 'rgba(255,90,70,0.95)' : 'rgba(255,255,255,0.9)';
  ledCtx.shadowColor = mode === 'hype' ? 'rgba(182,255,60,0.9)' : 'rgba(52,229,255,0.9)';
  ledCtx.shadowBlur = 28;
  ledCtx.fillText(name, W / 2, H * 0.3);
  ledCtx.shadowBlur = 0;
  ledCtx.font = 'bold 22px ui-monospace, Menlo, monospace';
  ledCtx.fillStyle = 'rgba(180,200,255,0.55)';
  ledCtx.fillText('ONE SHOT FADER  ▸  LIVE', W / 2, H * 0.46);

  ledTex.needsUpdate = true;
}

/* ---------------------------------------------------------------- truss */
const metalMat = new THREE.MeshStandardMaterial({ color: 0x2a2d38, roughness: 0.45, metalness: 0.8 });
function makeTrussBar(len, rotZ, x, y, z) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, len, 10), metalMat);
  m.rotation.z = rotZ;
  m.position.set(x, y, z);
  return m;
}
stageGroup.add(makeTrussBar(34, Math.PI / 2, 0, trussY, -12.5));
stageGroup.add(makeTrussBar(34, Math.PI / 2, 0, trussY, -20));
stageGroup.add(makeTrussBar(34, Math.PI / 2, 0, trussY - 1.6, -16));
for (const tx of [-16.5, 16.5]) {
  for (const tz of [-12.5, -20]) {
    stageGroup.add(makeTrussBar(trussY, 0, tx, trussY / 2, tz));
  }
}
// 照明器具
for (let i = 0; i < 4; i++) {
  const fixture = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.7, 12), new THREE.MeshStandardMaterial({ color: 0x191b23, roughness: 0.5, metalness: 0.7 }));
  fixture.position.set(-10.5 + i * 7, trussY - 0.5, -12.5);
  stageGroup.add(fixture);
}

/* -------------------------------------------------------------- SPEAKERS */
const speakerCones = [];   // {mesh, baseZ, phase}
const speakerHorns = [];
const coneMaterial = new THREE.MeshStandardMaterial({
  color: 0x171820,
  roughness: 0.92,
  metalness: 0.08,
  emissive: new THREE.Color(0xff2200),
  emissiveIntensity: 0,
});
const cabMat = new THREE.MeshStandardMaterial({ color: 0x101118, roughness: 0.82, metalness: 0.18 });
const cabMat2 = new THREE.MeshStandardMaterial({ color: 0x181a24, roughness: 0.75, metalness: 0.22 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0x33363f, roughness: 0.45, metalness: 0.7 });

function cone(x, y, z, r, parent, phase) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 28), coneMaterial);
  m.position.set(x, y, z);
  parent.add(m);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 1.02, r * 0.09, 6, 24), rimMat);
  ring.position.copy(m.position);
  parent.add(ring);
  speakerCones.push({ mesh: m, baseZ: z, phase });
  return m;
}

function buildSpeakerStack(side) {
  const g = new THREE.Group();
  g.position.set(side * 11.2, 0, -8.0);
  g.rotation.y = -side * 0.14;

  // サブウーファー
  const sub = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.7, 2.6), cabMat);
  sub.position.y = 1.35;
  g.add(sub);
  cone(0, 1.35, 1.32, 1.02, g, 0);
  cone(0, 1.35, -1.32, 1.02, g, 0.4); // 背面も（見えないが密度）

  // ミッド
  const mid = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.1, 2.5), cabMat2);
  mid.position.y = 3.75;
  g.add(mid);
  cone(-1.0, 3.75, 1.27, 0.72, g, 0.8);
  cone(1.0, 3.75, 1.27, 0.72, g, 1.2);

  // トップ（ホーン）
  const top = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.7, 2.4), cabMat);
  top.position.y = 5.65;
  g.add(top);
  const horn = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.5, 16, 1, true), cabMat2);
  horn.rotation.x = -Math.PI / 2;
  horn.position.set(0, 5.75, 1.28);
  g.add(horn);
  speakerHorns.push(horn);

  // 赤いパイロットランプ
  const ledStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.09, 0.05),
    new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false })
  );
  ledStrip.position.set(0, 2.78, 1.34);
  g.add(ledStrip);

  scene.add(g);
  return g;
}
const stackL = buildSpeakerStack(-1);
const stackR = buildSpeakerStack(1);

// スピーカーの赤熱グロー（発光コーンで表現）

/* ------------------------------------------------------------ shockwaves */
const waves = [];
function spawnShockwave(x, y, z, color, scale = 12, dur = 1.2) {
  const geo = new THREE.RingGeometry(0.7, 0.95, 48);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  scene.add(m);
  waves.push({ mesh: m, mat, life: 0, dur, scale });
}
function updateWaves(dt) {
  for (let i = waves.length - 1; i >= 0; i--) {
    const w = waves[i];
    w.life += dt;
    const k = w.life / w.dur;
    if (k >= 1) {
      scene.remove(w.mesh);
      w.mesh.geometry.dispose();
      w.mat.dispose();
      waves.splice(i, 1);
      continue;
    }
    const s = 1 + k * w.scale;
    w.mesh.scale.set(s, s, s);
    w.mat.opacity = (1 - k) * 0.5;
  }
}

/* ---------------------------------------------------------------- CROWD */
const bodyGeo = new THREE.CapsuleGeometry(0.235, 0.62, 4, 8);
const headGeo = new THREE.SphereGeometry(0.2, 10, 8);
const handGeo = new THREE.SphereGeometry(0.085, 6, 6);
const stickGeo = new THREE.BoxGeometry(0.05, 0.62, 0.05);

const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.05 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0.0 });
const handMat = new THREE.MeshStandardMaterial({ color: 0xe8b48c, roughness: 0.95 });
const stickMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });

const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, CROWD_COUNT);
const heads = new THREE.InstancedMesh(headGeo, headMat, CROWD_COUNT);
const hands = new THREE.InstancedMesh(handGeo, handMat, CROWD_COUNT * 2);
const sticks = new THREE.InstancedMesh(stickGeo, stickMat, CROWD_COUNT);
[bodies, heads, hands, sticks].forEach((m) => {
  m.frustumCulled = false;
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(m);
});

const people = [];
const clothPalette = [0x1c2230, 0x23202c, 0x2a1f2e, 0x1a2630, 0x302626, 0x1d1d24, 0x2c2f3a, 0x181c26, 0x3a2b30, 0x202a24];
const skinPalette = [0xe8b48c, 0xd9a077, 0xc98a63, 0xf0c39c, 0xb87a56];
const stickPalette = [0x34e5ff, 0xff2f8e, 0xb6ff3c, 0xffb020, 0xa06bff, 0xffffff];

const cTmp = new THREE.Color();
(function buildCrowd() {
  let i = 0;
  const rows = 12;
  const perRow = Math.ceil(CROWD_COUNT / rows);
  for (let r = 0; r < rows && i < CROWD_COUNT; r++) {
    const z = -3.2 + r * 1.42;
    for (let k = 0; k < perRow && i < CROWD_COUNT; k++) {
      const spread = 9.4 + r * 0.22;
      const x = -spread + (k + 0.5) * ((spread * 2) / perRow) + rand(-0.22, 0.22);
      const p = {
        x,
        z: z + rand(-0.28, 0.28),
        s: rand(0.9, 1.08),
        phase: Math.random() * Math.PI * 2,
        speed: rand(2.4, 3.6),
        flying: false,
        vx: 0, vy: 0, vz: 0,
        rotX: 0, rotZ: 0, spinX: 0, spinZ: 0,
        py: 0,
        fallen: false,
        hidden: false,
        sit: 0,
        stickUp: 0,
        color: cTmp.clone(),
      };
      bodies.setColorAt(i, cTmp.setHex(clothPalette[randInt(0, clothPalette.length - 1)]));
      heads.setColorAt(i, cTmp.setHex(skinPalette[randInt(0, skinPalette.length - 1)]));
      sticks.setColorAt(i, cTmp.setHex(stickPalette[randInt(0, stickPalette.length - 1)]));
      people.push(p);
      i++;
    }
  }
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
  if (sticks.instanceColor) sticks.instanceColor.needsUpdate = true;
})();

const dummy = new THREE.Object3D();
const dummy2 = new THREE.Object3D();
const qTmp = new THREE.Quaternion();
const vTmp = new THREE.Vector3();

let crowdMode = 'idle'; // idle | groove | bored | hype | panic

function setCrowdMode(m) {
  if (crowdMode === m) return;
  crowdMode = m;
  if (m !== 'panic') {
    for (const p of people) {
      p.flying = false; p.fallen = false; p.hidden = false;
      p.px = p.x; p.py = 0; p.pz = p.z;
      p.rotX = 0; p.rotZ = 0; p.spinX = 0; p.spinZ = 0;
      p.vx = p.vy = p.vz = 0;
    }
  }
}

function blowCrowd(power) {
  for (const p of people) {
    // 一部は吹き飛ばさず、その場で耳を押さえる
    if (Math.random() < 0.3) continue;
    p.flying = true;
    const dir = Math.sign(p.x) || (Math.random() > 0.5 ? 1 : -1);
    const sx = dir * 11.2;
    const dx = p.x - sx;
    const dz = p.z + 8;
    const dist = Math.max(1.4, Math.hypot(dx * 0.5, dz));
    const force = power * rand(0.75, 1.25) / (dist * 0.55);
    p.vx = dx * force * 0.9 + rand(-2, 2);
    p.vz = Math.abs(dz) * force * 0.55 + rand(1, 4);
    p.vy = rand(7, 15) * (0.5 + power * 0.5);
    p.spinX = rand(-7, 7);
    p.spinZ = rand(-6, 6);
    p.px = p.x; p.pz = p.z; p.py = 0;
  }
}

function updateCrowd(dt, time, level) {
  const beatPhase = (time * (BPM / 60)) % 1;
  const beatKick = Math.pow(1 - beatPhase, 3);

  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    let px = p.x, py = 0, pz = p.z;
    let rx = 0, rz = 0;
    let sit = 0;
    let stick = 0;

    if (p.flying) {
      p.vy -= 26 * dt;
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.pz += p.vz * dt;
      p.rotX += p.spinX * dt;
      p.rotZ += p.spinZ * dt;
      if (p.py < -6) p.hidden = true;
      px = p.px; py = p.py; pz = p.pz; rx = p.rotX; rz = p.rotZ;
      stick = 0;
    } else if (crowdMode === 'panic') {
      // 耳を押さえてしゃがむ
      sit = 0.3;
      py = Math.sin(time * 22 + p.phase) * 0.015;
      rx = 0.16;
      stick = 0;
    } else if (crowdMode === 'bored') {
      sit = 0.36;
      py = 0;
      rx = 0.18 + Math.sin(time * 1.1 + p.phase) * 0.03;
      stick = 0;
    } else if (crowdMode === 'hype') {
      const jump = Math.max(0, Math.sin(time * 8.2 + p.phase * 1.6));
      py = jump * jump * 1.05;
      rx = -0.14 * jump;
      rz = Math.sin(time * 6 + p.phase) * 0.14;
      stick = 1;
    } else if (crowdMode === 'groove') {
      const amp = 0.05 + level * 0.14 + beatKick * 0.06;
      py = Math.sin(time * p.speed + p.phase) * amp;
      rz = Math.sin(time * p.speed * 0.5 + p.phase) * 0.07;
      rx = -Math.max(0, Math.sin(time * p.speed + p.phase)) * 0.05;
      stick = clamp(G.hype * 1.6 - 0.3, 0, 1);
    } else {
      py = Math.sin(time * 1.1 + p.phase) * 0.02;
      rz = Math.sin(time * 0.6 + p.phase) * 0.03;
    }

    if (p.hidden) py = -50;

    // 体
    dummy.position.set(px, py + 0.58 * p.s * (1 - sit * 0.45), pz);
    dummy.rotation.set(rx, Math.sin(p.phase) * 0.3, rz);
    dummy.scale.setScalar(p.s);
    dummy.updateMatrix();
    bodies.setMatrixAt(i, dummy.matrix);

    // 頭
    qTmp.setFromEuler(dummy.rotation);
    vTmp.set(0, 0.7 * p.s * (1 - sit * 0.45), 0).applyQuaternion(qTmp);
    dummy2.position.set(px + vTmp.x, py + 0.58 * p.s * (1 - sit * 0.45) + vTmp.y, pz + vTmp.z);
    dummy2.rotation.copy(dummy.rotation);
    dummy2.scale.setScalar(p.s);
    dummy2.updateMatrix();
    heads.setMatrixAt(i, dummy2.matrix);

    // 手（耳を押さえる / 上げる）
    for (let h = 0; h < 2; h++) {
      const sgn = h === 0 ? -1 : 1;
      let hx = 0, hy = 0, hz = 0, hs = 0.001;
      if (crowdMode === 'panic' && !p.flying) {
        hs = 1;
        hx = sgn * 0.21 * p.s;
        hy = 0.9 * p.s;
        hz = 0.05;
      } else if (crowdMode === 'hype' && !p.flying) {
        hs = 1;
        hx = sgn * 0.3 * p.s;
        hy = 0.15 * p.s - py * 0.1;
        hz = 0.1;
      }
      dummy2.position.set(px + hx, py + 1.27 * p.s * (1 - sit * 0.45) + hy, pz + hz);
      dummy2.rotation.set(0, 0, 0);
      dummy2.scale.setScalar(hs * p.s);
      dummy2.updateMatrix();
      hands.setMatrixAt(i * 2 + h, dummy2.matrix);
    }

    // ペンライト
    const stScale = p.flying || p.hidden ? 0.001 : stick * p.s;
    dummy2.position.set(px + Math.sin(time * 5 + p.phase) * 0.14, py + 1.5 * p.s + Math.sin(time * 6 + p.phase) * 0.1, pz);
    dummy2.rotation.set(0, 0, Math.sin(time * 4 + p.phase) * 0.4);
    dummy2.scale.setScalar(stScale);
    dummy2.updateMatrix();
    sticks.setMatrixAt(i, dummy2.matrix);
  }

  bodies.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  hands.instanceMatrix.needsUpdate = true;
  sticks.instanceMatrix.needsUpdate = true;
}

/* -------------------------------------------------------------- CONFETTI */
const CONF_N = 700;
const confGeo = new THREE.BufferGeometry();
const confPos = new Float32Array(CONF_N * 3);
const confVel = new Float32Array(CONF_N * 3);
const confCol = new Float32Array(CONF_N * 3);
for (let i = 0; i < CONF_N; i++) {
  confPos[i * 3] = rand(-14, 14);
  confPos[i * 3 + 1] = rand(12, 34);
  confPos[i * 3 + 2] = rand(-20, 8);
  confVel[i * 3] = rand(-1.5, 1.5);
  confVel[i * 3 + 1] = rand(-1, 1);
  confVel[i * 3 + 2] = rand(-1.5, 1.5);
  cTmp.setHSL(Math.random(), 0.9, 0.6);
  confCol[i * 3] = cTmp.r;
  confCol[i * 3 + 1] = cTmp.g;
  confCol[i * 3 + 2] = cTmp.b;
}
confGeo.setAttribute('position', new THREE.BufferAttribute(confPos, 3));
confGeo.setAttribute('color', new THREE.BufferAttribute(confCol, 3));
const confetti = new THREE.Points(
  confGeo,
  new THREE.PointsMaterial({ size: 0.22, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })
);
confetti.frustumCulled = false;
scene.add(confetti);
let confettiActive = 0;

function burstConfetti() {
  confettiActive = 6.0;
  for (let i = 0; i < CONF_N; i++) {
    confPos[i * 3] = rand(-15, 15);
    confPos[i * 3 + 1] = rand(12, 30);
    confPos[i * 3 + 2] = rand(-18, 10);
    confVel[i * 3 + 1] = rand(-2.5, 0.2);
  }
  confGeo.attributes.position.needsUpdate = true;
}
function updateConfetti(dt) {
  if (confettiActive <= 0) {
    confetti.material.opacity = Math.max(0, confetti.material.opacity - dt);
    return;
  }
  confettiActive -= dt;
  confetti.material.opacity = Math.min(1, confettiActive);
  for (let i = 0; i < CONF_N; i++) {
    confPos[i * 3] += (confVel[i * 3] + Math.sin(confPos[i * 3 + 1] * 0.4) * 0.6) * dt;
    confPos[i * 3 + 1] += confVel[i * 3 + 1] * dt - 1.2 * dt;
    confPos[i * 3 + 2] += confVel[i * 3 + 2] * dt;
    if (confPos[i * 3 + 1] < 0.1) {
      confPos[i * 3 + 1] = 0.1;
      confVel[i * 3 + 1] = 0;
    }
  }
  confGeo.attributes.position.needsUpdate = true;
}

/* ================================================================ AUDIO */
function makeCurve(amount) {
  const n = 2048;
  const curve = new Float32Array(n);
  const k = Math.max(0.001, amount * 12);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

function makeNoise(ctx, dur) {
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

const audio = {
  ready: false,
  ctx: null,
  t0: 0,
  step: 0,
  nextT: 0,
  stepDur: 60 / BPM / 4,
  stopped: false,
  started: false,
  boost: 0,
  driveAmt: -1,

  /* --- 実音源（Suno track） --- */
  trackBuf: null,
  trackReady: false,
  trackActive: false,
  trackSrc: null,
  trackLoading: null,

  async unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.ready = true;
      this.ensureTrack().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;
    // iPhone/Safari: ユーザージェスチャー直後に resume しておく
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch (e) { /* ignore */ }
    }

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.drive = ctx.createWaveShaper();
    this.drive.curve = makeCurve(1.2);
    this.drive.oversample = '4x';
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -12;
    this.comp.knee.value = 22;
    this.comp.ratio.value = 9;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.18;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.72;

    this.master.connect(this.drive);
    this.drive.connect(this.comp);
    this.comp.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    this.drums = ctx.createGain();
    this.drums.gain.value = 0;
    this.drums.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = 0;
    this.music.connect(this.master);
    // 実音源は専用バス → ローパス → マスター（フェーダーで音量・歪み・フィルターが動く）
    this.trackFilter = ctx.createBiquadFilter();
    this.trackFilter.type = 'lowpass';
    this.trackFilter.frequency.value = 1200;
    this.trackFilter.Q.value = 0.6;
    this.trackBus = ctx.createGain();
    this.trackBus.gain.value = TRACK.gain;
    this.trackFilter.connect(this.trackBus);
    this.trackBus.connect(this.master);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.85;
    this.sfx.connect(this.master);

    // 軽いリバーブ（コンボリューションの代わりにディレイで空間感）
    this.delay = ctx.createDelay(0.5);
    this.delay.delayTime.value = 0.23;
    this.delayGain = ctx.createGain();
    this.delayGain.gain.value = 0.16;
    this.delay.connect(this.delayGain);
    this.delayGain.connect(this.master);
    this.delayGain.connect(this.delay);

    this.noiseBuf = makeNoise(ctx, 2.5);
    this.data = new Uint8Array(this.analyser.frequencyBinCount);

    if (ctx.state === 'suspended') await ctx.resume();
    this.ready = true;
    try {
      await this.ensureTrack(6000);
    } catch (err) {
      // 音源が無くてもシンセで遊べる
    }
  },

  /* MP3 を取得してデコード。失敗してもゲームは続行（シンセにフォールバック）。 */
  ensureTrack(timeoutMs = 6000) {
    if (this.trackReady) return Promise.resolve(true);
    if (this.trackLoading) return this.trackLoading;
    this.trackLoading = (async () => {
      const bytes = await Promise.race([
        fetch(TRACK.url, { cache: 'force-cache' }).then((r) => {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.arrayBuffer();
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('track load timeout')), timeoutMs)),
      ]);
      const buf = await new Promise((res, rej) => {
        const p = this.ctx.decodeAudioData(bytes, res, rej);
        if (p && p.then) p.then(res, rej);
      });
      if (!buf || !buf.duration) throw new Error('empty track buffer');
      this.trackBuf = buf;
      this.trackReady = true;
      return true;
    })();
    this.trackLoading
      .then(() => onTrackState(true))
      .catch((err) => {
        console.warn('Suno track load failed → synth fallback:', err);
        this.trackLoading = null;
        onTrackState(false);
      });
    return this.trackLoading;
  },

  startSong() {
    this.stopped = false;
    this.started = false;
    this.t0 = this.ctx.currentTime + 0.15;
    this.step = 0;
    this.nextT = this.t0;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    this.setLevel(0, 0.02);

    // 実音源。用意できていればこちらを鳴らし、シンセは止める。
    this.stopTrack();
    if (this.trackReady && this.trackBuf && this.trackFilter) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.trackBuf;
      src.loop = true;
      src.loopStart = 0;
      src.loopEnd = this.trackBuf.duration;
      src.connect(this.trackFilter);
      try {
        src.start(this.t0, TRACK.offset % this.trackBuf.duration);
        this.trackSrc = src;
        this.trackActive = true;
      } catch (err) {
        console.warn('track start failed → synth fallback:', err);
        this.trackActive = false;
      }
    }
    this.started = true;
    onTrackState(this.trackActive ? 'playing' : 'synth');
  },

  stopTrack() {
    const src = this.trackSrc;
    this.trackSrc = null;
    this.trackActive = false;
    if (src) {
      try { src.stop(); } catch (e) { /* already stopped */ }
      try { src.disconnect(); } catch (e) { /* ignore */ }
    }
  },

  songTime() {
    if (!this.ready) return 0;
    return Math.max(0, this.ctx.currentTime - this.t0);
  },

  setLevel(v, tc = 0.04) {
    if (!this.ready) return;
    const g = 0.012 + Math.pow(v, 1.45) * 0.62;
    const boostMul = 1 + this.boost / 38;
    this.master.gain.setTargetAtTime(Math.min(0.95, g * boostMul), this.ctx.currentTime, tc);
    // フェーダーを上げるほどフィルターが開き、歪みも深くなる
    if (this.trackFilter) {
      const cut = 700 + Math.pow(clamp(v, 0, 1), 0.75) * 18000;
      this.trackFilter.frequency.setTargetAtTime(cut, this.ctx.currentTime, 0.05);
    }
    this.setDrive(clamp(v + this.boost / 60, 0, 1.3));
  },

  setDrive(level) {
    if (!this.drive) return;
    const amount = 0.03 + Math.pow(clamp(level, 0, 1.3), 2.2) * 0.7;
    if (Math.abs(amount - this.driveAmt) < 0.015) return;
    this.driveAmt = amount;
    this.drive.curve = makeCurve(amount);
  },

  setBoost(b) { this.boost = b; },

  tick() {
    if (!this.ready || this.stopped) return;
    if (this.trackActive) return;    // 実音源が鳴っている間はシンセを走らせない
    const ctx = this.ctx;
    if (ctx.state !== 'running') return;
    let guard = 0;
    while (this.nextT < ctx.currentTime + 0.25 && guard++ < 64) {
      this.playStep(this.step, this.nextT);
      this.nextT += this.stepDur;
      this.step++;
    }
  },

  level() {
    if (!this.ready) return 0.35;
    this.analyser.getByteTimeDomainData(this.data);
    let sum = 0;
    for (let i = 0; i < this.data.length; i += 4) {
      const v = (this.data[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / (this.data.length / 4));
    return clamp(rms * 3.2, 0, 1.4);
  },

  noise(t, dur, gainVal, type, f0, f1, bus) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    f.Q.value = type === 'bandpass' ? 1.2 : 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(bus);
    src.start(t);
    src.stop(t + dur + 0.05);
  },

  kick(t, power = 1) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.95 * power, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
    o.connect(g);
    g.connect(this.drums);
    o.start(t);
    o.stop(t + 0.4);
    this.noise(t, 0.05, 0.16 * power, 'highpass', 1200, null, this.drums);
  },

  snare(t, power = 1) {
    this.noise(t, 0.19, 0.42 * power, 'bandpass', 1900, 900, this.drums);
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22 * power, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    o.connect(g);
    g.connect(this.drums);
    o.start(t);
    o.stop(t + 0.16);
  },

  hat(t, power = 1, open = false) {
    this.noise(t, open ? 0.16 : 0.045, 0.15 * power, 'highpass', 7800, null, this.drums);
  },

  bass(t, freq, dur, power = 1) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq / 2;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(320, t);
    f.frequency.exponentialRampToValueAtTime(760, t + 0.08);
    f.frequency.exponentialRampToValueAtTime(240, t + dur);
    f.Q.value = 6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.34 * power, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0012, t + dur);
    o.connect(f);
    o2.connect(f);
    f.connect(g);
    g.connect(this.music);
    o.start(t); o2.start(t);
    o.stop(t + dur + 0.02); o2.stop(t + dur + 0.02);
  },

  pad(t, freqs, dur, power = 1) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1500;
    f.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.075 * power, t + 0.35);
    g.gain.linearRampToValueAtTime(0.055 * power, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    f.connect(g);
    g.connect(this.music);
    g.connect(this.delay);
    for (const fr of freqs) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = fr;
        o.detune.value = det;
        o.connect(f);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  },

  pluck(t, freq, dur, power = 1) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3200, t);
    f.frequency.exponentialRampToValueAtTime(900, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.085 * power, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    o.connect(f);
    f.connect(g);
    g.connect(this.music);
    g.connect(this.delay);
    o.start(t);
    o.stop(t + dur + 0.03);
  },

  sectionGains(bar) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    let d = 0, m = 0.3;
    if (bar >= 4) { d = 0.5; m = 0.45; }
    if (bar >= 5) { d = 0.72; m = 0.55; }
    if (bar >= 6) { d = 1.0; m = 0.95; }
    if (bar >= 10) { d = 0.0; m = 0.25; }
    this.drums.gain.setTargetAtTime(d, t, 0.08);
    this.music.gain.setTargetAtTime(m, t, 0.08);
  },

  playStep(step, t) {
    const bar = Math.floor(step / 16);
    if (bar > 11) { this.stopped = true; return; }
    const s = step % 16;
    if (s === 0) this.sectionGains(bar);

    const chordIdx = bar % 4;
    const roots = [55.0, 43.65, 65.41, 49.0];
    const root = roots[chordIdx];
    const minor = chordIdx === 0;
    const chord = minor ? [0, 3, 7] : [0, 4, 7];

    const isIntro = bar < 4;
    const isBuild = bar >= 4 && bar < 6;
    const isDrop = bar >= 6 && bar < 10;
    const isOutro = bar >= 10;

    // パッド（1小節ごと）
    if (s === 0 && !isOutro) {
      const freqs = chord.map((n) => root * Math.pow(2, (n + 12) / 12));
      this.pad(t, freqs, BAR_DUR * 0.98, isDrop ? 1.1 : 0.85);
    }

    // キック
    if (isBuild && s % 4 === 0) this.kick(t, 0.75);
    if (isDrop && (s % 4 === 0 || (s === 14 && bar % 2 === 1))) this.kick(t, 1.0);
    if (isOutro && s % 8 === 0) this.kick(t, 0.6);

    // スネア
    if (!isIntro && !isOutro && (s === 4 || s === 12)) this.snare(t, isDrop ? 1 : 0.7);
    if (bar === 5 && s >= 8 && s % 2 === 0) this.snare(t, 0.35 + (s - 8) * 0.05); // ロール

    // ハット
    if (isDrop) this.hat(t, s % 2 === 0 ? 0.9 : 0.5, s === 14);
    else if (isBuild && s % 2 === 0) this.hat(t, 0.45);
    else if (isOutro && s % 4 === 2) this.hat(t, 0.3);

    // ベース
    if ((isBuild || isDrop) && s % 2 === 0) {
      const oct = s % 8 === 6 ? 2 : 1;
      this.bass(t, root * oct, this.stepDur * 1.5, isDrop ? 1 : 0.75);
    }

    // アルペジオ
    if (isIntro) {
      const idx = [0, 1, 2, 1][s % 4];
      const oct = s >= 8 ? 3 : 2;
      const freq = root * Math.pow(2, (chord[idx] + 12 * (oct - 1)) / 12);
      if (s % 2 === 0) this.pluck(t, freq, 0.24, 0.6);
    } else if (isDrop && s % 4 === 2) {
      const idx = [0, 2, 1, 2][Math.floor(s / 4) % 4];
      const freq = root * Math.pow(2, (chord[idx] + 36) / 12);
      this.pluck(t, freq, 0.16, 0.5);
    }
  },

  /* --- SFX --- */
  sfxCheer() {
    if (!this.ready) return;
    const t = this.ctx.currentTime + 0.02;
    this.noise(t, 1.6, 0.7, 'bandpass', 900, 2600, this.sfx);
    this.noise(t + 0.1, 1.1, 0.4, 'highpass', 3000, null, this.sfx);
    const o = this.ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(600, t);
    o.frequency.exponentialRampToValueAtTime(1400, t + 0.5);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.7);
    o.connect(g); g.connect(this.sfx);
    o.start(t); o.stop(t + 0.75);
  },

  sfxBoom() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    // 耳を壊すクリッピングノイズ
    this.noise(t, 0.85, 1.0, 'lowpass', 5000, 260, this.sfx);
    this.noise(t, 0.5, 0.6, 'highpass', 2500, null, this.sfx);
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(24, t + 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.85, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    o.connect(g); g.connect(this.sfx);
    o.start(t); o.stop(t + 0.95);
    // 耳鳴り
    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.value = 3800;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, t + 0.25);
    rg.gain.linearRampToValueAtTime(0.05, t + 0.4);
    rg.gain.exponentialRampToValueAtTime(0.0005, t + 2.2);
    ring.connect(rg); rg.connect(this.sfx);
    ring.start(t + 0.25); ring.stop(t + 2.3);
  },

  sfxSad() {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    for (const [f, d] of [[330, 0], [311, 0.28], [294, 0.56]]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.09, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, t + d + 0.3);
      o.connect(g); g.connect(this.sfx);
      o.start(t + d); o.stop(t + d + 0.32);
    }
  },

  fadeOut(sec = 2.0) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.exponentialRampToValueAtTime(0.0001, now + sec);
    this.stopped = true;
    // フェード後に実音源を止める（リトライで再開していれば止めない）
    const src = this.trackSrc;
    if (src) {
      setTimeout(() => {
        if (this.stopped && this.trackSrc === src) this.stopTrack();
      }, sec * 1000 + 120);
    }
  },
};

/* ============================================================== GAME LOGIC */
const el = {
  overlay: document.getElementById('overlay'),
  titlePanel: document.getElementById('title-panel'),
  resultPanel: document.getElementById('result-panel'),
  btnStart: document.getElementById('btn-start'),
  btnRetry: document.getElementById('btn-retry'),
  venueName: document.getElementById('venue-name'),
  venueSub: document.getElementById('venue-sub'),
  specMin: document.getElementById('spec-min'),
  specMax: document.getElementById('spec-max'),
  venueQuirk: document.getElementById('venue-quirk'),
  fade: document.getElementById('fader'),
  rail: document.getElementById('fader-rail'),
  handle: document.getElementById('fader-handle'),
  faderHint: document.getElementById('fader-hint'),
  dbValue: document.getElementById('db-value'),
  dbReadout: document.getElementById('db-readout'),
  meterFill: document.getElementById('meter-fill'),
  meterBand: document.getElementById('meter-band'),
  meterDanger: document.getElementById('meter-danger'),
  meterPeak: document.getElementById('meter-peak'),
  mixerLed: document.getElementById('mixer-led'),
  best: document.getElementById('best-score'),
  earsTotal: document.getElementById('ears-total'),
  paTitle: document.getElementById('pa-title'),
  resultVerdict: document.getElementById('result-verdict'),
  resultSub: document.getElementById('result-sub'),
  rPeak: document.getElementById('r-peak'),
  rScore: document.getElementById('r-score'),
  rEars: document.getElementById('r-ears'),
  rTitle: document.getElementById('r-title'),
  resultTip: document.getElementById('result-tip'),
  resultKicker: document.getElementById('result-kicker'),
  flash: document.getElementById('flash'),
  countdown: document.getElementById('countdown'),
  trackLine: document.getElementById('track-line'),
  trackState: document.getElementById('track-state'),
};

/* 曲のロード状態（SUNO TRACK / SYNTH）を HUD に出す */
const TRACK_LABEL = { loading: 'LOADING', playing: 'SUNO TRACK', synth: 'SYNTH' };
function onTrackState(state) {
  if (!el.trackLine) return;
  const isReady = state === true || state === 'playing';
  const isFallback = state === false || state === 'synth';
  el.trackLine.classList.toggle('ready', isReady);
  el.trackLine.classList.toggle('fallback', isFallback);
  el.trackState.textContent = isReady ? TRACK_LABEL.playing : isFallback ? TRACK_LABEL.synth : TRACK_LABEL.loading;
}

/* --- 保存データ --- */
try {
  const saved = JSON.parse(localStorage.getItem('oneshotfader.v1') || '{}');
  G.best = saved.best || 0;
  G.earsTotal = saved.earsTotal || 0;
  G.paTitle = saved.paTitle || '見習い';
} catch (e) { /* localStorage 不可でも動作継続 */ }

function saveProgress() {
  try {
    localStorage.setItem('oneshotfader.v1', JSON.stringify({ best: G.best, earsTotal: G.earsTotal, paTitle: G.paTitle }));
  } catch (e) { /* ignore */ }
}

function refreshScoreUI() {
  el.best.textContent = String(G.best);
  el.earsTotal.textContent = String(G.earsTotal);
  el.paTitle.textContent = G.paTitle;
}

function popText(txt, color) {
  el.countdown.textContent = txt;
  el.countdown.style.color = color || '#fff';
  el.countdown.classList.remove('pop');
  void el.countdown.offsetWidth;
  el.countdown.classList.add('pop');
}

function flash(on) {
  el.flash.classList.toggle('on', on);
}

function setStageUI() {
  const st = G.stage;
  el.venueName.textContent = st.name;
  el.venueSub.textContent = st.sub;
  el.specMin.textContent = st.min.toFixed(0) + ' dB';
  el.specMax.textContent = st.max.toFixed(0) + ' dB';
  el.venueQuirk.textContent = st.quirk;

  // メーターのスイートスポット帯と耳破壊ライン
  const left = dbToPct(st.min);
  const right = dbToPct(st.max);
  el.meterBand.style.left = left + '%';
  el.meterBand.style.width = Math.max(0.5, right - left) + '%';
  el.meterDanger.style.left = right + '%';
}

function setFaderUI(v) {
  G.value = clamp(v, 0, 1);
  el.handle.style.top = (1 - G.value) * 100 + '%';
  el.fade.setAttribute('aria-valuenow', String(Math.round(G.value * 100)));
  const db = valueToDb(G.value);
  if (G.phase !== 'locked' && !G.judged) {
    el.dbValue.textContent = db.toFixed(1);
  }
}

function updateLiveMeter(db) {
  const pct = dbToPct(db);
  el.meterFill.style.width = pct + '%';
  el.dbValue.textContent = db.toFixed(1);
  const hot = db >= (G.stage ? G.stage.max : 108);
  el.dbReadout.classList.toggle('hot', hot);
  el.mixerLed.className = 'mixer__led' + (hot ? ' hot' : db > 0 ? ' on' : '');
}

/* ---------------- fader input ---------------- */
let dragging = false;

function pointerValue(clientY) {
  const r = el.rail.getBoundingClientRect();
  return clamp(1 - (clientY - r.top) / r.height, 0, 1);
}

function onDown(e) {
  if (G.phase !== 'armed' || G.locked) return;
  e.preventDefault();
  dragging = true;
  el.fade.classList.add('dragging');
  try { el.fade.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  setFaderUI(pointerValue(e.clientY));
  audio.setLevel(G.value, 0.02);
}
function onMove(e) {
  if (!dragging || G.locked) return;
  e.preventDefault();
  setFaderUI(pointerValue(e.clientY));
  audio.setLevel(G.value, 0.02);
}
function onUp(e) {
  if (!dragging) return;
  dragging = false;
  el.fade.classList.remove('dragging');
  try { el.fade.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  if (G.locked) return;
  lockFader(false);
}

el.fade.addEventListener('pointerdown', onDown);
el.fade.addEventListener('pointermove', onMove);
el.fade.addEventListener('pointerup', onUp);
el.fade.addEventListener('pointercancel', onUp);

window.addEventListener('keydown', (e) => {
  if (G.phase === 'armed' && !G.locked) {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      setFaderUI(G.value + 0.01);
      audio.setLevel(G.value, 0.02);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setFaderUI(G.value - 0.01);
      audio.setLevel(G.value, 0.02);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      lockFader(false);
    }
  }
  if (G.phase === 'result' && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    startRound();
  }
});

function lockFader(auto) {
  if (G.locked || G.phase !== 'armed') return;
  G.locked = true;
  G.phase = 'locked';
  G.baseDb = valueToDb(G.value);
  el.fade.classList.remove('armed');
  el.fade.classList.add('locked');
  el.faderHint.classList.add('locked');
  el.faderHint.innerHTML = auto ? 'TIME UP ── 自動確定' : '確定。もう動かせない。';
  el.dbValue.textContent = G.baseDb.toFixed(1);
  popText(auto ? 'TIME UP' : 'LOCKED', auto ? '#ffb020' : '#34e5ff');
  audio.setLevel(G.value, 0.03);
}

/* ---------------- 演出 ---------------- */
function onDrop() {
  G.dropFired = true;
  G.shake = 1;
  flash(true);
  setTimeout(() => flash(false), 130);
  popText('DROP!!', '#ff2f8e');
  G.hype = 1;
  if (audio.ready) {
    audio.sfxCheer();
  }
}

function spawnChaos() {
  for (const side of [-1, 1]) {
    const x = side * 11.2;
    for (let i = 0; i < 3; i++) {
      setTimeout(() => spawnShockwave(x, 3.4 + i * 0.3, -6.6 + i * 0.4, 0xff3b30, 9, 1.1), i * 130);
    }
    setTimeout(() => spawnShockwave(x, 1.4, -6.5, 0xffb020, 6, 0.8), 380);
  }
  // 火花（スピーカー周辺の小さい波）
  for (let i = 0; i < 10; i++) {
    const side = Math.random() > 0.5 ? 1 : -1;
    setTimeout(() => spawnShockwave(side * rand(9.6, 12.6), rand(2, 7), rand(-8, -5), 0xffb020, 3, 0.55), rand(0, 900));
  }
}

function judge() {
  if (G.judged) return;
  G.judged = true;
  G.phase = 'result';

  const st = G.stage;
  const peak = G.baseDb + G.boost;
  G.peakDb = peak;

  let over = false;
  let low = false;
  let score = 0;
  let verdict = '';
  let sub = '';
  let ears = 0;
  let title = '';

  if (peak >= st.max) {
    over = true;
    const overshoot = peak - st.max;
    ears = Math.min(people.length, Math.max(4, Math.round(people.length * clamp(overshoot / 9, 0.18, 1))));
    score = 0;
    verdict = '耳破壊！';
    sub = `ピーク ${peak.toFixed(1)}dB ── 耳破壊ラインを ${overshoot.toFixed(1)}dB オーバー。`;
    title = overshoot > 7 ? '破壊神' : overshoot > 3 ? '耳殺し' : '惜しい破壊者';
  } else if (peak < st.min) {
    low = true;
    score = Math.round(180 * clamp(peak / st.min, 0, 1));
    verdict = '聴こえない…';
    sub = `ピーク ${peak.toFixed(1)}dB ── 必要最低 ${st.min}dB に ${(st.min - peak).toFixed(1)}dB 届かなかった。`;
    title = peak < st.min - 8 ? '囁き職人' : '空気読みPA';
  } else {
    const t = clamp((peak - st.min) / (st.max - st.min), 0, 0.999);
    score = Math.round(300 + 700 * Math.pow(t, 2.1));
    const margin = st.max - peak;
    if (margin <= 1.0) { score += 150; title = '音響の神'; }
    else if (score > 880) title = 'フロアの支配者';
    else if (score > 760) title = '敏腕PA';
    else title = '及第点PA';
    verdict = '成功！';
    sub = `ピーク ${peak.toFixed(1)}dB ── 耳破壊ラインまで ${margin.toFixed(1)}dB。フロアが跳ねた。`;
    ears = 0;
  }

  G.score = score;
  G.ears = ears;
  G.paTitle = title;
  if (score > G.best) G.best = score;
  G.earsTotal += ears;
  saveProgress();
  refreshScoreUI();

  // 演出
  if (over) {
    G.chaos = 1;
    G.shake = 1.6;
    setCrowdMode('panic');
    blowCrowd(1.0);
    spawnChaos();
    flash(true);
    setTimeout(() => flash(false), 260);
    audio.sfxBoom();
    popText('耳破壊！', '#ff3b30');
  } else if (low) {
    setCrowdMode('bored');
    G.hype = 0;
    audio.sfxSad();
    popText('しらけた…', '#8d93a7');
  } else {
    setCrowdMode('hype');
    G.rainbow = 4.0;
    burstConfetti();
    G.shake = 0.8;
    audio.sfxCheer();
    popText('成功！', '#b6ff3c');
  }

  audio.fadeOut(2.2);

  // 結果パネル
  setTimeout(() => {
    el.resultVerdict.textContent = verdict;
    el.resultVerdict.className = 'verdict ' + (over || low ? 'bad' : 'ok');
    el.resultSub.textContent = sub;
    el.rPeak.textContent = peak.toFixed(1) + 'dB';
    el.rScore.textContent = String(score);
    el.rEars.textContent = String(ears) + '人';
    el.rTitle.textContent = title;
    el.resultTip.textContent = over
      ? `ヒント：${st.hint}`
      : low
        ? `ヒント：${st.hint}`
        : score >= 1000 ? '完璧。この位置を覚えておけ。' : `もう少し攻められた。${st.hint}`;
    el.resultKicker.textContent = over ? 'EAR DESTROYED' : low ? 'TOO QUIET' : 'SUCCESS';
    el.titlePanel.classList.add('hidden');
    el.resultPanel.classList.remove('hidden');
    el.overlay.classList.remove('hidden');
  }, over ? 1500 : 1200);

  G.over = over;
  G.low = low;
}

/* ---------------- ラウンド管理 ---------------- */
function pickStage() {
  let i = randInt(0, STAGES.length - 1);
  if (STAGES.length > 1) {
    let guard = 0;
    while (i === G.lastStage && guard++ < 12) i = randInt(0, STAGES.length - 1);
  }
  G.lastStage = i;
  return STAGES[i];
}

async function startRound() {
  if (G.phase === 'armed' || G.phase === 'locked') return;

  G.stage = pickStage();
  G.phase = 'armed';
  G.locked = false;
  G.judged = false;
  G.dropFired = false;
  G.baseDb = DB_LO;
  G.boost = 0;
  G.peakDb = 0;
  G.songTime = 0;
  G.chaos = 0;
  G.hype = 0;
  G.bored = 0;
  G.rainbow = 0;
  G.shake = 0;
  G.over = false;
  G.low = false;
  G.perf0 = performance.now();
  audio.started = false;

  el.overlay.classList.add('hidden');
  el.titlePanel.classList.add('hidden');
  el.resultPanel.classList.add('hidden');
  el.fade.classList.add('armed');
  el.fade.classList.remove('locked');
  el.faderHint.classList.remove('locked');
  el.faderHint.innerHTML = 'ドラッグして一発勝負<br>離した瞬間に確定';
  el.meterPeak.style.opacity = '0';
  setStageUI();
  setFaderUI(0);
  refreshScoreUI();
  setCrowdMode('groove');
  G.hype = 0;

  try {
    await audio.unlock();
    audio.setBoost(0);
    audio.startSong();
    audio.setLevel(0, 0.05);
    // ゲーム内 bar 0 を曲の再生開始に合わせる（判定とドロップのズレを防ぐ）
    if (audio.ctx) {
      G.perf0 = performance.now() + Math.max(0, audio.t0 - audio.ctx.currentTime) * 1000;
    }
  } catch (err) {
    console.warn('audio init failed:', err);
    audio.started = true;   // 音が出なくてもゲームは進行させる
    G.perf0 = performance.now();
  }
  popText('SOUNDCHECK', '#34e5ff');
  drawLed(0, 0.4, 'normal', G.stage.name);
}

el.btnStart.addEventListener('click', () => { startRound(); });
el.btnRetry.addEventListener('click', () => {
  el.resultPanel.classList.add('hidden');
  startRound();
});

/* ================================================================ UPDATE */
let elapsed = 0;
const clock = new THREE.Clock();
let lastMeterDb = DB_LO;

function update(dt) {
  elapsed += dt;
  const now = elapsed;

  // --- 曲の進行 ---
  if ((G.phase === 'armed' || G.phase === 'locked') && audio.started) {
    // 実音源のときは音声クロックに追従（耳に入る音とドロップ・判定を一致させる）。
    // シンセ／音声なしのときは実時間ベース。
    const st = audio.trackActive && audio.ctx
      ? Math.max(0, audio.ctx.currentTime - audio.t0)
      : Math.max(0, (performance.now() - G.perf0) / 1000);
    G.songTime = st;
    const bar = st / BAR_DUR;

    // スパイク（サビの跳ね）
    let boost = 0;
    for (const sp of G.stage.spikes) {
      if (bar >= sp.start && bar < sp.end) boost += sp.amount;
    }
    G.boost = boost;
    audio.setBoost(boost);

    const baseDb = G.locked ? G.baseDb : valueToDb(G.value);
    if (!G.locked) G.baseDb = baseDb;

    const wobble = boost > 0 ? Math.sin(st * 11) * 0.22 : 0;
    const measured = baseDb + boost + wobble;
    lastMeterDb = measured;
    updateLiveMeter(measured);

    // 自動確定
    if (!G.locked && bar >= LOCK_BAR) lockFader(true);

    if (!G.dropFired && bar >= 6) onDrop();
    if (!G.judged && bar >= JUDGE_BAR) judge();

    // ピークホールド表示
    if (boost > 0) {
      el.meterPeak.style.opacity = '1';
      el.meterPeak.style.left = dbToPct(measured) + '%';
    }
  } else if (G.phase === 'result') {
    updateLiveMeter(lastMeterDb);
  } else {
    updateLiveMeter(DB_LO + 6);
  }

  // --- オーディオ ---
  audio.tick();

  // --- ライト ---
  const level = audio.level();
  const hype = G.hype;
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    const light = s.light;
    const t = now * 0.55 + s.phase;
    const tx = Math.sin(t * 0.7) * 9;
    const tz = -4 + Math.cos(t * 0.9) * 4;
    light.target.position.set(tx, 0.6, tz);

    if (G.rainbow > 0) {
      s.color.setHSL(((now * 0.32 + i * 0.25) % 1), 1, 0.55);
      light.color.copy(s.color);
      beams[i].mat.color.copy(s.color);
    } else if (G.chaos > 0.05) {
      s.color.setHex(0xff2a10);
      light.color.copy(s.color);
      beams[i].mat.color.copy(s.color);
    } else {
      light.color.copy(s.color);
      beams[i].mat.color.copy(s.color);
    }
    light.intensity = 120 + level * 120 + hype * 160 + Math.sin(now * 8 + i) * 12 + (G.rainbow > 0 ? 90 : 0);

    // ビームを光源から照準へ向ける
    const beam = beams[i].mesh;
    const from = light.position;
    const to = light.target.position;
    vTmp.copy(to).sub(from).normalize();
    beam.position.copy(from).addScaledVector(vTmp, 7.5);
    qTmp.setFromUnitVectors(new THREE.Vector3(0, -1, 0), vTmp);
    beam.quaternion.copy(qTmp);
    beams[i].mat.opacity = 0.03 + level * 0.05 + hype * 0.03 + (G.rainbow > 0 ? 0.03 : 0);
  }
  stageWash1.intensity = 220 + level * 260 + hype * 320;
  stageWash2.intensity = 200 + level * 240 + hype * 320;
  if (G.rainbow > 0) {
    G.rainbow -= dt;
    stageWash1.color.setHSL((now * 0.4) % 1, 1, 0.5);
    stageWash2.color.setHSL((now * 0.4 + 0.5) % 1, 1, 0.5);
  } else if (G.chaos > 0) {
    stageWash1.color.setHex(0xff2a10);
    stageWash2.color.setHex(0xff5a20);
  } else {
    stageWash1.color.setHex(0x7a2bff);
    stageWash2.color.setHex(0xff2f8e);
  }

  // --- スピーカー ---
  const hot = G.boost > 0 || G.chaos > 0;
  const coneAmp = 0.035 + level * 0.11 + (G.chaos > 0 ? 0.09 * Math.sin(now * 40) : 0) + G.boost * 0.004;
  for (const c of speakerCones) {
    const pulse = Math.sin(now * 26 + c.phase) * 0.5 + 0.5;
    const s = 1 + coneAmp * (0.4 + pulse);
    c.mesh.scale.set(s, s, 1);
    c.mesh.position.z = c.baseZ + pulse * 0.05 * (1 + G.boost * 0.1);
  }
  const em = G.chaos > 0 ? (0.9 + Math.sin(now * 30) * 0.9) : G.boost > 0 ? 0.55 : level * 0.35;
  coneMaterial.emissiveIntensity = Math.max(0, em);
  coneMaterial.color.setRGB(0.09 + em * 0.5, 0.09, 0.1);
  stageWash1.userData.hot = hot;

  // --- 群衆 ---
  updateCrowd(dt, now, level);
  updateWaves(dt);
  updateConfetti(dt);

  if (G.chaos > 0) G.chaos = Math.max(0, G.chaos - dt * 0.22);
  if (G.hype > 0 && crowdMode === 'groove') G.hype = Math.max(0, G.hype - dt * 0.4);

  // --- カメラ ---
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 2.2);
  const sh = G.shake * G.shake;
  const camShakeX = (Math.random() - 0.5) * sh * 1.6;
  const camShakeY = (Math.random() - 0.5) * sh * 1.3;
  const camZ = G.phase === 'result' || G.phase === 'locked' ? 24.4 : 26.5;
  camera.position.x = Math.sin(now * 0.11) * 1.4 + camShakeX;
  camera.position.y = 7.2 + Math.sin(now * 0.17) * 0.4 + camShakeY;
  camera.position.z = lerp(camera.position.z, camZ, 1 - Math.pow(0.001, dt));
  camera.lookAt(0, 3.6 + Math.sin(now * 0.13) * 0.3, -6);

  // --- LED ウォール ---
  ledAccum += dt;
  if (ledAccum > 0.06) {
    ledAccum = 0;
    const mode = G.chaos > 0.1 ? 'chaos' : G.rainbow > 0 || crowdMode === 'hype' ? 'hype' : 'normal';
    drawLed(now, clamp(level, 0.15, 1.2), mode, G.stage.name);
  }

  // オーバーレイの背景をクリアに（プレイ中はキャンバスを見せる）
  renderer.render(scene, camera);
}

function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.06);
  update(dt);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  setFaderUI(G.value);
});

/* ------------------------------------------------------------ 初期表示 */
setStageUI();
setFaderUI(0);
refreshScoreUI();
setCrowdMode('idle');
drawLed(0, 0.45, 'normal', STAGES[0].name);
onTrackState('loading');
loop();

/* テスト・デバッグ用フック（プレイには影響しない） */
window.__LF = {
  state: () => ({
    phase: G.phase,
    value: G.value,
    baseDb: G.baseDb,
    boost: G.boost,
    peakDb: G.peakDb,
    score: G.score,
    judged: G.judged,
    stage: G.stage.name,
    songTime: G.songTime,
    over: !!G.over,
    low: !!G.low,
  }),
  setFader: (v) => { if (G.phase === 'armed' && !G.locked) { setFaderUI(v); audio.setLevel(v, 0.02); } },
  lock: () => lockFader(false),
  lockAt: (db) => { if (G.phase === 'armed' && !G.locked) { setFaderUI(dbToValue(db)); lockFader(false); } },
  skipToBar: (bar) => {
    G.perf0 = performance.now() - bar * BAR_DUR * 1000;
    G.songTime = bar * BAR_DUR;
    if (audio.ready) {
      audio.t0 = audio.ctx.currentTime - bar * BAR_DUR;
      audio.step = Math.floor((bar * BAR_DUR) / audio.stepDur);
      audio.nextT = audio.ctx.currentTime + 0.02;
    }
  },
  stageInfo: () => ({ name: G.stage.name, min: G.stage.min, max: G.stage.max, spikes: G.stage.spikes }),
  setStage: (i) => { G.stage = STAGES[i]; setStageUI(); },
  audioInfo: () => ({
    ready: audio.ready,
    trackReady: audio.trackReady,
    trackActive: audio.trackActive,
    trackDuration: audio.trackBuf ? +audio.trackBuf.duration.toFixed(3) : null,
    offset: TRACK.offset,
    ctxState: audio.ctx ? audio.ctx.state : null,
    audioTime: audio.ready ? +audio.songTime().toFixed(3) : null,
    analyserLevel: audio.ready ? +audio.level().toFixed(4) : null,
  }),
};
