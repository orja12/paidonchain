// PaidOnChain hero scene: USDC transfers travel along two chain rails (Base, Arbitrum One) into a
// verifier core, which stamps an Ed25519 receipt seal. Procedural geometry only (no model files).
// Loaded lazily; the static SVG poster stays visible if WebGL is unavailable.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Color, Vector3, CatmullRomCurve3, TubeGeometry,
  MeshBasicMaterial, Mesh, IcosahedronGeometry, TorusGeometry, CylinderGeometry, InstancedMesh, Object3D,
  BufferGeometry, Float32BufferAttribute, Points, PointsMaterial, CanvasTexture, SpriteMaterial, Sprite,
  AdditiveBlending, NormalBlending, CircleGeometry, RingGeometry, LineBasicMaterial, LineSegments,
  EdgesGeometry, SRGBColorSpace, MathUtils, DoubleSide,
} from "three";

const PALETTES = {
  dark: { base: 0x5b8cff, arb: 0x38c6f4, core: 0x3ee6a8, seal: 0xf2c46b, dust: 0x9fb4c8, rail: 0.95, glow: 1, blend: AdditiveBlending, wire: 0x3ee6a8 },
  light: { base: 0x2f5bea, arb: 0x0a8fc4, core: 0x0a7a55, seal: 0xb07a12, dust: 0x52606c, rail: 0.85, glow: 0.55, blend: NormalBlending, wire: 0x0a7a55 },
};

function glowTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d"), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)"); grd.addColorStop(0.25, "rgba(255,255,255,.45)"); grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
}

function sealTexture(color) {
  const S = 512, c = document.createElement("canvas"); c.width = c.height = S;
  const g = c.getContext("2d"), col = "#" + new Color(color).getHexString();
  g.translate(S / 2, S / 2);
  g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 6;
  g.beginPath(); g.arc(0, 0, 236, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 196, 0, Math.PI * 2); g.stroke();
  const text = " ED25519 · SIGNED RECEIPT · ORDER_ID · CHAIN · TX · ";
  g.font = "600 26px ui-monospace, Menlo, Consolas, monospace"; g.textAlign = "center"; g.textBaseline = "middle";
  const step = (Math.PI * 2) / text.length;
  for (let i = 0; i < text.length; i++) { g.save(); g.rotate(i * step); g.fillText(text[i], 0, -216); g.restore(); }
  g.lineWidth = 22; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(-78, 4); g.lineTo(-22, 62); g.lineTo(92, -64); g.stroke();
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4; return t;
}

export function mountHero(canvas, { reducedMotion = false, theme = "dark" } = {}) {
  let renderer;
  try { renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" }); }
  catch { return null; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, window.innerWidth < 700 ? 1.5 : 2));  // lighter on phones
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.1, 100);
  camera.position.set(0, 0.6, 11.5);
  const root = new Group(); scene.add(root);
  const glow = glowTexture();
  let P = PALETTES[theme] || PALETTES.dark;

  // Rails: two curves entering the core from the left, one leaving to the seal on the right.
  const railA = new CatmullRomCurve3([new Vector3(-5.2, 4.6, -3.2), new Vector3(-3.9, 2.9, -1.4), new Vector3(-2.2, 1.2, -0.2), new Vector3(-0.9, 0.22, 0)]);
  const railB = new CatmullRomCurve3([new Vector3(-5.2, -4.6, -2.8), new Vector3(-3.9, -2.9, -1.1), new Vector3(-2.2, -1.2, 0.1), new Vector3(-0.9, -0.22, 0)]);
  const railOut = new CatmullRomCurve3([new Vector3(0.9, 0, 0), new Vector3(2.2, 0.1, 0.3), new Vector3(3.4, 0.05, 0.2)]);
  const mats = {};
  const tube = (curve, key, r) => { const m = new MeshBasicMaterial({ transparent: true, opacity: P.rail }); mats[key] = m; const mesh = new Mesh(new TubeGeometry(curve, 160, r, 10, false), m); root.add(mesh); return mesh; };
  tube(railA, "base", 0.035); tube(railB, "arb", 0.035); tube(railOut, "out", 0.025);

  // Packets (USDC transfers) as instanced coins with glow sprites.
  const N = 7, coinGeo = new CylinderGeometry(0.13, 0.13, 0.04, 28); coinGeo.rotateX(Math.PI / 2);
  const coinMatA = new MeshBasicMaterial(), coinMatB = new MeshBasicMaterial();
  const coinsA = new InstancedMesh(coinGeo, coinMatA, N), coinsB = new InstancedMesh(coinGeo, coinMatB, N);
  root.add(coinsA, coinsB);
  const glowsA = [], glowsB = [];
  const mkGlow = (arr) => { for (let i = 0; i < N; i++) { const s = new Sprite(new SpriteMaterial({ map: glow, transparent: true, depthWrite: false })); s.scale.setScalar(0.7); root.add(s); arr.push(s); } };
  mkGlow(glowsA); mkGlow(glowsB);
  const offsets = Array.from({ length: N }, (_, i) => i / N);

  // Verifier core: wireframe icosahedron, solid inner core, two counter-rotating rings with ticks.
  const core = new Group(); root.add(core);
  const icoMat = new LineBasicMaterial({ transparent: true, opacity: 0.9 });
  const ico = new LineSegments(new EdgesGeometry(new IcosahedronGeometry(0.95, 1)), icoMat); core.add(ico);
  const innerMat = new MeshBasicMaterial({ transparent: true, opacity: 0.18 });
  const inner = new Mesh(new IcosahedronGeometry(0.62, 2), innerMat); core.add(inner);
  const ringMat = new MeshBasicMaterial({ transparent: true, opacity: 0.75 });
  const ring1 = new Mesh(new TorusGeometry(1.35, 0.012, 8, 160), ringMat), ring2 = new Mesh(new TorusGeometry(1.6, 0.008, 8, 160), ringMat);
  ring1.rotation.x = 1.15; ring2.rotation.x = 1.75; ring2.rotation.y = 0.4; core.add(ring1, ring2);
  const tickGeo = new BufferGeometry(), tp = [];
  for (let i = 0; i < 72; i++) { const a = (i / 72) * Math.PI * 2, r0 = 1.42, r1 = i % 6 ? 1.47 : 1.54; tp.push(Math.cos(a) * r0, Math.sin(a) * r0, 0, Math.cos(a) * r1, Math.sin(a) * r1, 0); }
  tickGeo.setAttribute("position", new Float32BufferAttribute(tp, 3));
  const ticks = new LineSegments(tickGeo, icoMat); ticks.rotation.x = 1.15; core.add(ticks);
  const coreGlow = new Sprite(new SpriteMaterial({ map: glow, transparent: true, depthWrite: false })); coreGlow.scale.setScalar(4.2); core.add(coreGlow);

  // Receipt seal: a disc with a stamped Ed25519 ring texture, plus a halo ring.
  const seal = new Group(); seal.position.set(4.35, 0.05, 0.2); root.add(seal);
  let sealTex = sealTexture(P.seal);
  const sealMat = new MeshBasicMaterial({ map: sealTex, transparent: true, side: DoubleSide });
  const sealDisc = new Mesh(new CircleGeometry(1.05, 64), sealMat); seal.add(sealDisc);
  const haloMat = new MeshBasicMaterial({ transparent: true, opacity: 0.0, side: DoubleSide });
  const halo = new Mesh(new RingGeometry(1.1, 1.16, 96), haloMat); seal.add(halo);
  const sealGlow = new Sprite(new SpriteMaterial({ map: glow, transparent: true, depthWrite: false })); sealGlow.scale.setScalar(3.4); seal.add(sealGlow);

  // Dust field (blocks in the background).
  const dustGeo = new BufferGeometry(), dp = [];
  for (let i = 0; i < 700; i++) dp.push(MathUtils.randFloatSpread(30), MathUtils.randFloatSpread(16), MathUtils.randFloat(-14, -2));
  dustGeo.setAttribute("position", new Float32BufferAttribute(dp, 3));
  const dustMat = new PointsMaterial({ size: 0.035, transparent: true, opacity: 0.55, sizeAttenuation: true });
  const dust = new Points(dustGeo, dustMat); scene.add(dust);

  function applyPalette(name) {
    P = PALETTES[name] || PALETTES.dark;
    mats.base.color.setHex(P.base); mats.arb.color.setHex(P.arb); mats.out.color.setHex(P.seal);
    for (const m of Object.values(mats)) m.opacity = P.rail;
    coinMatA.color.setHex(P.base); coinMatB.color.setHex(P.arb);
    glowsA.forEach(s => { s.material.color.setHex(P.base); s.material.blending = P.blend; s.material.opacity = 0.9 * P.glow; });
    glowsB.forEach(s => { s.material.color.setHex(P.arb); s.material.blending = P.blend; s.material.opacity = 0.9 * P.glow; });
    icoMat.color.setHex(P.wire); innerMat.color.setHex(P.core); ringMat.color.setHex(P.core);
    coreGlow.material.color.setHex(P.core); coreGlow.material.blending = P.blend; coreGlow.material.opacity = 0.55 * P.glow;
    sealTex.dispose(); sealTex = sealTexture(P.seal); sealMat.map = sealTex; sealMat.needsUpdate = true;
    haloMat.color.setHex(P.seal); sealGlow.material.color.setHex(P.seal); sealGlow.material.blending = P.blend; sealGlow.material.opacity = 0.45 * P.glow;
    dustMat.color.setHex(P.dust);
    for (const m of [...glowsA, ...glowsB, coreGlow, sealGlow].map(s => s.material)) m.needsUpdate = true;
  }
  applyPalette(theme);

  // Interaction state
  const target = { x: 0, y: 0 }, look = { x: 0, y: 0 };
  let scrollT = 0, pulse = 0, stamp = 0, lastArrivalA = -1, lastArrivalB = -1;
  const onPointer = e => { const r = canvas.getBoundingClientRect(); target.x = ((e.clientX - r.left) / r.width - 0.5) * 2; target.y = ((e.clientY - r.top) / r.height - 0.5) * 2; };
  const onScroll = () => { const r = canvas.getBoundingClientRect(); scrollT = MathUtils.clamp(-r.top / Math.max(r.height, 1), 0, 1); };
  if (!reducedMotion) { window.addEventListener("pointermove", onPointer, { passive: true }); window.addEventListener("scroll", onScroll, { passive: true }); }

  const TAN = Math.tan(MathUtils.degToRad(19)), LEFT = -5.2, RIGHT = 5.45, LOOK = 0.6;
  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, aspect = w / h;
    renderer.setSize(w, h, false); camera.aspect = aspect;
    // Fit the composition (x from LEFT to RIGHT) into a horizontal band of the canvas.
    // Wide desktop: the band right of the headline. Stacked layouts: centred.
    const stacked = matchMedia("(max-width:1100px)").matches;
    // Desktop band: from just right of the headline column to slightly past the content column (max 1240px).
    const colLeft = Math.max(22, (w - 1240) / 2 + 22), colRight = Math.min(w - 22, (w + 1240) / 2 - 22);
    const [a, b] = stacked ? [0.1, 0.9] : [Math.max(0.43, (colLeft + 640) / w), Math.min(0.975, (colRight + 150) / w)];
    const halfW = Math.max((RIGHT - LEFT) / (2 * (b - a)), stacked ? 0 : 7.2);
    // Also fit vertically: the rails reach y = ±4.6 (keep ~5% margin).
    camera.position.z = Math.max(stacked ? 8 : 10.5, halfW / (TAN * aspect), 4.85 / TAN);
    const hw = TAN * camera.position.z * aspect;               // actual half width at z = 0
    root.position.x = LOOK + (b - 0.5) * 2 * hw - RIGHT;       // right edge lands on fraction b
    if (stacked) root.position.x = LOOK - (LEFT + RIGHT) / 2;  // centred
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

  const dummy = new Object3D();
  function place(curve, mesh, sprites, t, arrivedCb) {
    for (let i = 0; i < N; i++) {
      const u = (((offsets[i] + t) % 1) + 1) % 1, p = curve.getPointAt(Math.min(u, 0.9999));
      const fade = Math.min(1, u * 6) * (u > 0.96 ? (1 - u) / 0.04 : 1);
      dummy.position.copy(p); dummy.rotation.set(0, 0, t * 20 + i); dummy.scale.setScalar(0.4 + 0.6 * fade); dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix); sprites[i].position.copy(p); sprites[i].material.opacity = 0.9 * P.glow * fade;
      if (u > 0.985) arrivedCb(i);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  let running = true, visible = true, raf = 0, t0 = performance.now();
  function frame(now) {
    const t = reducedMotion ? 2.2 : Math.max(0, (now - t0) / 1000);
    look.x += (target.x - look.x) * 0.04; look.y += (target.y - look.y) * 0.04;
    root.rotation.y = look.x * 0.18 + Math.sin(t * 0.15) * 0.04;
    root.rotation.x = look.y * 0.08 - scrollT * 0.25;
    camera.position.y = 0.6 + scrollT * 1.4;
    camera.lookAt(0.6, 0, 0);

    const flow = t * 0.055;
    place(railA, coinsA, glowsA, flow, i => { if (i !== lastArrivalA) { lastArrivalA = i; pulse = 1; } });
    place(railB, coinsB, glowsB, flow + 0.5 / N, i => { if (i !== lastArrivalB) { lastArrivalB = i; pulse = 1; setTimeout(() => { stamp = 1; }, 260); } });

    pulse *= 0.93; stamp *= 0.955;
    ico.rotation.y = t * 0.25; ico.rotation.x = t * 0.11;
    inner.rotation.y = -t * 0.2;
    ring1.rotation.z = t * 0.35; ring2.rotation.z = -t * 0.22; ticks.rotation.z = -t * 0.12;
    const s = 1 + pulse * 0.08; core.scale.setScalar(s);
    innerMat.opacity = 0.16 + pulse * 0.25;
    coreGlow.material.opacity = (0.45 + pulse * 0.5) * P.glow;

    seal.rotation.y = Math.sin(t * 0.6) * 0.35 - 0.25; seal.rotation.x = Math.sin(t * 0.4) * 0.08;
    const st = 1 + stamp * 0.12; sealDisc.scale.setScalar(st);
    haloMat.opacity = stamp * 0.9; halo.scale.setScalar(1 + (1 - stamp) * 0.5);
    sealGlow.material.opacity = (0.3 + stamp * 0.5) * P.glow;
    dust.rotation.y = t * 0.01;

    renderer.render(scene, camera);
    if (running && visible && !reducedMotion) raf = requestAnimationFrame(frame);
  }
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && running && !reducedMotion) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); } });
  io.observe(canvas);
  const onVis = () => { running = !document.hidden; if (running && visible && !reducedMotion) { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); } };
  document.addEventListener("visibilitychange", onVis);
  raf = requestAnimationFrame(frame);

  return {
    setTheme(name) { applyPalette(name); if (reducedMotion) requestAnimationFrame(frame); },
    project(point) { // world -> canvas px, used for HTML labels
      const v = new Vector3(...point).applyMatrix4(root.matrixWorld).project(camera);
      return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight };
    },
    destroy() { running = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); window.removeEventListener("pointermove", onPointer); window.removeEventListener("scroll", onScroll); document.removeEventListener("visibilitychange", onVis); renderer.dispose(); },
  };
}
