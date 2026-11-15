// Water-Saver Planner — frontend-first React app (Vite + Leaflet).
import { useState, useEffect, useLayoutEffect, useRef, Component } from "react";
import { createPortal } from "react-dom";
import { MapContainer, TileLayer, Marker, Polygon, Polyline, CircleMarker, useMap, useMapEvents } from "react-leaflet";
import { searchKarnatakaPlace } from "./locationSearch.js";
import { IrrigationTracker, OfflineStatus, RainChart, SchemesDialog } from "./PlannerExtras.jsx";
import { fetchFieldWeather, getCachedFieldWeather, mergeWeatherIntoPlan } from "./weatherService.js";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import cropData from "./crops.json";
import cropMaturity from "./cropMaturity.json";
import { PLACES } from "./places.js";
import { PHOTOS, SOIL_PHOTOS, SOURCE_PHOTOS, CROP_PHOTOS, METHOD_PHOTOS } from "./photoAssets.js";
import { createLanguageController } from "./i18n.js";

/* ---------- data ---------- */
const CROP_LIST = cropData; // from crops.json: water_limit_cubic_meters is per acre for the season
const cropInfo = (name) => CROP_LIST.find((c) => c.crop === name);
const maturityFor = (name) => cropMaturity[name];
const harvestDate = (sowingDate, maturity, amount) => {
  if (!sowingDate || !maturity) return null;
  const [year, month, day] = sowingDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) return null;
  if (maturity.unit === "years") date.setUTCFullYear(date.getUTCFullYear() + amount);
  else date.setUTCDate(date.getUTCDate() + amount);
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
};
const inr = (value) => "₹" + Math.round(Number(value) || 0).toLocaleString("en-IN");
const NUM = (value) => Math.round(Number(value) || 0).toLocaleString("en-IN");
const INR = (value) => `₹${Math.round(Number(value) || 0).toLocaleString("en-IN")}`;
const VOLUME = (value) => { const n = Number(value); if (!Number.isFinite(n) || n < 0) return "—"; return n < 1 ? `${Math.round(n * 1000).toLocaleString("en-IN")} L` : `${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })} m³`; };
// [name, how it looks, how it feels in your hand, swatch class, Kannada name]
const SOILS = [
  ["Black cotton", "Dark grey to black. Deep cracks in the dry season.", "Sticky and slippery when wet. Hard, clay-like lumps when dry.", "sw-black", "ಕಪ್ಪು ಮಣ್ಣು"],
  ["Red", "Brick red or reddish brown, often dusty.", "Slightly gritty and crumbly. Leaves a red stain on your hands.", "sw-red", "ಕೆಂಪು ಮಣ್ಣು"],
  ["Laterite", "Rusty orange-brown with small reddish stones.", "Rough and stony. Lumps are hard and the soil does not stick together.", "sw-lat", "ಜಂಬಿಟ್ಟಿಗೆ ಮಣ್ಣು"],
  ["Sandy loam", "Light brown or pale yellow with visible loose grains.", "Soft and gritty. Runs through your fingers and barely holds a shape.", "sw-sand", "ಮರಳು ಮಿಶ್ರಿತ ಮಣ್ಣು"],
];
const SOURCES = [
  ["Borewell", "🕳️", "ಕೊಳವೆ ಬಾವಿ"], ["Canal", "🌊", "ಕಾಲುವೆ"], ["Rain-fed", "🌧️", "ಮಳೆ ಆಧಾರಿತ"], ["Farm pond", "🏞️", "ಕೃಷಿ ಹೊಂಡ"],
];
const pin = L.divIcon({ className: "pin", html: "<span></span>", iconSize: [28, 36], iconAnchor: [14, 34] });

/* ---------- map pieces ---------- */
function ClickToPlace({ onPick, boundaryMode = false, onBoundaryPoint = () => {} }) {
  useMapEvents({ click: (event) => { const lat = +event.latlng.lat.toFixed(5), lng = +event.latlng.lng.toFixed(5); if (boundaryMode) onBoundaryPoint(lat, lng); else onPick(lat, lng); } });
  return null;
}
// Moves the map only when a new GPS request arrives (target changes), never on ordinary re-renders.
function FlyTo({ position }) {
  const map = useMap();
  const latitude = position?.[0];
  const longitude = position?.[1];
  useEffect(() => {
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      map.flyTo([latitude, longitude], Math.max(map.getZoom(), 11), { duration: 0.8 });
    }
  }, [latitude, longitude, map]);
  return null;
}

/* ---------- small UI helpers ---------- */
function CountUp({ to }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf, t0;
    const step = (t) => {
      t0 = t0 ?? t;
      const p = Math.min(1, (t - t0) / 900);
      setV(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <>{v}</>;
}

// Interactive "try it" card on the landing page (uses the same crop data as the planner)
function Estimator({ go }) {
  const [name, setName] = useState(CROP_LIST[0].crop);
  const [ac, setAc] = useState(2);
  const c = cropInfo(name);
  const lo = c.water_limit_cubic_meters.min * ac, hi = c.water_limit_cubic_meters.max * ac;
  const per = c.water_limit_cubic_meters.max;
  const lvl = per <= 1800 ? 1 : per <= 2600 ? 2 : per <= 3600 ? 3 : per <= 6000 ? 4 : 5;
  const labels = ["Very low", "Low", "Medium", "High", "Very high"];
  const f0 = (v) => Math.round(v).toLocaleString("en-IN");
  const lakh = (v) => (v / 100).toLocaleString("en-IN", { maximumFractionDigits: 1 });
  return (
    <div className="est-card">
      <div className="est-in">
        <label className="field">Crop
          <select value={name} onChange={(e) => setName(e.target.value)}>{CROP_LIST.map((x) => <option key={x.crop}>{x.crop}</option>)}</select>
        </label>
        <div className="est-crop-photo"><img src={CROP_PHOTOS[name] || PHOTOS.field} alt={`${name} crop field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><span><b>{name}</b><small>Reference field photograph</small></span></div>
        <label className="field">Land size: <b>{ac} {ac === 1 ? "acre" : "acres"}</b>
          <input className="range" type="range" min="0.5" max="20" step="0.5" value={ac} onChange={(e) => setAc(+e.target.value)} style={{ "--pct": ((ac - 0.5) / 19.5) * 100 + "%" }} />
        </label>
        <p className="est-note">Just a guide. Your full plan also uses your soil, your local rain and the water you have.</p>
      </div>
      <div className="est-out">
        <small>This crop needs about</small>
        <strong key={name + ac}>{f0(lo)}–{f0(hi)} m³</strong>
        <p>That is about {lakh(lo)}–{lakh(hi)} lakh litres for the season.</p>
        <div className="thirst"><span>Thirst level</span>
          <div>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= lvl ? "on" : ""}><Ic n="💧" size={22} /></i>)}</div>
          <b>{labels[lvl - 1]}</b>
        </div>
        <button className="btn primary" onClick={() => go("plan")}>Plan my field</button>
      </div>
    </div>
  );
}

/* ---------- landing ---------- */
const ICONS = {
  "💧": <path d="M12 3s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.2 12 3 12 3z" />,
  "📍": <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  "🌾": <><path d="M12 21V8" /><path d="M12 8c-2.5 0-4-1.7-4-4 2.5 0 4 1.7 4 4zM12 8c2.5 0 4-1.7 4-4-2.5 0-4 1.7-4 4zM12 14c-2.5 0-4-1.7-4-4 2.5 0 4 1.7 4 4zM12 14c2.5 0 4-1.7 4-4-2.5 0-4 1.7-4 4z" /></>,
  "📏": <><rect x="3" y="8" width="18" height="8" rx="1.5" /><path d="M7 8v3M11 8v4M15 8v3M19 8v4" /></>,
  "🟫": <path d="M3 8l9-4 9 4-9 4-9-4zM3 12l9 4 9-4M3 16l9 4 9-4" />,
  "💰": <><circle cx="12" cy="12" r="9" /><path d="M9 8h6M9 11.5h6M9 8c4.5 0 4.5 5 0 5l4 4" /></>,
  "🗺️": <><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2z" /><path d="M9 4v14M15 6v14" /></>,
  "📝": <path d="M4 20h4L19 9l-4-4L4 16v4zM13 7l4 4" />,
  "📋": <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 3h6v3H9zM9 12h6M9 16h4" /></>,
  "⏱️": <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M10 2h4" /></>,
  "⛰️": <path d="M3 19l6-11 4 6 3-4 5 9H3z" />,
  "📊": <path d="M5 20V11M12 20V4M19 20v-6M3 20h18" />,
  "🌱": <><path d="M12 21v-9" /><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 14c0-3 2.5-5 6-5 0 3.5-2.5 5-6 5z" /></>,
  "🌧️": <><path d="M7 16a4 4 0 0 1 0-8 5 5 0 0 1 9.6 1.5A3.3 3.3 0 0 1 16.5 16H7z" /><path d="M8 19l-1 2M12 19l-1 2M16 19l-1 2" /></>,
  "🪙": <><circle cx="12" cy="12" r="9" /><path d="M9 8h6M9 11.5h6M9 8c4.5 0 4.5 5 0 5l4 4" /></>,
  "🌦️": <><path d="M7 16a4 4 0 0 1 0-8 5 5 0 0 1 9.6 1.5A3.3 3.3 0 0 1 16.5 16H7z" /><path d="M8 19l-1 2M12 19l-1 2M16 19l-1 2" /></>,
  "🧭": <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5 5-2z" /></>,
  "🌵": <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" /></>,
  "🕳️": <><path d="M12 3v8m0 0l-3-3m3 3l3-3" /><ellipse cx="12" cy="17" rx="7" ry="3.5" /></>,
  "🌊": <path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0" />,
  "🏞️": <><ellipse cx="12" cy="16" rx="9" ry="4.5" /><path d="M12 3s3.5 3.5 3.5 6a3.5 3.5 0 0 1-7 0C8.5 6.500 12 3 12 3z" /></>,
  "🍂": <path d="M5 19C5 10 10 5 20 5c0 10-5 15-13 15M5 19l8-8" />,
  "🪣": <path d="M5 8h14l-1.500 12h-11L5 8zM5 8a7 3 0 0 1 14 0" />,
  "☀️": <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M5 19l1.500-1.500M17.500 6.500L19 5" /></>,
  "🌤️": <path d="M7 18a4 4 0 0 1 0-8 5 5 0 0 1 9.600 1.500A3.300 3.300 0 0 1 16.500 18H7z" />,
  "✅": <><circle cx="12" cy="12" r="9" /><path d="M8 12.500l3 3 5-6" /></>,
  "ℹ️": <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.5" /></>,
  "⚠️": <path d="M12 3l10 18H2L12 3zM12 10v5M12 18v.5" />,
  "🚨": <><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.500v.5" /></>,
};
const strip = (k) => (k || "").replace(/\uFE0F/g, "");
const ICON_LOOKUP = Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [strip(k), v]));
const EMOJI = false; // use the matching SVG line icons for a consistent, readable interface
function Ic({ n: name, size = 22 }) {
  if (EMOJI) return <span className="emo" role="img" aria-hidden="true" style={{ fontSize: Math.round(size * 0.95) }}>{name}</span>;
  const body = ICON_LOOKUP[strip(name)];
  if (!body) return <span>{name}</span>;
  return <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
}

function Landscape() {
  return (
    <svg className="land" viewBox="0 0 1440 200" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path d="M0 90 C240 40 480 120 760 80 S1200 30 1440 80 V200 H0Z" fill="#17513a" />
      <path d="M0 130 C260 90 520 160 820 120 S1240 90 1440 125 V200 H0Z" fill="#2e8b57" />
      <path d="M0 165 C300 135 620 185 940 158 S1300 140 1440 160 V200 H0Z" fill="#9ccf7e" />
      {[90, 250, 420, 610, 820, 1010, 1190, 1340].map((x, i) => (
        <g key={x} className="stalk" style={{ animationDelay: `${i * 0.4}s` }}>
          <path d={`M${x} 190 V140`} stroke="#b8932a" strokeWidth="3" strokeLinecap="round" />
          {[[-6, 146], [6, 142], [-6, 135], [6, 131], [0, 124]].map(([dx, y]) => (
            <ellipse key={dx + "-" + y} cx={x + dx} cy={y} rx="3.500" ry="6.500" fill="#f0c43e" transform={`rotate(${dx * 3} ${x + dx} ${y})`} />
          ))}
        </g>
      ))}
      <path d="M0 188 C320 172 700 199 1040 184 S1340 178 1440 186 V200 H0Z" fill="#f4f7f1" />
    </svg>
  );
}

function HeroArt() {
  return (
    <svg viewBox="0 0 400 480" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#bfe3f0" /><stop offset="1" stopColor="#f7efc9" /></linearGradient>
        <linearGradient id="fld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4a9a4f" /><stop offset="1" stopColor="#245f33" /></linearGradient>
      </defs>
      <rect width="400" height="480" fill="url(#sky)" />
      <circle cx="285" cy="140" r="78" fill="#f6c445" opacity=".25" />
      <circle cx="285" cy="140" r="46" fill="#f6c445" />
      <path d="M0 290 C80 240 160 285 240 252 S360 232 400 262 V480 H0Z" fill="#a7d38a" />
      <path d="M0 330 C110 292 230 342 400 300 V480 H0Z" fill="#6fb064" />
      <path d="M0 362 H400 V480 H0Z" fill="url(#fld)" />
      {[-240, -160, -80, 0, 80, 160, 240, 320, 400, 480, 560, 640].map((x) => (
        <path key={x} d={`M200 362 L${x} 480`} stroke="#9fdc93" strokeWidth="2.500" opacity=".55" />
      ))}
      <g transform="translate(138 292)">
        <path d="M0 0c-11 0-17 7.500-17 16 0 12 17 29 17 29s17-17 17-29C17 7.500 11 0 0 0z" fill="#f2b53c" stroke="#0e3b2c" strokeWidth="3" />
        <circle cy="16" r="6.500" fill="#0e3b2c" />
      </g>
    </svg>
  );
}

function Landing({ go }) {
  const [atlasTab, setAtlasTab] = useState("crops");
  const atlas = {
    crops: [
      ["Ragi (Finger Millet)", "A resilient dryland crop", PHOTOS.fingerMillet],
      ["Jowar (Sorghum)", "A Karnataka staple", PHOTOS.jowar],
      ["Cotton", "Long-season field crop", PHOTOS.cotton],
      ["Groundnut", "Oilseed and pulse rotation", PHOTOS.groundnut],
    ],
    soils: [
      ["Black cotton", "Deep cracks when dry", PHOTOS.blackSoil],
      ["Red soil", "Crumbly, often well drained", PHOTOS.redSoil],
      ["Laterite", "Stony and iron-rich", PHOTOS.laterite],
      ["Sandy loam", "Loose texture, quicker drainage", PHOTOS.sandySoil],
    ],
    water: [
      ["Borewell", "Groundwater source", PHOTOS.borewell],
      ["Canal", "Shared surface-water supply", PHOTOS.canal],
      ["Rain-fed", "Seasonal rainfall", PHOTOS.field],
      ["Farm pond", "Runoff storage", PHOTOS.pond],
    ],
  };
  const atlasContent = atlas[atlasTab];
  const onMove = (event) => {
    if (event.pointerType === "touch") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const dx = (x - 0.5) * 22;
    const dy = (y - 0.5) * 18;
    const root = event.currentTarget;
    root.style.setProperty("--pointer-x", `${x * 100}%`);
    root.style.setProperty("--pointer-y", `${y * 100}%`);
    root.style.setProperty("--hero-photo-x", `${-dx * 0.28}px`);
    root.style.setProperty("--hero-photo-y", `${-dy * 0.28}px`);
    root.style.setProperty("--hero-side-x", `${dx * 0.34}px`);
    root.style.setProperty("--hero-side-y", `${dy * 0.3}px`);
    root.style.setProperty("--hero-note-x", `${-dx * 0.22}px`);
    root.style.setProperty("--hero-note-y", `${-dy * 0.2}px`);
  };
  const resetHeroParallax = (event) => {
    const root = event.currentTarget;
    ["--hero-photo-x", "--hero-photo-y", "--hero-side-x", "--hero-side-y", "--hero-note-x", "--hero-note-y"].forEach((name) => root.style.setProperty(name, "0px"));
    root.style.setProperty("--pointer-x", "72%");
    root.style.setProperty("--pointer-y", "40%");
  };
  useLayoutEffect(() => {
    const elements = [...document.querySelectorAll(".land-reveal")];
    if (!("IntersectionObserver" in window)) { elements.forEach((element) => element.classList.add("revealed")); return; }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("revealed"); observer.unobserve(entry.target); }
    }), { threshold: 0.12, rootMargin: "0px 0px -35px 0px" });
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
  return <div className="landing-page">
    <section className="land-hero" onPointerMove={onMove} onPointerLeave={resetHeroParallax}>
      <FarmPhoto src={PHOTOS.farmers} alt="Farmers working across an agricultural field in Karnataka" className="land-hero-photo" priority caption="Agriculture · Karnataka"/>
      <div className="land-hero-scrim"/>
      <div className="land-hero-grain" aria-hidden="true"/>
      <div className="land-hero-inner">
        <div className="land-hero-copy">
          <span className="land-kicker"><i/> FIELD WATER INTELLIGENCE · KARNATAKA</span>
          <h1>Plan with the land.<br/><em>Protect every drop.</em></h1>
          <p className="land-hero-lead">A field-first water planning workspace for farmers. Bring together your crop, soil, water sources and local rainfall outlook to see practical actions, estimated savings and investment priorities.</p>
          <div className="land-hero-actions">
            <button className="btn land-primary" onClick={() => go("plan")}>Build my field plan <span aria-hidden="true">↗</span></button>
            <button className="land-text-action" onClick={() => document.getElementById("land-method")?.scrollIntoView({ behavior: "smooth" })}>Explore the approach <span aria-hidden="true">↓</span></button>
          </div>
          <div className="land-proofline"><span><b>01</b> Map your land</span><span><b>02</b> Assess water</span><span><b>03</b> Prioritise action</span></div>
        </div>
        <aside className="land-hero-side" aria-label="Planner coverage">
          <div className="land-intel-card">
            <div className="land-intel-top"><span className="land-live-dot"/> FIELD PLANNING SYSTEM</div>
            <div className="land-intel-title">One field.<br/>A clearer season.</div>
            <div className="land-water-orbit" aria-hidden="true"><div className="land-orbit-ring ring-a"/><div className="land-orbit-ring ring-b"/><div className="land-orbit-core"><span>m³</span><small>WATER</small></div><i className="orbit-leaf leaf-a"/><i className="orbit-leaf leaf-b"/><i className="orbit-leaf leaf-c"/></div>
            <div className="land-intel-stats"><span><b>22</b><small>crop references</small></span><span><b>04</b><small>soil profiles</small></span><span><b>04</b><small>water sources</small></span></div>
            <div className="land-intel-foot"><span>Designed around Karnataka field conditions</span><span className="land-arrow">↗</span></div>
          </div>
          <div className="land-floating-note"><span className="land-note-icon">⌁</span><span><b>Season-aware planning</b><small>Rainfall · water demand · budget</small></span></div>
        </aside>
      </div>
      <div className="land-hero-bottom"><span>FIELD NOTES / 01</span><span>WATER-SAVER PLANNER</span><span>16° N — 17° N · KARNATAKA</span></div>
    </section>

    <section className="land-stat-rail land-reveal" aria-label="Planner coverage statistics">
      <div className="land-stat-intro"><span className="eyebrow">A PRACTICAL STARTING POINT</span><b>Built around the details<br/>that change a water plan.</b></div>
      <div><strong><CountUp to={22}/></strong><span>crop references</span></div>
      <div><strong><CountUp to={4}/></strong><span>soil profiles</span></div>
      <div><strong><CountUp to={4}/></strong><span>water-source types</span></div>
      <div><strong>01</strong><span>field-specific plan</span></div>
    </section>

    <section id="land-method" className="land-method-section land-reveal">
      <div className="land-section-heading"><div><span className="eyebrow">THE FIELD-FIRST METHOD</span><h2>Good decisions begin<br/><em>below the surface.</em></h2></div><p>Water planning is not only about the crop. Soil texture, storage, rainfall timing and the amount available to invest all change which action makes sense.</p></div>
      <div className="land-method-grid">
        <article className="land-method-card land-method-wide"><FarmPhoto src={PHOTOS.redSoil} alt="Red agricultural soil in a Karnataka field" className="land-method-image"/><div className="land-method-overlay"/><div className="land-method-copy"><span>01 / LAND CHARACTER</span><h3>Read the field<br/>before the forecast.</h3><p>Start with location, soil and a mapped field area—not a generic recommendation.</p></div><span className="land-method-mark">FIELD</span></article>
        <article className="land-method-card"><FarmPhoto src={PHOTOS.borewell} alt="Borewell pump and agricultural water pipes" className="land-method-image"/><div className="land-method-overlay"/><div className="land-method-copy"><span>02 / WATER ACCOUNT</span><h3>Know what<br/>water you can use.</h3><p>Bring your seasonal reserve and source measurements into one view.</p></div></article>
        <article className="land-method-card"><FarmPhoto src={PHOTOS.drip} alt="Drip irrigation and crop mulching" className="land-method-image"/><div className="land-method-overlay"/><div className="land-method-copy"><span>03 / FIELD ACTION</span><h3>Invest where<br/>it makes sense.</h3><p>Compare priority, estimated savings and cost before committing.</p></div></article>
      </div>
    </section>

    <section className="land-workflow-section land-reveal">
      <div className="land-section-heading compact"><div><span className="eyebrow">FROM FIELD TO FIELD PLAN</span><h2>A considered process.<br/><em>Not guesswork.</em></h2></div><button className="land-outline-action" onClick={() => go("plan")}>Start planning <span>↗</span></button></div>
      <div className="land-workflow-grid">
        <article><span className="land-step-no">01</span><FarmPhoto src={PHOTOS.field} alt="Aerial view of cultivated farmland" className="land-workflow-photo"/><div><h3>Locate the field</h3><p>Drop a pin, use GPS or draw separate plot boundaries. The mapped area is an estimate, not a cadastral survey.</p></div></article>
        <article><span className="land-step-no">02</span><FarmPhoto src={PHOTOS.fingerMillet} alt="Finger millet crop field" className="land-workflow-photo"/><div><h3>Describe the season</h3><p>Choose a crop, describe soil and water sources, and enter the seasonal reserve and investment budget.</p></div></article>
        <article><span className="land-step-no">03</span><FarmPhoto src={PHOTOS.pond} alt="Farm pond for agricultural water storage" className="land-workflow-photo"/><div><h3>Prioritise action</h3><p>Review water demand, rainfall signals, affordable actions and measures that may need more capital.</p></div></article>
      </div>
    </section>

    <section className="land-atlas-section land-reveal">
      <div className="land-atlas-head"><div><span className="eyebrow">FIELD REFERENCE ATLAS</span><h2>Explore the building blocks<br/><em>of your farm plan.</em></h2></div><p>Browse common crop, soil and water-source references used in the planner.</p></div>
      <div className="land-atlas-tabs" role="tablist" aria-label="Field reference categories">
        <button type="button" role="tab" aria-selected={atlasTab === "crops"} className={atlasTab === "crops" ? "active" : ""} onClick={() => setAtlasTab("crops")}>Crop gallery</button>
        <button type="button" role="tab" aria-selected={atlasTab === "soils"} className={atlasTab === "soils" ? "active" : ""} onClick={() => setAtlasTab("soils")}>Soil profiles</button>
        <button type="button" role="tab" aria-selected={atlasTab === "water"} className={atlasTab === "water" ? "active" : ""} onClick={() => setAtlasTab("water")}>Water systems</button>
      </div>
      <div className="land-atlas-grid" key={atlasTab} role="tabpanel">
        {atlasContent.map(([title, detail, photo], index) => <article className="land-atlas-card" key={title} style={{ "--card-index": index }}><FarmPhoto src={photo} alt={title} className="land-atlas-photo"/><div><small>0{index + 1} / REFERENCE</small><h3>{title}</h3><p>{detail}</p></div><span className="land-atlas-arrow">↗</span></article>)}
      </div>
      <div className="land-atlas-foot"><span>Reference information helps structure a plan; local crop variety, season and field conditions still matter.</span><button className="land-text-dark" onClick={() => go("plan")}>Use these references in the planner ↗</button></div>
    </section>

    <section className="land-estimator-section land-reveal">
      <div className="land-estimator-heading"><span className="eyebrow">A QUICK SEASONAL CHECK</span><h2>See how crop choice<br/><em>changes water demand.</em></h2><p>Try a simple crop-and-area estimate before entering full field details.</p></div>
      <Estimator go={go}/>
    </section>

    <section className="land-journal-band land-reveal">
      <FarmPhoto src={PHOTOS.paddy} alt="Irrigation channel through a cultivated field" className="land-journal-photo"/>
      <div className="land-journal-content"><span className="eyebrow">AFTER THE PLAN · FIELD JOURNAL</span><h2>Plan the season.<br/><em>Record what happens.</em></h2><p>Your Latest Plan models possible actions. The Farm Journal records actual irrigation—dates, quantities, methods and field observations—so recommendations and real-world activity stay distinct.</p><button className="land-light-action" onClick={() => go("journal")}>Explore the Farm Journal <span>↗</span></button></div>
    </section>

    <section className="land-final-cta land-reveal">
      <div><span className="eyebrow">YOUR NEXT FIELD DECISION</span><h2>Make the water you have<br/><em>work harder this season.</em></h2><p>Build a plan around your field conditions, not a one-size-fits-all checklist.</p></div>
      <button className="btn land-primary" onClick={() => go("plan")}>Start your field plan <span aria-hidden="true">↗</span></button>
      <div className="land-cta-stamp"><span>WATER</span><b>·</b><span>SOIL</span><b>·</b><span>CROP</span><b>·</b><span>SEASON</span></div>
    </section>
  </div>;
}
/* ---------- planner ---------- */
function polygonAreaAcres(points = []) {
  if (points.length < 3) return 0;
  const radius = 6378137;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const current = points[i], next = points[(i + 1) % points.length];
    const lat1 = current[0] * Math.PI / 180, lat2 = next[0] * Math.PI / 180;
    const deltaLng = (next[1] - current[1]) * Math.PI / 180;
    total += deltaLng * (2 + Math.sin(lat1) + Math.sin(lat2));
  }
  const squareMetres = Math.abs(total * radius * radius / 2);
  return squareMetres / 4046.8564224;
}

const normalizePlots = (data = {}) => {
  if (Array.isArray(data.boundaries)) return data.boundaries.map((plot, index) => {
    const points = Array.isArray(plot.points) ? plot.points : [];
    return { id: plot.id || `plot-${index + 1}`, name: plot.name || `Plot ${index + 1}`, points, center: Array.isArray(plot.center) ? plot.center : (points[0] || null), complete: typeof plot.complete === "boolean" ? plot.complete : points.length >= 3 };
  });
  return Array.isArray(data.boundary) && data.boundary.length ? [{ id: "legacy-plot-1", name: "Plot 1", points: data.boundary, center: data.boundary[0] || null, complete: data.boundary.length >= 3 }] : [];
};
function distanceMetres(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  const rad = (value) => value * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}
function FarmPhoto({ src, alt, className = "", caption = "", priority = false }) {
  return <figure className={`farm-photo ${className}`}>
    <img src={src} alt={alt} loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"} decoding="async" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1" && src !== PHOTOS.field) { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else { img.style.display = "none"; img.parentElement?.classList.add("photo-fallback"); } }} />
    {caption && <figcaption>{caption}</figcaption>}
  </figure>;
}

function Planner({ form, setForm, go, onGenerate, generating, generationError, language = "en" }) {
  const [gpsState, setGpsState] = useState("idle");
  const [gpsAccuracy, setGpsAccuracy] = useState(form.gpsAccuracyM || null);
  const [drawingPlotId, setDrawingPlotId] = useState("");
  const boundaryMode = Boolean(drawingPlotId);
  const [boundaryMessage, setBoundaryMessage] = useState("");
  const [showCropGallery, setShowCropGallery] = useState(false);
  const [cropSearch, setCropSearch] = useState("");
  const [placeMsg, setPlaceMsg] = useState("");
  const [searching, setSearching] = useState(false);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const selectedSources = Array.isArray(form.sources) && form.sources.length ? form.sources : (form.waterSource ? [form.waterSource] : []);
  const toggleSource = (name) => setForm((current) => {
    const currentSources = Array.isArray(current.sources) && current.sources.length ? current.sources : (current.waterSource ? [current.waterSource] : []);
    const nextSources = currentSources.includes(name) ? currentSources.filter((item) => item !== name) : [...currentSources, name];
    return { ...current, sources: nextSources, waterSource: nextSources[0] || "" };
  });
  const updateNested = (group, key, value) => setForm((current) => ({ ...current, [group]: { ...(current[group] || {}), [key]: value } }));
  const numericLat = Number(form.lat), numericLng = Number(form.lng);
  const pos = form.lat != null && form.lng != null && Number.isFinite(numericLat) && Number.isFinite(numericLng) ? [numericLat, numericLng] : null;
  const boundaries = normalizePlots(form);
  const activePlot = boundaries.find((plot) => plot.id === form.activeBoundaryId) || null;
  const activePlotPoints = activePlot?.points || [];
  useEffect(() => {
    if (drawingPlotId && form.activeBoundaryId !== drawingPlotId) {
      setDrawingPlotId("");
      setBoundaryMessage("Drawing paused because a different saved plot was selected. Resume only on the matching plot.");
    }
  }, [form.activeBoundaryId, drawingPlotId]);
  const activePlotAcres = polygonAreaAcres(activePlotPoints);
  const mappedTotalAcres = boundaries.reduce((sum, plot) => sum + polygonAreaAcres(plot.points), 0);
  const mapTarget = pos;
  const landUnit = form.landUnit || "acres";
  const displayedArea = form.acres === "" ? "" : Number(form.acres) / (landUnit === "hectares" ? 2.47105381 : 1);
  const setDisplayedArea = (value) => setForm((current) => ({ ...current, acres: value === "" ? "" : String(Number(value) * (landUnit === "hectares" ? 2.47105381 : 1)) }));
  const pick = (lat, lng) => {
    const movedAway = activePlot?.center && distanceMetres(activePlot.center, [lat, lng]) > 30;
    setDrawingPlotId("");
    setForm((current) => ({ ...current, lat, lng, place: "", ...(movedAway ? { activeBoundaryId: "" } : {}) }));
    if (drawingPlotId || movedAway) setBoundaryMessage("Location changed. The previous plot is safely paused. Choose Start new plot here; existing boundaries will never be joined.");
  };
  const updateManualCoordinate = (key, rawValue) => {
    const value = rawValue === "" ? null : Number(rawValue);
    setDrawingPlotId("");
    setForm((current) => ({ ...current, [key]: value }));
    if (boundaryMode) setBoundaryMessage("Drawing paused while coordinates are being edited. The selected plot will be checked when you finish editing.");
  };
  const commitManualLocationChange = () => {
    const currentLat = form.lat == null || form.lat === "" ? NaN : Number(form.lat);
    const currentLng = form.lng == null || form.lng === "" ? NaN : Number(form.lng);
    if (!activePlot?.center || !Number.isFinite(currentLat) || !Number.isFinite(currentLng)) return;
    if (distanceMetres(activePlot.center, [currentLat, currentLng]) > 30) {
      setForm((current) => ({ ...current, activeBoundaryId: "" }));
      setBoundaryMessage("Coordinates moved to another location. The old plot remains separate. Start a new plot here before drawing a boundary.");
    }
  };
  const startNewPlot = () => {
    if (!pos) { setBoundaryMessage("Set a field location first using the map, place search or GPS. Then start a separate plot."); return; }
    const currentPlots = normalizePlots(form);
    const id = `plot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const number = currentPlots.length + 1;
    const plot = { id, name: `Plot ${number}`, points: [], center: [...pos], complete: false };
    setForm((current) => ({ ...current, boundaries: [...normalizePlots(current), plot], activeBoundaryId: id, boundary: [] }));
    setDrawingPlotId(id); setBoundaryMessage(`Drawing Plot ${number}. All new points will belong only to this plot.`);
  };
  const addBoundaryPoint = (lat, lng) => {
    if (!drawingPlotId) { setBoundaryMessage("Select a plot and choose Continue drawing, or start a new plot before adding boundary points."); return; }
    const target = boundaries.find((plot) => plot.id === drawingPlotId);
    if (!target || form.activeBoundaryId !== drawingPlotId) { setDrawingPlotId(""); setBoundaryMessage("Drawing stopped because the selected plot changed. Select the plot and resume it explicitly."); return; }
    const point = [lat, lng];
    const anchor = target.center || target.points[0];
    const lastPoint = target.points[target.points.length - 1];
    if (target.points.some((existing) => distanceMetres(existing, point) < 2)) {
      setBoundaryMessage("That point is almost on top of an existing point. Tap a little farther along the field edge.");
      return;
    }
    if (anchor && target.points.length >= 1 && distanceMetres(anchor, point) > 2000) {
      setDrawingPlotId("");
      setBoundaryMessage("This point is more than 2 km from this plot centre. Drawing has paused to prevent separate locations being joined. Change location and start a new plot.");
      return;
    }
    if (lastPoint && distanceMetres(lastPoint, point) > 750) {
      setDrawingPlotId("");
      setBoundaryMessage("This point is over 750 m from the previous point. Drawing has paused so a distant field cannot be joined by mistake. Start a separate plot for another location.");
      return;
    }
    setForm((current) => {
      const plots = normalizePlots(current);
      if (current.activeBoundaryId !== drawingPlotId) return current;
      return { ...current, boundaries: plots.map((plot) => plot.id === drawingPlotId ? { ...plot, center: plot.center || point, complete: false, points: [...plot.points, point] } : plot), boundary: [] };
    });
  };
  const choosePlot = (id) => {
    const plot = boundaries.find((item) => item.id === id);
    setDrawingPlotId("");
    setForm((current) => ({ ...current, activeBoundaryId: id, ...(plot?.center ? { lat: plot.center[0], lng: plot.center[1] } : {}) }));
    setBoundaryMessage(plot ? `${plot.name} selected. Resume drawing only when you are at this field location.` : "");
  };
  const updateActivePlot = (updater) => {
    const activeId = form.activeBoundaryId;
    if (!activeId) return;
    setForm((current) => ({ ...current, boundaries: normalizePlots(current).map((plot) => plot.id === activeId ? updater(plot) : plot), boundary: [] }));
  };
  const finishPlot = () => {
    if (!activePlot || activePlotPoints.length < 3) { setBoundaryMessage("Add at least three points to complete this plot. It remains separate from every other location."); return; }
    updateActivePlot((plot) => ({ ...plot, complete: true }));
    setDrawingPlotId(""); setBoundaryMessage(`${activePlot.name} saved with ${activePlotPoints.length} boundary points.`);
  };
  const undoBoundaryPoint = () => updateActivePlot((plot) => ({ ...plot, points: plot.points.slice(0, -1), complete: false }));
  const clearActivePlot = () => { if (!activePlot) return; updateActivePlot((plot) => ({ ...plot, points: [], complete: false })); setDrawingPlotId(activePlot.id); setBoundaryMessage("Current plot cleared. Tap the map to redraw this plot."); };
  const removePlot = (plotId = activePlot?.id) => {
    const removed = boundaries.find((plot) => plot.id === plotId);
    if (!removed) return;
    const remaining = boundaries.filter((plot) => plot.id !== plotId);
    const nextActive = remaining[0] || null;
    setDrawingPlotId("");
    setForm((current) => ({ ...current, boundaries: normalizePlots(current).filter((plot) => plot.id !== plotId), activeBoundaryId: nextActive?.id || "", ...(nextActive?.center ? { lat: nextActive.center[0], lng: nextActive.center[1] } : {}), boundary: [] }));
    setBoundaryMessage(`${removed.name} removed. Other plots are unchanged.`);
  };
  const removeActivePlot = () => removePlot(activePlot?.id);
  const useGps = () => {
    setDrawingPlotId("");
    if (!navigator.geolocation) { setGpsState("denied"); return; }
    setGpsState("loading");
    navigator.geolocation.getCurrentPosition((position) => {
      const lat = +position.coords.latitude.toFixed(5), lng = +position.coords.longitude.toFixed(5);
      const accuracy = Math.round(position.coords.accuracy || 0);
      const movedAway = activePlot?.center && distanceMetres(activePlot.center, [lat, lng]) > 30;
      setForm((current) => ({ ...current, lat, lng, place: "My GPS location", gpsAccuracyM: accuracy, ...(movedAway ? { activeBoundaryId: "" } : {}) }));
      if (movedAway) setBoundaryMessage("GPS found a different location. Your previous plot remains saved separately. Start a new plot here.");
      setGpsAccuracy(accuracy); setGpsState("idle");
    }, () => setGpsState("denied"), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  };
  const choosePlace = (name, lat, lng) => {
    const movedAway = activePlot?.center && distanceMetres(activePlot.center, [lat, lng]) > 30;
    setDrawingPlotId("");
    setForm((current) => ({ ...current, place: name, lat, lng, ...(movedAway ? { activeBoundaryId: "" } : {}) }));
    setPlaceMsg("");
    if (boundaryMode || movedAway) setBoundaryMessage("Location changed. The previous plot remains separate. Start a new plot here to map this location.");
  };
  const matchPlace = (query, exact) => PLACES.find((place) => exact ? place[0].toLowerCase() === query : place[0].toLowerCase().startsWith(query));
  const onPlace = (value) => { set("place", value); const match = matchPlace(value.trim().toLowerCase(), true); if (match) choosePlace(match[0], match[1], match[2]); };
  const findPlace = async () => {
    const query = form.place.trim(); if (!query) return;
    const known = matchPlace(query.toLowerCase(), true) || matchPlace(query.toLowerCase(), false);
    if (known) return choosePlace(known[0], known[1], known[2]);
    setSearching(true); setPlaceMsg("");
    try {
      const match = await searchKarnatakaPlace(query);
      if (match) choosePlace(query, match.lat, match.lng);
      else setPlaceMsg("We could not find that place in Karnataka. Check the spelling or tap the map.");
    } catch (error) { setPlaceMsg(error?.message || "Could not search right now. Check your internet, or tap the map."); }
    finally { setSearching(false); }
  };
  const validLat = pos && Number.isFinite(pos[0]) && pos[0] >= 11 && pos[0] <= 19;
  const validLng = pos && Number.isFinite(pos[1]) && pos[1] >= 73 && pos[1] <= 79;
  const locationValid = validLat && validLng;
  const borewellTouched = [form.borewell?.dia, form.borewell?.depth, form.borewell?.fill].some((value) => value != null && String(value).trim() !== "");
  const pondTouched = [form.pond?.len, form.pond?.brd, form.pond?.dep, form.pond?.fill].some((value) => value != null && String(value).trim() !== "");
  const borewellIncomplete = selectedSources.includes("Borewell") && borewellTouched && (!(Number(form.borewell?.dia) > 0) || !(Number(form.borewell?.depth) > 0) || form.borewell?.fill === "" || form.borewell?.fill == null || !Number.isFinite(Number(form.borewell?.fill)) || Number(form.borewell?.fill) < 0 || Number(form.borewell?.fill) > 100);
  const pondIncomplete = selectedSources.includes("Farm pond") && pondTouched && (!(Number(form.pond?.len) > 0) || !(Number(form.pond?.brd) > 0) || !(Number(form.pond?.dep) > 0) || form.pond?.fill === "" || form.pond?.fill == null || !Number.isFinite(Number(form.pond?.fill)) || Number(form.pond?.fill) < 0 || Number(form.pond?.fill) > 100);
  const missing = [
    !form.crop && "crop", !(Number(form.acres) >= 0.1) && "land size (at least 0.1 acres)", !form.soil && "soil type",
    !selectedSources.length && "at least one water source", !locationValid && "valid Karnataka field location",
    (form.budget === "" || form.budget == null || !Number.isFinite(Number(form.budget)) || Number(form.budget) < 0) && "investment budget",
    form.reserveM3 !== "" && !(Number(form.reserveM3) >= 0) && "valid water reserve",
    borewellIncomplete && "complete borewell measurements or clear them",
    pondIncomplete && "complete farm-pond measurements or clear them",
  ].filter(Boolean);
  const totalReq = 6;
  const completed = totalReq - [!form.crop, !(Number(form.acres) >= 0.1), !form.soil, !selectedSources.length, !locationValid, form.budget === "" || form.budget == null || !(Number(form.budget) >= 0)].filter(Boolean).length;
  const pct = Math.round(completed / totalReq * 100);
  const useBoundaryArea = (area) => { if (area > 0) { setForm((current) => ({ ...current, acres: String(Number(area.toFixed(2))), landUnit: "acres" })); setDrawingPlotId(""); setBoundaryMessage(`Applied ${area.toFixed(2)} acres to the land-size field.`); } };

  return <div className="planner">
    {generating && createPortal(<div className="planning-screen" role="status" aria-live="polite"><div className="planning-screen-card"><div className="planning-orbit"><span/><i/><b/></div><span className="eyebrow">PREPARING YOUR PLAN</span><h2>Checking your farm details</h2><p>Preparing water and budget recommendations for your field.</p><div className="planning-progress"><i/></div><small>Please keep this tab open.</small></div></div>, document.body)}
    <div className="ptitle"><h1>Plan my field</h1><p>Mark your field, describe your farm and get a water plan. Your entries are saved in this browser and sent to the planning service to prepare your result.</p><div className="prog" aria-label="Form progress"><div className="pbar"><i style={{ width: pct + "%" }} /></div><span>{pct}% required details</span></div>
    </div>
    <section className="planner-field-brief">
      <div className="planner-field-image"><img src={PHOTOS.field} alt="Agricultural fields in Karnataka" loading="lazy"/><span className="image-chip">KARNATAKA · FIELD INTELLIGENCE</span></div>
      <div className="planner-field-copy"><span className="eyebrow">SEASONAL WATER OPERATIONS</span><h2>Build a field plan from the ground up.</h2><p>Map the land, describe crop and soil conditions, then compare water demand, storage and investment priorities in one planning view.</p><div className="planner-brief-stats"><span><b>22</b><small>crop references</small></span><span><b>4</b><small>soil profiles</small></span><span><b>3</b><small>planning stages</small></span></div></div>
    </section>
    <div className="panel map-panel">
      <div className="phead"><span className="pnum">1</span><div><h2>Where is your field?</h2><p>Pin the field centre or draw its boundary to estimate acreage.</p></div></div>
      <div className="plot-toolbar">
        <div className="plot-select-wrap"><label htmlFor="active-plot">Active plot</label><select id="active-plot" value={activePlot?.id || ""} onChange={(event) => choosePlot(event.target.value)} disabled={!boundaries.length}><option value="">No plot mapped</option>{boundaries.map((plot, index) => <option key={plot.id} value={plot.id}>{plot.name || `Plot ${index + 1}`} · {plot.points.length} points</option>)}</select></div>
        <button type="button" className="btn primary" onClick={startNewPlot}>＋ Start new plot here</button>
        {boundaryMode ? <button type="button" className="btn secondary" onClick={() => { setDrawingPlotId(""); setBoundaryMessage(`${activePlot?.name || "Plot"} drawing paused. Change the map location, then start a separate plot.`); }}>Pause drawing</button> : <button type="button" className="btn secondary" disabled={!activePlot} onClick={() => { if (activePlot) { setDrawingPlotId(activePlot.id); setBoundaryMessage(`Resuming ${activePlot.name}. Only this plot will receive new points.`); } }}>Continue drawing</button>}
        <button type="button" className="btn secondary" disabled={!activePlot || activePlotPoints.length < 3} onClick={finishPlot}>Finish plot</button>
        <button type="button" className="btn secondary" disabled={!activePlotPoints.length} onClick={undoBoundaryPoint}>Undo point</button>
      </div>
      {boundaryMode && <p className="helper-message plot-mode-note"><b>Drawing {activePlot?.name}.</b> Tap around this field only. To map another location, pause, change the location and start a new plot. Boundaries are never joined.</p>}
      {boundaryMessage && <p className="helper-message" role="status">{boundaryMessage}</p>}
      <div className="plot-summary-grid">{boundaries.map((plot, index) => { const area = polygonAreaAcres(plot.points); return <article className={`plot-summary ${plot.id === activePlot?.id ? "selected" : ""}`} key={plot.id}><button className="plot-summary-select" type="button" onClick={() => choosePlot(plot.id)}><span className={`plot-dot plot-color-${index % 5}`}/><b>{plot.name || `Plot ${index + 1}`}</b><small>{plot.points.length} points · {plot.complete ? "Boundary saved" : "Draft boundary"} · {area >= 0.01 ? `${area.toFixed(2)} acres` : "area pending"}</small></button><button className="plot-delete" type="button" onClick={() => removePlot(plot.id)} aria-label={`Remove ${plot.name}`}>×</button></article>; })}{!boundaries.length && <p className="micro-note">No boundary drawn yet. Use “Start new plot here” to map the first field.</p>}</div>
      {activePlot && <div className="plot-area-actions"><span>Selected area: <b>{activePlotAcres.toFixed(2)} acres</b> <small>{activePlot.complete ? "Finished boundary" : "Draft · finish boundary to apply"}</small></span><button className="btn secondary compact" type="button" disabled={!activePlot.complete || activePlotAcres <= 0} onClick={() => useBoundaryArea(activePlotAcres)}>Use selected plot area</button><button className="text-button" type="button" disabled={!activePlotPoints.length} onClick={clearActivePlot}>Clear selected plot</button><button className="text-button danger-text" type="button" disabled={!activePlot} onClick={removeActivePlot}>Remove plot</button></div>}
      <div className="mapbox">
        <MapContainer center={pos || [15.9, 75.9]} zoom={pos ? 12 : 7} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
          <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>
          <ClickToPlace onPick={pick} boundaryMode={boundaryMode} onBoundaryPoint={addBoundaryPoint}/><FlyTo position={mapTarget}/>
          {pos && <Marker position={pos} icon={pin} draggable eventHandlers={{ dragend: (event) => { const point = event.target.getLatLng(); pick(+point.lat.toFixed(5), +point.lng.toFixed(5)); }}}/>}
          {boundaries.map((plot, index) => {
            const color = ["#d18b19", "#246ca8", "#9b5eaa", "#188a71", "#c24f45"][index % 5];
            const fill = ["#edc75e", "#79b8df", "#d0a4db", "#83cfb5", "#e39a91"][index % 5];
            const active = plot.id === activePlot?.id;
            if (plot.complete && plot.points.length >= 3) return <Polygon key={plot.id} positions={plot.points} pathOptions={{ color, fillColor: fill, fillOpacity: active ? 0.32 : 0.18, weight: active ? 4 : 2, opacity: active ? 1 : 0.78 }} />;
            if (plot.points.length >= 1) return <Polyline key={plot.id} positions={plot.points} pathOptions={{ color, weight: active ? 4 : 2, dashArray: "6 6", opacity: active ? 1 : 0.7 }} />;
            return null;
          })}
          {boundaries.map((plot, plotIndex) => plot.points.map((point, pointIndex) => <CircleMarker key={`${plot.id}-${pointIndex}`} center={point} radius={plot.id === activePlot?.id ? 6 : 4} pathOptions={{ color: "#fff", weight: 2, fillColor: ["#d18b19", "#246ca8", "#9b5eaa", "#188a71", "#c24f45"][plotIndex % 5], fillOpacity: 1 }} />))}
        </MapContainer>
        {!pos && <div className="map-hint">Tap the map to place your field marker</div>}
        {pos && <div className="coord-chip">⌖ {form.place ? `${form.place} · ` : ""}{Number(pos[0]).toFixed(4)}, {Number(pos[1]).toFixed(4)}</div>}
      </div>
      <div className="locrow"><button className="btn gps" onClick={useGps} disabled={gpsState === "loading"}>{gpsState === "loading" ? "Finding you…" : "Use my GPS location"}</button>
        <label className="placebox">Your location<div className="placeline"><input list="kplaces" value={form.place} onChange={(event) => onPlace(event.target.value)} onKeyDown={(event) => event.key === "Enter" && findPlace()} placeholder="Type a town or district in Karnataka" autoComplete="off"/><button type="button" className="btn find" onClick={findPlace} disabled={searching}>{searching ? "Searching…" : "Find"}</button></div><datalist id="kplaces">{PLACES.map((place) => <option key={place[0]} value={place[0]}/>)}</datalist></label>
      </div>
      {gpsState === "denied" && <p className="err">Location permission is unavailable. Enter a place or tap the map instead.</p>}
      {gpsAccuracy && <p className="micro-note">GPS accuracy reported by your device: approximately {gpsAccuracy} metres. Move the pin if needed.</p>}
      {placeMsg && <p className="err">{placeMsg}</p>}
      <div className="coords"><label>Latitude<input inputMode="decimal" value={form.lat ?? ""} onChange={(event) => updateManualCoordinate("lat", event.target.value)} onBlur={commitManualLocationChange} placeholder="16.83"/></label><label>Longitude<input inputMode="decimal" value={form.lng ?? ""} onChange={(event) => updateManualCoordinate("lng", event.target.value)} onBlur={commitManualLocationChange} placeholder="75.71"/></label></div>
      {pos && !locationValid && <p className="err">This pin is outside the approximate Karnataka planning area (about 11–19° N, 73–79° E). Move it to your field in Karnataka.</p>}
      {boundaries.length > 0 && <p className="est">Combined mapped area across {boundaries.length} separate plot{boundaries.length === 1 ? "" : "s"}: <b>{mappedTotalAcres.toFixed(2)} acres</b>. Each plot is calculated separately. Use only the selected plot area for its local plan; this is not a cadastral survey.</p>}
    </div>

    <div className="panel form-panel">
      <div className="phead"><span className="pnum">2</span><div><h2>Tell us about your farm</h2><p>Choose every source you use. Add measurements where you know them so the estimate can be more useful.</p></div></div>
      <div className="crop-picker-head"><label className="field crop-native-select">Crop<select value={form.crop} onChange={(event) => set("crop", event.target.value)}><option value="">Choose a crop</option>{CROP_LIST.map((crop) => <option key={crop.crop}>{crop.crop}</option>)}</select></label><button type="button" className="btn secondary crop-browse-toggle" aria-expanded={showCropGallery} onClick={() => setShowCropGallery((value) => !value)}>{showCropGallery ? "Hide crop photos" : "Browse crop photos"}</button></div>
      {showCropGallery && <section className="crop-gallery-panel"><div className="crop-gallery-top"><div><b>Choose your crop</b><small>Tap a real field photograph to select it.</small></div><input aria-label="Search crops" value={cropSearch} onChange={(event) => setCropSearch(event.target.value)} placeholder="Search 22 crops…"/></div><div className="crop-photo-grid">{CROP_LIST.filter((crop) => crop.crop.toLowerCase().includes(cropSearch.toLowerCase())).map((crop) => <button type="button" key={crop.crop} className={`crop-photo-option${form.crop === crop.crop ? " selected" : ""}`} onClick={() => { set("crop", crop.crop); setShowCropGallery(false); setCropSearch(""); }}><img src={CROP_PHOTOS[crop.crop] || PHOTOS.field} alt={`${crop.crop} field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><span><b>{crop.crop}</b><small>{NUM(crop.water_limit_cubic_meters.min)}–{NUM(crop.water_limit_cubic_meters.max)} m³/ac</small></span></button>)}</div>{!CROP_LIST.some((crop) => crop.crop.toLowerCase().includes(cropSearch.toLowerCase())) && <p className="micro-note">No crops match that search.</p>}</section>}
      {form.crop && <div className="crop-photo-preview"><img src={CROP_PHOTOS[form.crop] || PHOTOS.field} alt={`${form.crop} crop field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><div><small>SELECTED CROP</small><b>{form.crop}</b><span>Reference photograph · confirm variety and season locally</span></div></div>}
      {cropInfo(form.crop) && <p className="est crop-hint">Reference water need: <b>{cropInfo(form.crop).water_limit_cubic_meters.min.toLocaleString("en-IN")}–{cropInfo(form.crop).water_limit_cubic_meters.max.toLocaleString("en-IN")} m³</b> per acre for the season. This is a seasonal reference range from the crop guide.</p>}
      <div className="field-grid"><label className="field">Crop variety (optional)<input value={form.cropVariety || ""} onChange={(event) => set("cropVariety", event.target.value)} placeholder="e.g. local variety"/><small className="hintline">Kept with this field profile on this device.</small></label><label className="field">Sowing date (optional)<input type="date" value={form.sowingDate || ""} onChange={(event) => set("sowingDate", event.target.value)}/><small className="hintline">Local planning note only.</small></label></div>
      <label className="field">Land size <div className="area-input"><input type="number" min="0.1" step="0.1" value={displayedArea} onChange={(event) => setDisplayedArea(event.target.value)} placeholder={landUnit === "acres" ? "e.g. 3" : "e.g. 1.2"}/><select value={landUnit} onChange={(event) => set("landUnit", event.target.value)}><option value="acres">Acres</option><option value="hectares">Hectares</option></select></div><small className="hintline">Stored in the plan in acres: {Number(form.acres) > 0 ? `${Number(form.acres).toFixed(2)} acres` : "enter a field size"}.</small></label>
      <fieldset className="field"><legend>Soil type</legend><div className="choices">{SOILS.map(([name, look, feel, sw, kannada]) => <button type="button" key={name} className={`choice soil soil-photo-choice${form.soil === name ? " on" : ""}`} aria-pressed={form.soil === name} onClick={() => set("soil", name)}><span className={`swatch ${sw}`} aria-hidden="true"/><img className="choice-photo" src={SOIL_PHOTOS[name]} alt={`${name} soil photograph`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><span className="ctext"><b>{name} <em className="kn">{kannada}</em></b><small><i>Looks:</i> {look}</small><small><i>Feels:</i> {feel}</small></span></button>)}</div></fieldset>
      <fieldset className="field"><legend>Water sources <em>Choose all that apply</em></legend><div className="choices four">{SOURCES.map(([name, icon, kannada]) => <button type="button" key={name} className={`choice center source-photo-choice${selectedSources.includes(name) ? " on" : ""}`} aria-pressed={selectedSources.includes(name)} onClick={() => toggleSource(name)}><img className="source-choice-photo" src={SOURCE_PHOTOS[name]} alt={`${name} water source`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><span className="ico"><Ic n={icon} size={23}/></span><i className="tick" aria-hidden="true"/><b>{name}</b><small className="kn">{kannada}</small></button>)}</div></fieldset>
      {selectedSources.includes("Borewell") && <section className="source-detail"><div className="source-detail-head"><img src={SOURCE_PHOTOS.Borewell} alt="Borewell" loading="lazy" onError={(event) => { event.currentTarget.src = PHOTOS.field; }}/><div><b>Borewell measurements</b><span>Optional · fill all measurements for an estimate</span></div></div><div className="field-grid three"><label className="field">Diameter (inches)<input type="number" min="1" step="0.5" value={form.borewell?.dia || ""} onChange={(e) => updateNested("borewell", "dia", e.target.value)} placeholder="e.g. 6"/></label><label className="field">Water column (feet)<input type="number" min="1" step="1" value={form.borewell?.depth || ""} onChange={(e) => updateNested("borewell", "depth", e.target.value)} placeholder="e.g. 80"/></label><label className="field">Fill level (%)<input type="number" min="0" max="100" value={form.borewell?.fill ?? ""} onChange={(e) => updateNested("borewell", "fill", e.target.value)} placeholder="e.g. 70"/></label></div></section>}
      {selectedSources.includes("Farm pond") && <section className="source-detail"><div className="source-detail-head"><img src={SOURCE_PHOTOS["Farm pond"]} alt="Farm pond" loading="lazy" onError={(event) => { event.currentTarget.src = PHOTOS.field; }}/><div><b>Farm pond measurements</b><span>Optional · rectangular storage approximation</span></div></div><div className="field-grid"><label className="field">Length (feet)<input type="number" min="1" step="1" value={form.pond?.len || ""} onChange={(e) => updateNested("pond", "len", e.target.value)} placeholder="e.g. 40"/></label><label className="field">Breadth (feet)<input type="number" min="1" step="1" value={form.pond?.brd || ""} onChange={(e) => updateNested("pond", "brd", e.target.value)} placeholder="e.g. 30"/></label><label className="field">Water depth (feet)<input type="number" min="1" step="1" value={form.pond?.dep || ""} onChange={(e) => updateNested("pond", "dep", e.target.value)} placeholder="e.g. 8"/></label><label className="field">Fill level (%)<input type="number" min="0" max="100" value={form.pond?.fill ?? ""} onChange={(e) => updateNested("pond", "fill", e.target.value)} placeholder="e.g. 65"/></label></div></section>}
      <label className="field">Usable water reserve for this field this season (m³, optional)<input type="number" min="0" step="1" value={form.reserveM3 ?? ""} onChange={(event) => set("reserveM3", event.target.value)} placeholder="e.g. 4000"/><small className="hintline">Enter the water volume you can realistically allocate to this field for the whole season. Standing borewell or pond storage is estimated separately and is not automatically treated as sustainable seasonal supply.</small></label>
      <label className="field">Money you can invest this season (₹)<div className="money"><span>₹</span><input type="number" min="0" step="1" value={form.budget} onChange={(event) => set("budget", event.target.value)} placeholder="e.g. 50000"/></div><small className="hintline">Enter 0 if you cannot invest this season. {form.budget !== "" && <b>{inr(Number(form.budget))}</b>}</small></label>
      <div className="quick">{[25000, 50000, 100000, 200000, 500000].map((value) => <button type="button" key={value} className={`chip pick${Number(form.budget) === value && form.budget !== "" ? " on" : ""}`} onClick={() => set("budget", String(value))}>{inr(value)}</button>)}<button type="button" className="text-button" onClick={() => set("budget", "")}>Clear budget</button></div>
      <div className="submit">
        {missing.length > 0 ? <div className="need"><span>Still needed:</span>{missing.map((item) => <em key={item}>{item}</em>)}</div> : <p className="ready"><Ic n="✅" size={20}/> Required details are ready.</p>}
        {generationError && <div className="generation-error" role="alert"><b>Could not prepare the plan</b><p>{generationError}</p><small>Check the farm details and try again.</small></div>}
        <button className="btn primary wide" disabled={missing.length > 0 || generating} onClick={onGenerate}>{generating ? "Preparing your plan…" : "Generate my water plan"}</button>
      </div>
    </div>
  </div>;
}

function speakText(text, language) {
  if (!("speechSynthesis" in window)) return false;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language; utterance.rate = 0.9; window.speechSynthesis.speak(utterance); return true;
}

function ActionPlanGallery({ affordableItems = [], additionalItems = [] }) {
  const [expandedAction, setExpandedAction] = useState(null);
  const [completedActions, setCompletedActions] = useState([]);
  const items = [
    ...affordableItems.map((item) => ({ ...item, withinBudget: true })),
    ...additionalItems.map((item) => ({ ...item, withinBudget: false })),
  ].sort((a, b) => (Number(a.priority) || 999) - (Number(b.priority) || 999));
  if (!items.length) return <section className="action-plan-section"><span className="eyebrow">SUGGESTED FIELD ACTIONS</span><h3 className="plan-title">Your action plan, in priority order</h3><p className="empty-note">No actions are available for the current inputs.</p></section>;
  return <section className="action-plan-section action-gallery-section">
    <div className="action-gallery-heading"><div><span className="eyebrow">SUGGESTED FIELD ACTIONS</span><h3 className="plan-title">Your field improvement plan</h3><p>Explore each method, open its practical steps and mark actions as you complete them. Estimates are planning guides, not guaranteed savings.</p><div className="action-progress" aria-live="polite"><span>{completedActions.length} of {items.length} actions marked complete</span><span className="action-progress-track"><i style={{width:`${items.length ? completedActions.length / items.length * 100 : 0}%`}}/></span></div></div><span className="action-count-pill">{items.length} {items.length === 1 ? "method" : "methods"} prioritised</span></div>
    <div className="action-cards action-cards-gallery" aria-label="Suggested field plans">
      {items.map((item, index) => { const actionKey = item.method_id || item.method || index; const isComplete = completedActions.includes(actionKey); return <article className={`action-card action-gallery-card${isComplete ? " action-is-complete" : ""}`} key={`${actionKey}`}>
        <div className="action-gallery-image"><img src={METHOD_PHOTOS[item.method_id] || PHOTOS.drip} alt={`${item.method || "Water-saving method"} in an agricultural field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/></div>
        <div className="action-content">
          <div className="action-card-meta"><span className="step-priority">Priority {item.priority ?? index + 1}</span><span className={`budget-state ${item.withinBudget ? "fits" : "over"}`}>{item.withinBudget ? "Within budget" : "Needs more budget"}</span></div>
          <h4>{item.method || item.method_id || "Recommended method"}</h4>
          <p>{typeof item.reason === "string" ? item.reason : item.reason ? JSON.stringify(item.reason) : "No additional explanation is available for this method."}</p>
          <div className="action-metrics"><span><small>Estimated saving</small><b>{NUM(item.water_saved_m3)} m³</b></span><span><small>Potential saving</small><b>{NUM(item.potential_water_saved_m3 ?? item.water_saved_m3)} m³</b></span><span><small>Estimated cost</small><b>{INR(item.total_cost_inr)}</b></span></div>
          <button type="button" className="action-detail-toggle" aria-expanded={expandedAction === actionKey} onClick={() => setExpandedAction((current) => current === actionKey ? null : actionKey)}>{expandedAction === actionKey ? "Hide practical steps" : "See practical steps"}<span aria-hidden="true">{expandedAction === actionKey ? "−" : "+"}</span></button>
          {expandedAction === actionKey && <div className="action-application-tips"><b>How to put this into practice</b><p>{item.method_id === "mulching" ? "Spread dry straw or clean crop leftovers over the soil between plants. Leave a small clear gap around each stem so it does not stay wet against the plant. Check and replace the cover when it becomes thin." : item.method_id === "drip" ? "Place emitters close to the root zone, check filters and leaks regularly, and adjust run time to crop stage and soil moisture." : item.method_id === "farm_pond" ? "Choose a safe catchment and site, provide a stable inlet and spillway, and inspect embankments before the rainy season." : item.method_id === "rain_scheduling" ? "Before watering, check the local rain forecast and feel the soil near the roots. If rain is likely and the soil is moist, wait and check again. Do not delay if the crop is showing signs of water stress." : "Adapt this recommendation to your crop, soil and field conditions. Start with a small test area, observe the result and confirm local costs before investing."}</p><small>Use this as a field checklist and follow crop-specific advice from your local agriculture officer.</small></div>}
          <button type="button" className={`action-complete-toggle${isComplete ? " done" : ""}`} aria-pressed={isComplete} onClick={() => setCompletedActions((current) => isComplete ? current.filter((key) => key !== actionKey) : [...current, actionKey])}>{isComplete ? "✓ Marked as completed" : "Mark this action as completed"}</button>
        </div>
      </article>; })}
    </div>
  </section>;
}

function FieldInsights({ form, data }) {
  const [active, setActive] = useState("balance");
  const water = data?.water_budget || {};
  const rain = data?.rain || {};
  const rows = Array.isArray(data?.rain_chart) ? data.rain_chart.filter((row) => row && typeof row === "object" && row.date) : [];
  const need = Math.max(0, Number(water.need_m3) || 0);
  const reserve = water.reserve_m3 == null ? null : Math.max(0, Number(water.reserve_m3) || 0);
  const after = water.after_plan_m3 == null ? null : Math.max(0, Number(water.after_plan_m3) || 0);
  const budget = water.budget_inr == null ? Number(form?.budget) || 0 : Math.max(0, Number(water.budget_inr) || 0);
  const cost = Math.max(0, Number(water.plan_cost_inr) || 0);
  const affordable = Array.isArray(data?.affordable_steps) ? data.affordable_steps : [];
  const notAffordable = Array.isArray(data?.not_affordable_steps) ? data.not_affordable_steps : [];
  const savings = affordable.reduce((sum, item) => sum + (Number(item.water_saved_m3) || 0), 0);
  const maxRain = Math.max(1, ...rows.map((row) => Number(row.rain_mm) || 0));
  const tabs = [
    ["balance", "Water balance", "◉"],
    ["weather", "Rain intelligence", "◌"],
    ["investment", "Investment view", "₹"],
  ];
  return <section className="field-insights-board" aria-label="Field intelligence dashboard">
    <div className="insights-cover">
      <img src={CROP_PHOTOS[form?.crop] || PHOTOS.field} alt={`${form?.crop || "Crop"} field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/>
      <div className="insights-cover-overlay"/>
      <div className="insights-cover-copy"><span className="eyebrow">FIELD OPERATIONS INTELLIGENCE</span><h3>{form?.crop || "Your crop"} · {form?.acres || "—"} acres</h3><p>{form?.place || "Karnataka field"} <span>•</span> {form?.soil || "Soil not recorded"} soil</p><div className="insights-cover-tags"><span>Season view</span><span>{data?.weather_mode === "forecast" ? "Live model weather" : data?.weather_mode === "cached" ? "Cached weather" : "Illustrative scenario"}</span><span>{affordable.length} affordable actions</span></div></div>
      <div className="insights-cover-stamp"><span>WATER SAVED</span><b>{NUM(savings)} <small>m³</small></b><i>modelled from selected actions</i></div>
    </div>
    <div className="insights-tabs" role="tablist" aria-label="Field insights">
      {tabs.map(([id, label, icon]) => <button key={id} type="button" role="tab" aria-selected={active === id} className={active === id ? "active" : ""} onClick={() => setActive(id)}><span>{icon}</span>{label}</button>)}
    </div>
    {active === "balance" && <div className="insight-panel" role="tabpanel">
      <div className="insight-panel-heading"><div><span className="eyebrow">SEASONAL WATER ACCOUNT</span><h4>Demand against available reserve</h4></div><span className={`insight-status ${reserve != null && after != null && reserve >= after ? "good" : "caution"}`}>{reserve == null ? "Reserve not entered" : after != null && reserve >= after ? "Volume covers modelled need" : "Water gap to review"}</span></div>
      <div className="insight-water-columns">
        <div className="insight-water-visual"><div className="water-tank"><div className="tank-water" style={{ height: `${reserve == null || need <= 0 ? 0 : Math.min(100, reserve / need * 100)}%` }}><span/></div><div className="tank-mark mark-75"/><div className="tank-mark mark-50"/><div className="tank-mark mark-25"/></div><div><b>{reserve == null ? "—" : `${NUM(reserve)} m³`}</b><small>Entered seasonal reserve</small></div></div>
        <div className="insight-water-list"><div><span>Crop water requirement</span><b>{NUM(need)} m³</b><div className="insight-line"><i style={{ width: "100%" }}/></div></div><div><span>After recommended actions</span><b>{after == null ? "—" : `${NUM(after)} m³`}</b><div className="insight-line green"><i style={{ width: `${need > 0 && after != null ? Math.min(100, after / need * 100) : 0}%` }}/></div></div><div><span>Water saving in affordable steps</span><b>{NUM(savings)} m³</b><div className="insight-line gold"><i style={{ width: `${need > 0 ? Math.min(100, savings / need * 100) : 0}%` }}/></div></div></div>
      </div>
      <p className="insight-footnote">Storage volume and seasonal supply are different. This view compares the reserve you entered with the modelled requirement; it does not estimate sustainable well yield.</p>
    </div>}
    {active === "weather" && <div className="insight-panel" role="tabpanel">
      <div className="insight-panel-heading"><div><span className="eyebrow">RAINFALL WINDOW</span><h4>How the next days are shaping up</h4></div><span className="weather-pulse"><i/> {data?.weather_mode === "forecast" ? "Model updated" : data?.weather_mode === "cached" ? "Cached model" : "Demo scenario"}</span></div>
      <div className="weather-intelligence-grid"><div className="weather-intelligence-main"><strong>{rain.rain_next_mm == null ? "—" : `${Number(rain.rain_next_mm).toFixed(1)} mm`}</strong><span>expected over the next 3 days</span><div className="rain-mini-bars">{rows.slice(0, 12).map((row, index) => <div key={`${row.date}-${index}`} title={`${row.date}: ${row.rain_mm} mm`}><i className={row.is_forecast ? "forecast" : "observed"} style={{ height: `${Math.max(3, (Number(row.rain_mm) || 0) / maxRain * 78)}px` }}/><small>{new Date(`${row.date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric" })}</small></div>)}</div></div><div className="weather-intelligence-stats"><span><small>Past rain</small><b>{rain.rain_past_mm == null ? "—" : `${rain.rain_past_mm} mm`}</b></span><span><small>Average ET₀</small><b>{rain.avg_et0_mm == null ? "—" : `${rain.avg_et0_mm} mm`}</b></span><span><small>Peak rain probability</small><b>{rain.max_rain_prob == null ? "—" : `${rain.max_rain_prob}%`}</b></span></div></div>
      <p className="insight-footnote">A forecast is a planning signal, not a guarantee. Check field moisture and local conditions before changing irrigation.</p>
    </div>}
    {active === "investment" && <div className="insight-panel" role="tabpanel">
      <div className="insight-panel-heading"><div><span className="eyebrow">CAPITAL ALLOCATION</span><h4>Prioritise investment by affordability</h4></div><span className="investment-remaining">{budget > 0 ? `${INR(Math.max(0, budget - cost))} remaining` : "No budget entered"}</span></div>
      <div className="investment-meter"><div className="investment-spent" style={{ width: `${budget > 0 ? Math.min(100, cost / budget * 100) : 0}%` }}/></div>
      <div className="investment-labels"><span>Plan estimate <b>{INR(cost)}</b></span><span>Available budget <b>{budget > 0 ? INR(budget) : "—"}</b></span></div>
      <div className="investment-split"><article><small>WITHIN BUDGET</small><b>{affordable.length} actions</b><span>{INR(affordable.reduce((sum, item) => sum + (Number(item.total_cost_inr) || 0), 0))} estimated cost</span></article><article><small>NEEDS MORE CAPITAL</small><b>{notAffordable.length} actions</b><span>{INR(notAffordable.reduce((sum, item) => sum + (Number(item.total_cost_inr) || 0), 0))} potential cost</span></article></div>
      <p className="insight-footnote">Costs are illustrative values from the planning model. Confirm site-specific design, quotations and eligibility before making purchases.</p>
    </div>}
  </section>;
}

function Result({ form, go, data }) {
  const [schemesOpen, setSchemesOpen] = useState(false);
  const water = data.water_budget || {};
  const rain = data.rain || {};
  const crop = data.crop || {};
  const budget = water.budget_inr ?? (form.budget === "" ? null : Number(form.budget));
  const planCost = water.plan_cost_inr;
  const need = Number(water.need_m3) || 0;
  const reserve = water.reserve_m3 == null ? null : Number(water.reserve_m3);
  const afterPlan = water.after_plan_m3 == null ? null : Number(water.after_plan_m3);
  const affordableSteps = Array.isArray(data.affordable_steps) ? data.affordable_steps : [];
  const notAffordableSteps = Array.isArray(data.not_affordable_steps) ? data.not_affordable_steps : [];
  const implementedSaving = affordableSteps.reduce((sum, step) => sum + (Number(step.water_saved_m3) || 0), 0);
  const potentialSaving = [...affordableSteps, ...notAffordableSteps].reduce((sum, step) => sum + (Number(step.potential_water_saved_m3 ?? step.water_saved_m3) || 0), 0);
  const waterGap = reserve != null && afterPlan != null ? afterPlan - reserve : null;
  const verdict = String(data.verdict || "unknown").toLowerCase();
  const verdictClass = verdict === "viable" || verdict === "success" ? "ok" : verdict === "water_data_needed" ? "info" : verdict.includes("border") || verdict.includes("marginal") || verdict.includes("partial") ? "warn" : "bad";
  const verdictTitle = verdict === "viable" ? "Water estimate covers the modelled need" : verdict === "not_viable" || verdict === "not viable" ? "Modelled water requirement is higher than supply" : verdict === "borderline" ? "Water estimate is close to the modelled need" : verdict === "water_data_needed" ? "Add water-volume details to assess viability" : verdict.replace(/[_-]/g, " ").replace(/^./, (letter) => letter.toUpperCase());
  const summaryText = [data.summary, `Rain scenario: ${rain.rain_next_mm ?? "not supplied"} millimetres.`, `Water need: ${need} cubic metres.`, afterPlan != null ? `Water need after the plan: ${afterPlan} cubic metres.` : "", `Plan cost: ${planCost == null ? "not supplied" : `${planCost} rupees`}.`].filter(Boolean).join(" ");
  const kannadaSummary = `ನಿಮ್ಮ ${form.crop} ಬೆಳೆಗೆ ${NUM(water.need_m3)} ಘನ ಮೀಟರ್ ನೀರು ಬೇಕು ಎಂದು ಯೋಜನೆ ತಿಳಿಸುತ್ತದೆ. ${rain.rain_next_mm == null ? "ಮಳೆಯ ಮುನ್ಸೂಚನೆ ಲಭ್ಯವಿಲ್ಲ." : `ಮುಂದಿನ ದಿನಗಳ ಮಳೆಯ ನಿರೀಕ್ಷೆ ${rain.rain_next_mm} ಮಿಲಿಮೀಟರ್.`} ${afterPlan == null ? "ಯೋಜನೆಯ ನಂತರದ ನೀರಿನ ಪ್ರಮಾಣ ಲಭ್ಯವಿಲ್ಲ." : `ಶಿಫಾರಸುಗಳ ನಂತರ ನೀರಿನ ಅವಶ್ಯಕತೆ ${NUM(afterPlan)} ಘನ ಮೀಟರ್.`} ${planCost == null ? "ಯೋಜನೆಯ ವೆಚ್ಚ ಲಭ್ಯವಿಲ್ಲ." : `ಯೋಜನೆಯ ಅಂದಾಜು ವೆಚ್ಚ ${INR(planCost)}.`} ಸ್ಥಳೀಯ ಕೃಷಿ ಅಧಿಕಾರಿಗಳೊಂದಿಗೆ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.`;
  const rainRows = Array.isArray(data.rain_chart) ? data.rain_chart.filter((row) => row && typeof row === "object") : [];
  const futureRows = rainRows.filter((row) => row.is_forecast && row.date && new Date(`${row.date}T00:00:00`) >= new Date(new Date().toDateString()));
  const nextThreeRain = futureRows.slice(0, 3).reduce((sum, row) => sum + (Number(row.rain_mm) || 0), 0);
  return <div className="result">
    <div className="demo-banner"><b>{data.weather_mode === "forecast" ? "LOCATION FORECAST · ILLUSTRATIVE FARM ESTIMATES" : data.weather_mode === "cached" ? "CACHED LOCATION FORECAST · ILLUSTRATIVE FARM ESTIMATES" : "DEMO PLAN · NOT LIVE WEATHER"}</b><span>{data.demo_disclaimer || "Values are illustrative and should be verified before decisions."}</span>{data.weather_warning && <strong className="weather-fallback-note" role="status">{data.weather_warning}</strong>}</div>
    <div className="rhead">
      <div className="rhead-actions"><button className="btn secondary small" onClick={() => go("plan")}>← Edit farm details</button><div className="row"><button className="btn secondary small" onClick={() => window.print()}>Download / print report</button><button className="btn secondary small" onClick={() => speakText(kannadaSummary, "kn-IN")}>ಕನ್ನಡದಲ್ಲಿ ಕೇಳಿ</button><button className="btn secondary small" onClick={() => speakText(summaryText, "en-IN")}>Listen in English</button></div></div>
      <div className="result-title-row"><div><span className="eyebrow">YOUR FIELD PLAN</span><h2>Season plan · {form.acres} acres of {form.crop}</h2></div><img className="result-crop-photo" src={CROP_PHOTOS[form.crop] || PHOTOS.field} alt={`${form.crop} crop field`} loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/></div>
      <div className="tags"><span>⌖ {form.place || `${Number(form.lat).toFixed(3)}, ${Number(form.lng).toFixed(3)}`}</span><span>{form.soil} soil</span><span>{(form.sources?.length ? form.sources : [form.waterSource]).filter(Boolean).join(" + ")} {((form.sources?.length || (form.waterSource ? 1 : 0)) === 1) ? "source" : "sources"}</span>{budget != null && <span>Budget {INR(budget)}</span>}{form.cropVariety && <span>Variety: {form.cropVariety}</span>}</div>
      {data.summary && <p className="plan-summary">{data.summary}</p>}
    </div>

    <div className={`viab ${verdictClass}`}><span className="vi"><Ic n={verdictClass === "ok" ? "✅" : verdictClass === "warn" ? "⚠️" : verdictClass === "info" ? "ℹ️" : "🚨"} size={28}/></span><div><b>{verdictTitle}</b><p>{data.verdict_message || data.summary || "Review the water budget and actions below."}</p></div></div>

    <FieldInsights form={form} data={data}/>

    <section className="dashboard-grid" aria-label="Plan overview">
      <article className="metric-card"><span>Seasonal crop water need</span><b>{water.need_m3 == null ? "—" : `${NUM(water.need_m3)} m³`}</b><small>{crop.name || form.crop}</small></article>
      <article className="metric-card water"><span>{data.weather_mode === "forecast" || data.weather_mode === "cached" ? "12-day rain capture potential" : "12-day rain capture potential · demo"}</span><b>{water.rain_capture_potential_m3 == null ? "—" : `${NUM(water.rain_capture_potential_m3)} m³`}</b><small>{rain.rain_12d_mm == null ? "No rainfall scenario" : `${rain.rain_12d_mm} mm across 12 days · not counted as seasonal reserve`}</small></article>
      <article className="metric-card"><span>Modelled water need after actions</span><b>{afterPlan == null ? "—" : `${NUM(afterPlan)} m³`}</b><small>{need > 0 && afterPlan != null ? `${Math.max(0, need - afterPlan).toLocaleString("en-IN")} m³ difference from original need` : "Illustrative planning estimate"}</small></article>
      <article className="metric-card"><span>Estimated plan cost</span><b>{planCost == null ? "—" : INR(planCost)}</b><small>{budget == null ? "No budget limit supplied" : `Budget: ${INR(budget)}`}</small></article>
      <article className="metric-card water"><span>Modelled saving from selected actions</span><b>{NUM(implementedSaving)} m³</b><small>{NUM(potentialSaving)} m³ potential across all returned steps</small></article>
      {crop.cultivation_cost_inr != null && <article className="metric-card"><span>Crop cultivation cost</span><b>{INR(crop.cultivation_cost_inr)}</b><small>Reference cost from planner data</small></article>}
    </section>

    <section className="widget-card water-budget-widget"><div className="widget-head"><div><span className="eyebrow">WATER + MONEY</span><h3>Water and budget snapshot</h3></div></div>
      <div className="budget-visuals">
        <div><div className="budget-row"><b>Seasonal water reserve</b><strong>{reserve == null ? "Not supplied" : `${NUM(reserve)} m³`}</strong></div><div className="meter-track"><i style={{ width: `${reserve == null || need <= 0 ? 0 : Math.min(100, reserve / need * 100)}%` }}/></div><small>Entered seasonal allocation compared with the modelled seasonal need. Standing storage is not a measure of sustainable groundwater yield.</small>{water.estimated_storage_m3 != null && <p className="micro-note">Separate standing-storage estimate: {VOLUME(water.estimated_storage_m3)} (borewell {VOLUME(water.borewell_storage_m3)} · pond {VOLUME(water.pond_storage_m3)}). Not counted as seasonal yield.</p>}</div>
        <div><div className="budget-row"><b>Plan cost against budget</b><strong>{planCost == null ? "Not supplied" : INR(planCost)} / {budget == null ? "No limit" : INR(budget)}</strong></div><div className="meter-track cost-meter"><i style={{ width: `${budget == null || budget <= 0 || planCost == null ? 0 : Math.min(100, planCost / budget * 100)}%` }}/></div><small>Action costs are illustrative planning values. Obtain local quotations before investment.</small></div>
      </div>
      {waterGap != null && <div className={`water-gap ${waterGap > 0 ? "short" : "covered"}`}>{waterGap > 0 ? `Your entered reserve is ${NUM(waterGap)} m³ below the post-plan need.` : `Your entered reserve is above the modelled post-plan need by ${NUM(Math.abs(waterGap))} m³.`} This is a simple volume comparison. It does not prove that the water can be pumped or sustained through the season.</div>}
    </section>

    <section className="weather-overview"><div className="weather-big"><span className="eyebrow">{data.weather_mode === "forecast" ? "LOCATION-SPECIFIC MODEL FORECAST" : data.weather_mode === "cached" ? "CACHED LOCATION FORECAST" : "ILLUSTRATIVE WEATHER SCENARIO"}</span><b>{rain.rain_next_mm == null ? "—" : `${rain.rain_next_mm} mm`}</b><span>Rain forecast over the next 3 days</span>{rain.current_condition && <small className="current-condition">{rain.current_condition}</small>}</div><div className="weather-detail"><div><small>Recent modelled rain (3 days)</small><b>{rain.rain_past_mm == null ? "—" : `${rain.rain_past_mm} mm`}</b></div><div><small>Average daily ET₀</small><b>{rain.avg_et0_mm == null ? "—" : `${rain.avg_et0_mm} mm`}</b></div><div><small>Max rain probability</small><b>{rain.max_rain_prob == null ? "—" : `${rain.max_rain_prob}%`}</b></div><div><small>Current temperature</small><b>{rain.current_temperature_c == null ? "—" : `${rain.current_temperature_c}°C`}</b></div><div><small>Relative humidity</small><b>{rain.current_humidity_pct == null ? "—" : `${rain.current_humidity_pct}%`}</b></div><p>{(data.weather_mode === "forecast" || data.weather_mode === "cached") ? <>Weather data fetched {data.weather_retrieved_at ? new Date(data.weather_retrieved_at).toLocaleString("en-IN") : "recently"}; model time {data.weather_current_time || "not supplied"}. Weather by <a href={data.weather_attribution_url || "https://open-meteo.com/en/docs"} target="_blank" rel="noreferrer">Open-Meteo</a>. A forecast is not a guarantee; check field conditions before changing irrigation.</> : "These are illustrative scenario values, not a live forecast. Check reliable local weather and soil moisture before changing irrigation."}</p></div></section>
    {futureRows.length > 0 && <div className="weather-signal"><b>Upcoming forecast signal:</b> {nextThreeRain.toFixed(1)} mm total across the next {Math.min(3, futureRows.length)} forecast entries. This is an informational summary, not an automatic irrigation instruction.</div>}
    <RainChart rows={rainRows} isForecast={data.weather_mode === "forecast" || data.weather_mode === "cached"} updatedAt={data.weather_retrieved_at}/>

    <ActionPlanGallery affordableItems={affordableSteps} additionalItems={notAffordableSteps}/>

    {data.alternative_crop && <section className="alternative-card"><span className="eyebrow">ALTERNATIVE CROP SUGGESTION</span><h3>{typeof data.alternative_crop === "string" ? data.alternative_crop : data.alternative_crop.name || data.alternative_crop.crop || "Alternative crop"}</h3><p>{typeof data.alternative_crop === "object" ? data.alternative_crop.reason || data.alternative_crop.description || "Alternative crop information from the local crop reference." : "This crop appears lower-water in the reference list. Confirm soil, season and market suitability locally."}</p></section>}

    <section className="support-strip"><div><span className="eyebrow">GOVERNMENT SUPPORT</span><h3>{data.needs_support ? "Additional support may be needed" : "Explore support available to farmers"}</h3><p>{data.schemes_note || "Review the support suggestions returned with the plan. Confirm details locally before applying."}</p></div><button className="btn primary" onClick={() => setSchemesOpen(true)}>Explore schemes ({Array.isArray(data.schemes) ? data.schemes.length : 0})</button></section>

    <section className="journal-handoff-card"><div className="journal-handoff-mark"><span>FIELD</span><b>LOG</b></div><div><span className="eyebrow">PLAN → ACTUAL FIELD RECORD</span><h3>Keep recommendations and real irrigation records distinct.</h3><p>Your Latest Plan is a seasonal model. Use the Farm Journal to record what actually happened in the field: when you irrigated, how much water you used and which method you applied.</p></div><button className="btn primary" onClick={() => go("journal")}>Open Farm Journal <span aria-hidden="true">↗</span></button></section>
    <section className="report-notes"><b>Before you act</b><p>This is decision-support information, not a guarantee of crop yield, groundwater availability, rainfall or scheme eligibility. Confirm water availability, costs, crop timing and major investments with a qualified local agricultural advisor.</p></section>
    <SchemesDialog open={schemesOpen} onClose={() => setSchemesOpen(false)} schemes={data.schemes || []} note={data.schemes_note || ""}/>
  </div>;
}

function FarmerResult({ form, go, data }) {
  const [schemesOpen, setSchemesOpen] = useState(false);
  const water = data.water_budget || {};
  const steps = Array.isArray(data.affordable_steps) ? data.affordable_steps : [];
  const notAffordableSteps = Array.isArray(data.not_affordable_steps) ? data.not_affordable_steps : [];
  const need = water.need_m3 == null ? null : Number(water.need_m3);
  const afterPlan = water.after_plan_m3 == null ? null : Number(water.after_plan_m3);
  const reserve = water.reserve_m3 == null ? null : Number(water.reserve_m3);
  const planCost = water.plan_cost_inr == null ? null : Number(water.plan_cost_inr);
  const budget = water.budget_inr ?? (form.budget === "" ? null : Number(form.budget));
  const estimatedStorage = water.estimated_storage_m3 == null ? null : Number(water.estimated_storage_m3);
  const maturity = maturityFor(form.crop);
  const availableWater = reserve ?? estimatedStorage;
  const hasWaterShortage = availableWater != null && need != null && availableWater < need;
  const beforeCoverage = hasWaterShortage ? Math.min(100, (availableWater / need) * 100) : null;
  const afterCoverage = hasWaterShortage && afterPlan != null && afterPlan > 0
    ? Math.min(100, (availableWater / afterPlan) * 100)
    : null;
  const readyWindow = maturity && form.sowingDate
    ? `${harvestDate(form.sowingDate, maturity, maturity.min)} – ${harvestDate(form.sowingDate, maturity, maturity.max)}`
    : null;
  const storageMeasurements = [
    water.pond_storage_m3 > 0 && `Pond: ${form.pond?.len || "—"} × ${form.pond?.brd || "—"} × ${form.pond?.dep || "—"} ft, ${form.pond?.fill || 0}% full`,
    water.borewell_storage_m3 > 0 && `Borewell: ${form.borewell?.dia || "—"} in diameter, ${form.borewell?.depth || "—"} ft water column, ${form.borewell?.fill || 0}% full`,
  ].filter(Boolean);
  const allSteps = [
    ...steps.map((step) => ({ ...step, withinBudget: true })),
    ...notAffordableSteps.map((step) => ({ ...step, withinBudget: false })),
  ].sort((a, b) => (Number(a.priority) || 999) - (Number(b.priority) || 999));
  const totalActionCost = allSteps.reduce((sum, step) => sum + (Number(step.total_cost_inr) || 0), 0);
  const rain = data.rain || {};
  const forecastRows = Array.isArray(data.rain_chart) ? data.rain_chart.filter((row) => row?.is_forecast) : [];
  const verdict = String(data.verdict || "").toLowerCase();
  const status = verdict === "viable" ? "ok" : verdict === "water_data_needed" ? "info" : verdict === "borderline" ? "warn" : "bad";
  const statusMessage = {
    viable: "Your entered water reserve covers the estimated need.",
    borderline: "Your water may be close to the amount needed. Check with a local agriculture advisor.",
    not_viable: "You may not have enough water for this crop. Consider a lower-water crop.",
    water_data_needed: "Enter the water you can use this season to check whether it is enough.",
  }[verdict] || data.verdict_message || "Review your water plan with a local agriculture advisor.";
  const advisor = data.advisor || null;
  const location = form.place || `${Number(form.lat).toFixed(3)}, ${Number(form.lng).toFixed(3)}`;

  return <div className="result farmer-result">
    <header className="rhead">
      <div className="rhead-actions">
        <button className="btn secondary small" onClick={() => go("plan")}>← Edit farm details</button>
        <button className="btn secondary small" onClick={() => window.print()}>Print plan</button>
      </div>
      <span className="eyebrow">YOUR WATER PLAN</span>
      <h2>{form.crop} · {form.acres} {Number(form.acres) === 1 ? "acre" : "acres"}</h2>
      <div className="tags"><span>⌖ {location}</span><span>{form.soil} soil</span></div>
    </header>

    <section className="simple-crop-timing" aria-label="Crop harvest timing and water estimate">
      <span className="eyebrow">CROP + WATER TIMING</span>
      <h3>{maturity?.unit === "years" ? "Usual time to first harvest" : "Usual time until harvest"}</h3>
      <p className="simple-maturity-range">{maturity ? `${maturity.min}–${maturity.max} ${maturity.unit}${readyWindow ? ` · from your sowing date: ${readyWindow}` : ""}` : "Check the crop variety with your local agriculture officer."}</p>
      <p>Typical guide only. Variety, season and local conditions can change harvest time.</p>
      {hasWaterShortage && <div className="simple-water-coverage">
        <b>Your available water is below the estimated need</b>
        <div><span><small>Before suggested actions</small><strong>{NUM(beforeCoverage)}% of seasonal need covered</strong><small>Short by {NUM(Math.max(0, need - availableWater))} m³</small></span>
          {afterPlan != null && <span><small>After suggested actions</small><strong>{afterCoverage == null ? "No remaining need in estimate" : `${NUM(afterCoverage)}% of seasonal need covered`}</strong><small>{afterCoverage == null ? "No water gap in this estimate" : `Short by ${NUM(Math.max(0, afterPlan - availableWater))} m³`}</small></span>}</div>
        <p>This compares water volumes only. It does not account for crop maturity, growth stage, rainfall during the season or daily irrigation needs.{reserve == null && estimatedStorage != null ? " It assumes all measured water standing in your pond or well is usable this season; actual usable supply may be lower." : ""}</p>
      </div>}
    </section>

    <section className="simple-advisor-status" aria-label="AI advisor status">
      <b>{advisor?.used_for_actions
        ? `AI advice used: ${advisor.provider} · ${advisor.model}`
        : advisor ? "AI advice unavailable; using reference-based action ranking."
          : "AI model status is not recorded for this saved plan; generate a new plan to check."}</b>
      {advisor?.failures?.length > 0 && <details><summary>Model attempts and errors</summary><ul>{advisor.failures.map((failure, index) => <li key={`${failure}-${index}`}>{failure}</li>)}</ul></details>}
      {advisor && !advisor.used_for_actions && advisor.error && <p>{advisor.error}</p>}
    </section>

    <section className={`simple-water-check ${status}`} aria-labelledby="water-check-title">
      <span className="eyebrow">WATER CHECK</span>
      <h3 id="water-check-title">{statusMessage}</h3>
      <div className="simple-water-numbers">
        <span><small>Water needed for the season</small><b>{need == null ? "—" : `${NUM(need)} m³`}</b></span>
        <span><small>After the suggested actions</small><b>{afterPlan == null ? "—" : `${NUM(afterPlan)} m³`}</b></span>
        <span><small>{reserve != null ? "Your seasonal water reserve" : "Water in your pond or well"}</small><b>{reserve != null ? `${NUM(reserve)} m³` : estimatedStorage != null ? `About ${VOLUME(estimatedStorage)}` : "Not entered"}</b></span>
      </div>
      {reserve == null && estimatedStorage != null && <p className="simple-storage-note">This is the estimated water standing now. The comparison above assumes all of it is usable this season, which may not be true. It uses: {storageMeasurements.join("; ") || "the measurements provided"}. Check the entered units and values if the estimate looks too large.</p>}
    </section>

    <section className="simple-actions" aria-labelledby="simple-actions-title">
      <span className="eyebrow">WHAT TO DO</span>
      <h3 id="simple-actions-title">Suggested actions</h3>
      {allSteps.length ? <ol>{allSteps.map((step, index) => <li key={step.method_id || `${step.method}-${index}`}>
        <div><h4>{step.method}</h4>{step.reason && <p>{step.reason}</p>}<small className={`simple-action-status${step.withinBudget ? "" : " over"}`}>{step.withinBudget ? "Within your budget" : "Over your budget"}</small></div>
        <b>{step.total_cost_inr == null ? "Cost not available" : INR(step.total_cost_inr)}</b>
      </li>)}</ol> : <p className="empty-note">No actions fit the details and budget entered.</p>}
    </section>

    <section className="simple-rain" aria-label="Rain forecast">
      <span className="eyebrow">RAIN FORECAST</span>
      <h3>Rain expected in the next 12 days</h3>
      <div className="simple-water-numbers">
        <span><small>Total forecast rain</small><b>{rain.rain_12d_mm == null ? "—" : `${Number(rain.rain_12d_mm).toLocaleString("en-IN")} mm`}</b></span>
        <span><small>Rain in the next 3 days</small><b>{rain.rain_next_mm == null ? "—" : `${Number(rain.rain_next_mm).toLocaleString("en-IN")} mm`}</b></span>
        <span><small>Estimated rainwater collection</small><b>{water.rain_capture_potential_m3 == null ? "—" : `${NUM(water.rain_capture_potential_m3)} m³`}</b></span>
      </div>
      {forecastRows.length > 0 && <RainChart rows={forecastRows} isForecast={data.weather_mode === "forecast" || data.weather_mode === "cached"} updatedAt={data.weather_retrieved_at} forecastOnly/>}
      <p className="simple-rain-note">{data.weather_mode === "forecast" || data.weather_mode === "cached"
        ? "Weather forecast for your field location. Collection is a rough estimate; actual runoff depends on the land and storage. It is not counted as seasonal water supply."
        : data.weather_warning || "A location-specific forecast is not available. Check a local forecast before planning to collect rainwater."}</p>
    </section>

    {budget != null && <section className="simple-budget" aria-label="Total action cost compared with budget">
      <span className="eyebrow">COST CHECK</span>
      <h3>Total suggested action cost</h3>
      <div className="simple-budget-totals"><span><small>All suggested actions</small><b>{INR(totalActionCost)}</b></span><span><small>Your budget</small><b>{INR(budget)}</b></span><span><small>{totalActionCost > budget ? "Over budget" : "Left after actions"}</small><b>{INR(Math.abs(budget - totalActionCost))}</b></span></div>
      <div className="simple-budget-track"><i className={totalActionCost > budget ? "over" : ""} style={{ width: `${budget > 0 ? Math.min(100, totalActionCost / budget * 100) : totalActionCost > 0 ? 100 : 0}%` }}/></div>
    </section>}

    {data.alternative_crop && <section className="simple-alternative">
      <span className="eyebrow">IF WATER IS SHORT</span>
      <h3>Consider {typeof data.alternative_crop === "string" ? data.alternative_crop : data.alternative_crop.name || data.alternative_crop.crop || "a lower-water crop"}</h3>
      <p>{typeof data.alternative_crop === "object" ? data.alternative_crop.reason || data.alternative_crop.description || "" : "Check whether this crop suits your soil, season and local market."}</p>
    </section>}

    <section className="simple-support">
      <div><span className="eyebrow">GOVERNMENT SUPPORT</span><h3>Check support available near you</h3></div>
      <button className="btn primary" onClick={() => setSchemesOpen(true)}>Explore schemes</button>
    </section>
    <p className="simple-disclaimer">Water needs and action savings use the planner’s reference data and are estimates, not measured results. AI ranks eligible actions and explains them; it does not calculate the water or cost figures. Confirm water availability, costs and current scheme details with your local agriculture office before spending.</p>
    <SchemesDialog open={schemesOpen} onClose={() => setSchemesOpen(false)} schemes={data.schemes || []} note={data.schemes_note || ""}/>
  </div>;
}


/* ---------- shell ---------- */
const EMPTY_FORM = { crop: "", cropVariety: "", sowingDate: "", acres: "", landUnit: "acres", soil: "", waterSource: "", reserveM3: "", sources: [], borewell: { dia: "", depth: "", fill: "" }, pond: { len: "", brd: "", dep: "", fill: "" }, place: "", budget: "", lat: null, lng: null, boundary: [], boundaries: [], activeBoundaryId: "", gpsAccuracyM: null };
const load = (key, fallback) => {
  try { const raw = sessionStorage.getItem(key); if (raw) return JSON.parse(raw); } catch { /* continue to durable recovery */ }
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};
const save = (key, value) => {
  const serialized = JSON.stringify(value);
  try { sessionStorage.setItem(key, serialized); } catch { /* session storage unavailable */ }
  try { localStorage.setItem(key, serialized); } catch { /* durable storage unavailable */ }
};
const normalizePlanResult = (value) => {
  if (!value || typeof value !== "object") return null;
  return {
    ...value,
    rain: value.rain && typeof value.rain === "object" ? value.rain : {},
    water_budget: value.water_budget && typeof value.water_budget === "object" ? value.water_budget : {},
    rain_chart: Array.isArray(value.rain_chart) ? value.rain_chart.filter((row) => row && typeof row === "object" && typeof row.date === "string") : [],
    affordable_steps: Array.isArray(value.affordable_steps) ? value.affordable_steps : [],
    not_affordable_steps: Array.isArray(value.not_affordable_steps) ? value.not_affordable_steps : [],
    schemes: Array.isArray(value.schemes) ? value.schemes : [],
  };
};

class PageErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error("Water-Saver Planner page failed to render:", error); }
  componentDidUpdate(previousProps) { if (previousProps.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null }); }
  render() {
    if (this.state.error) return <section className="page-failure" role="alert"><span className="eyebrow">PAGE RECOVERY</span><h2>This section could not be displayed.</h2><p>{this.state.error?.message || "An unexpected display error occurred."}</p><div className="row"><button className="btn primary" onClick={() => window.location.reload()}>Reload section</button><button className="btn secondary" onClick={() => { this.setState({ error: null }); this.props.onGoHome?.(); }}>Back to overview</button></div></section>;
    return this.props.children;
  }
}

function FarmJournal({ form, go }) {
  const currentCrop = form?.crop || "No crop selected yet";
  const currentPlace = form?.place || (form?.lat != null && form?.lng != null ? `${Number(form.lat).toFixed(3)}, ${Number(form.lng).toFixed(3)}` : "Add a location in Plan my field");
  const journalFieldKey = `${(Number(form?.lat) || 0).toFixed(4)}:${(Number(form?.lng) || 0).toFixed(4)}:${form?.crop || "field"}`;
  return <div className="journal-page">
    <div className="journal-head journal-head-photo"><FarmPhoto src={PHOTOS.farmers} alt="Farmer working in an agricultural field" className="journal-hero-photo"/><div><span className="eyebrow">FIELD LOGBOOK · LOCAL RECORDS</span><h1>Your season, recorded in the field.</h1><p>The Latest Plan estimates what may help this season. The Farm Journal records what you actually do: irrigation dates, water volumes, methods and field observations. All records remain in this browser.</p><div className="journal-context"><span><small>ACTIVE CROP</small><b>{currentCrop}</b></span><span><small>FIELD LOCATION</small><b>{currentPlace}</b></span></div><div className="row"><button className="btn primary" onClick={() => go("plan")}>Open field planner</button><button className="btn secondary" onClick={() => go("home")}>Overview</button></div></div></div>
    <div className="journal-intro-grid"><article><span className="eyebrow">WATER MANAGEMENT</span><h3>Build a useful irrigation history.</h3><p>Log actual water use after each irrigation. Compare weekly totals, spot high-use periods and keep notes on the method used.</p></article><FarmPhoto src={PHOTOS.paddy} alt="Water moving through an irrigated crop field" className="journal-inline-photo" caption="Record actual field activity"/></div>
    <IrrigationTracker fieldKey="all-fields" recordFieldKey={form?.lat != null && form?.lng != null ? journalFieldKey : "unassigned-field"}/>
    <div className="journal-note"><b>Device-local records</b><p>Your journal is stored in this browser. Export or back up records before clearing browser storage or changing devices.</p></div>
  </div>;
}

export default function App() {
  const [page, setPage] = useState(() => {
    const requested = load("wsp.page", "home");
    const initial = ["home", "plan", "plan-result", "journal"].includes(requested) ? requested : "home";
    const currentForm = load("wsp.form", null);
    const savedResult = normalizePlanResult(load("wsp.result", null));
    return initial === "plan-result" && !(currentForm?.crop && currentForm?.lat != null && savedResult?.water_budget) ? "plan" : initial;
  });
  const [form, setForm] = useState(() => {
    const current = load("wsp.form", {});
    const currentSources = Array.isArray(current.sources) && current.sources.length ? current.sources : (current.waterSource ? [current.waterSource] : []);
    const migratedPlots = normalizePlots(current);
    return { ...EMPTY_FORM, ...current, sources: currentSources, waterSource: currentSources[0] || "", acres: current.acres ?? "", boundary: [], boundaries: migratedPlots, activeBoundaryId: current.activeBoundaryId || migratedPlots[0]?.id || "", borewell: { ...EMPTY_FORM.borewell, ...current.borewell }, pond: { ...EMPTY_FORM.pond, ...current.pond } };
  });
  const [result, setResult] = useState(() => normalizePlanResult(load("wsp.result", null)));
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [language, setLanguage] = useState(() => { try { return localStorage.getItem("wsp.language") === "kn" ? "kn" : "en"; } catch { return "en"; } });
  const languageController = useRef(null);
  useEffect(() => { save("wsp.page", page); }, [page]);
  useEffect(() => { save("wsp.form", form); }, [form]);
  useEffect(() => { if (result) save("wsp.result", result); }, [result]);
  useEffect(() => {
    const root = document.querySelector(".app");
    languageController.current = createLanguageController(root, language);
    return () => languageController.current?.disconnect();
  }, []);
  useEffect(() => {
    languageController.current?.setLanguage(language);
    document.documentElement.lang = language === "kn" ? "kn" : "en";
    try { localStorage.setItem("wsp.language", language); } catch {}
  }, [language]);
  useEffect(() => {
    let frame = 0;
    const updateScrollEffects = () => {
      frame = 0;
      const y = window.scrollY || 0;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setScrolled(y > 8);
      setShowBackToTop(y > 620);
      document.documentElement.style.setProperty("--page-progress", `${Math.min(100, (y / max) * 100)}%`);
      const hero = document.querySelector(".land-hero");
      if (hero) hero.style.setProperty("--hero-scroll-y", `${Math.min(28, y * 0.035)}px`);
    };
    const handleScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(updateScrollEffects);
    };
    updateScrollEffects();
    window.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleScroll, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleScroll);
    };
  }, []);
  useEffect(() => {
    const root = document.querySelector(".page");
    if (!root) return undefined;
    const selector = [
      ".panel:not(.map-panel)", ".metric-card", ".widget-card", ".est-card", ".action-card",
      ".scheme-card", ".land-method-card", ".land-workflow-grid article", ".land-atlas-card",
      ".planner-field-brief", ".tracker-widget", ".journal-head", ".journal-intro-grid > article",
      ".support-strip", ".journal-handoff-card", ".field-insights-board", ".weather-overview",
      ".dashboard-grid > article", ".investment-card", ".alternative-card", ".viab", ".rhead"
    ].join(",");
    const targets = [...root.querySelectorAll(selector)];
    targets.forEach((element, index) => {
      element.classList.add("interactive-surface");
      element.style.setProperty("--reveal-delay", `${Math.min(index % 5, 4) * 55}ms`);
      if (!element.closest(".landing-page")) element.classList.add("motion-reveal");
    });
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let observer = null;
    if (reducedMotion || !("IntersectionObserver" in window)) {
      targets.forEach((element) => element.classList.add("is-visible"));
    } else {
      observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer?.unobserve(entry.target);
        }
      }), { threshold: 0.08, rootMargin: "0px 0px -28px 0px" });
      targets.filter((element) => element.classList.contains("motion-reveal")).forEach((element) => observer.observe(element));
    }
    const handlePointerMove = (event) => {
      if (event.pointerType === "touch" || reducedMotion) return;
      const source = event.target instanceof Element ? event.target : event.target?.parentElement;
      const surface = source?.closest(".interactive-surface");
      if (!surface || !root.contains(surface)) return;
      const rect = surface.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      surface.style.setProperty("--spot-x", `${px * 100}%`);
      surface.style.setProperty("--spot-y", `${py * 100}%`);
      surface.style.setProperty("--media-x", `${(0.5 - px) * 9}px`);
      surface.style.setProperty("--media-y", `${(0.5 - py) * 7}px`);
    };
    const handlePointerOut = (event) => {
      const source = event.target instanceof Element ? event.target : event.target?.parentElement;
      const surface = source?.closest(".interactive-surface");
      if (surface && (!event.relatedTarget || !surface.contains(event.relatedTarget))) {
        surface.style.setProperty("--media-x", "0px");
        surface.style.setProperty("--media-y", "0px");
      }
    };
    root.addEventListener("pointermove", handlePointerMove, { passive: true });
    root.addEventListener("pointerout", handlePointerOut, { passive: true });
    return () => {
      observer?.disconnect();
      root.removeEventListener("pointermove", handlePointerMove);
      root.removeEventListener("pointerout", handlePointerOut);
    };
  }, [page]);
  const go = (next) => { setPage(next); setMobileNavOpen(false); setGenerationError(""); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const generate = async () => {
    setGenerationError(""); setGenerating(true);
    try {
      const selectedSources = Array.isArray(form.sources) && form.sources.length ? form.sources : [form.waterSource].filter(Boolean);
      const apiBase = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
      const response = await fetch(`${apiBase}/api/plan/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          crop: form.crop,
          acres: Number(form.acres),
          soil: form.soil,
          sources: selectedSources,
          budget: form.budget === "" ? null : Number(form.budget),
          reserve_m3: form.reserveM3 === "" ? null : Number(form.reserveM3),
          borewell: form.borewell,
          pond: form.pond,
        }),
      });
      let responseData;
      try {
        responseData = await response.json();
      } catch {
        throw new Error("The planning service returned an unreadable response. Please try again.");
      }
      if (!response.ok) throw new Error(responseData?.error || responseData?.detail || `The planning service returned an error (${response.status}).`);
      let data = normalizePlanResult(responseData);
      if (!data?.water_budget) throw new Error("The planning service did not return a complete water plan. Please try again.");
      try {
        const weather = await fetchFieldWeather(form.lat, form.lng, { timeoutMs: 8000 });
        data = mergeWeatherIntoPlan(data, weather, form.acres);
      } catch (weatherError) {
        const cachedWeather = getCachedFieldWeather(form.lat, form.lng);
        if (cachedWeather) {
          data = mergeWeatherIntoPlan(data, cachedWeather, form.acres);
          data.weather_warning = `The live forecast could not be refreshed (${weatherError?.message || "network unavailable"}). Showing the saved forecast from ${new Date(cachedWeather.retrievedAt).toLocaleString("en-IN")}.`;
        } else {
          data.weather_warning = `Rain forecast could not be loaded (${weatherError?.message || "network unavailable"}).`;
        }
      }
      setResult(data); save("wsp.result", data); setPage("plan-result"); window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      setGenerationError(error instanceof TypeError
        ? "Could not connect to the planning service. Check your connection and try again."
        : error?.message || "Unable to prepare the plan. Please try again.");
    } finally { setGenerating(false); }
  };
  const resetPlan = () => { setResult(null); save("wsp.result", null); setPage("plan"); };
  return <div className={`app${language === "kn" ? " is-kannada" : ""}`}>
    <style>{css}</style>
    <div className="scroll-progress" aria-hidden="true"><i/></div>
    <OfflineStatus/>
    <nav className={`nav${scrolled ? " scrolled" : ""}${mobileNavOpen ? " nav-expanded" : ""}`}>
      <button className="brand" onClick={() => go("home")}><span className="logo"><Ic n="💧" size={22}/></span><span>Water-Saver Planner<small>ನೀರು ಉಳಿಸಿ</small></span></button>
      <button className="nav-menu-toggle" type="button" aria-expanded={mobileNavOpen} aria-controls="primary-navigation" onClick={() => setMobileNavOpen((value) => !value)}><span>{mobileNavOpen ? "Close" : "Menu"}</span><i className={mobileNavOpen ? "open" : ""} aria-hidden="true"><b/><b/></i></button>
      <div id="primary-navigation" className={`nav-actions${mobileNavOpen ? " mobile-open" : ""}`}>
        <div className="nav-links">
          <button className={`link${page === "home" ? " cur" : ""}`} aria-current={page === "home" ? "page" : undefined} onClick={() => go("home")}>Overview</button>
          <button className={`link${page === "plan" ? " cur" : ""}`} aria-current={page === "plan" ? "page" : undefined} onClick={() => go("plan")}>Plan my field</button>
          {result && <button className={`link${page === "plan-result" ? " cur" : ""}`} aria-current={page === "plan-result" ? "page" : undefined} onClick={() => go("plan-result")}>Latest plan</button>}
          <button className={`link${page === "journal" ? " cur" : ""}`} aria-current={page === "journal" ? "page" : undefined} onClick={() => go("journal")}>Farm journal</button>
        </div>
        <div className="language-switch" role="group" aria-label="Switch language"><span>Language</span><button type="button" className={language === "en" ? "selected" : ""} aria-pressed={language === "en"} onClick={() => setLanguage("en")}>EN</button><button type="button" className={language === "kn" ? "selected" : ""} aria-pressed={language === "kn"} onClick={() => setLanguage("kn")}>ಕನ್ನಡ</button></div>
      </div>
    </nav>
    <main key={page} className="page">
      <PageErrorBoundary resetKey={page} onGoHome={() => go("home")}>
        {page === "home" && <Landing go={go}/>}
        {page === "plan" && <Planner form={form} setForm={setForm} go={go} onGenerate={generate} generating={generating} generationError={generationError} language={language}/>}
        {page === "plan-result" && result && <FarmerResult form={form} go={go} data={result}/>}
        {page === "plan-result" && !result && <div className="result"><div className="generation-error"><b>No planning scenario is available.</b><p>Enter your field details to generate a plan.</p><button className="btn primary" onClick={resetPlan}>Back to planner</button></div></div>}
        {page === "journal" && <FarmJournal form={form} go={go}/>}
      </PageErrorBoundary>
    </main>
    <footer className="foot"><div className="foot-in"><div><b className="fb"><span className="logo sm"><Ic n="💧" size={16}/></span> Water-Saver Planner</b><p>Practical water planning for dryland farmers in Karnataka.</p></div><div className="fl"><button onClick={() => go("home")}>Overview</button><button onClick={() => go("plan")}>Plan my field</button><button onClick={() => go("journal")}>Farm journal</button></div><p className="fine">Water-Saver Planner is built to help farmers in Karnataka understand seasonal water needs, assess available resources and prioritise practical water-saving decisions. Planning figures and forecasts are estimates; confirm local conditions, costs and major investments with trusted agricultural advisors before acting.</p></div></footer>
    {showBackToTop && <button className="back-to-top" type="button" aria-label="Back to top" title="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><span aria-hidden="true">↑</span><small>Top</small></button>}
  </div>;
}

/* ---------- styles ---------- */
const css = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Mukta:wght@400;500;600;700&family=Noto+Sans+Kannada:wght@400;600&display=swap');
:root{--forest:#0e3b2c;--forest2:#0a2c21;--leaf:#1b6b48;--leaf2:#2e8b57;--mint:#e6f2e9;--bg:#f4f7f1;--wheat:#f2b53c;--wheat-d:#c98e12;--ink:#13221a;--mute:#5b6b60;--line:#dde7dd;--card:#fff;--water:#1c7fa8;--err:#b3401f;--soil:#5a3a22;--sh:0 1px 2px rgba(14,59,44,.06),0 10px 28px rgba(14,59,44,.08)}
*{box-sizing:border-box}
body{margin:0}
.app{font-family:'Mukta','Noto Sans Kannada',system-ui,sans-serif;color:var(--ink);background:var(--bg);min-height:100vh;font-size:18px;line-height:1.55}
h1,h2,h3,h4{font-family:'Fraunces',Georgia,serif;font-weight:600;margin:0;line-height:1.12;letter-spacing:-.01em}
.ic{flex:none;display:block}
.kn{font-family:'Noto Sans Kannada',sans-serif;font-style:normal;font-weight:400;font-size:.8em;color:var(--mute)}
button{font:inherit;cursor:pointer}
button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--wheat);outline-offset:2px}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
/* nav */
.nav{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px 5vw;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);color:var(--ink);position:sticky;top:0;z-index:2000;border-bottom:1px solid var(--line)}
.brand{background:none;border:0;color:var(--forest);font:600 21px 'Fraunces',serif;display:flex;gap:11px;align-items:center;text-align:left;padding:0}
.brand small{display:block;font:400 12px 'Noto Sans Kannada',sans-serif;color:var(--mute);margin-top:1px}
.logo{display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:var(--forest);color:var(--wheat)}
.logo.sm{width:28px;height:28px;border-radius:8px;display:inline-grid;vertical-align:middle}
.link{background:none;border:0;color:var(--mute);padding:8px 16px;border-radius:99px;font-weight:600}
.link:hover{background:var(--mint);color:var(--forest)}.link.cur{background:var(--forest);color:#fff}
/* buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:2px solid transparent;border-radius:14px;padding:13px 26px;font-weight:700;font-size:18px;transition:transform .15s,background .15s,box-shadow .15s}
.btn.primary{background:var(--wheat);color:var(--forest2);box-shadow:0 4px 0 var(--wheat-d),0 10px 20px rgba(201,142,18,.25)}
.btn.primary:hover:not(:disabled){background:#f6c24d;transform:translateY(-1px)}
.btn.primary:active:not(:disabled){transform:translateY(3px);box-shadow:0 1px 0 var(--wheat-d)}
.btn.primary:disabled{background:#e3e8df;color:#8a968a;box-shadow:none;cursor:not-allowed}
.btn.ghost{background:transparent;border-color:rgba(255,255,255,.55);color:#fff}.btn.ghost:hover{background:rgba(255,255,255,.12)}
.btn.small{padding:7px 14px;font-size:16px;margin-bottom:14px}
.btn.wide{width:100%;font-size:20px;padding:16px}
.btn.gps{background:var(--water);color:#fff;box-shadow:0 3px 0 #145f80}.btn.gps:hover{background:#2590bd}
.btn.find{background:var(--forest);color:#fff;padding:10px 22px}.btn.find:hover{background:var(--leaf)}
/* hero */
.hero{position:relative;overflow:hidden;display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center;padding:76px 5vw 128px;color:#fff;background:radial-gradient(800px 480px at 85% 25%,rgba(46,139,87,.5),transparent 62%),radial-gradient(circle at 1px 1px,rgba(255,255,255,.06) 1px,transparent 1.5px) 0 0/22px 22px,linear-gradient(160deg,var(--forest),var(--forest2))}
.hero h1{font-size:clamp(40px,5.6vw,70px);line-height:1.03;letter-spacing:-.025em;margin-bottom:18px}
.badge{display:inline-flex;align-items:center;gap:8px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.25);color:#e3f3e6;border-radius:99px;padding:6px 16px 6px 12px;font-weight:600;font-size:16px;margin:0 0 20px}
.lead{font-size:21px;max-width:31em;margin:0 0 30px;color:#d6e8da}
.trust{list-style:none;padding:0;margin:30px 0 0;display:flex;gap:10px 24px;flex-wrap:wrap;color:#cfe5d3;font-size:16px}
.trust li{display:flex;align-items:center;gap:8px}.trust .ic{color:var(--wheat)}
.art{position:relative;justify-self:end;width:min(410px,100%);aspect-ratio:400/480}
.art>svg{width:100%;height:100%;border-radius:999px 999px 30px 30px;box-shadow:0 30px 60px rgba(0,0,0,.35),0 0 0 8px rgba(255,255,255,.1)}
.float{position:absolute;display:flex;align-items:center;gap:10px;background:#fff;color:var(--ink);border-radius:16px;padding:10px 16px 10px 10px;font-weight:700;font-size:16px;box-shadow:0 14px 30px rgba(0,0,0,.28)}
.float>span{display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:var(--mint);color:var(--leaf)}
.f1{left:-34px;top:40%}.f2{right:-16px;bottom:11%}
/* asks */
.asks{position:relative;z-index:3;max-width:1040px;margin:-62px auto 0;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:20px 24px;box-shadow:var(--sh)}
.asks p{margin:0 0 12px;font-weight:700;color:var(--mute);text-align:center;font-size:16px}
.asks ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.asks li{display:flex;align-items:center;gap:10px;background:var(--bg);border-radius:99px;padding:6px 18px 6px 6px;font-weight:600}
.asks li>span{display:grid;place-items:center;width:36px;height:36px;background:var(--mint);color:var(--leaf);border-radius:50%}
/* sections */
.section{padding:84px 5vw 8px;max-width:1120px;margin:auto}
.section h2{font-size:clamp(30px,4.2vw,46px);color:var(--forest);margin-bottom:34px;max-width:16em}
.steps{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(3,1fr);gap:20px;position:relative}
.steps li{background:var(--card);border:1px solid var(--line);border-radius:24px;padding:26px;box-shadow:var(--sh)}
.sico{display:grid;place-items:center;width:62px;height:62px;border-radius:18px;background:var(--forest);color:var(--wheat);margin-bottom:16px}
.steps small{display:block;font-weight:700;color:var(--leaf2);font-size:15px}
.steps h3{font-size:26px;margin:2px 0 8px;color:var(--forest)}.steps p{margin:0;color:var(--mute)}
.why{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
.why>div{padding:6px 8px 6px 0;border-top:3px solid var(--wheat);padding-top:20px}
.why>div>span{display:grid;place-items:center;width:48px;height:48px;border-radius:14px;background:var(--mint);color:var(--leaf);margin-bottom:12px}
.why h3{font-size:24px;color:var(--forest);margin-bottom:6px}.why p{margin:0;color:var(--mute)}
.split{display:grid;grid-template-columns:1.2fr 1fr;gap:40px;align-items:start}
.gets{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.gets li{display:flex;gap:14px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:10px 18px 10px 10px;font-weight:600}
.gets li>span{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:12px;background:var(--mint);color:var(--leaf)}
.drought{background:var(--soil);color:#fff;border-radius:26px;padding:32px;position:relative;overflow:hidden;box-shadow:var(--sh);
 background-image:repeating-linear-gradient(115deg,transparent 0 46px,rgba(0,0,0,.13) 46px 48px),repeating-linear-gradient(65deg,transparent 0 62px,rgba(0,0,0,.1) 62px 64px)}
.dico{display:grid;place-items:center;width:58px;height:58px;border-radius:16px;background:rgba(255,255,255,.16);color:var(--wheat);margin-bottom:14px}
.drought h3{font-size:30px;margin-bottom:8px}.drought p{margin:0;color:#f0e2d4}
.cta{margin:84px 5vw 0;border-radius:30px;padding:56px 24px;text-align:center;display:grid;gap:22px;justify-items:center;color:#fff;background:radial-gradient(600px 300px at 80% 0,rgba(46,139,87,.5),transparent 65%),linear-gradient(160deg,var(--forest),var(--forest2))}
.cta h2{font-size:clamp(30px,4vw,46px);color:#fff;margin:0}
/* planner */
.planner{display:grid;grid-template-columns:1.1fr 1fr;gap:24px;padding:36px 5vw 20px;max-width:1300px;margin:auto}
.ptitle{grid-column:1/-1}.ptitle h1{font-size:clamp(32px,4.4vw,48px);color:var(--forest)}.ptitle p{margin:6px 0 0;color:var(--mute)}
.panel{background:var(--card);border:1px solid var(--line);border-radius:26px;padding:26px;box-shadow:var(--sh)}
.phead{display:flex;gap:14px;align-items:flex-start;margin-bottom:20px}
.pnum{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:14px;background:var(--forest);color:var(--wheat);font:700 22px 'Fraunces',serif}
.phead h2{font-size:27px;color:var(--forest)}.phead p{margin:3px 0 0;color:var(--mute);font-size:16px}
.map-panel{align-self:start;position:sticky;top:88px}
.mapbox{height:420px;border-radius:20px;overflow:hidden;position:relative;z-index:0;isolation:isolate;border:1px solid var(--line);box-shadow:inset 0 0 0 4px #fff}
.map-hint{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);background:var(--forest);color:#fff;padding:8px 18px;border-radius:99px;z-index:500;pointer-events:none;font-size:16px;font-weight:600}
.pin span{display:block;width:28px;height:28px;background:var(--wheat);border:3px solid var(--forest);border-radius:50% 50% 50% 0;transform:rotate(-45deg)}
.locrow{display:grid;gap:12px;margin:16px 0}
.placebox{display:grid;gap:6px;font-weight:700}.placeline{display:flex;gap:8px}
.err{color:var(--err);font-size:16px;margin:8px 0}
.coords{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.coords label,.field{display:grid;gap:6px;font-weight:700;border:0;padding:0;margin:0 0 24px;min-width:0}
.coords label{margin:0}
input,select{font:inherit;padding:13px 14px;border:1.5px solid var(--line);border-radius:14px;background:#fbfdfa;color:var(--ink);width:100%;transition:border-color .15s,box-shadow .15s}
input:hover,select:hover{border-color:#bfd0c0}
input:focus,select:focus{border-color:var(--leaf2);box-shadow:0 0 0 4px rgba(46,139,87,.15)}
legend{font-weight:700;padding:0;margin-bottom:8px}
.field em,legend em{font-weight:400;color:var(--mute);font-style:normal}
.choices{display:grid;grid-template-columns:1fr;gap:10px}.choices.four{grid-template-columns:repeat(4,1fr)}
.choice{position:relative;background:#fff;border:1.5px solid var(--line);border-radius:18px;padding:14px;text-align:left;display:grid;gap:2px;color:var(--ink);transition:border-color .15s,box-shadow .15s,background .15s}
.choice small{color:var(--mute);font-size:15px;line-height:1.35}
.choice small i{font-style:normal;font-weight:700;color:var(--ink)}
.choice:hover{border-color:var(--leaf2);box-shadow:0 6px 16px rgba(14,59,44,.08)}
.choice.on{border-color:var(--leaf2);background:var(--mint);box-shadow:0 0 0 3px rgba(46,139,87,.18)}
.choice.center{text-align:center;justify-items:center;padding:16px 4px 14px}
.ico{display:grid;place-items:center;width:52px;height:52px;border-radius:16px;background:var(--mint);color:var(--leaf);margin-bottom:6px}
.choice.on .ico{background:var(--forest);color:var(--wheat)}
.tick{position:absolute;top:8px;right:8px;width:20px;height:20px;border-radius:50%;border:1.5px solid var(--line);background:#fff}
.choice.on .tick{background:var(--leaf2) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12.5l4.500 4.500L19 7.500'/%3E%3C/svg%3E") center/13px no-repeat;border-color:var(--leaf2)}
.choice.soil{grid-template-columns:64px 1fr;gap:14px;align-items:center}
.ctext{display:grid;gap:3px}
.swatch{width:64px;height:64px;border-radius:16px;border:3px solid #fff;box-shadow:0 0 0 1.5px var(--line)}
.sw-black{background:repeating-linear-gradient(120deg,transparent 0 14px,rgba(255,255,255,.12) 14px 15px),#2b2724}
.sw-red{background:radial-gradient(circle at 30% 30%,rgba(255,255,255,.18) 0 4px,transparent 5px),#a8442a}
.sw-lat{background:radial-gradient(circle at 25% 30%,#6e3418 0 4px,transparent 5px),radial-gradient(circle at 65% 65%,#6e3418 0 5px,transparent 6px),radial-gradient(circle at 75% 25%,#e7a36b 0 3px,transparent 4px),#bf6a3a}
.sw-sand{background:radial-gradient(circle,rgba(120,90,40,.35) 1px,transparent 1.5px) 0 0/7px 7px,#dcc48f}
.sub{border:1.5px dashed #b9d3bd;border-radius:20px;padding:16px;margin:0 0 24px;min-width:0;background:#f7fbf6}
.sub legend{padding:0 8px;color:var(--forest);font:600 20px 'Fraunces',serif}
.dims{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
.dim{display:grid;gap:4px;font-weight:700;font-size:16px;min-width:0}
.unit{display:flex;gap:10px;align-items:center}.unit span{font-weight:400;font-size:15px;color:var(--mute);white-space:nowrap}
.est{margin:12px 0 0;background:#e6f3f9;border-left:5px solid var(--water);border-radius:10px;padding:9px 14px;font-size:17px}
.crop-hint{margin:-10px 0 24px}
.money{display:flex;align-items:center;border:1.5px solid var(--line);border-radius:14px;background:#fbfdfa;padding-left:16px;transition:border-color .15s,box-shadow .15s}
.money:focus-within{border-color:var(--leaf2);box-shadow:0 0 0 4px rgba(46,139,87,.15)}
.money span{font:700 24px 'Fraunces',serif;color:var(--leaf)}.money input{border:0;background:transparent;box-shadow:none!important}
.hintline{font-weight:400;color:var(--mute);font-size:15px}
.quick{display:flex;flex-wrap:wrap;gap:8px;margin:-12px 0 24px}
.chip{background:#eef2e8;border-radius:99px;padding:3px 13px;font-size:15px;font-weight:600;display:inline-flex;align-items:center;gap:6px}
.chip.ok{background:#d9efc9;color:var(--forest)}.chip.over{background:#fbe5cf;color:#8a4a12}
.chip.pick{border:1.5px solid var(--line);background:#fff;cursor:pointer;font:inherit;font-weight:600;font-size:15px;padding:5px 15px}
.chip.pick:hover{border-color:var(--leaf2)}.chip.pick.on{background:var(--mint);border-color:var(--leaf2)}
.submit{border-top:1px solid var(--line);padding-top:18px}
.need{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:14px;font-size:15px;color:var(--mute)}
.need em{font-style:normal;background:#fbe9d6;color:#8a4a12;border-radius:99px;padding:2px 12px;font-weight:600}
.ready{display:flex;align-items:center;gap:8px;margin:0 0 14px;font-weight:700;color:var(--leaf2)}
/* result */
.result{max-width:880px;margin:auto;padding:36px 5vw}
.rhead{background:linear-gradient(160deg,var(--forest),var(--forest2));color:#fff;border-radius:28px;padding:26px 28px;margin-bottom:22px;box-shadow:var(--sh)}
.rhead h2{font-size:clamp(28px,4.2vw,42px);color:#fff;margin-bottom:14px}
.rhead .btn.ghost{color:#fff}
.tags{display:flex;gap:8px;flex-wrap:wrap}.tags>span{display:inline-flex;align-items:center;gap:7px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.2);border-radius:99px;padding:4px 14px;font-weight:600;font-size:16px}
.tags .ic{color:var(--wheat)}
.viab{display:flex;gap:16px;align-items:flex-start;border-radius:22px;padding:18px 20px;margin:0 0 22px;background:#e3f2d7;border:1px solid #b6d9a0}
.viab.warn{background:#fcf0d2;border-color:#ecc866}.viab.bad{background:#f9e0d6;border-color:#e0a58f}
.viab .vi{display:grid;place-items:center;flex:none;width:50px;height:50px;border-radius:15px;background:#fff;color:var(--leaf2)}
.viab.warn .vi{color:var(--wheat-d)}.viab.bad .vi{color:var(--err)}
.viab b{font:600 22px 'Fraunces',serif}.viab p{margin:2px 0 0}
.sample{background:var(--card);border:1px solid var(--line);border-radius:26px;padding:22px;margin-bottom:30px;box-shadow:var(--sh)}
.sample-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:16px}
.sample-head b{display:inline-flex;align-items:center;gap:8px;font:600 21px 'Fraunces',serif;color:var(--forest)}.sample-head span{color:var(--mute)}
.bars{display:flex;align-items:flex-end;gap:7px;height:190px;margin:16px 0 4px;border-bottom:2px solid var(--forest)}
.col{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px}
.wx{color:var(--mute)}.col small{display:none}
.bar{display:block;width:100%;background:linear-gradient(180deg,#3aa0cc,var(--water));border-radius:8px 8px 0 0}.bar.dry{background:var(--wheat);opacity:.6}
.sample-note{margin:16px 0 0;background:#fcf0d2;border-radius:12px;padding:9px 14px}
.plan-title{font-size:30px;color:var(--forest);margin-bottom:12px}
.budgetline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 16px;background:#fcf0d2;border-radius:12px;padding:10px 14px}
.plan{list-style:none;padding:0;margin:0;display:grid;gap:14px;counter-reset:p;position:relative}
.plan li{counter-increment:p;display:flex;gap:16px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:16px 18px;position:relative;box-shadow:var(--sh)}
.pico{display:grid;place-items:center;flex:none;width:56px;height:56px;border-radius:16px;background:var(--forest);color:var(--wheat)}
.plan h4{font-size:22px;color:var(--forest)}.plan h4::before{content:counter(p) ". ";color:var(--leaf2)}
.plan p{margin:3px 0 10px;color:var(--mute)}
.meta{display:flex;gap:8px;flex-wrap:wrap}
.season h3{font-size:26px;color:var(--forest);margin:30px 0 12px}
.stack{display:flex;gap:4px;height:56px}.stack i{display:grid;place-items:center;color:#fff;font-style:normal;font-size:15px;font-weight:600;border-radius:10px}
.stack i:nth-child(1){background:#7fb05a}.stack i:nth-child(2){background:#3f8a45}.stack i:nth-child(3){background:var(--forest)}.stack i:nth-child(4){background:var(--wheat-d)}
/* footer */
.foot{margin-top:84px;background:var(--forest2);color:#bcd6c3;padding:44px 5vw}
.foot-in{max-width:1120px;margin:auto;display:grid;grid-template-columns:1.4fr 1fr;gap:20px 40px}
.fb{display:flex;align-items:center;gap:10px;color:#fff;font:600 21px 'Fraunces',serif}
.foot p{margin:8px 0 0;font-size:16px}.fl{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;align-items:flex-start}
.fl button{background:rgba(255,255,255,.08);border:0;color:#e3f3e6;padding:8px 16px;border-radius:99px;font-weight:600}.fl button:hover{background:rgba(255,255,255,.16)}
.fine{grid-column:1/-1;border-top:1px solid rgba(255,255,255,.12);padding-top:18px;font-size:14px!important;color:#8fb09b}
@media(max-width:900px){.hero{grid-template-columns:1fr;padding:48px 5vw 110px;gap:36px}.art{justify-self:center;width:min(320px,86%)}.f1{left:-12px}.f2{right:-8px}
.split,.planner,.foot-in{grid-template-columns:1fr}.steps,.why{grid-template-columns:1fr}.map-panel{position:static}.mapbox{height:320px}.fl{justify-content:flex-start}}
@media(max-width:600px){
.app{font-size:17px}
.nav{padding:8px 12px}.brand{font-size:17px;gap:8px}.logo{width:34px;height:34px}.brand small{display:none}.link{font-size:15px;padding:6px 12px}
.hero{padding:34px 18px 100px}.lead{font-size:19px}.row .btn{flex:1 1 100%}
.float{font-size:14px;padding:8px 12px 8px 8px}.f1{left:-6px}.f2{right:-4px}
.asks{margin:-52px 12px 0;padding:16px 12px}
.section{padding:52px 16px 4px}.drought{padding:24px}.cta{margin:52px 12px 0;padding:40px 18px}
.planner{padding:20px 12px 12px;gap:14px}.panel{padding:18px;border-radius:22px}.phead h2{font-size:23px}
.mapbox{height:290px}.btn.gps{width:100%;padding:14px}.placeline .btn.find{padding:10px 16px}
.choices.four{grid-template-columns:1fr 1fr}
.choice.soil{grid-template-columns:52px 1fr;gap:10px}.swatch{width:52px;height:52px}
input,select{padding:13px 12px;font-size:16px}
.submit{position:sticky;bottom:0;background:var(--card);margin:0 -18px -18px;padding:12px 18px 14px;border-radius:0 0 22px 22px;box-shadow:0 -8px 16px rgba(14,59,44,.1);z-index:5}
.result{padding:20px 12px}.rhead{padding:20px;border-radius:22px}.plan li{padding:14px;gap:12px}.pico{width:46px;height:46px}
.bars{height:160px;gap:4px}.foot{margin-top:56px;padding:34px 18px}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
/* ---- colourful visuals + motion ---- */
:root{--p1:#e0f2dc;--p2:#dceff8;--p3:#fbefc9;--p4:#fadfd6}
.emo{display:inline-block;line-height:1;font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}
.sico,.pico{color:inherit}
.asks li:nth-child(4n+1)>span,.gets li:nth-child(4n+1)>span,.why>div:nth-child(4n+1)>span,.steps li:nth-child(4n+1) .sico,.plan li:nth-child(4n+1) .pico{background:var(--p1)}
.asks li:nth-child(4n+2)>span,.gets li:nth-child(4n+2)>span,.why>div:nth-child(4n+2)>span,.steps li:nth-child(4n+2) .sico,.plan li:nth-child(4n+2) .pico{background:var(--p2)}
.asks li:nth-child(4n+3)>span,.gets li:nth-child(4n+3)>span,.why>div:nth-child(4n+3)>span,.steps li:nth-child(4n+3) .sico,.plan li:nth-child(4n+3) .pico{background:var(--p3)}
.asks li:nth-child(4n+4)>span,.gets li:nth-child(4n+4)>span,.why>div:nth-child(4n+4)>span,.steps li:nth-child(4n+4) .sico,.plan li:nth-child(4n+4) .pico{background:var(--p4)}
.choice .ico{background:var(--p2)}
.choice.on .ico{background:#fff;box-shadow:0 0 0 2px var(--leaf2)}
.hero-copy{position:relative;z-index:2}.art{z-index:2}
.land{position:absolute;left:0;bottom:-1px;width:100%;height:150px;z-index:1}
.rain{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:1}
.rain i{position:absolute;top:-20px;width:8px;height:12px;background:#8fd3f0;opacity:0;border-radius:50% 50% 50% 50%/65% 65% 35% 35%;animation:fall linear infinite}
.stalk{transform-box:fill-box;transform-origin:50% 100%;animation:sway 3.6s ease-in-out infinite}
.float{animation:bob 4.5s ease-in-out infinite}.f2{animation-delay:1.2s}
.steps li,.why>div,.plan li,.gets li,.asks li{transition:transform .2s ease,box-shadow .2s ease}
.steps li:hover,.plan li:hover{transform:translateY(-4px);box-shadow:0 2px 4px rgba(14,59,44,.06),0 18px 36px rgba(14,59,44,.14)}
.why>div:hover{transform:translateY(-3px)}
.gets li:hover{transform:translateX(6px)}
.asks li:hover{transform:translateY(-2px)}
.steps li:hover .sico .emo,.plan li:hover .pico .emo{animation:wiggle .5s}
.choice.on .swatch,.choice.on .ico{animation:pop .4s ease}
.bar{transform-origin:bottom;animation:grow .8s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i,0)*70ms)}
.viab{animation:rise .5s ease both}
@keyframes fall{0%{transform:translateY(0);opacity:0}10%{opacity:.5}100%{transform:translateY(680px);opacity:0}}
@keyframes sway{0%,100%{transform:rotate(-3deg)}50%{transform:rotate(3deg)}}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes pop{0%{transform:scale(.82)}60%{transform:scale(1.1)}100%{transform:scale(1)}}
@keyframes wiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-12deg)}75%{transform:rotate(12deg)}}
@keyframes rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@media(max-width:600px){.land{height:110px}}
@media(prefers-reduced-motion:reduce){.rain{display:none}*{animation:none!important}}
/* ---- advanced UI layer ---- */
.nav{transition:box-shadow .2s,padding .2s}.nav.scrolled{box-shadow:0 8px 24px rgba(14,59,44,.1);padding-top:8px;padding-bottom:8px}
.page{animation:rise .4s ease both}
.rv{opacity:0;transform:translateY(28px);transition:opacity .7s ease,transform .7s ease}.rv.in{opacity:1;transform:none}
.btn.primary{position:relative;overflow:hidden}
.btn.primary::after{content:"";position:absolute;top:0;left:-70%;width:50%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-20deg);transition:left .6s}
.btn.primary:hover:not(:disabled)::after{left:130%}
.art>svg{translate:calc(var(--mx,0)*-16px) calc(var(--my,0)*-12px);transition:translate .25s ease-out}
.float{translate:calc(var(--mx,0)*28px) calc(var(--my,0)*20px);transition:translate .25s ease-out}
/* ticker */
.ticker{margin:60px 0 0;text-align:center;overflow:hidden}
.ticker p{margin:0 0 14px;font-weight:700;color:var(--mute);font-size:16px}
.marq{overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 8%,#000 92%,transparent);mask-image:linear-gradient(90deg,transparent,#000 8%,#000 92%,transparent)}
.mtrack{display:flex;gap:12px;width:max-content;animation:marq 70s linear infinite}.marq:hover .mtrack{animation-play-state:paused}
.mtrack span{background:#fff;border:1px solid var(--line);border-radius:99px;padding:7px 20px;font-weight:600;white-space:nowrap;box-shadow:0 2px 6px rgba(14,59,44,.05)}
@keyframes marq{to{transform:translateX(calc(-50% - 6px))}}
/* estimator */
.est-card{display:grid;grid-template-columns:1fr 1.1fr;gap:0;border-radius:32px;overflow:hidden;border:1px solid var(--line);box-shadow:var(--sh);background:#fff}
.est-in{padding:30px}.est-in .field b{color:var(--leaf2)}
.est-note{margin:0;color:var(--mute);font-size:15px}
.range{appearance:none;-webkit-appearance:none;height:10px;padding:0;border:0;border-radius:99px;background:linear-gradient(90deg,var(--leaf2) var(--pct),#dfe9dc var(--pct));box-shadow:none!important}
.range::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;border-radius:50%;background:var(--wheat);border:4px solid #fff;box-shadow:0 2px 8px rgba(14,59,44,.35);cursor:grab}
.range::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:var(--wheat);border:4px solid #fff;box-shadow:0 2px 8px rgba(14,59,44,.35);cursor:grab}
.est-out{padding:30px;color:#fff;display:grid;gap:10px;align-content:center;background:radial-gradient(500px 260px at 90% 0,rgba(46,139,87,.55),transparent 65%),linear-gradient(160deg,var(--forest),var(--forest2))}
.est-out small{color:#bcd6c3;font-size:16px}
.est-out strong{font:600 clamp(32px,4.4vw,48px) 'Fraunces',serif;line-height:1.05;animation:rise .35s ease both}
.est-out p{margin:0;color:#d6e8da}
.thirst{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:6px 0 10px}.thirst>span{color:#bcd6c3}
.thirst div{display:flex;gap:2px}.thirst i{opacity:.25;filter:grayscale(1);transition:opacity .25s,filter .25s,transform .25s}.thirst i.on{opacity:1;filter:none;transform:translateY(-2px)}
.thirst b{background:rgba(255,255,255,.14);border-radius:99px;padding:2px 14px;font-size:15px}
.est-out .btn{justify-self:start}
/* planner progress + map chip */
.prog{display:flex;align-items:center;gap:12px;margin-top:16px;max-width:520px}
.pbar{flex:1;height:10px;background:#dfe9dc;border-radius:99px;overflow:hidden}
.pbar i{display:block;height:100%;background:linear-gradient(90deg,var(--leaf2),var(--wheat));border-radius:99px;transition:width .5s cubic-bezier(.2,.8,.2,1)}
.ptitle .prog span{font-weight:700;color:var(--forest);min-width:84px;margin:0}
.coord-chip{position:absolute;left:12px;top:12px;z-index:500;display:flex;align-items:center;gap:6px;max-width:calc(100% - 24px);background:rgba(255,255,255,.88);backdrop-filter:blur(8px);border:1px solid var(--line);border-radius:99px;padding:5px 14px;font-weight:600;font-size:15px}
/* result visuals */
.viz{display:grid;grid-template-columns:250px 1fr;gap:18px;margin-bottom:22px}
.gauge,.cost{background:var(--card);border:1px solid var(--line);border-radius:26px;padding:20px;box-shadow:var(--sh)}
.gauge{text-align:center}.gauge svg{width:100%;max-width:200px}
.gtrack,.gfill{fill:none;stroke-width:12;stroke-linecap:round}.gtrack{stroke:#e3ebe0}
.gfill{stroke-dasharray:157.1;stroke-dashoffset:var(--off);animation:dash 1.3s cubic-bezier(.2,.8,.2,1) both}
.gauge.ok .gfill{stroke:var(--leaf2)}.gauge.warn .gfill{stroke:var(--wheat-d)}.gauge.bad .gfill{stroke:var(--err)}
.gauge b{display:block;font:700 36px 'Fraunces',serif;margin-top:-36px;color:var(--forest)}.gauge small{display:block;color:var(--mute);font-size:15px;line-height:1.3;margin-top:4px}
.cost h4{font-size:22px;color:var(--forest);margin-bottom:34px}
.ctrack{position:relative;height:22px;background:#e9efe5;border-radius:99px;margin:0 0 12px}
.ctrack i{position:absolute;left:0;top:0;bottom:0;border-radius:99px;animation:growx 1.1s cubic-bezier(.2,.8,.2,1) both}
.ctrack i.ok{background:linear-gradient(90deg,var(--leaf2),#6fc08a)}.ctrack i.over{background:linear-gradient(90deg,var(--wheat-d),var(--err))}
.ctrack u{position:absolute;top:-8px;bottom:-8px;width:3px;background:var(--forest);border-radius:2px;text-decoration:none}
.ctrack u::after{content:"Budget";position:absolute;bottom:100%;left:50%;transform:translateX(-50%);font-size:13px;font-weight:700;color:var(--forest);white-space:nowrap;margin-bottom:3px}
.clab{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-weight:600}
@keyframes dash{from{stroke-dashoffset:157.1}}
@keyframes growx{from{width:0}}
@media(max-width:900px){.est-card{grid-template-columns:1fr}.viz{grid-template-columns:1fr}}
@media(max-width:600px){.est-in,.est-out{padding:22px}.ticker{margin-top:44px}.page{animation-duration:.3s}}
@media(prefers-reduced-motion:reduce){.rv{opacity:1;transform:none}.mtrack{animation:none}}

/* ---- Water-Saver Planner: reliability, data and farm tools ---- */
.secondary{display:inline-flex;align-items:center;justify-content:center;gap:7px;background:#fff;border:1px solid var(--line);color:var(--forest);border-radius:12px;padding:9px 15px;font-weight:700;transition:transform .15s,box-shadow .15s}.secondary:hover:not(:disabled){transform:translateY(-1px);box-shadow:var(--sh)}button:disabled{opacity:.55;cursor:not-allowed}
.text-button{border:0;background:transparent;color:var(--leaf);font-weight:700;text-decoration:underline;text-underline-offset:3px;padding:7px 9px}.text-button:disabled{opacity:.4}
.micro-note{display:block;color:var(--mute);font-size:13px;line-height:1.4;margin:7px 0 0}.hintline code{background:#edf3eb;padding:1px 4px;border-radius:4px}
.eyebrow{display:block;color:var(--leaf2);font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;margin-bottom:5px}

.saved-fields{display:grid;grid-template-columns:1fr 1.15fr;align-items:center;gap:18px;padding:20px 22px;margin-bottom:18px}.saved-copy h3{font-size:22px;color:var(--forest)}.saved-copy p{color:var(--mute);font-size:14px;margin:4px 0 0}.saved-actions{display:grid;gap:8px}.saved-new,.saved-load{display:flex;gap:7px}.saved-new input,.saved-load select{min-width:0;flex:1}.icon-button{width:42px;height:42px;border:1px solid var(--line);border-radius:11px;background:#fff;color:var(--err);font-size:22px}
.map-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px}.map-tools .btn{font-size:15px;padding:8px 13px}.map-panel .mapbox{height:360px}.field-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.area-input{display:flex;gap:8px}.area-input input{flex:1;min-width:0}.area-input select{max-width:130px}.generation-error{border:1px solid #edb9a9;background:#fff0eb;color:#7d2d19;padding:13px 15px;border-radius:14px;margin:10px 0}.generation-error p{margin:3px 0}.generation-error small{font-size:13px}.api-link{font-size:14px}
.offline-banner{position:relative;z-index:2001;background:#fff0d7;color:#6b4808;text-align:center;font-size:14px;font-weight:700;padding:7px 12px;border-bottom:1px solid #efd39b}
.result{max-width:1120px;margin:0 auto;padding:34px 20px}.rhead{background:linear-gradient(135deg,var(--forest),var(--forest2));color:#fff;padding:28px;border-radius:28px;margin-bottom:18px;box-shadow:var(--sh)}.rhead h2{font-size:clamp(28px,4vw,42px);margin:10px 0}.rhead .eyebrow{color:#b9d9c0}.rhead-actions{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:16px}.rhead-actions .row{gap:7px}.rhead-actions .btn.small{margin-bottom:0}.rhead .secondary{font-size:14px;padding:7px 11px}.rhead .tags{display:flex;gap:7px;flex-wrap:wrap}.rhead .tags span{background:rgba(255,255,255,.13);padding:5px 11px;border-radius:99px;font-size:14px}.plan-summary{font-size:18px;color:#e6f1e8;max-width:75ch;margin:15px 0 0}
.dashboard-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:12px;margin:16px 0}.metric-card{background:#fff;border:1px solid var(--line);border-radius:20px;padding:18px;box-shadow:var(--sh);display:grid;gap:5px;min-width:0}.metric-card span{font-size:13px;color:var(--mute);font-weight:700}.metric-card b{font:700 clamp(22px,2.6vw,32px) 'Fraunces',serif;color:var(--forest);overflow-wrap:anywhere}.metric-card small{font-size:13px;color:var(--mute)}.metric-card.water{background:#eaf6fa;border-color:#cce8f1}.metric-card.water b{color:#126b8e}
.widget-card{background:#fff;border:1px solid var(--line);border-radius:24px;padding:22px;box-shadow:var(--sh);margin:18px 0}.widget-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:15px}.widget-head h3{font-size:25px;color:var(--forest)}.chart-legend{display:flex;gap:12px;flex-wrap:wrap;color:var(--mute);font-size:13px}.chart-legend span{display:flex;gap:6px;align-items:center}.chart-legend i{display:inline-block;width:10px;height:10px;border-radius:3px}.legend-past{background:#67a77b}.legend-future{background:#4da5cb}.rain-chart{display:flex;align-items:flex-end;gap:8px;min-height:190px;overflow-x:auto;padding:12px 3px 4px;border-bottom:1px solid var(--line)}.rain-column{min-width:42px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:6px;height:188px}.rain-column b{font-size:11px;color:var(--mute)}.rain-column i{display:block;width:65%;max-width:32px;border-radius:7px 7px 2px 2px;background:#67a77b}.rain-column i.forecast{background:#4da5cb}.rain-column small{font-size:11px;color:var(--mute);white-space:nowrap;writing-mode:vertical-rl;transform:rotate(180deg);height:35px}.chart-foot{display:flex;justify-content:space-between;color:var(--mute);font-size:12px;margin-top:9px}.stale-warning{background:#fff3d8;border:1px solid #f0d69b;color:#75500b;padding:11px 13px;border-radius:12px;font-size:14px;margin:10px 0}.empty-note{color:var(--mute);background:#f5f8f3;padding:15px;border-radius:12px}
.water-budget-widget .budget-visuals{display:grid;grid-template-columns:1fr 1fr;gap:22px}.budget-row{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:14px}.budget-row strong{color:var(--forest)}.meter-track{height:14px;background:#e8eee6;border-radius:99px;overflow:hidden;margin:10px 0}.meter-track i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#4c9a68,#8bc17d)}.meter-track.cost-meter i{background:linear-gradient(90deg,#dda83a,#c77634)}.budget-visuals small{color:var(--mute);font-size:12px}.water-gap{padding:10px 13px;border-radius:12px;margin-top:13px;font-size:14px;font-weight:700}.water-gap.short{background:#fff1e8;color:#8e3a1d}.water-gap.covered{background:#e5f4e7;color:#286b3f}.weather-overview{display:grid;grid-template-columns:220px 1fr;gap:14px;margin:18px 0}.weather-big{border-radius:22px;padding:22px;background:#eaf6fa;display:flex;flex-direction:column;justify-content:center}.weather-big .eyebrow{color:#176e8a}.weather-big b{font:700 39px 'Fraunces',serif;color:#176e8a}.weather-big span:last-child{color:#4b6974}.weather-detail{background:#fff;border:1px solid var(--line);border-radius:22px;padding:20px;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}.weather-detail div{display:grid;gap:3px}.weather-detail small{color:var(--mute)}.weather-detail b{font:700 23px 'Fraunces',serif;color:var(--forest)}.weather-detail p{grid-column:1/-1;margin:0;color:var(--mute);font-size:13px}.weather-detail a{color:var(--leaf);font-weight:800}.current-condition{margin-top:8px;color:#e2f0e7;font-weight:700}.weather-fallback-note{display:block;margin-top:5px;color:#8a5711;font-weight:700}.weather-signal{background:#eaf6fa;color:#155c76;padding:12px 16px;border-radius:13px;margin:12px 0;font-size:14px}
.action-plan-section{margin:26px 0}.action-plan-section>.eyebrow{margin-bottom:5px}.action-group{margin:18px 0}.budget-state{padding:5px 10px;border-radius:99px;font-size:12px;font-weight:800}.budget-state.fits{background:#e3f4e7;color:#246b3c}.budget-state.over{background:#fff0dd;color:#8a5711}.action-cards{display:grid;gap:10px}.action-card{background:#fff;border:1px solid var(--line);border-radius:18px;padding:17px;display:grid;grid-template-columns:92px 1fr;gap:14px;box-shadow:var(--sh)}.step-priority{align-self:start;background:#edf4eb;color:var(--forest);padding:8px;border-radius:10px;text-align:center;font-weight:800;font-size:12px}.action-card h4{font-size:21px;color:var(--forest)}.action-card p{margin:4px 0 12px;color:var(--mute);font-size:15px}.action-metrics{display:flex;gap:10px;flex-wrap:wrap}.action-metrics span{background:#f4f7f1;border-radius:10px;padding:8px 11px;display:grid;min-width:120px}.action-metrics small{font-size:11px;color:var(--mute)}.action-metrics b{color:var(--forest);font-size:15px}.alternative-card{border:1px solid #d2e6ce;background:#f1f8ed;border-radius:22px;padding:21px;margin:18px 0}.alternative-card h3{font-size:25px;color:var(--forest)}.alternative-card p{margin:6px 0 0;color:var(--mute)}.support-strip{display:flex;justify-content:space-between;align-items:center;gap:18px;background:#fff8e5;border:1px solid #eedda9;border-radius:22px;padding:22px;margin:20px 0}.support-strip .eyebrow{color:#92640c}.support-strip h3{font-size:24px;color:var(--forest)}.support-strip p{color:var(--mute);margin:5px 0 0;max-width:65ch}.support-strip .btn{flex:none}.report-notes{border-left:4px solid var(--wheat);padding:10px 14px;background:#fff;border-radius:0 12px 12px 0;margin:18px 0;color:var(--mute);font-size:14px}.report-notes b{color:var(--forest)}.report-notes p{margin:3px 0 0}
.tracker-widget{margin-top:24px}.local-pill{font-size:12px;font-weight:800;color:#286a45;background:#e4f4e8;border-radius:99px;padding:5px 10px}.tracker-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:9px;margin-bottom:16px}.tracker-stats div{background:#f4f7f1;border-radius:13px;padding:12px;display:grid}.tracker-stats small{font-size:12px;color:var(--mute)}.tracker-stats b{font:700 20px 'Fraunces',serif;color:var(--forest)}.tracker-form{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;align-items:end}.tracker-form .field{margin:0}.tracker-note{grid-column:span 2}.tracker-form .btn{min-height:47px}.usage-chart{margin:20px 0}.usage-chart h4{font-size:18px;color:var(--forest)}.usage-bars{display:flex;gap:12px;align-items:flex-end;height:125px;border-bottom:1px solid var(--line);padding:8px}.usage-bars>div{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;height:100%}.usage-bars i{width:70%;max-width:40px;background:#64a47b;border-radius:7px 7px 0 0}.usage-bars small{font-size:11px;color:var(--mute)}.log-list{display:grid;gap:7px;margin-top:14px}.log-list article{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:12px}.log-list p{margin:2px 0 0;color:var(--mute);font-size:13px}.reminder-box{margin-top:16px;border-top:1px solid var(--line);padding-top:14px}.reminder-box summary{font-weight:800;color:var(--forest);cursor:pointer}.reminder-form{display:grid;grid-template-columns:1fr 1.5fr auto;gap:10px;align-items:end;padding-top:12px}.reminder-form .field{margin:0}.helper-message{color:#236943;background:#eaf5eb;padding:9px 12px;border-radius:11px;font-size:14px}

.modal-backdrop{position:fixed;inset:0;z-index:5000;background:rgba(7,29,21,.62);display:grid;place-items:center;padding:20px;overflow:auto}.modal{position:relative;width:min(650px,100%);max-height:min(88vh,900px);overflow:auto;background:#fff;border-radius:24px;padding:28px;box-shadow:0 24px 90px rgba(0,0,0,.3)}.modal h2{font-size:32px;color:var(--forest);margin:4px 0 9px}.modal>p{color:var(--mute);margin:0 0 16px}.modal-close{position:absolute;right:15px;top:13px;border:0;background:#f0f4ed;color:var(--forest);width:37px;height:37px;border-radius:50%;font-size:25px;line-height:1}.modal-actions{display:flex;justify-content:flex-end;gap:9px;flex-wrap:wrap;margin-top:18px}.scheme-list{display:grid;gap:10px}.scheme-card{border:1px solid var(--line);background:#f8faf6;border-radius:14px;padding:14px}.scheme-card h3{font-size:20px;color:var(--forest)}.scheme-card p{margin:5px 0;color:var(--mute);font-size:14px}.scheme-card a{color:var(--leaf);font-weight:800}.scheme-note{font-size:13px!important;background:#fff6e1;padding:10px;border-radius:10px}.micro-note{font-size:12px}
@media(max-width:900px){.saved-fields{grid-template-columns:1fr}.dashboard-grid{grid-template-columns:repeat(2,1fr)}.weather-overview{grid-template-columns:1fr}.tracker-form{grid-template-columns:repeat(2,1fr)}.reminder-form{grid-template-columns:1fr 1fr}.reminder-form .btn{grid-column:1/-1}}
@media(max-width:600px){.nav{align-items:flex-start}.nav .row{justify-content:flex-end;gap:2px}.api-link{display:none}.field-grid,.water-budget-widget .budget-visuals{grid-template-columns:1fr}.saved-new,.saved-load{flex-wrap:wrap}.saved-new input,.saved-load select{flex-basis:100%}.map-tools .btn{flex:1 1 auto}.map-panel .mapbox{height:290px}.dashboard-grid{gap:8px}.metric-card{padding:12px}.metric-card b{font-size:22px}.weather-detail{grid-template-columns:repeat(2,minmax(0,1fr));padding:14px}.weather-detail p{grid-column:1/-1}.support-strip{display:grid}.support-strip .btn{width:100%}.action-card{grid-template-columns:1fr;gap:8px}.step-priority{justify-self:start}.tracker-stats{grid-template-columns:1fr 1fr 1fr}.tracker-stats b{font-size:17px}.tracker-form{grid-template-columns:1fr 1fr}.tracker-note{grid-column:1/-1}.reminder-form{grid-template-columns:1fr}.reminder-form .btn{grid-column:auto}.modal{padding:22px 17px}.modal h2{font-size:27px}.rhead-actions{display:grid}.rhead-actions .row{display:grid;grid-template-columns:1fr 1fr}.rhead-actions .row .btn{font-size:12px;margin:0}.rain-chart{gap:5px}.rain-column{min-width:35px}.saved-fields{padding:16px}}
@media print{body,.app{background:#fff!important}.nav,.foot,.offline-banner,.rhead-actions,.modal-backdrop,.support-strip .btn,.tracker-form,.reminder-box,.text-button,.btn{display:none!important}.result{max-width:none;padding:0}.rhead{background:#fff!important;color:#123!important;border:1px solid #ccc;box-shadow:none}.rhead h2,.rhead .tags span,.plan-summary{color:#123!important}.rhead .tags span{background:#f1f1f1}.widget-card,.metric-card,.action-card,.viab,.report-notes,.support-strip{break-inside:avoid;box-shadow:none}.rain-chart{overflow:visible}.rain-column{min-width:0}.tracker-widget{break-before:page}.tracker-widget:after{content:'Local irrigation records are stored on this device.';font-size:10px;color:#666}.page{animation:none}}

/* Frontend-first experience additions */
.demo-banner{display:grid;gap:4px;margin:0 0 15px;padding:13px 17px;border:1px solid #e7d8a9;border-radius:15px;background:#fff8e7;color:#684d13;font-size:14px}.demo-banner b{font-size:12px;letter-spacing:.12em}.demo-banner span{line-height:1.45}
.viab.info{border-color:#c7dce8;background:#eff8fc;color:#17465b}.viab.info .vi{background:#d7edf7;color:#17617b}
.source-detail{padding:17px 18px 2px;margin:-8px 0 22px;border:1px solid var(--line);border-radius:17px;background:#f8fbf6}.source-detail-head{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:13px;color:var(--forest)}.source-detail-head span{font-size:12px;color:var(--mute)}.field-grid.three{grid-template-columns:repeat(3,1fr)}
.journal-page{max-width:1120px;margin:0 auto;padding:46px 20px 70px}.journal-head{padding:30px;border-radius:26px;color:#fff;background:radial-gradient(520px 260px at 90% 0,rgba(255,255,255,.13),transparent 65%),linear-gradient(140deg,var(--forest),var(--forest2));margin-bottom:22px}.journal-head .eyebrow{color:#c4e1c9}.journal-head h1{font-size:clamp(34px,5vw,52px);margin:8px 0}.journal-head p{max-width:66ch;color:#d9ebdc;margin:0 0 20px}.journal-note{margin-top:16px;border-radius:16px;background:#fff9e8;border:1px solid #ead9aa;padding:16px 19px;color:#614a17}.journal-note p{margin:4px 0 0;font-size:14px}
.foot{margin-top:78px}.nav.scrolled{box-shadow:0 8px 28px rgba(14,59,44,.08)}
@media(max-width:900px){.field-grid.three{grid-template-columns:1fr 1fr}.source-detail-head{align-items:flex-start;flex-direction:column}}
@media(max-width:600px){.field-grid.three{grid-template-columns:1fr}.journal-page{padding:26px 14px 50px}.journal-head{padding:23px 19px}.nav{flex-wrap:wrap}.nav .row{width:100%;justify-content:space-between}.link{padding:7px 10px;font-size:14px}.source-detail{padding:14px 12px}}

/* ---- polished photo-first interaction layer ---- */
.farm-photo{position:relative;display:block;margin:0;overflow:hidden;border-radius:22px;background:linear-gradient(135deg,#d9ead5,#b9d5bc);isolation:isolate}
.farm-photo img{display:block;width:100%;height:100%;min-height:130px;object-fit:cover}
.farm-photo.photo-fallback{background:linear-gradient(140deg,#dcebd8,#a9cba9)}
.farm-photo figcaption{position:absolute;left:12px;bottom:12px;z-index:2;padding:6px 11px;border:1px solid rgba(255,255,255,.5);border-radius:99px;background:rgba(8,38,26,.66);backdrop-filter:blur(9px);color:#fff;font-size:11px;font-weight:700;letter-spacing:.02em}
.hero-photo-wrap{aspect-ratio:4/4.7;border-radius:46% 46% 26px 26px;overflow:visible}
.hero-photo-wrap .farm-photo{width:100%;height:100%;border:7px solid rgba(255,255,255,.12);border-radius:46% 46% 26px 26px;box-shadow:0 28px 68px rgba(0,0,0,.3),0 0 0 1px rgba(255,255,255,.1)}
.hero-photo-wrap .farm-photo img{height:100%;min-height:0;object-position:center}
.step-photo{width:100%;height:160px;margin:10px 0 13px;border-radius:16px}
.step-photo img{height:100%;min-height:0}
.why-photo{width:100%;height:150px;margin:0 0 12px;border-radius:16px}
.why-photo img{height:100%;min-height:0}
.nav-actions{display:flex;align-items:center;justify-content:flex-end;gap:12px;flex-wrap:wrap}
.language-switch{display:inline-flex;align-items:center;gap:4px;padding:4px;border:1px solid var(--line);border-radius:99px;background:#f6faf5;white-space:nowrap}
.language-switch>span{padding:0 7px;color:var(--mute);font-size:12px;font-weight:800}
.language-switch button{border:0;border-radius:99px;padding:7px 11px;background:transparent;color:var(--mute);font-size:13px;font-weight:800;transition:background .2s,color .2s,transform .2s}
.language-switch button.selected{background:var(--forest);color:#fff;box-shadow:0 3px 9px rgba(14,59,44,.18)}
.language-switch button:active{transform:scale(.94)}
.app.is-kannada{font-family:'Noto Sans Kannada','Mukta',system-ui,sans-serif;line-height:1.7}
.app.is-kannada h1,.app.is-kannada h2,.app.is-kannada h3,.app.is-kannada h4,.app.is-kannada .brand,.app.is-kannada .fb{font-family:'Noto Sans Kannada','Mukta',system-ui,sans-serif;letter-spacing:0;font-weight:700}
.app.is-kannada .btn{line-height:1.45}
.saved-fields-compact{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 13px;margin:0 0 15px;border:1px solid var(--line);border-radius:16px;background:rgba(255,255,255,.92);box-shadow:0 4px 16px rgba(14,59,44,.045)}
.saved-fields-symbol{display:grid;place-items:center;flex:0 0 34px;width:34px;height:34px;border-radius:11px;color:var(--forest);background:linear-gradient(145deg,#e9f5e9,#cde6d1);font-size:22px;font-weight:800}
.saved-mini-copy{display:grid;gap:0;min-width:145px;flex:1;color:var(--forest);line-height:1.2}
.saved-mini-copy b{font-size:14px}.saved-mini-copy small{font-size:11px;color:var(--mute)}
.saved-profile-select{max-width:min(245px,100%);min-width:150px!important;padding:8px 10px!important;font-size:13px!important;border-radius:10px!important}
.btn.compact{padding:8px 13px;font-size:13px;border-radius:10px}
.icon-button.compact-delete{width:32px;height:32px;border-radius:10px;font-size:19px;line-height:1}
.icon-button:disabled{opacity:.35;cursor:not-allowed}
.crop-picker-head{display:grid;grid-template-columns:1fr auto;align-items:end;gap:12px}
.crop-native-select{min-width:0}
.crop-browse-toggle{white-space:nowrap;padding:10px 15px;margin-bottom:0;align-self:end}
.crop-gallery-panel{margin:8px 0 16px;padding:15px;border:1px solid var(--line);border-radius:18px;background:linear-gradient(155deg,#fbfdf9,#f0f6ef);animation:rise .28s ease both}
.crop-gallery-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.crop-gallery-top>div{display:grid;line-height:1.2}.crop-gallery-top b{color:var(--forest);font-size:15px}.crop-gallery-top small{color:var(--mute);font-size:12px}
.crop-gallery-top input{max-width:235px;padding:8px 11px;font-size:13px;border-radius:10px}
.crop-photo-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.crop-photo-option{overflow:hidden;display:flex;flex-direction:column;min-width:0;padding:0;text-align:left;border:1px solid #dce8dc;border-radius:14px;background:#fff;color:var(--ink);transition:transform .2s,border-color .2s,box-shadow .2s}
.crop-photo-option:hover{transform:translateY(-3px);border-color:#83b391;box-shadow:0 9px 20px rgba(14,59,44,.1)}
.crop-photo-option.selected{border:2px solid var(--leaf2);box-shadow:0 0 0 3px rgba(46,139,87,.12)}
.crop-photo-option img{display:block;width:100%;height:86px;object-fit:cover;background:linear-gradient(135deg,#dcebd8,#c7dfc5)}
.crop-photo-option img.image-unavailable{display:none}
.crop-photo-option>span{display:grid;gap:2px;padding:8px 9px;line-height:1.25}
.crop-photo-option b{font-size:12px;color:var(--forest)}.crop-photo-option small{font-size:10px;color:var(--mute)}
.crop-photo-preview{overflow:hidden;border:1px solid var(--line);border-radius:16px;background:#f8fbf6}
.crop-photo-preview img{width:130px;height:96px;object-fit:cover}
.crop-photo-preview img.image-unavailable{display:none}
.source-detail-head{display:flex;align-items:center;gap:13px}
.source-detail-head>img{width:74px;height:62px;border-radius:12px;object-fit:cover;flex:none;box-shadow:0 4px 10px rgba(14,59,44,.12)}
.source-detail-head>div{display:grid;gap:3px}.source-detail-head>div span{font-size:12px;color:var(--mute)}
.choice-photo,.source-choice-photo{transition:transform .35s ease,filter .35s ease}
.choice:hover .choice-photo,.choice:hover .source-choice-photo{transform:scale(1.045);filter:saturate(1.1)}
.choice-photo{border-radius:12px}
.source-choice-photo{object-position:center}
.crop-photo-preview img,.farm-photo img,.step-photo img,.why-photo img,.action-photo-wrap img{transition:transform .7s cubic-bezier(.2,.8,.2,1),filter .4s}
.crop-photo-preview:hover img,.farm-photo:hover img,.action-card:hover .action-photo-wrap img{transform:scale(1.045);filter:saturate(1.08)}
.crop-photo-preview img.image-unavailable{display:none}
.image-unavailable{visibility:hidden}
.crop-photo-option:focus-visible,.choice:focus-visible,.plot-summary-select:focus-visible{outline:3px solid var(--wheat);outline-offset:3px}
.plot-toolbar{align-items:flex-end}
.plot-select-wrap{min-width:190px;flex:1;display:grid;gap:4px}.plot-select-wrap label{font-size:12px;font-weight:800;color:var(--mute)}
.plot-summary{transition:transform .2s,border-color .2s,box-shadow .2s}.plot-summary:hover{transform:translateY(-2px)}
.plot-summary.selected{border-color:#75a985;box-shadow:0 0 0 3px rgba(46,139,87,.1)}
.plot-summary-select{min-width:0;display:grid;gap:3px;text-align:left;background:transparent;border:0;color:var(--forest);padding:5px;flex:1}
.plot-summary-select small{font-size:11px;color:var(--mute)}
.plot-dot{box-shadow:0 0 0 3px rgba(255,255,255,.85),0 0 0 4px rgba(10,44,33,.12)}
.plot-mode-note{border-left:4px solid var(--wheat-d);animation:rise .25s ease both}
.mapbox{isolation:isolate;box-shadow:0 14px 35px rgba(14,59,44,.1)}
.leaflet-interactive{transition:fill-opacity .2s,stroke-width .2s}

/* More intentional motion without making the interface feel noisy. */
.panel,.metric-card,.widget-card,.est-card,.action-card,.scheme-card{transition:transform .22s ease,box-shadow .22s ease,border-color .22s ease}
.panel:hover,.widget-card:hover{box-shadow:0 15px 38px rgba(14,59,44,.09)}
.metric-card:hover,.scheme-card:hover{transform:translateY(-3px);box-shadow:0 12px 28px rgba(14,59,44,.11)}
.action-card:hover{border-color:#b7d1b9}
.hero-real-photo img{animation:slowZoom 18s ease-in-out infinite alternate}
@keyframes slowZoom{from{transform:scale(1)}to{transform:scale(1.055)}}
@media(max-width:900px){.nav-actions{width:100%;justify-content:space-between}.nav-actions>.row{flex:1}.saved-fields-compact{gap:8px}.saved-mini-copy{flex-basis:160px}}
@media(max-width:650px){
  .nav{align-items:center}.nav-actions{gap:6px;justify-content:space-between}.nav-actions>.row{width:auto;flex:1;gap:2px}.nav-actions .link{padding:7px 8px;font-size:12px}.language-switch>span{display:none}.language-switch button{padding:7px 9px}
  .saved-fields-compact{padding:9px;gap:7px}.saved-mini-copy{min-width:0;flex-basis:calc(100% - 54px)}.saved-profile-select{order:3;max-width:none;width:calc(100% - 82px);flex:1}.saved-fields-compact .btn.compact{order:4}.compact-delete{order:5}
  .crop-picker-head{grid-template-columns:1fr}.crop-browse-toggle{width:100%}.crop-gallery-top{align-items:stretch;flex-direction:column}.crop-gallery-top input{max-width:none;width:100%}.crop-photo-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.crop-photo-option img{height:100px}
  .source-detail-head>img{width:64px;height:54px}.plot-toolbar{display:grid;grid-template-columns:1fr 1fr}.plot-select-wrap{grid-column:1/-1}.plot-toolbar .btn{padding:9px 10px;font-size:13px}.plot-summary-grid{grid-template-columns:1fr}
}
@media(prefers-reduced-motion:reduce){.hero-real-photo img{animation:none}.panel,.metric-card,.widget-card,.est-card,.action-card,.scheme-card,.crop-photo-option{transition:none}}

/* Photo-led cards and better hierarchy for field inputs. */
.crop-photo-preview{display:flex;align-items:center;gap:14px;margin:-10px 0 17px;padding:9px}
.crop-photo-preview>div{display:grid;gap:3px;min-width:0}
.crop-photo-preview small{font-size:10px;font-weight:900;letter-spacing:.12em;color:var(--leaf2)}
.crop-photo-preview b{font-size:17px;color:var(--forest)}
.crop-photo-preview span{font-size:12px;color:var(--mute)}
.choice.soil-photo-choice{grid-template-columns:112px minmax(0,1fr);gap:13px;min-height:124px;padding:9px}
.choice.soil-photo-choice .swatch{position:absolute;z-index:2;top:16px;left:16px;width:20px;height:20px;border:2px solid #fff;border-radius:7px;box-shadow:0 2px 7px rgba(0,0,0,.22)}
.choice.soil-photo-choice .choice-photo{grid-column:1;grid-row:1;width:100%;height:104px;object-fit:cover;border-radius:12px;background:#e5eadf}
.choice.soil-photo-choice .ctext{grid-column:2;grid-row:1;align-self:center;min-width:0}
.choice.soil-photo-choice .ctext b{display:flex;flex-wrap:wrap;gap:4px;align-items:baseline;color:var(--forest);font-size:16px}
.choice.soil-photo-choice .ctext small{font-size:12px;line-height:1.35}
.choice.soil-photo-choice .ctext small i{color:var(--leaf);font-weight:800}
.choice.source-photo-choice{overflow:hidden;min-height:162px;gap:6px;padding:8px 8px 12px}
.choice.source-photo-choice .source-choice-photo{width:100%;height:98px;object-fit:cover;border-radius:12px;background:#e5eadf}
.choice.source-photo-choice .ico{position:absolute;top:17px;left:17px;width:33px;height:33px;margin:0;border:1px solid rgba(255,255,255,.6);border-radius:10px;background:rgba(255,255,255,.85);backdrop-filter:blur(7px);color:var(--forest)}
.choice.source-photo-choice .tick{top:15px;right:15px}
.choice.source-photo-choice b{font-size:14px;color:var(--forest)}
.choice.source-photo-choice .kn{font-size:11px}
.choice.source-photo-choice.on{background:#eef7ec}
.action-photo-wrap img.image-unavailable{display:none}
.farm-photo img.image-unavailable{display:none}
@media(max-width:650px){
  .choice.soil-photo-choice{grid-template-columns:88px minmax(0,1fr);min-height:114px;gap:10px}
  .choice.soil-photo-choice .choice-photo{height:96px}
  .choice.soil-photo-choice .ctext b{font-size:14px}
  .choice.soil-photo-choice .ctext small{font-size:11px}
  .choice.source-photo-choice{min-height:148px}
  .choice.source-photo-choice .source-choice-photo{height:84px}
  .crop-photo-preview img{width:104px;height:84px}
}

/* Additional photo-led and map interaction polish */
.est-crop-photo{display:flex;align-items:center;gap:12px;padding:9px;border:1px solid var(--line);border-radius:15px;background:#f7faf5;margin:12px 0}
.est-crop-photo img{width:104px;height:76px;object-fit:cover;border-radius:10px;background:#e4eee1}
.est-crop-photo img.image-unavailable{display:none}
.est-crop-photo span{display:grid;gap:2px;min-width:0}.est-crop-photo b{color:var(--forest)}.est-crop-photo small{font-size:12px;color:var(--mute)}
.drought-photo-card{overflow:hidden;padding-top:0!important}.drought-photo-card .drought-photo{height:150px;margin:0 -1px 16px;border-radius:20px 20px 0 0}.drought-photo-card .drought-photo img{height:150px;min-height:0}
.journal-head-photo{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,280px);gap:22px;align-items:center}
.journal-hero-photo{height:180px;border-radius:20px}.journal-hero-photo img{height:180px;min-height:0}
.plot-area-actions small{display:block;font-size:11px;color:var(--mute);font-weight:600}
.plot-mode-note{border-left:4px solid var(--wheat-d)}
@media(max-width:700px){.journal-head-photo{grid-template-columns:1fr}.journal-hero-photo,.journal-hero-photo img{height:150px}}
/* Photo thumbnails for quick insight and comparison. */
.gets li{display:flex;align-items:center;gap:10px;min-height:64px;padding:7px 9px;border-radius:13px;transition:background .2s,transform .2s}
.gets li:hover{background:#f1f7ef;transform:translateX(3px)}
.gets li>img{width:68px;height:48px;border-radius:9px;object-fit:cover;flex:none;box-shadow:0 3px 10px rgba(14,59,44,.1)}
.gets li>img.image-unavailable{display:none}
.result-title-row{display:flex;align-items:center;justify-content:space-between;gap:18px}
.result-title-row h2{margin:6px 0 0}
.result-crop-photo{width:156px;height:100px;object-fit:cover;border-radius:15px;box-shadow:0 8px 20px rgba(14,59,44,.12);flex:none}
.result-crop-photo.image-unavailable{display:none}
.tracker-hero{display:grid;grid-template-columns:minmax(150px,230px) minmax(0,1fr);gap:18px;align-items:center;margin-bottom:12px}
.tracker-hero>img{width:100%;height:132px;object-fit:cover;border-radius:15px}
.tracker-hero>div{display:grid;gap:5px}.tracker-hero h3{font-size:22px;margin:0;color:var(--forest)}.tracker-hero p{font-size:13px;color:var(--mute);margin:0}
.tracker-subhead{justify-content:flex-end;margin-top:-4px}

@media(max-width:650px){.result-title-row{align-items:flex-start}.result-crop-photo{width:96px;height:76px}.gets li>img{width:56px;height:44px}.tracker-hero{grid-template-columns:100px minmax(0,1fr);gap:11px}.tracker-hero>img{height:100px}.tracker-hero h3{font-size:18px}}

@media(prefers-reduced-motion:reduce){.gets li{transition:none}}

/* AGRICULTURAL FIELD OPERATIONS VISUAL SYSTEM */
:root{--forest:#173d27;--forest2:#0d2d1d;--leaf:#2b7043;--leaf2:#4c9652;--mint:#e8f0df;--bg:#eef0e4;--wheat:#e6b84b;--wheat-d:#b57d20;--ink:#19271c;--mute:#65715f;--line:#d7deca;--card:#fffdf7;--soil:#68452b;--water:#267e9b;--sh:0 2px 5px rgba(34,56,30,.06),0 16px 38px rgba(34,56,30,.11)}
body{background:#e8ecdf}
.app{background:radial-gradient(ellipse at 12% 0%,rgba(194,208,151,.22),transparent 32%),linear-gradient(180deg,#f2f3e9 0%,#e9eddf 100%)}
.nav{padding:12px clamp(18px,4vw,58px);background:rgba(17,48,30,.96);border-bottom:1px solid rgba(226,207,145,.24);box-shadow:0 8px 30px rgba(17,43,26,.18);color:#f7f2df}
.brand{color:#fff7e7}.brand small{color:#d4dfc4}.logo{background:#dcb75e;color:#15351f}.link{color:#dce6d6}.link:hover{background:rgba(255,255,255,.12);color:#fff}.link.cur{background:#e0b64d;color:#183720}
.language-switch{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.16)}.language-switch span{color:#e0e9db}.language-switch button{color:#edf2e7}.language-switch button.selected{background:#e0b64d;color:#183720}
.hero{background:radial-gradient(700px 420px at 82% 32%,rgba(124,157,76,.32),transparent 68%),linear-gradient(118deg,rgba(9,40,23,.96),rgba(22,73,39,.91)),url('https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=1800&q=85') center/cover;min-height:590px}
.hero:after{content:"";position:absolute;inset:auto 0 0;height:130px;background:linear-gradient(0deg,rgba(8,37,22,.45),transparent);pointer-events:none}
.hero>*{position:relative;z-index:1}.hero h1{max-width:800px;text-shadow:0 3px 28px rgba(0,0,0,.2)}
.asks{border-radius:20px;border-color:#d6ddc8;box-shadow:0 20px 60px rgba(26,54,30,.14)}
.section{max-width:1320px}.steps li,.why>div,.gets li,.panel,.widget-card,.metric-card,.action-card,.journal-note{transition:transform .24s ease,box-shadow .24s ease,border-color .24s ease}.steps li:hover,.panel:hover,.widget-card:hover,.metric-card:hover,.action-card:hover{transform:translateY(-3px);box-shadow:0 20px 46px rgba(29,58,31,.14)}
.steps li{border-top:4px solid #c49a43}.sico{background:#173e27;color:#eac96e}.why>div{border-top-color:#b68b37}.why>div:hover{transform:translateY(-3px)}
.cta{background:radial-gradient(500px 260px at 82% 0,rgba(154,183,97,.28),transparent 70%),linear-gradient(120deg,#173d27,#0d2d1d);border:1px solid rgba(218,187,99,.24)}
.planner{max-width:1500px;grid-template-columns:minmax(0,.98fr) minmax(0,1.02fr);gap:22px;padding-top:26px}
.ptitle{position:relative;padding:22px 26px;border:1px solid rgba(198,175,103,.38);border-radius:24px;background:linear-gradient(112deg,rgba(255,253,245,.97),rgba(239,241,224,.92));box-shadow:var(--sh);overflow:hidden}
.ptitle:after{content:"";position:absolute;right:-35px;top:-60px;width:220px;height:220px;border-radius:50%;border:1px solid rgba(82,119,60,.16);box-shadow:0 0 0 18px rgba(82,119,60,.045),0 0 0 38px rgba(82,119,60,.035),0 0 0 60px rgba(82,119,60,.025);pointer-events:none}
.ptitle h1{font-size:clamp(34px,4vw,50px);color:#173d27}.ptitle p{max-width:800px;color:#65715e}
.planner-field-brief{grid-column:1/-1;display:grid;grid-template-columns:minmax(240px,.88fr) minmax(0,1.12fr);overflow:hidden;border-radius:26px;background:linear-gradient(115deg,#173d27,#204d30);box-shadow:0 20px 48px rgba(23,61,39,.18);color:#fff;border:1px solid rgba(226,197,112,.24);min-height:205px}
.planner-field-image{position:relative;min-height:205px;overflow:hidden}.planner-field-image:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent 45%,rgba(22,59,35,.66)),linear-gradient(0deg,rgba(8,35,20,.3),transparent 55%)}.planner-field-image img{width:100%;height:100%;position:absolute;inset:0;object-fit:cover;transition:transform 1.2s ease}.planner-field-brief:hover .planner-field-image img{transform:scale(1.055)}
.image-chip{position:absolute;z-index:1;left:16px;bottom:16px;padding:6px 11px;border-radius:99px;background:rgba(15,42,25,.76);border:1px solid rgba(255,255,255,.3);font-size:10px;font-weight:800;letter-spacing:.11em;color:#fff}
.planner-field-copy{padding:24px 30px;align-self:center}.planner-field-copy .eyebrow{color:#d7bd70}.planner-field-copy h2{font-size:clamp(25px,3vw,36px);margin:6px 0 9px;color:#fff}.planner-field-copy p{margin:0;color:#d9e6d3;max-width:62ch;font-size:15px}.planner-brief-stats{display:flex;gap:26px;margin-top:19px}.planner-brief-stats span{display:grid;gap:0}.planner-brief-stats b{font:700 25px 'Fraunces',serif;color:#f0cc71}.planner-brief-stats small{font-size:11px;color:#d3e1ce;text-transform:uppercase;letter-spacing:.08em}
.panel{border:1px solid #d7deca;background:linear-gradient(150deg,#fffef9,#f7f8ee);box-shadow:0 12px 34px rgba(36,59,31,.08);border-radius:25px}.map-panel{top:86px}.pnum{background:#1b452b;color:#efca67;box-shadow:0 6px 12px rgba(18,57,31,.16)}.phead h2{color:#173d27}
.mapbox{height:500px;border:5px solid #fff;border-radius:19px;box-shadow:0 12px 30px rgba(35,62,32,.14)}.leaflet-container{font-family:'Mukta',sans-serif}.plot-toolbar .btn{min-height:42px}.plot-summary{background:#f6f5e9;border-color:#e1e0ce}.plot-summary.selected{background:#e9f0df;border-color:#648e54}
.choice{border-radius:17px;background:#fffef8;border-color:#e0e1d0}.choice:hover{transform:translateY(-2px);box-shadow:0 12px 24px rgba(39,72,34,.12)}.choice.on{background:#edf4e4;border-color:#517d43;box-shadow:0 0 0 3px rgba(92,137,69,.16)}
.field input,.field select,.coords input{background:#fffef9;border-color:#d9decd;border-radius:13px}.field label,.field{color:#263a29}
.btn{border-radius:12px;letter-spacing:.01em}.btn.primary{background:linear-gradient(135deg,#edc45b,#dba83d);box-shadow:0 4px 0 #ad7d26,0 10px 22px rgba(164,125,41,.18)}.btn.primary:hover:not(:disabled){filter:saturate(1.1);transform:translateY(-2px)}.btn.secondary{border-color:#cbd6c0;background:#f5f7ed;color:#21452c}.btn.secondary:hover{background:#e9f0e1;border-color:#9db28b;transform:translateY(-1px)}
.ptitle .prog .pbar{background:#dbe2d1}.ptitle .prog .pbar i{background:linear-gradient(90deg,#467e3c,#d8ac49)}
.result{max-width:1340px;padding:34px 24px 60px}.demo-banner{border-radius:15px;background:#f4e9c7;border-color:#e0c781}.rhead{background:radial-gradient(600px 300px at 85% 0,rgba(124,160,81,.35),transparent 70%),linear-gradient(120deg,#173d27,#0b2e1d);border:1px solid rgba(213,185,106,.27);box-shadow:0 22px 48px rgba(17,55,29,.2)}.rhead h2{font-size:clamp(29px,4vw,46px)}.viab{border-radius:20px;box-shadow:var(--sh)}
.dashboard-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.metric-card{border:1px solid #dbe1d0;border-radius:19px;background:linear-gradient(145deg,#fffef8,#f1f3e8);box-shadow:0 9px 24px rgba(38,63,34,.07);min-height:142px;position:relative;overflow:hidden}.metric-card:after{content:"";position:absolute;width:95px;height:95px;border:1px solid rgba(94,133,69,.14);border-radius:50%;right:-28px;bottom:-35px;box-shadow:0 0 0 11px rgba(94,133,69,.035),0 0 0 23px rgba(94,133,69,.025)}.metric-card b{font-size:32px;color:#183d27}.metric-card.water{background:linear-gradient(145deg,#eef5e4,#e0ead8)}
.widget-card{border:1px solid #dbe1d0;border-radius:22px;background:linear-gradient(150deg,#fffef9,#f7f8ef);box-shadow:0 12px 34px rgba(39,61,34,.08)}.widget-head h3,.plan-title{color:#173d27}.water-budget-widget{padding:24px}.weather-overview{border-radius:24px;background:linear-gradient(115deg,#173d27,#245639);box-shadow:0 18px 38px rgba(25,63,35,.16)}.weather-big{background:radial-gradient(circle at 75% 20%,rgba(240,207,118,.23),transparent 50%),linear-gradient(135deg,#214d30,#173d27)}.weather-detail{background:#f7f7ed;border-radius:0 22px 22px 0}.rain-widget{padding:24px}.rain-column i.forecast{background:linear-gradient(180deg,#9cc16c,#4a8851)}.rain-column i.observed{background:#b9c8aa}
.action-card{border-radius:22px;border:1px solid #dce2d0;box-shadow:0 10px 26px rgba(37,63,34,.08);overflow:hidden}.action-photo-wrap img{transition:transform .7s cubic-bezier(.18,.7,.2,1)}.action-card:hover .action-photo-wrap img{transform:scale(1.07)}.action-content h4{color:#183d27}.alternative-card{border:1px solid #d9d3b9;border-radius:22px;background:linear-gradient(120deg,#f7f1d9,#fffdf5);box-shadow:var(--sh)}
.journal-page{max-width:1420px;padding:32px 24px 76px}.journal-head{background:radial-gradient(620px 260px at 84% -5%,rgba(202,175,87,.26),transparent 66%),linear-gradient(115deg,#163b26,#244f31);box-shadow:0 20px 48px rgba(22,55,30,.18);border:1px solid rgba(212,185,104,.28);padding:34px}.journal-head h1{font-size:clamp(35px,4.4vw,54px);max-width:14ch}.journal-head p{font-size:16px;max-width:68ch}.journal-hero-photo{border:4px solid rgba(255,255,255,.32);box-shadow:0 15px 38px rgba(0,0,0,.2)}.journal-context{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 17px}.journal-context span{display:grid;gap:2px;padding:9px 13px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.17);border-radius:12px;min-width:155px}.journal-context small{color:#d6e0c6;font-size:10px;letter-spacing:.1em}.journal-context b{color:#fff;font-size:13px}.journal-intro-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(230px,.7fr);gap:20px;margin:0 0 20px}.journal-intro-grid>article{padding:24px 27px;border:1px solid #d9dfce;border-radius:21px;background:linear-gradient(135deg,#fffef8,#f0f2e6);box-shadow:var(--sh)}.journal-intro-grid>article h3{font-size:29px;color:#193e28;margin:7px 0}.journal-intro-grid>article p{margin:0;color:#64705e}.journal-inline-photo{height:100%;min-height:180px;border-radius:21px;box-shadow:var(--sh)}.journal-inline-photo img{height:100%;min-height:180px;object-fit:cover}
.tracker-widget{padding:24px}.tracker-hero{grid-template-columns:minmax(190px,280px) minmax(0,1fr);padding-bottom:20px;border-bottom:1px solid #e0e4d7}.tracker-hero>img{height:158px;border-radius:17px;box-shadow:0 8px 24px rgba(29,61,31,.13)}.tracker-hero h3{font-size:30px;color:#193e28}.tracker-hero p{font-size:15px}.tracker-stats{grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}.tracker-stats>div{border:1px solid #dfe3d5;border-radius:15px;background:linear-gradient(145deg,#fffef9,#eff3e8);padding:14px;min-width:0}.tracker-stats b{font:700 23px 'Fraunces',serif;color:#1b472a}.tracker-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:6px 0 18px}.tracker-form{grid-template-columns:repeat(3,minmax(0,1fr));padding:20px;border-radius:17px;background:#f2f4e9;border:1px solid #dde3d3}.tracker-form .field{margin-bottom:6px}.tracker-form .tracker-note{grid-column:span 2}.tracker-form .btn{align-self:end;min-height:50px}.usage-chart{padding:20px;border-radius:18px;background:linear-gradient(135deg,#173d27,#245a35);color:#fff}.usage-chart h4{color:#fff}.usage-bars>div i{background:linear-gradient(180deg,#eac85e,#7eac58);border-radius:6px 6px 2px 2px}.usage-bars>div small{color:#e3eadb}.log-list article{padding:14px 16px;background:#fbfcf5;border:1px solid #e1e5d9;border-radius:13px;margin-top:8px}.log-list article:hover{background:#f0f4e7}.reminder-box{background:#f5f4e8;border:1px solid #dedecb;border-radius:16px;padding:15px}.journal-note{margin-top:18px;background:#f6efd9;border-color:#e0d1a9}
.planning-screen{position:fixed;inset:0;z-index:8000;display:grid;place-items:center;padding:22px;background:rgba(12,37,21,.76);backdrop-filter:blur(10px)}.planning-screen-card{width:min(440px,100%);padding:34px;border-radius:25px;text-align:center;background:#fffdf5;box-shadow:0 30px 90px rgba(0,0,0,.32);border:1px solid #e3d4aa}.planning-screen-card h2{font-size:30px;color:#173d27;margin:7px 0}.planning-screen-card p{color:#65715f}.planning-orbit{width:78px;height:78px;margin:0 auto 22px;border:2px dashed #88a56d;border-radius:50%;position:relative;animation:orbitSpin 4s linear infinite}.planning-orbit span,.planning-orbit i,.planning-orbit b{position:absolute;display:block;width:14px;height:14px;border-radius:50%;background:#d7ad4d;top:-6px;left:31px}.planning-orbit i{background:#4f8c4c;top:auto;left:auto;right:-5px;bottom:13px}.planning-orbit b{background:#2d7890;top:auto;bottom:-5px;left:14px}.planning-progress{height:7px;background:#e4eadb;border-radius:99px;overflow:hidden;margin:18px 0 8px}.planning-progress i{display:block;height:100%;background:linear-gradient(90deg,#467e3c,#d6ae4d);border-radius:99px;animation:planProgress 1.8s ease-in-out infinite alternate}
.page-failure{max-width:800px;margin:70px auto;padding:38px;border:1px solid #e3c0aa;border-radius:24px;background:#fff8f3;box-shadow:var(--sh)}.page-failure h2{font-size:34px;color:#713b24;margin:8px 0}.page-failure p{padding:14px;background:#f8e7df;border-radius:12px;color:#693a29;font-family:monospace;font-size:13px;overflow-wrap:anywhere}
.mic-state{font-size:12px;color:var(--mute)}.mic-state.granted{color:#2c7141;font-weight:800}.mic-state.denied,.mic-state.unsupported{color:#9b3e2b;font-weight:800}
@keyframes orbitSpin{to{transform:rotate(360deg)}}@keyframes planProgress{from{width:18%}to{width:95%}}
@media(max-width:1000px){.planner{grid-template-columns:1fr}.map-panel{position:relative;top:auto}.planner-field-brief{grid-template-columns:.8fr 1.2fr}.tracker-stats{grid-template-columns:repeat(3,minmax(0,1fr))}.dashboard-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.nav{align-items:flex-start;flex-wrap:wrap;padding:10px 14px}.nav-actions{width:100%;display:flex;flex-wrap:wrap;justify-content:space-between}.nav-actions>.row{gap:2px}.link{padding:7px 9px;font-size:13px}.planner{padding:19px 12px;gap:14px}.ptitle{padding:20px 17px}.planner-field-brief{grid-template-columns:1fr}.planner-field-image{min-height:145px}.planner-field-copy{padding:19px}.planner-brief-stats{gap:18px}.panel{padding:18px}.mapbox{height:355px}.dashboard-grid{grid-template-columns:1fr 1fr}.result{padding:20px 12px 45px}.journal-page{padding:20px 12px 50px}.journal-head{padding:21px 17px}.journal-intro-grid{grid-template-columns:1fr}.journal-inline-photo,.journal-inline-photo img{min-height:150px;height:150px}.tracker-widget{padding:16px}.tracker-hero{grid-template-columns:1fr}.tracker-hero>img{height:160px}.tracker-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.tracker-form{grid-template-columns:1fr 1fr;padding:13px}.tracker-form .tracker-note{grid-column:1/-1}.tracker-form .btn{grid-column:1/-1}.journal-context span{flex:1}}
@media(max-width:420px){.dashboard-grid{grid-template-columns:1fr}.planner-brief-stats{justify-content:space-between}.plot-toolbar{grid-template-columns:1fr}.plot-select-wrap{grid-column:auto}.tracker-form{grid-template-columns:1fr}.tracker-form .tracker-note{grid-column:auto}}

/* Field operations command deck — richer agricultural data layer */
.field-insights-board{margin:18px 0 24px;border:1px solid #d4dfce;border-radius:28px;overflow:hidden;background:#fffef8;box-shadow:0 18px 44px rgba(24,56,31,.1)}
.insights-cover{min-height:250px;position:relative;overflow:hidden;display:flex;align-items:flex-end;padding:28px 32px;color:#fff;isolation:isolate}
.insights-cover>img{position:absolute;inset:0;z-index:-2;width:100%;height:100%;object-fit:cover;animation:insightZoom 18s ease-in-out infinite alternate}
.insights-cover-overlay{position:absolute;inset:0;z-index:-1;background:linear-gradient(90deg,rgba(9,35,20,.93),rgba(13,51,29,.72) 50%,rgba(11,40,22,.28)),linear-gradient(0deg,rgba(10,31,17,.55),transparent 75%)}
.insights-cover-copy{max-width:65%;position:relative;z-index:1}.insights-cover-copy .eyebrow{color:#e4d397}.insights-cover-copy h3{font-size:clamp(28px,3.7vw,43px);margin:8px 0 6px;color:#fff}.insights-cover-copy p{color:#eef3e9;margin:0 0 16px;font-size:15px}.insights-cover-tags{display:flex;flex-wrap:wrap;gap:7px}.insights-cover-tags span{padding:6px 10px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.1);backdrop-filter:blur(8px);border-radius:100px;font-size:11px;letter-spacing:.04em;color:#f7f7eb}
.insights-cover-stamp{position:absolute;right:28px;bottom:27px;width:164px;padding:15px 16px;border:1px solid rgba(255,255,255,.36);border-radius:19px;background:rgba(243,225,173,.92);color:#173d27;box-shadow:0 15px 36px rgba(0,0,0,.18);transform:rotate(2deg);animation:stampFloat 5s ease-in-out infinite}.insights-cover-stamp span,.insights-cover-stamp i{display:block;font-size:9px;letter-spacing:.13em;font-style:normal;font-weight:800}.insights-cover-stamp b{display:block;font:700 30px 'Fraunces',serif;margin:3px 0}.insights-cover-stamp b small{font-size:15px}.insights-cover-stamp i{font-size:9px;letter-spacing:0;font-weight:600;opacity:.7}
.insights-tabs{display:flex;gap:8px;padding:13px 18px;background:#eff2e7;border-bottom:1px solid #dce3d5}.insights-tabs button{display:flex;align-items:center;gap:8px;padding:11px 17px;border:1px solid transparent;border-radius:12px;background:transparent;color:#536b50;font-weight:800;font-size:14px;transition:.2s}.insights-tabs button span{font-size:19px;color:#8a9b60}.insights-tabs button:hover{background:#fffdf4;transform:translateY(-2px)}.insights-tabs button.active{background:#173f2b;color:#fff;border-color:#244e34;box-shadow:0 5px 14px rgba(20,57,34,.19)}.insights-tabs button.active span{color:#e6c66c}
.insight-panel{padding:25px 28px 22px;animation:panelIn .32s ease both}.insight-panel-heading{display:flex;justify-content:space-between;align-items:center;gap:14px;margin-bottom:20px}.insight-panel-heading h4{font-size:25px;color:#193e28;margin-top:5px}.insight-status,.weather-pulse,.investment-remaining{border-radius:100px;padding:8px 12px;font-size:11px;font-weight:800;background:#f2efdc;color:#785b20;white-space:nowrap}.insight-status.good{background:#e5f1dd;color:#316339}.weather-pulse{display:flex;align-items:center;gap:7px;background:#e4f0e7;color:#28613a}.weather-pulse i{width:8px;height:8px;background:#3b9955;border-radius:50%;box-shadow:0 0 0 4px rgba(59,153,85,.13);animation:agroPulse 1.8s infinite}.investment-remaining{background:#f4ecd1;color:#75551b}
.insight-water-columns{display:grid;grid-template-columns:220px 1fr;gap:26px;align-items:center}.insight-water-visual{display:flex;align-items:center;gap:15px}.water-tank{width:76px;height:150px;border:3px solid #4c7354;border-radius:15px 15px 22px 22px;background:repeating-linear-gradient(0deg,transparent 0 28px,rgba(40,83,52,.12) 29px 30px),#f1f4e8;position:relative;overflow:hidden;box-shadow:inset 0 5px 16px rgba(12,52,27,.12)}.tank-water{position:absolute;bottom:0;left:0;right:0;background:linear-gradient(180deg,#7fc0c3,#267c91);transition:height .7s cubic-bezier(.2,.7,.2,1);overflow:hidden}.tank-water span{position:absolute;top:-8px;left:-20%;width:140%;height:15px;border-radius:50%;background:rgba(230,255,248,.36);animation:waterWave 4s linear infinite}.tank-mark{position:absolute;left:0;right:0;border-top:1px dashed rgba(38,70,42,.38)}.mark-75{top:25%}.mark-50{top:50%}.mark-25{top:75%}.insight-water-visual>div:last-child{display:grid;gap:2px}.insight-water-visual b{font:700 25px 'Fraunces',serif;color:#1b472e}.insight-water-visual small{font-size:11px;color:#71806a;max-width:100px}.insight-water-list{display:grid;gap:17px}.insight-water-list>div{display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px}.insight-water-list span{font-size:13px;color:#60705d}.insight-water-list b{font:700 15px 'Fraunces',serif;color:#1e462e}.insight-line{grid-column:1/-1;height:9px;border-radius:99px;background:#e8ecdf;overflow:hidden}.insight-line i{display:block;height:100%;background:linear-gradient(90deg,#a8b77b,#426d43);border-radius:99px;transition:width .8s}.insight-line.green i{background:linear-gradient(90deg,#69aa66,#1d6846)}.insight-line.gold i{background:linear-gradient(90deg,#eac75b,#bf8429)}.insight-footnote{margin:18px 0 0;padding:11px 13px;border-left:3px solid #cba247;background:#f7f3e5;color:#68715f;border-radius:0 9px 9px 0;font-size:11px;line-height:1.55}
.weather-intelligence-grid{display:grid;grid-template-columns:1.4fr .8fr;gap:22px}.weather-intelligence-main{border-radius:18px;padding:20px 22px;background:linear-gradient(135deg,#153f31,#246148);color:#fff;position:relative;overflow:hidden}.weather-intelligence-main:after{content:' ';position:absolute;right:-35px;top:-45px;width:170px;height:170px;border-radius:50%;border:1px solid rgba(255,255,255,.14);box-shadow:0 0 0 20px rgba(255,255,255,.035),0 0 0 42px rgba(255,255,255,.025)}.weather-intelligence-main strong{display:block;font:700 42px 'Fraunces',serif;color:#f1d47e}.weather-intelligence-main>span{font-size:12px;color:#d8e7d5}.rain-mini-bars{position:relative;z-index:1;display:flex;gap:10px;align-items:flex-end;height:118px;margin-top:13px;overflow:hidden}.rain-mini-bars>div{display:grid;justify-items:center;gap:7px;flex:1;min-width:0}.rain-mini-bars i{width:min(100%,27px);max-height:78px;min-height:3px;border-radius:7px 7px 2px 2px;background:linear-gradient(180deg,#e8cc73,#85a95b);align-self:end;animation:barRise .75s ease both}.rain-mini-bars i.observed{background:linear-gradient(180deg,#a9ced0,#4e9ca2)}.rain-mini-bars small{font-size:9px;color:#e1eadd}.weather-intelligence-stats{display:grid;gap:9px}.weather-intelligence-stats span{padding:12px 15px;border:1px solid #dce3d5;border-radius:14px;background:#f8f8ef;display:flex;align-items:center;justify-content:space-between;gap:7px}.weather-intelligence-stats small{font-size:11px;color:#65765e}.weather-intelligence-stats b{font:700 18px 'Fraunces',serif;color:#20482d}
.investment-meter{height:20px;border:4px solid #eceddf;border-radius:99px;background:#e8eadc;overflow:hidden}.investment-spent{height:100%;border-radius:99px;background:repeating-linear-gradient(135deg,#d9b34e 0 9px,#e8ca72 9px 18px);transition:width .8s cubic-bezier(.2,.7,.2,1)}.investment-labels{display:flex;justify-content:space-between;gap:12px;margin:9px 0 18px;color:#60705e;font-size:12px}.investment-labels b{display:block;color:#1b472e;font-size:18px}.investment-split{display:grid;grid-template-columns:1fr 1fr;gap:13px}.investment-split article{padding:17px;border-radius:16px;background:#edf4e8;border:1px solid #d6e4d2;display:grid;gap:5px}.investment-split article+article{background:#f7f0df;border-color:#e8ddba}.investment-split small{font-size:9px;letter-spacing:.12em;font-weight:900;color:#517044}.investment-split b{font:700 23px 'Fraunces',serif;color:#1b472e}.investment-split span{font-size:11px;color:#657460}
@keyframes insightZoom{from{transform:scale(1)}to{transform:scale(1.08)}}@keyframes stampFloat{0%,100%{transform:translateY(0) rotate(2deg)}50%{transform:translateY(-7px) rotate(1deg)}}@keyframes panelIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}@keyframes agroPulse{50%{box-shadow:0 0 0 7px rgba(59,153,85,.04)}}@keyframes waterWave{to{transform:translateX(20%)}}@keyframes barRise{from{transform:scaleY(.2);transform-origin:bottom}to{transform:scaleY(1);transform-origin:bottom}}
/* journal operation tools */
.journal-analytics-head{display:flex;align-items:end;justify-content:space-between;gap:16px;margin:27px 0 12px}.journal-analytics-head h4{color:#193e28;font-size:27px;margin-top:5px}.journal-filters{display:flex;gap:8px;flex-wrap:wrap}.journal-filters select{border:1px solid #cbd7c4;background:#fbfcf4;border-radius:10px;padding:9px 12px;color:#2b4c30;font:700 12px 'Mukta',sans-serif}.journal-kpi-strip{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.journal-kpi-strip>div{padding:14px 16px;border-radius:14px;background:linear-gradient(145deg,#f3f5ea,#e9efdf);border:1px solid #d9e2d2;display:grid;gap:3px}.journal-kpi-strip small{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#66745f}.journal-kpi-strip b{font:700 23px 'Fraunces',serif;color:#1b472e}.journal-chart-grid{display:grid;grid-template-columns:1.25fr .75fr;gap:13px;margin:12px 0 21px}.usage-chart-title{display:flex;align-items:center;justify-content:space-between;gap:10px}.usage-chart-title span{font-size:10px;color:#e5ecd8}.method-breakdown{padding:19px 20px;border-radius:18px;background:#f3f5ea;border:1px solid #dce3d3}.method-breakdown h4{font-size:18px;color:#1e462e;margin-bottom:15px}.method-breakdown>div{margin:11px 0}.method-breakdown>div>span{display:flex;justify-content:space-between;gap:6px;color:#52664e;font-size:11px}.method-breakdown>div>span b{color:#254d31}.method-breakdown>div>i{display:block;height:7px;margin-top:5px;border-radius:99px;background:#e0e6d7;overflow:hidden}.method-breakdown>div>i em{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#8eac63,#1f6846);transition:width .7s}.litre-presets{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}.litre-presets button{border:1px solid #d6dfcd;background:#f6f7ef;border-radius:7px;padding:4px 7px;color:#426143;font-size:10px;font-weight:700}.litre-presets button.active,.litre-presets button:hover{background:#1d5737;color:#fff;border-color:#1d5737}.method-photo-preview{display:flex;align-items:center;gap:9px;margin-top:6px;padding:6px;border:1px solid #dce4d7;border-radius:10px;background:#f5f7ee}.method-photo-preview img{width:55px;height:38px;object-fit:cover;border-radius:6px}.method-photo-preview small{font-size:10px;color:#5f705b}.log-list-heading{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:16px 0 6px}.log-list-heading h4{font-size:20px;color:#1c442d}.log-list-heading span{font-size:10px;color:#75806c}.journal-empty-state{display:grid;grid-template-columns:180px 1fr;align-items:center;gap:17px;padding:17px;border-radius:18px;background:#f4f5e9;border:1px dashed #bdcba9}.journal-empty-state img{width:100%;height:112px;object-fit:cover;border-radius:12px}.journal-empty-state b{font:700 18px 'Fraunces',serif;color:#20482d}.journal-empty-state p{font-size:12px;color:#677460;margin:5px 0 0}
@media(max-width:760px){.insights-cover{min-height:310px;padding:21px;align-items:flex-start;flex-direction:column;justify-content:flex-end}.insights-cover-copy{max-width:100%;padding-right:0}.insights-cover-stamp{position:relative;right:auto;bottom:auto;margin-top:17px;width:auto;min-width:148px;align-self:flex-end}.insights-tabs{overflow-x:auto;padding:10px}.insights-tabs button{white-space:nowrap;padding:9px 12px;font-size:12px}.insight-panel{padding:18px 16px}.insight-water-columns,.weather-intelligence-grid,.journal-chart-grid{grid-template-columns:1fr}.insight-water-visual{justify-content:center}.weather-intelligence-stats{grid-template-columns:repeat(3,1fr)}.weather-intelligence-stats span{display:grid}.investment-labels{font-size:10px}.journal-analytics-head{align-items:flex-start;flex-direction:column}.journal-filters{width:100%}.journal-filters select{flex:1;min-width:0}.journal-empty-state{grid-template-columns:110px 1fr}.journal-empty-state img{height:100px}}
@media(max-width:460px){.insights-cover-stamp{align-self:flex-start}.insight-panel-heading{align-items:flex-start;flex-direction:column}.weather-intelligence-stats{grid-template-columns:1fr}.investment-split{grid-template-columns:1fr}.journal-kpi-strip{grid-template-columns:1fr 1fr}.journal-kpi-strip>div:last-child{grid-column:1/-1}.journal-empty-state{grid-template-columns:1fr}.journal-empty-state img{height:140px}.journal-filters{flex-direction:column}}

@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}

/* === Field editorial landing experience === */
.landing-page{background:#f1f0e5;color:#193525;overflow:hidden}
.land-hero{position:relative;isolation:isolate;min-height:690px;display:flex;align-items:stretch;background:#173b27;overflow:hidden;--pointer-x:72%;--pointer-y:40%}
.land-hero-photo{position:absolute!important;inset:0;width:100%;height:100%;border-radius:0!important;z-index:0;background:#173b27}
.land-hero-photo img{width:100%;height:100%;min-height:690px;object-fit:cover;object-position:center 44%;filter:saturate(.86) contrast(1.04);animation:landHeroDrift 24s ease-in-out infinite alternate}
.land-hero-photo figcaption{left:auto;right:5.3vw;bottom:28px;font-size:10px;letter-spacing:.12em;text-transform:uppercase}
.land-hero-scrim{position:absolute;inset:0;z-index:1;background:linear-gradient(90deg,rgba(8,31,19,.96) 0%,rgba(10,39,24,.91) 37%,rgba(12,48,28,.58) 68%,rgba(8,31,19,.38) 100%),linear-gradient(0deg,rgba(5,26,16,.62),transparent 42%)}
.land-hero:before{content:"";position:absolute;z-index:2;inset:0;background:radial-gradient(520px circle at var(--pointer-x) var(--pointer-y),rgba(189,170,95,.2),transparent 68%);pointer-events:none;transition:background-position .15s}
.land-hero-grain{position:absolute;inset:0;z-index:2;opacity:.12;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.23'/%3E%3C/svg%3E")}
.land-hero-inner{width:min(1380px,100%);margin:0 auto;padding:90px 5.5vw 112px;display:grid;grid-template-columns:minmax(0,1.12fr) minmax(330px,.72fr);gap:clamp(38px,6vw,100px);align-items:center;position:relative;z-index:3}
.land-hero-copy{max-width:760px;color:#fff;animation:landRise .8s both}
.land-kicker{display:inline-flex;align-items:center;gap:10px;padding:9px 14px;border:1px solid rgba(234,222,174,.3);border-radius:99px;background:rgba(7,35,21,.36);backdrop-filter:blur(12px);color:#f0e2ae;font-size:10px;font-weight:900;letter-spacing:.19em}
.land-kicker i,.land-live-dot{width:8px;height:8px;border-radius:50%;background:#d0b45f;box-shadow:0 0 0 5px rgba(208,180,95,.13);display:inline-block;animation:landPulse 2.2s infinite}
.land-hero h1{font:600 clamp(48px,6.7vw,92px)/.98 'Fraunces',Georgia,serif;letter-spacing:-.045em;color:#fff;margin:29px 0 23px;max-width:830px}
.land-hero h1 em,.land-section-heading h2 em,.land-atlas-head h2 em,.land-estimator-heading h2 em,.land-journal-content h2 em,.land-final-cta h2 em{font-style:italic;color:#ddc77d}
.land-hero-lead{max-width:650px;color:rgba(247,247,231,.86);font-size:clamp(17px,1.6vw,20px);line-height:1.75;margin:0 0 30px}
.land-hero-actions{display:flex;align-items:center;gap:25px;flex-wrap:wrap}
.land-primary{background:#d7bd70!important;color:#193923!important;border:1px solid #edda9b!important;box-shadow:0 5px 0 #927b40,0 18px 40px rgba(0,0,0,.19)!important;border-radius:5px!important;padding:15px 23px!important;font-size:16px!important;letter-spacing:.01em}
.land-primary:hover{transform:translateY(-3px)!important;box-shadow:0 8px 0 #927b40,0 22px 44px rgba(0,0,0,.24)!important;background:#e4cb80!important}
.land-primary span{font-size:20px;transition:transform .25s}.land-primary:hover span{transform:translate(3px,-3px)}
.land-text-action{border:0;background:transparent;color:#f4edcf;font-weight:700;padding:12px 0;font-size:14px}.land-text-action span{display:inline-block;margin-left:9px;transition:transform .2s}.land-text-action:hover span{transform:translateY(4px)}
.land-proofline{display:flex;gap:23px;flex-wrap:wrap;margin-top:42px;padding-top:19px;border-top:1px solid rgba(237,235,212,.22);color:rgba(255,255,255,.76);font-size:12px;letter-spacing:.025em}
.land-proofline span{display:flex;align-items:center;gap:9px}.land-proofline b{color:#ddc77d;font-size:10px;letter-spacing:.13em}
.land-hero-side{position:relative;justify-self:end;width:min(385px,100%);animation:landRise .9s .12s both}
.land-intel-card{position:relative;padding:23px 25px 18px;border:1px solid rgba(245,239,209,.38);border-radius:5px;background:linear-gradient(145deg,rgba(245,242,222,.94),rgba(226,229,205,.91));color:#173a27;box-shadow:0 32px 80px rgba(0,0,0,.32);overflow:hidden;transform:rotate(1.4deg);transition:transform .5s cubic-bezier(.2,.8,.2,1)}
.land-intel-card:hover{transform:rotate(0) translateY(-7px)}
.land-intel-card:after{content:"";position:absolute;right:-80px;top:-80px;width:220px;height:220px;border-radius:50%;border:1px solid rgba(30,76,44,.1);box-shadow:0 0 0 22px rgba(30,76,44,.035),0 0 0 48px rgba(30,76,44,.025)}
.land-intel-top{display:flex;align-items:center;gap:9px;font-size:9px;font-weight:900;letter-spacing:.18em;color:#55704e}
.land-live-dot{background:#47865a;box-shadow:0 0 0 5px rgba(71,134,90,.13)}
.land-intel-title{font:600 31px/1.04 'Fraunces',serif;letter-spacing:-.035em;margin-top:18px;position:relative;z-index:1}
.land-water-orbit{width:185px;height:185px;position:relative;margin:0 auto 7px;display:grid;place-items:center}
.land-orbit-ring{position:absolute;inset:17px;border:1px solid rgba(44,94,55,.28);border-radius:50%}.ring-a{transform:rotate(-29deg) scaleX(.73);border-style:dashed;animation:orbitTurn 22s linear infinite}.ring-b{transform:rotate(42deg) scaleX(.9);border-color:rgba(174,137,55,.55);animation:orbitTurn 30s linear infinite reverse}
.land-orbit-core{position:relative;z-index:1;width:98px;height:98px;border-radius:50%;display:grid;align-content:center;justify-items:center;background:radial-gradient(circle at 35% 28%,#82aa71,#285d3c 72%);border:5px solid rgba(255,255,255,.56);box-shadow:0 12px 26px rgba(29,71,39,.22),0 0 0 9px rgba(45,95,56,.08);color:#fff;animation:landFloat 4.5s ease-in-out infinite}
.land-orbit-core span{font:700 28px 'Fraunces',serif}.land-orbit-core small{font-size:8px;letter-spacing:.19em;color:#e7edc8;font-weight:900}
.orbit-leaf{position:absolute;width:23px;height:37px;border-radius:100% 0 100% 0;background:linear-gradient(145deg,#9fb56d,#47784c);box-shadow:0 5px 10px rgba(20,60,31,.12)}.leaf-a{top:15px;left:35px;transform:rotate(-32deg)}.leaf-b{right:24px;top:55px;transform:rotate(45deg) scale(.78)}.leaf-c{left:36px;bottom:18px;transform:rotate(155deg) scale(.72)}
.land-intel-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;border-top:1px solid rgba(36,76,43,.17);border-bottom:1px solid rgba(36,76,43,.17);padding:13px 0}
.land-intel-stats span{display:grid;gap:1px;text-align:center}.land-intel-stats b{font:700 25px 'Fraunces',serif;color:#28563a}.land-intel-stats small{font-size:9px;color:#65715a;letter-spacing:.03em}
.land-intel-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:12px;color:#65715a;font-size:10px;line-height:1.45}.land-arrow{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;background:#234e34;color:#f4e8b9;font-size:17px}
.land-floating-note{position:absolute;left:-38px;bottom:-28px;display:flex;align-items:center;gap:11px;padding:12px 16px;background:#fffdf2;border:1px solid rgba(27,66,36,.13);box-shadow:0 14px 35px rgba(0,0,0,.2);transform:rotate(-2deg);animation:landFloat 5.2s ease-in-out infinite}
.land-note-icon{display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:#dfe9d4;color:#2a603d;font-size:23px}.land-floating-note span:last-child{display:grid;gap:1px}.land-floating-note b{font-size:11px;color:#24472e}.land-floating-note small{font-size:9px;color:#74806a}
.land-hero-bottom{position:absolute;z-index:4;left:5.5vw;right:5.5vw;bottom:19px;display:flex;justify-content:space-between;gap:12px;color:rgba(244,240,217,.64);font-size:9px;font-weight:800;letter-spacing:.18em}
.land-stat-rail{width:min(1280px,calc(100% - 60px));position:relative;z-index:4;margin:-1px auto 0;padding:30px 34px;display:grid;grid-template-columns:1.5fr repeat(4,1fr);gap:22px;align-items:center;background:#f8f7ed;border:1px solid #d7ddc8;border-top:0;box-shadow:0 18px 50px rgba(35,61,36,.08)}
.land-stat-intro{display:grid;gap:6px}.land-stat-intro .eyebrow{color:#8b7740}.land-stat-intro b{font:600 20px/1.17 'Fraunces',serif;color:#21462e}
.land-stat-rail>div:not(:first-child){padding-left:22px;border-left:1px solid #d9ddce;display:grid;gap:1px}.land-stat-rail strong{font:600 38px/1 'Fraunces',serif;color:#2b633f}.land-stat-rail span{font-size:11px;color:#77816d}
.land-section-heading,.land-atlas-head{width:min(1280px,calc(100% - 64px));margin:0 auto 30px;display:flex;justify-content:space-between;align-items:end;gap:35px}.land-section-heading .eyebrow,.land-atlas-head .eyebrow,.land-estimator-heading .eyebrow{color:#9a8243}.land-section-heading h2,.land-atlas-head h2,.land-estimator-heading h2{font:600 clamp(34px,4.4vw,57px)/1.03 'Fraunces',serif;color:#1b432c;letter-spacing:-.035em;margin-top:12px}.land-section-heading h2 em,.land-atlas-head h2 em,.land-estimator-heading h2 em{color:#7a8950}.land-section-heading>p,.land-atlas-head>p{max-width:420px;color:#61705a;font-size:15px;line-height:1.8;margin:0 0 5px}
.land-method-section{padding:112px 0 65px}.land-method-grid{width:min(1280px,calc(100% - 64px));margin:0 auto;display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:15px}
.land-method-card{position:relative;isolation:isolate;min-height:435px;overflow:hidden;background:#23462c;color:#fff;box-shadow:0 14px 36px rgba(31,64,35,.1);transition:transform .45s cubic-bezier(.2,.8,.2,1),box-shadow .45s}
.land-method-card:hover{transform:translateY(-8px);box-shadow:0 25px 52px rgba(31,64,35,.2)}
.land-method-image{position:absolute!important;inset:0;width:100%;height:100%;border-radius:0!important;z-index:0}.land-method-image img{width:100%;height:100%;object-fit:cover;transition:transform .8s cubic-bezier(.2,.8,.2,1)}.land-method-card:hover .land-method-image img{transform:scale(1.07)}
.land-method-overlay{position:absolute;inset:0;z-index:1;background:linear-gradient(0deg,rgba(8,30,17,.94),rgba(8,30,17,.1) 75%),linear-gradient(90deg,rgba(8,30,17,.25),transparent)}
.land-method-copy{position:absolute;z-index:2;left:26px;right:25px;bottom:28px}.land-method-copy>span{font-size:9px;letter-spacing:.19em;font-weight:900;color:#e8d28d}.land-method-copy h3{font:600 clamp(26px,2.6vw,37px)/1.05 'Fraunces',serif;color:#fff;margin:12px 0}.land-method-copy p{font-size:13px;line-height:1.65;color:rgba(255,255,255,.82);max-width:340px;margin:0}.land-method-mark{position:absolute;right:22px;top:20px;padding:7px 10px;border:1px solid rgba(255,255,255,.45);font-size:8px;font-weight:900;letter-spacing:.2em;color:#fff}
.land-workflow-section{padding:60px 0 82px;background:#e7e9da}.land-section-heading.compact{align-items:center}.land-outline-action{white-space:nowrap;padding:12px 17px;border:1px solid #8c9a7b;background:transparent;color:#294c31;font-size:12px;font-weight:900;letter-spacing:.04em;transition:background .2s,color .2s,transform .2s}.land-outline-action:hover{background:#234b32;color:#fff;transform:translateY(-2px)}.land-outline-action span{margin-left:12px;font-size:17px}
.land-workflow-grid{width:min(1280px,calc(100% - 64px));margin:0 auto;display:grid;grid-template-columns:repeat(3,1fr);gap:17px}.land-workflow-grid article{position:relative;background:#f8f7ed;border:1px solid #d8ddcb;box-shadow:0 8px 22px rgba(30,60,34,.06);transition:transform .3s,box-shadow .3s}.land-workflow-grid article:hover{transform:translateY(-5px);box-shadow:0 18px 35px rgba(30,60,34,.12)}.land-step-no{position:absolute;z-index:2;top:17px;left:17px;width:38px;height:38px;display:grid;place-items:center;border-radius:50%;background:#d7bd70;color:#1d422b;font:700 13px 'Fraunces',serif;box-shadow:0 5px 14px rgba(0,0,0,.15)}.land-workflow-photo{width:100%;height:220px;border-radius:0!important}.land-workflow-photo img{width:100%;height:100%;object-fit:cover}.land-workflow-grid article>div{padding:21px 23px 25px}.land-workflow-grid h3{font:600 27px 'Fraunces',serif;color:#21462f;margin:0 0 8px}.land-workflow-grid p{font-size:13px;line-height:1.7;color:#68735f;margin:0}
.land-atlas-section{padding:104px 0 90px;background:#f7f6ec}.land-atlas-head{margin-bottom:24px}.land-atlas-tabs{width:min(1280px,calc(100% - 64px));margin:0 auto 18px;display:flex;gap:5px;border-bottom:1px solid #d7ddca}.land-atlas-tabs button{position:relative;border:0;background:transparent;padding:12px 17px;color:#71806b;font-size:12px;font-weight:900;letter-spacing:.035em}.land-atlas-tabs button:after{content:"";position:absolute;left:16px;right:16px;bottom:-1px;height:3px;background:#b39750;transform:scaleX(0);transform-origin:left;transition:transform .25s}.land-atlas-tabs button.active{color:#244c31}.land-atlas-tabs button.active:after{transform:scaleX(1)}.land-atlas-grid{width:min(1280px,calc(100% - 64px));margin:0 auto;display:grid;grid-template-columns:repeat(4,1fr);gap:14px;animation:landRise .38s both}.land-atlas-card{position:relative;background:#fff;border:1px solid #e0e3d7;box-shadow:0 7px 22px rgba(32,60,34,.06);overflow:hidden;transition:transform .3s,box-shadow .3s}.land-atlas-card:hover{transform:translateY(-7px);box-shadow:0 20px 36px rgba(32,60,34,.15)}.land-atlas-photo{width:100%;height:185px;border-radius:0!important}.land-atlas-photo img{width:100%;height:100%;object-fit:cover;transition:transform .8s}.land-atlas-card:hover img{transform:scale(1.08)}.land-atlas-card>div:not(.farm-photo){padding:16px 18px 19px}.land-atlas-card>div small{font-size:8px;letter-spacing:.17em;color:#9a8243;font-weight:900}.land-atlas-card h3{font:600 21px 'Fraunces',serif;color:#20452e;margin:7px 0 5px}.land-atlas-card p{font-size:11px;color:#73806c;margin:0}.land-atlas-arrow{position:absolute;right:13px;top:13px;width:29px;height:29px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,245,.88);color:#285437;opacity:0;transform:translate(-4px,4px);transition:opacity .2s,transform .2s}.land-atlas-card:hover .land-atlas-arrow{opacity:1;transform:translate(0)}.land-atlas-foot{width:min(1280px,calc(100% - 64px));margin:18px auto 0;padding-top:15px;border-top:1px solid #e0e3d6;display:flex;justify-content:space-between;gap:20px;color:#7b8372;font-size:10px}.land-text-dark{border:0;background:transparent;color:#315b39;font-size:11px;font-weight:900}.land-text-dark:hover{text-decoration:underline}
.land-estimator-section{padding:90px 0 95px;background:linear-gradient(135deg,#e3e8d8,#f5f2e4)}.land-estimator-heading{width:min(1280px,calc(100% - 64px));margin:0 auto 25px}.land-estimator-heading h2{margin:11px 0}.land-estimator-heading p{color:#6b7663;margin:0;font-size:14px}.land-estimator-section .est-card{width:min(1280px,calc(100% - 64px));margin:0 auto;box-shadow:0 22px 58px rgba(27,64,34,.13);border:1px solid #d5ddca;border-radius:3px}.land-estimator-section .est-out{background:linear-gradient(145deg,#173e29,#24543a)}.land-estimator-section .est-out strong{color:#e3cd87}
.land-journal-band{position:relative;width:min(1280px,calc(100% - 64px));min-height:370px;margin:0 auto 90px;display:grid;grid-template-columns:.95fr 1.05fr;background:#1d472e;overflow:hidden;box-shadow:0 24px 55px rgba(25,58,33,.17)}.land-journal-photo{width:100%;height:100%;min-height:370px;border-radius:0!important}.land-journal-photo img{width:100%;height:100%;min-height:370px;object-fit:cover}.land-journal-content{align-self:center;padding:44px clamp(25px,4vw,56px);color:#fff}.land-journal-content .eyebrow{color:#dbc77f}.land-journal-content h2{font:600 clamp(32px,4vw,48px)/1.04 'Fraunces',serif;margin:11px 0 15px}.land-journal-content p{max-width:560px;color:rgba(255,255,255,.77);font-size:13px;line-height:1.8;margin:0 0 22px}.land-light-action{border:1px solid rgba(238,226,179,.65);background:transparent;color:#f2e4b4;padding:12px 16px;font-size:12px;font-weight:900;transition:background .2s,color .2s}.land-light-action:hover{background:#ddc77d;color:#1c422a}.land-light-action span{margin-left:13px;font-size:17px}
.land-final-cta{position:relative;isolation:isolate;width:min(1280px,calc(100% - 64px));margin:0 auto 75px;display:flex;justify-content:space-between;align-items:center;gap:30px;padding:47px 52px;background:linear-gradient(105deg,rgba(14,47,27,.96),rgba(27,73,42,.94)),url('https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=1600&q=82') center/cover;color:#fff;overflow:hidden}.land-final-cta:after{content:"";position:absolute;right:7%;top:-135px;width:360px;height:360px;border:1px solid rgba(227,205,135,.28);border-radius:50%;box-shadow:0 0 0 25px rgba(227,205,135,.04),0 0 0 55px rgba(227,205,135,.035);z-index:-1}.land-final-cta .eyebrow{color:#e1ce8e}.land-final-cta h2{font:600 clamp(30px,3.9vw,46px)/1.05 'Fraunces',serif;margin:11px 0}.land-final-cta p{color:rgba(255,255,255,.74);font-size:13px;margin:0}.land-final-cta .land-primary{flex:none}.land-cta-stamp{position:absolute;right:35px;bottom:12px;display:flex;gap:7px;align-items:center;color:rgba(237,223,175,.55);font-size:8px;letter-spacing:.18em;font-weight:900}
.land-reveal{opacity:0;transform:translateY(24px);transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1)}.land-reveal.revealed{opacity:1;transform:translateY(0)}
@keyframes landHeroDrift{from{transform:scale(1.015)}to{transform:scale(1.075)}}@keyframes landRise{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:translateY(0)}}@keyframes landPulse{50%{box-shadow:0 0 0 9px rgba(208,180,95,.04)}}@keyframes orbitTurn{to{transform:rotate(331deg) scaleX(.73)}}@keyframes landFloat{0%,100%{translate:0 0}50%{translate:0 -7px}}
.journal-handoff-card{display:grid;grid-template-columns:70px 1fr auto;gap:20px;align-items:center;margin:24px 0 20px;padding:24px 27px;background:linear-gradient(115deg,#e9eddf,#f8f7ed);border:1px solid #d4ddcc;box-shadow:0 10px 30px rgba(24,58,31,.07)}.journal-handoff-mark{display:grid;place-items:center;align-content:center;width:62px;height:62px;background:#1d4a31;color:#e3ce88;border-radius:50%;font-size:9px;letter-spacing:.16em;font-weight:900}.journal-handoff-mark b{font:600 23px 'Fraunces',serif;letter-spacing:0}.journal-handoff-card .eyebrow{font-size:9px;color:#9b8243;letter-spacing:.15em}.journal-handoff-card h3{font:600 24px 'Fraunces',serif;color:#1c452d;margin:6px 0}.journal-handoff-card p{max-width:750px;margin:0;color:#68755f;font-size:12px;line-height:1.7}.journal-handoff-card .btn{white-space:nowrap}
.journal-head-photo{position:relative;isolation:isolate;overflow:hidden;min-height:330px;display:grid;grid-template-columns:.7fr 1.3fr;gap:28px;align-items:center}.journal-head-photo .journal-hero-photo{width:100%;height:265px;margin:0;border-radius:2px}.journal-head-photo .journal-hero-photo img{width:100%;height:100%;object-fit:cover}.journal-head-photo>div:not(.farm-photo){position:relative}
@media(max-width:1050px){.land-hero-inner{grid-template-columns:1fr .72fr;gap:30px}.land-hero h1{font-size:clamp(44px,6vw,72px)}.land-stat-rail{grid-template-columns:repeat(4,1fr)}.land-stat-intro{grid-column:1/-1}.land-method-grid{grid-template-columns:1fr 1fr}.land-method-wide{grid-column:1/-1;min-height:380px}.land-atlas-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:760px){.land-hero{min-height:auto}.land-hero-inner{grid-template-columns:1fr;padding:75px 25px 100px;gap:42px}.land-hero-copy{max-width:680px}.land-hero h1{font-size:clamp(45px,10vw,70px)}.land-hero-side{width:min(370px,86%);justify-self:center;margin:0 0 5px}.land-floating-note{left:-25px}.land-hero-bottom{left:24px;right:24px;font-size:7px}.land-hero-photo img{min-height:100%;height:100%}.land-stat-rail{width:calc(100% - 26px);padding:23px 18px;grid-template-columns:1fr 1fr;gap:17px}.land-stat-intro{grid-column:1/-1}.land-stat-rail>div:not(:first-child){padding-left:12px}.land-stat-rail strong{font-size:32px}.land-section-heading,.land-atlas-head{width:calc(100% - 40px);display:grid;gap:14px}.land-method-section{padding:75px 0 45px}.land-method-grid,.land-workflow-grid,.land-atlas-grid{width:calc(100% - 32px)}.land-method-grid{grid-template-columns:1fr}.land-method-wide{grid-column:auto;min-height:380px}.land-method-card{min-height:330px}.land-workflow-section{padding:54px 0}.land-workflow-grid{grid-template-columns:1fr}.land-workflow-photo{height:205px}.land-atlas-section{padding:70px 0}.land-atlas-grid{grid-template-columns:1fr 1fr;gap:9px}.land-atlas-photo{height:145px}.land-atlas-card>div:not(.farm-photo){padding:12px}.land-atlas-card h3{font-size:17px}.land-atlas-foot{width:calc(100% - 32px);display:grid;gap:10px}.land-atlas-tabs{width:calc(100% - 32px)}.land-estimator-section{padding:65px 0}.land-estimator-heading{width:calc(100% - 36px)}.land-estimator-section .est-card{width:calc(100% - 32px)}.land-journal-band{width:calc(100% - 32px);grid-template-columns:1fr;margin-bottom:55px}.land-journal-photo,.land-journal-photo img{min-height:220px;height:220px}.land-journal-content{padding:27px 23px 32px}.land-final-cta{width:calc(100% - 32px);margin-bottom:48px;padding:33px 24px;display:grid;justify-items:start}.land-final-cta .land-primary{width:100%}.land-cta-stamp{right:17px;font-size:7px}.journal-handoff-card{grid-template-columns:52px 1fr;padding:19px;gap:13px}.journal-handoff-mark{width:48px;height:48px}.journal-handoff-card .btn{grid-column:1/-1;width:100%}.journal-head-photo{grid-template-columns:1fr}.journal-head-photo .journal-hero-photo{height:200px;min-height:0}}
@media(max-width:430px){.land-hero-inner{padding:60px 19px 88px}.land-hero h1{font-size:43px}.land-hero-actions{gap:10px}.land-hero-actions .land-primary{width:100%}.land-proofline{gap:10px 15px;font-size:10px}.land-hero-side{width:88%}.land-intel-card{padding:20px}.land-hero-bottom span:last-child{display:none}.land-method-copy{left:20px;right:18px}.land-atlas-grid{grid-template-columns:1fr 1fr}.land-atlas-photo{height:118px}.land-atlas-card h3{font-size:15px}.land-atlas-card p{font-size:10px}.land-section-heading h2,.land-atlas-head h2,.land-estimator-heading h2{font-size:35px}.land-cta-stamp{position:static;margin-top:0}}
@media(prefers-reduced-motion:reduce){.land-hero-photo img,.land-orbit-ring,.land-orbit-core,.land-floating-note,.land-kicker i,.land-live-dot{animation:none!important}.land-reveal{opacity:1;transform:none;transition:none}}

/* === Precision polish: mobile navigation, field inputs and calmer results === */
.nav{background:rgba(251,253,247,.94);backdrop-filter:blur(18px) saturate(1.25);box-shadow:0 8px 28px rgba(15,55,31,.055);transition:box-shadow .25s ease,background .25s ease}
.nav.scrolled{box-shadow:0 12px 34px rgba(15,55,31,.12);background:rgba(251,253,247,.97)}
.nav-actions{display:flex;align-items:center;justify-content:flex-end;gap:15px;flex-wrap:wrap}
.nav-links{display:flex;align-items:center;gap:5px;padding:5px;border:1px solid rgba(33,77,45,.1);background:rgba(239,245,234,.72);border-radius:16px}
.nav-links .link{position:relative;border:1px solid transparent;padding:9px 14px;font-size:14px;letter-spacing:.01em;transition:background .2s,color .2s,box-shadow .2s,transform .2s}
.nav-links .link:hover{transform:translateY(-1px);background:#fff;box-shadow:0 5px 12px rgba(17,61,31,.08)}
.nav-links .link.cur{background:linear-gradient(135deg,#19472c,#0d3522);color:#fff;border-color:rgba(220,190,112,.5);box-shadow:0 5px 15px rgba(19,62,34,.17)}
.nav-menu-toggle{display:none;align-items:center;gap:10px;border:1px solid #d7e2d2;border-radius:13px;padding:9px 12px;background:#f6f8ef;color:#214b2d;font-size:13px;font-weight:900}
.nav-menu-toggle i{display:grid;gap:4px;width:17px}.nav-menu-toggle i b{display:block;width:17px;height:2px;border-radius:5px;background:currentColor;transition:transform .2s}.nav-menu-toggle i.open b:first-child{transform:translateY(3px) rotate(45deg)}.nav-menu-toggle i.open b:last-child{transform:translateY(-3px) rotate(-45deg)}
.crop-picker-head{grid-template-columns:minmax(0,1fr) max-content;align-items:end;gap:13px}
.crop-native-select{min-width:0;margin-bottom:0!important}
.crop-native-select select{min-height:52px}
.crop-browse-toggle{min-height:52px;min-width:154px;margin:0!important;align-self:end;padding:10px 16px;border-radius:13px;box-shadow:0 4px 12px rgba(17,64,35,.07)}
.crop-photo-preview{border:1px solid #dce6d7;border-radius:16px;background:linear-gradient(110deg,#f4f8ef,#fff);box-shadow:0 8px 22px rgba(19,63,36,.055)}
.choice.source-photo-choice{min-height:202px;gap:8px;padding:9px 9px 14px;border-radius:17px}
.choice.source-photo-choice .source-choice-photo{height:132px;border-radius:12px;object-position:center}
.choice.source-photo-choice b{font-size:15px;letter-spacing:.01em}
.choice.source-photo-choice .kn{font-size:12px}
.choice.source-photo-choice.on{border-color:#4b8a54;background:linear-gradient(160deg,#f0f7e9,#fff);box-shadow:0 0 0 3px rgba(67,126,69,.11),0 9px 24px rgba(24,77,37,.08)}
/* Results are deliberately calm: photography is static and does not enlarge or drift while scrolling. */
.result .action-card,.result .metric-card,.result .widget-card{transition:border-color .18s ease,box-shadow .18s ease!important}
.result .action-card:hover,.result .metric-card:hover,.result .widget-card:hover{transform:none!important;box-shadow:var(--sh)!important}
.result img,.result .farm-photo img,.result .action-photo-wrap img,.result .result-crop-photo,.result .gets li>img{animation:none!important;transform:none!important;transition:none!important;filter:none!important}
.result .action-card:hover img,.result .gets li:hover img{transform:none!important}
/* Advanced agricultural surface language across the app, without changing page behaviour. */
.app{background:radial-gradient(ellipse at 12% 0,rgba(220,232,204,.52),transparent 34%),linear-gradient(180deg,#f6f8f0 0%,#f2f6ef 100%)}
.panel{border-color:#dce6d8;box-shadow:0 2px 5px rgba(20,60,32,.035),0 15px 38px rgba(20,60,32,.065);background:linear-gradient(180deg,#fff 0%,#fcfdf9 100%)}
.panel:hover{border-color:#c4d5bd;box-shadow:0 5px 15px rgba(20,60,32,.045),0 20px 44px rgba(20,60,32,.09)}
.phead h2{letter-spacing:-.025em}.pnum{box-shadow:0 5px 13px rgba(18,61,32,.18);border:1px solid rgba(221,193,117,.3)}
.field input,.field select,.coords input,.placebox input{background:#fbfcf8;border-color:#d8e2d4}
.field input:hover,.field select:hover,.coords input:hover,.placebox input:hover{border-color:#9eb99b}
.choice{box-shadow:0 5px 15px rgba(20,60,32,.035)}
.choice:hover{transform:translateY(-2px);box-shadow:0 12px 23px rgba(20,60,32,.095)}
.choice.source-photo-choice .source-choice-photo{transition:filter .25s ease}
.choice.source-photo-choice:hover .source-choice-photo{filter:saturate(1.08) contrast(1.02)}
.planner-field-brief{border:1px solid rgba(198,213,187,.75);box-shadow:0 18px 42px rgba(22,62,34,.11)}
.planner-field-image:after{background:linear-gradient(0deg,rgba(12,44,26,.5),transparent 65%)}
.planner-field-copy h2{letter-spacing:-.035em}
.plot-toolbar .btn,.plot-area-actions .btn{box-shadow:0 4px 12px rgba(17,64,35,.08)}
.plot-summary{border-color:#dce6d6;background:linear-gradient(135deg,#fff,#f8faf3)}
.plot-summary.selected{border-color:#80aa77;box-shadow:0 0 0 3px rgba(89,139,75,.1)}
/* More refined landing-page movement and image treatment. */
.land-hero{isolation:isolate}
.land-hero:after{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(100deg,rgba(9,37,20,.12),transparent 58%),radial-gradient(circle at 76% 28%,rgba(215,190,116,.14),transparent 25%)}
.land-hero-photo img{filter:saturate(1.08) contrast(1.02)}
.land-intel-card{backdrop-filter:blur(16px);border:1px solid rgba(244,235,194,.35);box-shadow:0 28px 70px rgba(7,28,15,.27)}
.land-method-card,.land-atlas-card,.land-workflow-grid article{box-shadow:0 12px 34px rgba(23,58,30,.09);transition:transform .28s ease,box-shadow .28s ease,border-color .28s ease}
.land-method-card:hover,.land-atlas-card:hover,.land-workflow-grid article:hover{transform:translateY(-5px);box-shadow:0 22px 46px rgba(23,58,30,.16)}
.land-method-card .farm-photo img,.land-atlas-photo img,.land-workflow-photo img{transition:filter .35s ease,transform .55s ease}
.land-method-card:hover .farm-photo img,.land-atlas-card:hover .land-atlas-photo img,.land-workflow-grid article:hover .land-workflow-photo img{filter:saturate(1.12) contrast(1.03)}
.land-stat-rail{border:1px solid rgba(218,207,165,.7);box-shadow:0 22px 52px rgba(21,55,30,.13)}
.land-atlas-tabs{background:rgba(255,255,250,.75);backdrop-filter:blur(10px)}
.land-atlas-card{border-radius:15px}
.land-atlas-card .land-atlas-photo{overflow:hidden}
.land-final-cta{border:1px solid rgba(222,199,137,.28);box-shadow:0 25px 60px rgba(13,48,25,.2)}
/* Journal content and behaviour are untouched; this is presentation-only refinement. */
.journal-page .journal-head{border:1px solid rgba(210,222,199,.8);box-shadow:0 20px 48px rgba(20,61,32,.11)}
.journal-page .journal-intro-grid>article,.journal-page .tracker-widget,.journal-page .journal-note{box-shadow:0 12px 32px rgba(20,61,32,.07);border-color:#dce6d6}
.journal-page .tracker-widget{background:linear-gradient(150deg,#fff 0%,#fbfcf7 100%)}
.journal-page .tracker-form input,.journal-page .tracker-form select{background:#fff}

@media(max-width:760px){
  .nav{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:9px 13px}
  .nav .brand{min-width:0;flex:1;font-size:17px}
  .nav-menu-toggle{display:inline-flex;flex:none}
  .nav-actions{display:none;width:100%;flex-direction:column;align-items:stretch;gap:10px;padding:9px 0 3px}
  .nav-actions.mobile-open{display:flex;animation:navDrop .22s ease both}
  .nav-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;padding:6px;border-radius:15px}
  .nav-links .link{width:100%;min-width:0;padding:11px 8px;font-size:13px;border-radius:11px;white-space:normal;line-height:1.25}
  .nav-actions .language-switch{align-self:flex-end}
  .crop-picker-head{grid-template-columns:minmax(0,1fr) minmax(124px,.58fr);gap:9px;align-items:end}
  .crop-native-select{margin-bottom:0!important}
  .crop-native-select select{min-height:49px;padding:10px 9px;font-size:14px}
  .crop-browse-toggle{width:100%;min-width:0;min-height:49px;padding:8px 10px;font-size:12px;line-height:1.2;white-space:normal}
  .choices.four{grid-template-columns:repeat(2,minmax(0,1fr))}
  .choice.source-photo-choice{min-height:190px;padding:8px 8px 12px}
  .choice.source-photo-choice .source-choice-photo{height:118px}
}
@media(max-width:420px){
  .nav .brand{font-size:15px;gap:7px}.nav .logo{width:34px;height:34px}.nav-menu-toggle{padding:8px 10px;font-size:12px}
  .nav-links .link{font-size:12px;padding:10px 6px}
  .crop-picker-head{grid-template-columns:minmax(0,1fr) 118px;gap:7px}
  .crop-browse-toggle{font-size:11px;padding:7px 6px}
  .choice.source-photo-choice{min-height:174px}.choice.source-photo-choice .source-choice-photo{height:104px}
  
}
@keyframes navDrop{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:translateY(0)}}
@media(prefers-reduced-motion:reduce){.land-method-card,.land-atlas-card,.land-workflow-grid article,.nav-actions.mobile-open{animation:none!important;transition:none!important}.land-method-card:hover,.land-atlas-card:hover,.land-workflow-grid article:hover{transform:none}}

/* Final refinement: clearer page hierarchy, non-overlapping map controls and a compact action-plan gallery. */
.nav-links{background:rgba(255,255,255,.13);border-color:rgba(247,235,201,.22);gap:7px;padding:6px}
.nav-links .link{color:#f4f1df;border-radius:12px;padding:10px 15px;font-weight:750}
.nav-links .link:hover{background:rgba(255,255,255,.18);color:#fff;box-shadow:0 5px 14px rgba(0,0,0,.12)}
.nav-links .link.cur{background:linear-gradient(135deg,#f2d47c 0%,#d9ad4c 100%)!important;color:#183720!important;border:1px solid rgba(255,245,204,.9)!important;box-shadow:0 5px 15px rgba(0,0,0,.2),inset 0 1px rgba(255,255,255,.5)!important}
.nav-links .link.cur:hover{background:linear-gradient(135deg,#ffe29a,#e5bb5c)!important;color:#17351f!important}

.plot-toolbar{display:grid!important;grid-template-columns:minmax(170px,1.25fr) repeat(4,minmax(0,1fr));align-items:end;gap:9px;margin:12px 0 16px;width:100%}
.plot-select-wrap{width:100%;min-width:0;flex:none;align-self:end}
.plot-select-wrap label{display:block;margin-bottom:2px}
.plot-select-wrap select{min-width:0;width:100%;min-height:54px;padding:10px 11px;font-size:14px}
.plot-toolbar>.btn{width:100%;min-width:0;min-height:54px;margin:0;padding:9px 11px;border-radius:13px;font-size:13px;line-height:1.2;white-space:normal;overflow-wrap:anywhere;text-align:center;box-shadow:0 4px 12px rgba(17,64,35,.08)}
.plot-summary-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:14px 0 12px;clear:both}
.plot-summary{display:flex;align-items:center;gap:8px;min-width:0;padding:9px 10px;border-radius:14px}
.plot-summary-select{min-width:0;overflow:hidden}
.plot-summary-select b,.plot-summary-select small{overflow-wrap:anywhere}
.plot-summary-select small{line-height:1.35}
.plot-delete{flex:none}

.crop-picker-head{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(180px,auto)!important;align-items:end!important;gap:14px!important;width:100%;margin:8px 0 16px}
.crop-picker-head .crop-native-select{display:grid;width:100%;min-width:0;margin:0!important;align-self:end}
.crop-picker-head .crop-native-select select{width:100%;min-width:0;min-height:56px}
.crop-picker-head .crop-browse-toggle{width:100%;min-width:180px;min-height:56px;margin:0!important;align-self:end;white-space:normal;line-height:1.25}
.crop-gallery-panel{position:relative;clear:both;width:100%;margin:14px 0 18px;padding:16px;border:1px solid #dce5d5;border-radius:19px;background:linear-gradient(145deg,#fbfcf6,#f0f5e9);box-shadow:0 10px 24px rgba(28,63,32,.06)}
.crop-photo-preview{display:grid!important;grid-template-columns:158px minmax(0,1fr);align-items:center;gap:16px;width:100%;min-height:132px;margin:14px 0 20px!important;padding:11px!important;clear:both;position:relative}
.crop-photo-preview img{display:block;width:158px!important;height:108px!important;max-width:100%;object-fit:cover;border-radius:12px}
.crop-photo-preview>div{min-width:0;display:grid;gap:4px}
.crop-photo-preview b{overflow-wrap:anywhere}

.action-gallery-section{margin:30px 0 28px}
.action-gallery-heading{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;margin-bottom:15px}
.action-gallery-heading .plan-title{margin:3px 0 4px;font-size:clamp(25px,3vw,34px)}
.action-gallery-heading p{max-width:68ch;margin:0;color:#66715f;font-size:14px}
.action-count-pill{flex:none;display:inline-flex;align-items:center;padding:8px 12px;border-radius:999px;background:#e7efdd;border:1px solid #cbd9bd;color:#315b35;font-weight:800;font-size:12px}
.action-cards-gallery{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:15px;align-items:stretch}
.action-gallery-card{display:flex;flex-direction:column;min-width:0;padding:0;border:1px solid #d9e1d1;border-radius:19px;background:#fffef9;overflow:hidden;box-shadow:0 9px 22px rgba(32,61,34,.075);transition:transform .2s ease,border-color .2s ease,box-shadow .2s ease}
.action-gallery-card:hover{transform:translateY(-3px);border-color:#aebf9f;box-shadow:0 16px 30px rgba(32,61,34,.12)}
.action-gallery-image{height:154px;min-height:154px;position:relative;overflow:hidden;background:#e8eddf}
.action-gallery-image img{display:block;width:100%;height:100%;object-fit:cover;object-position:center;transform:none!important;transition:none!important;filter:none!important}
.action-gallery-image img.image-unavailable{display:none}
.action-gallery-card .action-content{display:flex;flex:1;flex-direction:column;min-width:0;padding:14px 14px 15px}
.action-card-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 10px}
.action-card-meta .step-priority{padding:5px 8px;font-size:10px;letter-spacing:.035em}
.action-card-meta .budget-state{padding:5px 8px;font-size:10px;line-height:1.2}
.action-gallery-card h4{font-size:19px;line-height:1.2;color:#183d27;margin:0 0 7px;min-height:2.35em}
.action-gallery-card p{font-size:13px;line-height:1.45;color:#64705f;margin:0 0 12px;flex:1}
.action-gallery-card .action-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:auto}
.action-gallery-card .action-metrics span{min-width:0;padding:8px 9px;border:1px solid #e3e8dc;border-radius:10px;background:#f6f8f1;overflow-wrap:anywhere}
.action-gallery-card .action-metrics span:last-child{grid-column:1/-1}
.action-gallery-card .action-metrics small{font-size:10px;line-height:1.25}
.action-gallery-card .action-metrics b{font-size:13px;line-height:1.3}

/* Refined agricultural visual hierarchy across all app surfaces. */
.panel,.widget-card,.metric-card,.action-gallery-card,.journal-page .tracker-widget{border-color:#d8e2d2}
.panel{box-shadow:0 3px 8px rgba(29,58,31,.04),0 18px 38px rgba(29,58,31,.065)}
.phead{padding-bottom:13px;border-bottom:1px solid #e4eadf}
.phead h2{font-size:clamp(23px,2.1vw,28px)}
.pnum{background:linear-gradient(145deg,#244f30,#102f1d);color:#f2d17a;border:2px solid #d7bd77;box-shadow:0 5px 14px rgba(20,54,27,.18)}
.ptitle{border-color:#d7c58d;background:linear-gradient(115deg,#fffdf5 0%,#eff3e5 100%)}
.ptitle h1{color:#183d27}
.planner-field-brief{box-shadow:0 22px 52px rgba(22,62,34,.15)}
.form-panel .field-grid{gap:13px 16px}
.form-panel fieldset.field{padding:16px;border:1px solid #e0e7d9;border-radius:17px;background:rgba(248,250,244,.72)}
.form-panel fieldset.field legend{padding:0 6px;color:#234a2c}
.choice.source-photo-choice{border:1px solid #dce5d6;background:#fffef9}
.choice.source-photo-choice.on{border:2px solid #4c8950;background:linear-gradient(160deg,#edf6e7,#fffef9);box-shadow:0 0 0 3px rgba(69,124,68,.1),0 9px 20px rgba(24,77,37,.08)}
.result{max-width:1420px}
.result .rhead,.field-insights-board,.support-strip,.journal-handoff-card{box-shadow:0 15px 38px rgba(26,57,31,.09)}
.journal-page .journal-head,.journal-page .tracker-widget{border-radius:24px}

@media(max-width:1180px){
  .plot-toolbar{grid-template-columns:repeat(3,minmax(0,1fr))}
  .plot-select-wrap{grid-column:1/-1}
  .action-cards-gallery{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:760px){
  .plot-toolbar{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .plot-select-wrap{grid-column:1/-1}
  .plot-toolbar>.btn{min-height:48px;font-size:12px}
  .plot-summary-grid{grid-template-columns:1fr}
  .crop-picker-head{grid-template-columns:minmax(0,1fr) minmax(130px,.62fr)!important;gap:9px!important}
  .crop-picker-head .crop-browse-toggle{min-width:0;min-height:52px;padding:9px 10px;font-size:12px}
  .crop-picker-head .crop-native-select select{min-height:52px;font-size:14px}
  .crop-photo-preview{grid-template-columns:120px minmax(0,1fr);gap:12px}
  .crop-photo-preview img{width:120px!important;height:94px!important}
  .action-gallery-heading{align-items:flex-start;flex-direction:column;gap:10px}
  .action-gallery-image{height:145px;min-height:145px}
}
@media(max-width:480px){
  .crop-picker-head{grid-template-columns:1fr!important;align-items:stretch!important}
  .crop-picker-head .crop-browse-toggle{width:100%;min-height:48px}
  .crop-photo-preview{grid-template-columns:104px minmax(0,1fr);gap:10px;padding:9px!important}
  .crop-photo-preview img{width:104px!important;height:86px!important}
  .action-cards-gallery{grid-template-columns:1fr}
  .action-gallery-card{display:grid;grid-template-columns:112px minmax(0,1fr);align-items:stretch}
  .action-gallery-image{height:100%;min-height:100%;min-height:180px}
  .action-gallery-card .action-content{padding:12px}
  .action-gallery-card h4{min-height:0;font-size:17px}
  .action-gallery-card .action-metrics{grid-template-columns:1fr 1fr}
  .action-gallery-card .action-metrics span:last-child{grid-column:1/-1}
  .plot-toolbar{grid-template-columns:1fr}
  .plot-select-wrap{grid-column:auto}
}
@media(prefers-reduced-motion:reduce){.action-gallery-card,.action-gallery-image img,.nav-links .link{transition:none!important}.action-gallery-card:hover,.nav-links .link:hover{transform:none!important}}

/* Production polish pass: high-contrast navigation, stable planner controls,
   clearer crop/source selectors and a consistent four-up action gallery. */
.nav{background:rgba(250,252,245,.97)!important;border-bottom:1px solid #dce5d4;box-shadow:0 8px 25px rgba(20,54,30,.09)!important}
.nav-links{background:#e9f0e3!important;border:1px solid #cbd9c4!important;box-shadow:inset 0 1px rgba(255,255,255,.85)}
.nav-links .link{color:#294c31!important;background:transparent!important;border:1px solid transparent!important;text-shadow:none!important;font-weight:800}
.nav-links .link:hover{color:#102f1e!important;background:#fff!important;box-shadow:0 5px 13px rgba(19,59,32,.1)!important}
.nav-links .link.cur{color:#fff8df!important;background:linear-gradient(135deg,#1b5937,#103c29)!important;border-color:#ba9b4c!important;box-shadow:0 5px 13px rgba(15,56,31,.2),inset 0 1px rgba(255,255,255,.14)!important}
.nav-links .link.cur:after{content:"";display:block;height:2px;margin-top:3px;border-radius:99px;background:#e8cd82}
.nav-menu-toggle{background:#eaf1e4!important;border-color:#c7d6c0!important;color:#17432c!important;box-shadow:0 4px 12px rgba(24,62,34,.08)}
.nav-actions .language-switch{border:1px solid #d7e2cf;border-radius:999px;padding:4px 7px;background:#f6f8f0}

/* Keep map tool buttons on separate, predictable tracks at every viewport. */
.plot-toolbar{display:grid!important;grid-template-columns:minmax(190px,1.35fr) repeat(4,minmax(122px,1fr))!important;align-items:stretch!important;gap:10px!important;width:100%;margin:15px 0 17px!important}
.plot-select-wrap{display:flex!important;flex-direction:column;justify-content:flex-end;min-width:0!important;align-self:stretch!important}
.plot-select-wrap label{font-size:12px;font-weight:900;letter-spacing:.04em;color:#35583a}
.plot-select-wrap select{width:100%!important;min-width:0!important;min-height:54px!important;border:1px solid #cad9c2!important;border-radius:12px!important;background:#fbfcf7!important;color:#244a30!important;padding:10px 12px!important}
.plot-toolbar>.btn{display:flex;align-items:center;justify-content:center;min-width:0!important;min-height:54px!important;height:auto!important;margin:0!important;padding:9px 11px!important;white-space:normal!important;overflow-wrap:anywhere;line-height:1.25!important;text-align:center;border-radius:13px!important;font-size:13px!important}
.plot-summary-grid{display:grid!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr))!important;gap:11px!important;margin:15px 0!important;clear:both}
.plot-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;padding:10px 12px!important;border-radius:14px!important;background:#f7f8f1!important;border:1px solid #dce4d4!important}
.plot-summary-select{display:grid!important;grid-template-columns:10px minmax(0,1fr);column-gap:9px;row-gap:2px;align-items:center;min-width:0!important;overflow:hidden;text-align:left}
.plot-summary-select .plot-dot{grid-row:1/3}
.plot-summary-select b,.plot-summary-select small{min-width:0;overflow-wrap:anywhere}
.plot-delete{flex:0 0 34px!important;width:34px!important;height:34px!important;border-radius:10px!important;background:#fff!important;border:1px solid #eadbd3!important;color:#9b4535!important}
.plot-mode-note{margin:9px 0 13px!important}

/* The crop select and photo browser align to the same baseline. */
.crop-picker-head{display:grid!important;grid-template-columns:minmax(0,1fr) minmax(190px,240px)!important;align-items:end!important;gap:14px!important;width:100%;margin:9px 0 17px!important}
.crop-picker-head .crop-native-select{display:grid!important;grid-template-rows:auto 1fr;align-self:stretch!important;min-width:0!important;margin:0!important}
.crop-picker-head .crop-native-select select{width:100%!important;min-width:0!important;min-height:56px!important;margin:0!important}
.crop-picker-head .crop-browse-toggle{width:100%!important;min-width:0!important;min-height:56px!important;align-self:end!important;margin:0!important;white-space:normal!important;line-height:1.25!important}
.crop-gallery-panel{border-color:#d4e0cb!important;background:linear-gradient(145deg,#fbfcf6,#edf3e6)!important;box-shadow:0 14px 32px rgba(25,62,33,.08)!important}
.crop-photo-option{border-radius:14px!important;box-shadow:0 4px 12px rgba(22,59,30,.05)}
.crop-photo-option.selected{border-color:#2e7547!important;box-shadow:0 0 0 3px rgba(55,117,68,.13),0 10px 22px rgba(22,59,30,.1)!important}

/* Water source photography should be genuinely legible, not thumbnail-sized. */
.choice.source-photo-choice{min-height:228px!important;padding:11px 11px 15px!important;gap:9px!important;border-radius:17px!important}
.choice.source-photo-choice .source-choice-photo{display:block!important;width:100%!important;height:154px!important;min-height:154px!important;object-fit:cover!important;border-radius:12px!important}
.choice.source-photo-choice b{font-size:15px!important}
.choice.source-photo-choice .kn{font-size:12px!important}

/* Four concise image cards at desktop sizes; every label and description stays below its image. */
.action-cards-gallery{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;gap:16px!important;align-items:stretch}
.action-gallery-card{display:flex!important;flex-direction:column!important;min-width:0!important;overflow:hidden!important;border:1px solid #d7e1d1!important;border-radius:18px!important;background:#fffef9!important;box-shadow:0 10px 25px rgba(30,62,34,.075)!important}
.action-gallery-image{position:relative!important;width:100%!important;height:150px!important;min-height:150px!important;overflow:hidden!important;background:#e8eddf!important}
.action-gallery-image img{display:block!important;width:100%!important;height:100%!important;object-fit:cover!important;transform:none!important;transition:none!important;filter:none!important;animation:none!important}
.action-gallery-card .action-content{display:flex!important;flex:1;flex-direction:column;min-width:0;padding:15px 15px 16px!important;background:#fffef9}
.action-gallery-card .action-card-meta{display:flex;flex-wrap:wrap;align-items:center;gap:7px;margin-bottom:10px}
.action-gallery-card h4{min-height:0!important;margin:0 0 7px!important;font-size:19px!important;line-height:1.2!important;color:#1b432b!important}
.action-gallery-card p{flex:1;margin:0 0 13px!important;color:#657260!important;font-size:13px!important;line-height:1.5!important}
.action-gallery-card .action-metrics{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:7px!important;margin-top:auto}
.action-gallery-card .action-metrics span{min-width:0;padding:8px 9px!important;border-radius:10px!important;background:#f3f6ed!important;border:1px solid #e0e8d8!important;overflow-wrap:anywhere}
.action-gallery-card .action-metrics span:last-child{grid-column:1/-1}
.action-gallery-card .action-metrics small{font-size:10px!important;line-height:1.25}
.action-gallery-card .action-metrics b{font-size:13px!important;line-height:1.25}
.result .action-gallery-card:hover{transform:none!important;box-shadow:0 10px 25px rgba(30,62,34,.075)!important}

/* A cohesive professional agricultural interface, with motion kept purposeful. */
.app{background:radial-gradient(ellipse at 8% 0,rgba(215,230,199,.43),transparent 31%),linear-gradient(180deg,#f6f8f1 0%,#f0f4ed 100%)!important}
.panel,.widget-card,.metric-card,.field-insights-board,.journal-page .tracker-widget{border:1px solid #dbe5d5!important;border-radius:20px!important;box-shadow:0 3px 8px rgba(19,54,29,.035),0 16px 38px rgba(19,54,29,.065)!important}
.panel{background:linear-gradient(180deg,#fff 0%,#fcfdf9 100%)!important}
.phead{display:flex;align-items:center;gap:15px;padding-bottom:15px!important;border-bottom:1px solid #e4ebdf!important;margin-bottom:17px!important}
.phead h2{color:#173c28!important;font-size:clamp(24px,2.4vw,31px)!important}
.phead p{color:#677565!important;line-height:1.5}
.pnum{flex:none;width:43px!important;height:43px!important;display:grid;place-items:center;border-radius:13px!important;background:linear-gradient(145deg,#1b5737,#103b29)!important;color:#f2d98f!important;border:1px solid #d2b86e!important;box-shadow:0 6px 14px rgba(19,62,34,.16)}
.ptitle{border:1px solid #d7c792!important;background:linear-gradient(115deg,#fffdf5 0%,#edf3e5 100%)!important;box-shadow:0 14px 34px rgba(25,61,33,.08)!important}
.ptitle h1,.result .rhead h1,.journal-page h1{color:#173e29!important}
.field input,.field select,.placebox input,.coords input,.money input{border-color:#d2dfcb!important;background:#fbfcf8!important;border-radius:12px!important}
.field input:focus,.field select:focus,.placebox input:focus,.coords input:focus,.money input:focus{outline:3px solid rgba(66,130,75,.16)!important;border-color:#65946a!important}
.btn{transition:transform .18s ease,box-shadow .18s ease,background .18s ease!important}
.btn:not(:disabled):hover{transform:translateY(-2px);box-shadow:0 9px 20px rgba(18,66,35,.14)!important}
.btn:focus-visible,.nav button:focus-visible,.crop-photo-option:focus-visible,.choice:focus-visible{outline:3px solid #c69f42!important;outline-offset:3px!important}
.planner-field-brief{border:1px solid rgba(216,226,204,.6);box-shadow:0 20px 48px rgba(25,60,33,.12)!important}
.mapbox{border:5px solid #fff!important;box-shadow:0 15px 34px rgba(22,58,30,.13)!important;border-radius:18px!important}
.support-strip,.journal-handoff-card{border-radius:18px!important;border:1px solid #d6e0cf!important}
.foot{background:#102e20!important}
.foot .fine{max-width:1040px;line-height:1.7}

@media(max-width:1180px){
  .action-cards-gallery{grid-template-columns:repeat(2,minmax(0,1fr))!important}
  .plot-toolbar{grid-template-columns:repeat(3,minmax(0,1fr))!important}
  .plot-select-wrap{grid-column:1/-1}
}
@media(max-width:760px){
  .nav{padding:10px 14px!important}
  .nav-actions{gap:9px!important}
  .nav-links{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:6px!important;padding:6px!important}
  .nav-links .link{padding:10px 9px!important;font-size:13px!important;text-align:center;border-radius:10px!important}
  .nav-links .link.cur:after{margin-top:2px}
  .plot-toolbar{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px!important}
  .plot-select-wrap{grid-column:1/-1}
  .plot-toolbar>.btn{min-height:48px!important;font-size:12px!important}
  .choice.source-photo-choice{min-height:214px!important}
  .choice.source-photo-choice .source-choice-photo{height:140px!important;min-height:140px!important}
  .action-cards-gallery{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:11px!important}
  .action-gallery-image{height:138px!important;min-height:138px!important}
  .action-gallery-card .action-content{padding:12px!important}
  .action-gallery-card h4{font-size:17px!important}
  .action-gallery-card .action-metrics{grid-template-columns:1fr!important}
  .action-gallery-card .action-metrics span:last-child{grid-column:auto}
}
@media(max-width:520px){
  .nav-links{grid-template-columns:repeat(2,minmax(0,1fr))!important}
  .crop-picker-head{grid-template-columns:minmax(0,1fr) minmax(116px,.58fr)!important;gap:8px!important}
  .crop-picker-head .crop-native-select select,.crop-picker-head .crop-browse-toggle{min-height:52px!important;font-size:12px!important;padding:8px!important}
  .plot-toolbar{grid-template-columns:repeat(2,minmax(0,1fr))!important}
  .plot-select-wrap{grid-column:1/-1}
  .plot-summary-grid{grid-template-columns:1fr!important}
  .choice.source-photo-choice{min-height:190px!important;padding:8px!important}
  .choice.source-photo-choice .source-choice-photo{height:118px!important;min-height:118px!important}
  .action-cards-gallery{grid-template-columns:1fr!important}
  .action-gallery-card{display:flex!important;flex-direction:column!important}
  .action-gallery-image{height:176px!important;min-height:176px!important}
  .action-gallery-card .action-content{padding:14px!important}
  .action-gallery-card .action-metrics{grid-template-columns:repeat(2,minmax(0,1fr))!important}
  .action-gallery-card .action-metrics span:last-child{grid-column:1/-1}

  
}
@media(prefers-reduced-motion:reduce){.btn,.nav-links .link,.action-gallery-card{transition:none!important}.btn:hover{transform:none!important}}

/* Keep crop choice and photo browser aligned even on narrow phones. */
@media(max-width:480px){
  .crop-picker-head{grid-template-columns:minmax(0,1fr) 118px!important;align-items:end!important;gap:7px!important}
  .crop-picker-head .crop-native-select select{min-height:50px!important;padding:7px 9px!important;font-size:12px!important}
  .crop-picker-head .crop-browse-toggle{width:100%!important;min-width:0!important;min-height:50px!important;padding:7px 8px!important;font-size:11px!important;line-height:1.2!important;white-space:normal!important}
}

/* Requested statewide scope, navigation contrast, map controls and journal readability. */
.nav .brand{color:#123f2b!important;text-shadow:none!important}
.nav .brand small{color:#426c4e!important}
.nav .nav-links .link{color:#244d35!important}
.nav .nav-links .link:hover{color:#123f2b!important;background:#e8f0e5!important}
.nav .nav-links .link.cur{color:#173b27!important;background:#e0b64d!important}
.nav .language-switch{background:#edf3e9!important;border:1px solid #cbdac7!important}
.nav .language-switch span{color:#294e36!important;font-weight:700!important}
.nav .language-switch button{color:#254b34!important}
.nav .language-switch button.selected{background:#1d5b3a!important;color:#fff!important}
.nav .nav-menu-toggle{color:#214b34!important;border-color:#cbdac7!important}
.plot-toolbar{display:grid!important;grid-template-columns:repeat(4,minmax(0,1fr))!important;align-items:stretch!important;gap:10px!important}
.plot-toolbar .plot-select-wrap{grid-column:1/-1!important;min-width:0!important}
.plot-toolbar>.btn{min-width:0!important;width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;line-height:1.25!important;min-height:52px!important;height:auto!important}
.journal-page .tracker-widget{color:#203b2a!important}
.journal-page .tracker-widget .tracker-hero h3{color:#173f2a!important}
.journal-page .tracker-widget .tracker-hero p{color:#425b48!important}
.journal-page .tracker-widget .tracker-stats small{color:#405b47!important;font-weight:600!important}
.journal-page .tracker-widget .tracker-stats b{color:#153e29!important}
.journal-page .tracker-widget .tracker-form .field{color:#244b33!important;font-weight:700!important}
.journal-page .tracker-widget .tracker-form .field input,.journal-page .tracker-widget .tracker-form .field select{color:#183b29!important;border:1px solid #aebfa9!important;background:#fff!important}
.journal-page .tracker-widget .tracker-form input::placeholder{color:#718173!important;opacity:1!important}
.journal-page .tracker-widget .hintline,.journal-page .tracker-widget .method-photo-preview small{color:#405b47!important}
.journal-page .tracker-widget .tracker-actions{color:#244b33!important}
.journal-page .tracker-widget .log-list article b{color:#183e29!important}
.journal-page .tracker-widget .log-list article p{color:#425b48!important}
.journal-page .tracker-widget .log-list-heading span{color:#536a57!important}
.journal-page .tracker-widget .reminder-box summary{color:#173f2a!important}
.journal-page .tracker-widget .micro-note{color:#506653!important}
.action-cards-gallery{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:18px!important}
.action-gallery-card{min-width:0!important}
.action-detail-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;margin-top:13px;padding:10px 12px;border:1px solid #cbdcc8;border-radius:10px;background:#edf4e9;color:#1c5737;font:700 12px 'Mukta',sans-serif;text-align:left;cursor:pointer}
.action-detail-toggle:hover{background:#e2eedf;border-color:#8fae8a}
.action-detail-toggle span{font-size:18px;line-height:1}
.action-application-tips{margin-top:10px;padding:12px 13px;border-left:3px solid #b99a4e;border-radius:0 10px 10px 0;background:#f5f4e8}
.action-application-tips b{display:block;color:#214a31;font-size:12px;margin-bottom:4px}
.action-application-tips p{margin:0!important;color:#405b47!important;font-size:12px!important;line-height:1.55!important}
@media(max-width:900px){.plot-toolbar{grid-template-columns:repeat(2,minmax(0,1fr))!important}.plot-toolbar .plot-select-wrap{grid-column:1/-1!important}}
@media(max-width:520px){.plot-toolbar{grid-template-columns:repeat(2,minmax(0,1fr))!important}.action-cards-gallery{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:9px!important}.action-gallery-image{height:118px!important;min-height:118px!important}.action-gallery-card .action-content{padding:10px!important}.action-gallery-card h4{font-size:15px!important}.action-gallery-card p{font-size:11px!important}.action-gallery-card .action-metrics{grid-template-columns:1fr!important}.action-gallery-card .action-metrics span:last-child{grid-column:auto!important}.action-gallery-card .action-metrics b{font-size:12px!important}.action-detail-toggle{font-size:10px;padding:8px}.action-application-tips{padding:9px}}

/* High-contrast journal title and more usable interactive action cards. */
.journal-page .journal-head-photo h1{color:#fff!important;text-shadow:0 2px 12px rgba(0,0,0,.28)}
.journal-page .journal-head-photo p{color:#f3f7ed!important;text-shadow:0 1px 5px rgba(0,0,0,.18)}
.journal-page .journal-head-photo .eyebrow{color:#f2d17a!important;font-weight:800}
.action-progress{display:grid;gap:7px;max-width:420px;margin-top:13px;color:#36553a;font-size:12px;font-weight:800}
.action-progress-track{display:block;height:8px;overflow:hidden;border-radius:99px;background:#e3eadc}
.action-progress-track i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#5b9851,#d0a94c);transition:width .25s ease}
.action-gallery-card.action-is-complete{border-color:#6b9d62!important;box-shadow:0 0 0 2px rgba(91,152,81,.12),0 10px 25px rgba(30,62,34,.075)!important}
.action-complete-toggle{width:100%;margin-top:9px;padding:10px 12px;border:1px solid #cbdcc8;border-radius:10px;background:#fff;color:#285438;font:800 12px 'Mukta',sans-serif;cursor:pointer;transition:background .18s ease,border-color .18s ease}
.action-complete-toggle:hover{background:#edf5e9;border-color:#8fae8a}
.action-complete-toggle.done{background:#e6f2df;border-color:#75a56c;color:#24532e}
.action-application-tips small{display:block;margin-top:8px;color:#536b4f;font-size:11px;line-height:1.4}
@media(prefers-reduced-motion:reduce){.action-progress-track i,.action-complete-toggle{transition:none}}

/* Global interaction layer: pointer-aware photo depth, scroll reveals and clear feedback. */
:root{--page-progress:0%}
.scroll-progress{position:fixed;z-index:3001;top:0;left:0;right:0;height:3px;background:rgba(36,78,46,.08);pointer-events:none}
.scroll-progress i{display:block;height:100%;width:var(--page-progress);background:linear-gradient(90deg,#6b9e54,#e1bd62);box-shadow:0 0 12px rgba(218,184,91,.42);transition:width .08s linear}
.back-to-top{position:fixed;z-index:1800;right:22px;bottom:22px;width:54px;height:54px;border:1px solid rgba(255,255,255,.6);border-radius:18px;background:linear-gradient(145deg,#1e6844,#103a2b);color:#fff;box-shadow:0 12px 28px rgba(13,53,32,.25);display:grid;place-items:center;gap:0;animation:backTopIn .28s ease both;transition:transform .2s,box-shadow .2s}
.back-to-top span{font:700 24px/1 'Mukta',sans-serif}.back-to-top small{font-size:9px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;line-height:1;margin-top:-4px}.back-to-top:hover{transform:translateY(-4px);box-shadow:0 18px 34px rgba(13,53,32,.3)}
@keyframes backTopIn{from{opacity:0;transform:translateY(12px) scale(.88)}to{opacity:1;transform:translateY(0) scale(1)}}
.motion-reveal{opacity:0;translate:0 22px;transition:opacity .62s cubic-bezier(.2,.7,.2,1),translate .62s cubic-bezier(.2,.7,.2,1);transition-delay:var(--reveal-delay,0ms)}
.motion-reveal.is-visible{opacity:1;translate:0 0}
.motion-reveal.interactive-surface{transition:opacity .62s cubic-bezier(.2,.7,.2,1),translate .62s cubic-bezier(.2,.7,.2,1),box-shadow .25s ease,border-color .25s ease}
.interactive-surface{--spot-x:50%;--spot-y:50%;--media-x:0px;--media-y:0px;transition:box-shadow .25s ease,border-color .25s ease,translate .25s ease}
.interactive-surface .farm-photo img,.interactive-surface .land-atlas-photo img,.interactive-surface .land-workflow-photo img,.interactive-surface .planner-field-image img,.interactive-surface .journal-head-photo img,.interactive-surface .action-gallery-image img{translate:var(--media-x) var(--media-y);transition:translate .22s ease-out,transform .55s cubic-bezier(.2,.8,.2,1),filter .3s ease}
.interactive-surface:hover{box-shadow:0 18px 44px rgba(19,61,34,.11)}
.interactive-surface:focus-within{border-color:#8eae83;box-shadow:0 0 0 3px rgba(90,145,80,.12),0 14px 34px rgba(19,61,34,.08)}
.land-hero-photo img{translate:var(--hero-photo-x,0px) calc(var(--hero-photo-y,0px) + var(--hero-scroll-y,0px));will-change:translate}
.land-intel-card{translate:var(--hero-side-x,0px) var(--hero-side-y,0px);transition:transform .5s cubic-bezier(.2,.8,.2,1),translate .3s ease-out}
.land-floating-note{transform:translate3d(var(--hero-note-x,0px),var(--hero-note-y,0px),0) rotate(-2deg);transition:transform .3s ease-out}
.land-hero:before{background:radial-gradient(600px circle at var(--pointer-x) var(--pointer-y),rgba(215,190,116,.24),transparent 70%),radial-gradient(ellipse at 78% 38%,rgba(56,139,87,.12),transparent 34%)}
/* More tactile form controls and choice states. */
.field input,.field select,.field textarea,.placebox input,.coords input{transition:border-color .18s ease,box-shadow .18s ease,background .18s ease,transform .18s ease}
.field input:focus,.field select:focus,.field textarea:focus,.placebox input:focus,.coords input:focus{background:#fff;box-shadow:0 0 0 4px rgba(71,132,72,.12);border-color:#6f9b69}
.choice:active,.crop-photo-option:active,.land-atlas-tabs button:active{transform:scale(.985)}
.choice.on,.crop-photo-option.selected{animation:choiceConfirm .34s cubic-bezier(.2,.8,.2,1)}
@keyframes choiceConfirm{0%{scale:1}45%{scale:1.018}100%{scale:1}}
.btn:not(:disabled){transform-origin:center;transition:transform .18s cubic-bezier(.2,.8,.2,1),box-shadow .18s ease,background .18s ease,border-color .18s ease}
.btn:focus-visible,.choice:focus-visible,.crop-photo-option:focus-visible,.land-atlas-tabs button:focus-visible{outline:3px solid #ddb95d;outline-offset:4px;box-shadow:0 0 0 6px rgba(221,185,93,.15)}
.nav-links .link{overflow:hidden}.nav-links .link:after{content:"";position:absolute;left:16px;right:16px;bottom:4px;height:2px;background:#d9bc65;transform:scaleX(0);transform-origin:left;transition:transform .25s ease}.nav-links .link:hover:after,.nav-links .link.cur:after{transform:scaleX(1)}
.dashboard-grid .metric-card,.journal-kpi-strip>div,.planner-brief-stats>span{transition:transform .22s ease,box-shadow .22s ease,border-color .22s ease}
.dashboard-grid .metric-card:hover,.journal-kpi-strip>div:hover{transform:translateY(-4px);box-shadow:0 14px 28px rgba(20,60,32,.1)}
.action-detail-toggle,.action-complete-toggle,.land-atlas-tabs button,.plot-toolbar .btn,.plot-area-actions .btn{transition:transform .18s ease,box-shadow .18s ease,background .18s ease,border-color .18s ease}
.action-detail-toggle:hover,.action-complete-toggle:hover,.land-atlas-tabs button:hover{transform:translateY(-2px)}
.result .action-card:hover,.result .metric-card:hover,.result .widget-card:hover{transform:translateY(-3px)!important;box-shadow:0 16px 34px rgba(20,60,32,.09)!important}
.result img,.result .farm-photo img,.result .action-photo-wrap img,.result .result-crop-photo,.result .gets li>img{transition:translate .22s ease-out,filter .3s ease!important}
/* Touch users get tap feedback, not hover-following movement. */
@media(hover:none),(pointer:coarse){.interactive-surface .farm-photo img,.interactive-surface .land-atlas-photo img,.interactive-surface .land-workflow-photo img,.interactive-surface .planner-field-image img,.interactive-surface .journal-head-photo img,.interactive-surface .action-gallery-image img{translate:0 0!important}.back-to-top{right:13px;bottom:13px}.interactive-surface:hover{box-shadow:inherit}}
@media(max-width:760px){.back-to-top{width:48px;height:48px;border-radius:15px}.scroll-progress{height:2px}}
@media(prefers-reduced-motion:reduce){.motion-reveal{opacity:1!important;translate:none!important;transition:none!important}.interactive-surface .farm-photo img,.interactive-surface .land-atlas-photo img,.interactive-surface .land-workflow-photo img,.interactive-surface .planner-field-image img,.interactive-surface .journal-head-photo img,.interactive-surface .action-gallery-image img,.land-hero-photo img,.land-intel-card{translate:none!important;will-change:auto!important}.land-floating-note{transform:rotate(-2deg)!important}.back-to-top{animation:none!important}.choice.on,.crop-photo-option.selected{animation:none!important}}

.farmer-result{max-width:900px}
.farmer-result .rhead{padding:24px}
.farmer-result .rhead h2{margin:8px 0 14px}
.farmer-result .rhead-actions{margin-bottom:20px}
.simple-water-check,.simple-actions,.simple-alternative,.simple-support,.simple-rain,.simple-budget,.simple-crop-timing{margin:18px 0;padding:22px;border:1px solid var(--line);border-radius:20px;background:#fffdf7;box-shadow:var(--sh)}
.simple-water-check{border-left:6px solid var(--leaf2)}
.simple-water-check.warn{border-left-color:var(--wheat-d)}
.simple-water-check.bad{border-left-color:var(--err)}
.simple-water-check.info{border-left-color:var(--water)}
.simple-water-check h3,.simple-actions h3,.simple-alternative h3,.simple-support h3{font-size:23px;color:var(--forest);margin:4px 0 14px}
.simple-water-numbers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.simple-water-numbers span{display:grid;gap:3px;padding:12px;border-radius:12px;background:#f2f5eb}
.simple-water-numbers small{color:var(--mute)}
.simple-water-numbers b{font-size:20px;color:var(--forest)}
.simple-actions ol{list-style:none;padding:0;margin:0;display:grid;gap:9px}
.simple-actions li{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;padding:14px;border:1px solid var(--line);border-radius:14px;background:#fff}
.simple-actions li h4{font-size:18px;color:var(--forest);margin:0 0 4px}
.simple-actions li p,.simple-alternative p{margin:0;color:var(--mute)}
.simple-actions li>b{white-space:nowrap;color:var(--forest)}
.simple-action-status{display:inline-block;margin-top:6px;color:#286b3f;font-size:12px;font-weight:700}
.simple-action-status.over{color:#8a5711}
.simple-storage-note,.simple-rain-note{margin:12px 0 0;color:var(--mute);font-size:13px}
.simple-rain .rain-widget{margin:16px 0 0;box-shadow:none}
.simple-budget-totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.simple-budget-totals span{display:grid;gap:3px;padding:12px;border-radius:12px;background:#f2f5eb}
.simple-budget-totals small{color:var(--mute)}
.simple-budget-totals b{font-size:20px;color:var(--forest)}
.simple-budget-track{height:12px;overflow:hidden;margin-top:14px;border-radius:99px;background:#e8eee6}
.simple-budget-track i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#4c9a68,#8bc17d)}
.simple-budget-track i.over{background:linear-gradient(90deg,#dda83a,#b94e36)}
.simple-crop-timing h3{font-size:23px;color:var(--forest);margin:4px 0}
.simple-crop-timing p{margin:7px 0 0;color:var(--mute);font-size:14px;line-height:1.55}
.simple-maturity-range{font-size:22px!important;font-weight:800;color:var(--forest)!important}
.simple-water-coverage{margin-top:14px;padding:14px;border-radius:14px;background:#fff2db}
.simple-water-coverage>b{color:var(--forest)}
.simple-water-coverage>div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px}
.simple-water-coverage span{display:grid;gap:4px}
.simple-water-coverage small{color:var(--mute)}
.simple-water-coverage strong{font-size:18px;color:var(--forest)}
.simple-water-coverage p{margin-top:10px}
.simple-advisor-status{margin:18px 0;padding:14px 18px;border:1px solid var(--line);border-radius:16px;background:#f2f5eb;color:var(--forest);font-size:14px}
.simple-advisor-status details{margin-top:8px;color:var(--ink)}
.simple-advisor-status summary{cursor:pointer;font-weight:700}
.simple-advisor-status ul{margin:8px 0 0;padding-left:22px}
.simple-advisor-status li,.simple-advisor-status p{margin:5px 0;overflow-wrap:anywhere}
.simple-support{display:flex;justify-content:space-between;align-items:center;gap:15px}
.simple-support h3{margin-bottom:0}
.simple-disclaimer{margin:15px 3px;color:var(--mute);font-size:14px}
@media(max-width:600px){.farmer-result{padding:20px 12px}.farmer-result .rhead{padding:18px}.simple-water-check,.simple-actions,.simple-alternative,.simple-support,.simple-rain,.simple-budget,.simple-crop-timing,.simple-advisor-status{padding:16px}.simple-water-numbers,.simple-budget-totals,.simple-water-coverage>div{grid-template-columns:1fr}.simple-actions li{display:grid;gap:7px}.simple-support{align-items:flex-start;flex-direction:column}.simple-support .btn{width:100%}}

`;
