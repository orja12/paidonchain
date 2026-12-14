// Home page: lazy 3D hero (WebGL, falls back to the SVG poster) and the scroll-driven pipeline story.
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const theme = () => document.documentElement.getAttribute("data-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

// ---- scroll story: activate the step nearest the viewport centre ----
const steps = [...document.querySelectorAll(".sstep")];
const dg = document.querySelector(".dg"), panels = [...document.querySelectorAll(".sv-panel")], tabs = [...document.querySelectorAll(".sv-tabs span")];
function setStep(i) {
  steps.forEach((s, k) => s.classList.toggle("on", k === i));
  panels.forEach((p, k) => p.classList.toggle("on", k === i));
  tabs.forEach((t, k) => t.classList.toggle("on", k === i));
  if (dg) dg.setAttribute("data-s", String(i));
}
if (steps.length) {
  setStep(0);
  const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) setStep(steps.indexOf(e.target)); }, { rootMargin: "-45% 0px -45% 0px" });
  steps.forEach(s => io.observe(s));
}

// ---- 3D hero ----
const stage = document.querySelector(".hero-stage"), canvas = stage && stage.querySelector("canvas");
function webglOK() { try { const c = document.createElement("canvas"); return !!(window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl"))); } catch { return false; } }
async function start() {
  // Keep the static poster for data-saver users or when WebGL is unavailable.
  if (!canvas || !webglOK() || (navigator.connection && navigator.connection.saveData)) return;
  let mod; try { mod = await import(stage.dataset.src); } catch { return; }
  const hero = mod.mountHero(canvas, { reducedMotion: reduced, theme: theme() });
  if (!hero) return;
  stage.classList.add("gl");
  window.addEventListener("poc-theme", e => hero.setTheme(e.detail));
  const labels = [...stage.querySelectorAll(".hero-label")].map(el => ({ el, p: JSON.parse(el.dataset.p) }));
  const place = () => { for (const l of labels) { const { x, y } = hero.project(l.p); l.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`; } };
  if (reduced) { requestAnimationFrame(place); addEventListener("resize", () => requestAnimationFrame(place)); }
  else { const loop = () => { place(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }
}
if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 1200 }); else setTimeout(start, 200);
