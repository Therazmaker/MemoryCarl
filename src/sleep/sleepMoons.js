/**
 * Card de sueño del Home: cada noche es una luna.
 * Cuanto más se durmió, más llena está; con FULL_HOURS o más es luna llena.
 *
 * El HTML ya sale con el estado final. La animación (las lunas que se van
 * llenando) corre al verse la card, y sigue donde iba si el Home se vuelve a
 * pintar a la mitad. Al guardar una noche solo se mueve la luna que cambió.
 */

export const FULL_HOURS = 8;
const NIGHTS = 7;
const R = 46;
const LETTERS = ["D", "L", "M", "M", "J", "V", "S"];
const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

// ── Datos ───────────────────────────────────────────────────────────────────

/** Últimas 7 noches terminando hoy. El registro de anoche lleva la fecha de hoy. */
export function lastNights(log, isoDate, today = new Date()) {
  const byDate = new Map();
  for (const e of log || []) byDate.set(e.date, (byDate.get(e.date) || 0) + e.totalMinutes);

  const nights = Array.from({ length: NIGHTS }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (NIGHTS - 1 - i));
    const date = isoDate(d);
    return { date, day: d.getDay(), hours: (byDate.get(date) || 0) / 60, last: i === NIGHTS - 1 };
  });
  const slept = nights.filter((n) => n.hours > 0);
  const avg = slept.length ? slept.reduce((s, n) => s + n.hours, 0) / slept.length : 0;
  return { nights, avg };
}

export const litFraction = (hours) => Math.max(0, Math.min(1, hours / FULL_HOURS));

/** Contorno de la parte iluminada: medio círculo a la derecha + el borde de la sombra. */
export function moonPath(f, r = R) {
  const rx = (r * Math.abs(1 - 2 * f)).toFixed(2);
  return `M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${f > 0.5 ? 1 : 0} 0 ${-r}Z`;
}

export const fmtHours = (h) => String(Number(h.toFixed(1)));

// ── HTML ────────────────────────────────────────────────────────────────────

const STARS = [
  [6, 47, 1.5], [17, 9, 1.5], [33, 30, 1], [41, 12, 2], [47, 44, 1], [55, 23, 1.5], [62, 8, 1],
  [68, 37, 2], [74, 17, 1.5], [81, 45, 1], [88, 33, 1.5], [95, 52, 1], [28, 55, 1], [3, 78, 1], [97, 80, 1.5],
];

// Los ciclos arrancan según el reloj, así un repintado del Home no los reinicia.
const phase = (period, shift = 0) => `-${(((Date.now() / 1000) + shift) % period).toFixed(2)}s`;

const CRATERS = [
  [-17, -17, 9], [13, -25, 5], [18, 3, 10], [-8, 14, 6], [4, 31, 7], [-29, 8, 5], [31, -14, 4], [1, -7, 3.5],
].map(([x, y, r]) =>
  `<circle cx="${x + 0.9}" cy="${y + 1.1}" r="${r}" fill="#fffdf3" opacity=".5"/><circle cx="${x}" cy="${y}" r="${r}" fill="url(#slmCrater)"/>`
).join("");

function moonHtml(n, i) {
  const f = litFraction(n.hours);
  const has = n.hours > 0;
  const label = n.last ? "Anoche" : LETTERS[n.day];
  const spoken = `${n.last ? "Anoche" : DAYS[n.day]}: ${has ? `${fmtHours(n.hours)} horas` : "sin registro"}`;
  const cls = ["slm-night", n.last && "last", !has && "empty", f >= 1 && "full"].filter(Boolean).join(" ");
  const tag = n.last && !has ? "button" : "div";
  return `
    <${tag} class="${cls}" ${tag === "button" ? `type="button" data-slm-add` : `role="img"`} data-date="${n.date}" data-hours="${n.hours}" aria-label="${spoken}">
      <span class="slm-hrs">${has ? fmtHours(n.hours) : tag === "button" ? "＋" : "–"}</span>
      <span class="slm-moon">
        <i class="slm-glow" style="--f:${f.toFixed(3)};animation-delay:${phase(5)}"></i>
        <svg viewBox="-50 -50 100 100" aria-hidden="true">
          <circle class="slm-dark" r="${R}"/>
          <clipPath id="slmLit${i}"><path d="${moonPath(f)}"/></clipPath>
          <g clip-path="url(#slmLit${i})"><circle r="${R}" fill="url(#slmFace)"/>${CRATERS}<circle r="${R}" fill="url(#slmShade)"/></g>
        </svg>
      </span>
      <span class="slm-day">${label}</span>
    </${tag}>`;
}

export function renderSleepMoons({ nights, avg }) {
  return `
    <section class="card homeCard slm-card" id="homeSleepCard" data-avg="${avg}">
      <div class="slm-sky" aria-hidden="true">
        ${STARS.map(([x, y, s], i) => `<i class="slm-star" style="left:${x}%;top:${y}%;width:${s}px;height:${s}px;animation-duration:${3 + (i % 4)}s;animation-delay:${phase(3 + (i % 4), i * 1.7)}"></i>`).join("")}
        <i class="slm-shoot" style="animation-delay:${phase(11, 4)}"></i>
        <svg class="slm-hills" viewBox="0 0 400 60" preserveAspectRatio="none">
          <path d="M0 26C60 8 110 14 170 28S300 44 400 18V60H0Z" fill="#2a1f5c" opacity=".55"/>
          <path d="M0 42C70 26 130 40 200 46S330 34 400 42V60H0Z" fill="#1a1340"/>
        </svg>
        <svg width="0" height="0" style="position:absolute"><defs>
          <radialGradient id="slmFace" cx=".62" cy=".36" r=".75"><stop offset="0" stop-color="#fffbea"/><stop offset=".55" stop-color="#fbe9b7"/><stop offset="1" stop-color="#e9c583"/></radialGradient>
          <radialGradient id="slmShade" cx=".56" cy=".44" r=".56"><stop offset=".72" stop-color="#7a4b2a" stop-opacity="0"/><stop offset="1" stop-color="#7a4b2a" stop-opacity=".38"/></radialGradient>
          <radialGradient id="slmCrater" cx=".6" cy=".65" r=".6"><stop offset="0" stop-color="#f0dcae"/><stop offset="1" stop-color="#e2c792"/></radialGradient>
        </defs></svg>
      </div>
      <div class="slm-top">
        <div>
          <h2 class="cardTitle">Sueño</h2>
          <div class="slm-avg"><span class="slm-big">${avg ? fmtHours(avg) : "–"}</span><span class="slm-unit">${avg ? "horas<br>de promedio" : "sin noches<br>esta semana"}</span></div>
        </div>
        <button class="iconBtn slm-add" id="btnAddSleep" title="Registrar sueño" aria-label="Registrar sueño">＋</button>
      </div>
      <div class="slm-week">${nights.map(moonHtml).join("")}</div>
    </section>`;
}

// ── Animación ───────────────────────────────────────────────────────────────

const STEP = 120;   // ms entre una luna y la siguiente
const GROW = 1100;  // ms que tarda una luna en llenarse

let shown = null;   // lo último que la card terminó de mostrar
let anim = null;    // { key, from, to, start }
let watcher = null;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeBack = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;

/** Al salir del Home: la próxima vez las lunas vuelven a salir. */
export function resetSleepMoons() {
  shown = null;
  anim = null;
  watcher?.disconnect();
  watcher = null;
}

function paint(card, a, elapsed) {
  const first = !a.from;
  let turn = 0;
  card.querySelectorAll(".slm-night").forEach((el) => {
    const to = a.to.hours[el.dataset.date];
    const from = a.from?.hours[el.dataset.date] || 0;
    if (!first && from === to) return;
    const raw = clamp01((elapsed - turn++ * STEP) / GROW);
    const h = from + (to - from) * easeOut(raw);
    const f = litFraction(h);
    el.querySelector("clipPath path").setAttribute("d", moonPath(f));
    if (to > 0) el.querySelector(".slm-hrs").textContent = fmtHours(raw < 1 ? h : to);
    const glow = el.querySelector(".slm-glow");
    glow.style.setProperty("--f", f.toFixed(3));
    glow.style.scale = raw < 1 ? String(1 + 0.45 * Math.sin(Math.PI * raw)) : "";
    if (first) {
      const p = clamp01(raw * 1.8);
      el.style.opacity = raw < 1 ? String(p) : "";
      el.style.transform = raw < 1 ? `translateY(${(26 * (1 - easeBack(p))).toFixed(2)}px)` : "";
    }
  });
  const total = GROW + Math.max(0, turn - 1) * STEP;
  const p = clamp01(elapsed / total);
  const big = card.querySelector(".slm-big");
  if (a.to.avg) {
    const fromAvg = a.from?.avg || 0;
    big.textContent = p < 1 ? (fromAvg + (a.to.avg - fromAvg) * easeOut(p)).toFixed(1) : fmtHours(a.to.avg);
  }
  return p >= 1;
}

function run(card, a) {
  const tick = () => {
    if (anim !== a || !card.isConnected) return;
    if (paint(card, a, Math.max(0, performance.now() - a.start))) {
      shown = a.to;
      anim = null;
      return;
    }
    requestAnimationFrame(tick);
  };
  tick();
}

export function wireSleepMoons(root) {
  watcher?.disconnect();
  watcher = null;
  const card = root.querySelector("#homeSleepCard");
  if (!card) return;

  const to = { avg: Number(card.dataset.avg), hours: {} };
  card.querySelectorAll(".slm-night").forEach((el) => { to.hours[el.dataset.date] = Number(el.dataset.hours); });
  const key = JSON.stringify(to);

  if (typeof IntersectionObserver !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    shown = to;
    anim = null;
    return;
  }

  if (anim?.key !== key) {
    anim = shown && JSON.stringify(shown) === key ? null : { key, from: shown, to, start: null };
  }
  if (anim?.start != null) run(card, anim);
  else if (anim) paint(card, anim, 0);

  watcher = new IntersectionObserver((entries) => {
    const e = entries[entries.length - 1];
    card.classList.toggle("slm-off", !e.isIntersecting);
    if (anim && anim.start == null && e.intersectionRatio >= 0.4) {
      // Tras guardar una noche se espera a que termine de cerrarse el formulario
      anim.start = performance.now() + (anim.from ? 350 : 0);
      run(card, anim);
    }
  }, { threshold: [0, 0.4] });
  watcher.observe(card);
}
