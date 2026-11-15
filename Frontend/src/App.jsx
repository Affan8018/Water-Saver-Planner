// Water-Saver Planner – UI/UX (landing + planner + plan preview)
// Install:  npm i react-leaflet@4 leaflet
// Use:      import App from "./WaterSaverPlanner"  (React 18)
import { useState, useEffect } from "react";
import { MapContainer, TileLayer, Marker, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import cropData from "./crops.json";
import { PLACES } from "./places.js";
import { fetchWaterPlan, geocodePlace } from "./api.js";

/* ---------- data ---------- */
const CROP_LIST = cropData; // from crops.json: water_limit_cubic_meters is per acre for the season
const cropInfo = (name) => CROP_LIST.find((c) => c.crop === name);
const cropName = (f) => f.crop;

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
const n = (v) => parseFloat(v) || 0;
const FT3_TO_L = 28.3168;
// diameter in inches, depth in feet, fill in % of depth
const borewellLitres = (b) => Math.PI * (n(b.dia) / 24) ** 2 * n(b.depth) * FT3_TO_L * (n(b.fill) / 100);
const pondLitres = (p) => n(p.len) * n(p.brd) * n(p.dep) * FT3_TO_L * (n(p.fill) / 100);
const fmtL = (l) => (l >= 1000 ? `${(l / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} KL` : `${Math.round(l)} L`);
const inr = (v) => "₹" + Math.round(v).toLocaleString("en-IN");
const storedLitres = (f) => (f.sources.includes("Borewell") ? borewellLitres(f.borewell) : 0) + (f.sources.includes("Farm pond") ? pondLitres(f.pond) : 0);

function Dim({ label, unit, value, onChange, max }) {
  return (
    <label className="dim">{label}
      <div className="unit"><input type="number" inputMode="decimal" min="0" max={max} value={value} onChange={(e) => onChange(e.target.value)} /><span>{unit}</span></div>
    </label>
  );
}

const DISTRICTS = [
  ["Bagalkot", 16.18, 75.70], ["Belagavi", 15.85, 74.5], ["Vijayapura", 16.83, 75.71],
  ["Dharwad", 15.46, 75.01], ["Gadag", 15.43, 75.63], ["Haveri", 14.79, 75.4],
  ["Kalaburagi", 17.33, 76.83], ["Bidar", 17.91, 77.52], ["Raichur", 16.2, 77.36],
  ["Koppal", 15.35, 76.15], ["Ballari", 15.14, 76.92], ["Yadgir", 16.77, 77.14],
];
const nearestDistrict = (lat, lng) =>
  DISTRICTS.map(([n, a, b]) => [n, (a - lat) ** 2 + (b - lng) ** 2]).sort((x, y) => x[1] - y[1])[0][0];

const pin = L.divIcon({ className: "pin", html: "<span></span>", iconSize: [28, 36], iconAnchor: [14, 34] });

/* ---------- map pieces ---------- */
function ClickToPlace({ onPick }) {
  useMapEvents({ click: (e) => onPick(+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)) });
  return null;
}
// Moves the map only when a new GPS request arrives (target changes), never on ordinary re-renders.
function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo(target.pos, Math.max(map.getZoom(), 11), { duration: 0.8 });
  }, [target, map]);
  return null;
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
  "⚠️": <path d="M12 3l10 18H2L12 3zM12 10v5M12 18v.5" />,
  "🏛️": <path d="M3 10l9-6 9 6M5 10v8M9.500 10v8M14.500 10v8M19 10v8M3 20h18" />,
  "🚨": <><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.500v.5" /></>,
};
const strip = (k) => (k || "").replace(/\uFE0F/g, "");
const ICON_LOOKUP = Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [strip(k), v]));
const EMOJI = true; // true: colourful emoji icons, false: line icons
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
  const asks = [["📍", "Field location"], ["🌾", "Crop"], ["📏", "Acres"], ["🟫", "Soil"], ["💧", "Water sources"], ["💰", "Money to invest"]];
  const steps = [
    ["🗺️", "Pin your field", "Tap the map or use your phone’s GPS. We find your district and its rainfall."],
    ["📝", "Describe your farm", "Crop, acres, soil, your water sources and the money you can invest."],
    ["📋", "Get your action plan", "Water-saving steps in order of priority, with water saved and cost for each."],
  ];
  const gets = [
    ["⏱️", "When to irrigate, planned around the rain forecast"],
    ["💧", "Drip, mulching and farm-pond advice for your soil"],
    ["⛰️", "Terracing and land fixes where your land suits them"],
    ["📊", "A season water budget from your borewell and pond"],
    ["🌱", "A check if your crop can survive on the water you have"],
    ["💰", "A plan that fits the money you can spend"],
  ];
  const why = [
    ["🌦️", "Uses your local rain", "We read the forecast for your district, so you do not water just before it rains."],
    ["🧭", "Matches your land", "Your soil, crop and water source decide the steps, not a one-size-fits-all list."],
    ["🪙", "Respects your budget", "Every step shows its cost and whether it fits the money you can spend."],
  ];
  return (
    <>
      <header className="hero">
        <div className="rain" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <i key={i} style={{ left: `${(i * 7 + 5) % 96}%`, animationDelay: `${(i * 0.7) % 5}s`, animationDuration: `${5 + (i % 4)}s` }} />
          ))}
        </div>
        <div className="hero-copy">
          <p className="badge"><Ic n="🌾" size={18} /> For farmers in water-scarce North Karnataka</p>
          <h1>Make every litre count this season.</h1>
          <p className="lead">Mark your field on the map, tell us your crop and soil, and get a short plan: what to do first, how much water it saves, and what it costs.</p>
          <div className="row">
            <button className="btn primary" onClick={() => go("plan")}>Plan my field</button>
            <button className="btn ghost" onClick={() => document.getElementById("how").scrollIntoView({ behavior: "smooth" })}>See how it works</button>
          </div>
          <ul className="trust">
            <li><Ic n="✅" size={18} /> Takes about a minute</li>
            <li><Ic n="✅" size={18} /> Works on any phone</li>
            <li><Ic n="✅" size={18} /> Uses your district’s rain forecast</li>
          </ul>
        </div>
        <div className="art">
          <HeroArt />
          <div className="float f1"><span><Ic n="💧" size={18} /></span>Saves up to 40% water</div>
          <div className="float f2"><span><Ic n="💰" size={18} /></span>Fits your budget</div>
        </div>
        <Landscape />
      </header>

      <section className="asks" aria-label="What we ask you">
        <p>All we need from you</p>
        <ul>{asks.map(([i, t]) => <li key={t}><span><Ic n={i} /></span>{t}</li>)}</ul>
      </section>

      <section id="how" className="section">
        <h2>From your field to a plan in three steps</h2>
        <ol className="steps">
          {steps.map(([i, t, d], k) => (
            <li key={t}><span className="sico"><Ic n={i} size={30} /></span><small>Step {k + 1}</small><h3>{t}</h3><p>{d}</p></li>
          ))}
        </ol>
      </section>

      <section className="section">
        <h2>Made for your field, not a general guide</h2>
        <div className="why">{why.map(([i, t, d]) => <div key={t}><span><Ic n={i} /></span><h3>{t}</h3><p>{d}</p></div>)}</div>
      </section>

      <section className="section split">
        <div>
          <h2>What you get</h2>
          <ul className="gets">{gets.map(([i, t]) => <li key={t}><span><Ic n={i} /></span>{t}</li>)}</ul>
        </div>
        <div className="drought">
          <span className="dico"><Ic n="🌵" size={30} /></span>
          <h3>Almost no water left?</h3>
          <p>We switch to drought mode: lower-water crop alternatives, steps to save what is standing, and government support you may be able to claim.</p>
        </div>
      </section>

      <section className="cta">
        <h2>Ready to plan your season?</h2>
        <button className="btn primary" onClick={() => go("plan")}>Plan my field</button>
      </section>
    </>
  );
}

/* ---------- planner ---------- */
function Planner({ form, setForm, go }) {
  const [gpsState, setGpsState] = useState("idle"); // idle | loading | denied
  const [fly, setFly] = useState(null);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const pos = form.lat != null ? [form.lat, form.lng] : null;

  const pick = (lat, lng) => setForm((f) => ({ ...f, lat, lng, place: "" }));
  const useGps = () => {
    if (!navigator.geolocation) return setGpsState("denied");
    setGpsState("loading");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const lat = +p.coords.latitude.toFixed(5), lng = +p.coords.longitude.toFixed(5);
        setForm((f) => ({ ...f, lat, lng, place: "My GPS location" })); setFly({ pos: [lat, lng] }); setGpsState("idle");
      },
      () => setGpsState("denied"),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const [searching, setSearching] = useState(false);
  const [placeMsg, setPlaceMsg] = useState("");
  const choosePlace = (name, lat, lng) => { setForm((f) => ({ ...f, place: name, lat, lng })); setFly({ pos: [lat, lng] }); setPlaceMsg(""); };
  const matchPlace = (q, exact) => PLACES.find((p) => (exact ? p[0].toLowerCase() === q : p[0].toLowerCase().startsWith(q)));
  const onPlace = (v) => {
    set("place", v);
    const m = matchPlace(v.trim().toLowerCase(), true);
    if (m) choosePlace(m[0], m[1], m[2]);
  };
  const findPlace = async () => {
    const q = form.place.trim();
    if (!q) return;
    const m = matchPlace(q.toLowerCase(), true) || matchPlace(q.toLowerCase(), false);
    if (m) return choosePlace(m[0], m[1], m[2]);
    setSearching(true); setPlaceMsg("");
    try {
      const r = await geocodePlace(q);
      if (r) choosePlace(q, r.lat, r.lon);
      else setPlaceMsg("We could not find that place in Karnataka. Check the spelling or tap the map.");
    } catch {
      setPlaceMsg("Could not search right now. Check your internet, or tap the map.");
    } finally { setSearching(false); }
  };
  const bw = form.borewell, pd = form.pond;
  const hasBw = form.sources.includes("Borewell"), hasPd = form.sources.includes("Farm pond");
  const toggleSource = (name) => setForm((f) => ({ ...f, sources: f.sources.includes(name) ? f.sources.filter((x) => x !== name) : [...f.sources, name] }));
  const setBw = (k, v) => setForm((f) => ({ ...f, borewell: { ...f.borewell, [k]: v } }));
  const setPd = (k, v) => setForm((f) => ({ ...f, pond: { ...f.pond, [k]: v } }));
  const missing = [
    !cropName(form) && "crop", !form.acres && "acres", !form.soil && "soil",
    form.sources.length === 0 && "water source",
    hasBw && !(n(bw.dia) && n(bw.depth) && n(bw.fill)) && "borewell details",
    hasPd && !(n(pd.len) && n(pd.brd) && n(pd.dep) && n(pd.fill)) && "farm pond details",
    form.budget === "" && "money you can invest",
    !pos && "field location",
  ].filter(Boolean);

  return (
    <div className="planner">
      <div className="ptitle"><h1>Plan my field</h1><p>Two short steps. We use your answers to build a water plan for your land.</p></div>
      <div className="panel map-panel">
        <div className="phead"><span className="pnum">1</span><div><h2>Where is your field?</h2><p>Tap the map to drop a pin, or use GPS if you are standing in the field.</p></div></div>
        <div className="mapbox">
          <MapContainer center={pos || [15.9, 75.9]} zoom={pos ? 12 : 7} scrollWheelZoom style={{ height: "100%", width: "100%" }}>
            <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
            <ClickToPlace onPick={pick} />
            <FlyTo target={fly} />
            {pos && <Marker position={pos} icon={pin} draggable eventHandlers={{ dragend: (e) => { const p = e.target.getLatLng(); pick(+p.lat.toFixed(5), +p.lng.toFixed(5)); } }} />}
          </MapContainer>
          {!pos && <div className="map-hint">Tap the map to drop a pin</div>}
        </div>
        <div className="locrow">
          <button className="btn gps" onClick={useGps} disabled={gpsState === "loading"}>
            {gpsState === "loading" ? "Finding you…" : <><Ic n="📍" size={20} /> Use my GPS location</>}
          </button>
          <label className="placebox">Your location
            <div className="placeline">
              <input list="kplaces" value={form.place} onChange={(e) => onPlace(e.target.value)} onKeyDown={(e) => e.key === "Enter" && findPlace()} placeholder="Type a town or district in Karnataka" autoComplete="off" />
              <button type="button" className="btn find" onClick={findPlace} disabled={searching}>{searching ? "Searching…" : "Find"}</button>
            </div>
            <datalist id="kplaces">{PLACES.map((p) => <option key={p[0]} value={p[0]} />)}</datalist>
          </label>
        </div>
        {gpsState === "denied" && <p className="err">Location is blocked. Allow it in your browser, or use the box above or tap the map.</p>}
        {placeMsg && <p className="err">{placeMsg}</p>}
        <div className="coords">
          <label>Latitude<input inputMode="decimal" value={form.lat ?? ""} onChange={(e) => set("lat", e.target.value === "" ? null : +e.target.value)} placeholder="16.83" /></label>
          <label>Longitude<input inputMode="decimal" value={form.lng ?? ""} onChange={(e) => set("lng", e.target.value === "" ? null : +e.target.value)} placeholder="75.71" /></label>
        </div>
      </div>

      <div className="panel form-panel">
        <div className="phead"><span className="pnum">2</span><div><h2>Tell us about your farm</h2><p>This takes about a minute.</p></div></div>

        <label className="field">Crop
          <select value={form.crop} onChange={(e) => set("crop", e.target.value)}>
            <option value="">Choose a crop</option>
            {CROP_LIST.map((c) => <option key={c.crop}>{c.crop}</option>)}
          </select>
        </label>
        {cropInfo(form.crop) && (
          <p className="est crop-hint">Needs about <b>{cropInfo(form.crop).water_limit_cubic_meters.min.toLocaleString("en-IN")}–{cropInfo(form.crop).water_limit_cubic_meters.max.toLocaleString("en-IN")} m³</b> per acre for the season ({cropInfo(form.crop).water_limit_mm.min}–{cropInfo(form.crop).water_limit_mm.max} mm of water).</p>
        )}

        <label className="field">Land size (acres)
          <input type="number" min="0.1" step="0.1" value={form.acres} onChange={(e) => set("acres", e.target.value)} placeholder="e.g. 4" />
        </label>

        <fieldset className="field"><legend>Soil type</legend>
          <div className="choices">
            {SOILS.map(([name, look, feel, sw, kn]) => (
              <button type="button" key={name} className={"choice soil" + (form.soil === name ? " on" : "")} aria-pressed={form.soil === name} onClick={() => set("soil", name)}>
                <span className={"swatch " + sw} aria-hidden="true" />
                <span className="ctext">
                  <b>{name} <em className="kn">{kn}</em></b>
                  <small><i>Looks:</i> {look}</small>
                  <small><i>Feels:</i> {feel}</small>
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="field"><legend>Water sources <em>(pick all that apply)</em></legend>
          <div className="choices four">
            {SOURCES.map(([name, icon, kn]) => (
              <button type="button" key={name} className={"choice center" + (form.sources.includes(name) ? " on" : "")} aria-pressed={form.sources.includes(name)} onClick={() => toggleSource(name)}>
                <span className="ico"><Ic n={icon} size={30} /></span><i className="tick" aria-hidden="true" /><b>{name}</b><small className="kn">{kn}</small>
              </button>
            ))}
          </div>
        </fieldset>

        {hasBw && (
          <fieldset className="sub"><legend>Borewell details</legend>
            <div className="dims">
              <Dim label="Diameter" unit="inches" value={bw.dia} onChange={(v) => setBw("dia", v)} />
              <Dim label="Depth" unit="feet" value={bw.depth} onChange={(v) => setBw("depth", v)} />
              <Dim label="Usually filled to" unit="% of depth" max="100" value={bw.fill} onChange={(v) => setBw("fill", v)} />
            </div>
            {borewellLitres(bw) > 0 && <p className="est">Usually holds about <b>{fmtL(borewellLitres(bw))}</b></p>}
          </fieldset>
        )}

        {hasPd && (
          <fieldset className="sub"><legend>Farm pond details</legend>
            <div className="dims">
              <Dim label="Length" unit="feet" value={pd.len} onChange={(v) => setPd("len", v)} />
              <Dim label="Breadth" unit="feet" value={pd.brd} onChange={(v) => setPd("brd", v)} />
              <Dim label="Height (depth)" unit="feet" value={pd.dep} onChange={(v) => setPd("dep", v)} />
              <Dim label="Usually filled to" unit="% full" max="100" value={pd.fill} onChange={(v) => setPd("fill", v)} />
            </div>
            {pondLitres(pd) > 0 && <p className="est">Usually holds about <b>{fmtL(pondLitres(pd))}</b></p>}
          </fieldset>
        )}

        <label className="field">Money you can invest this season
          <div className="money"><span>₹</span><input type="number" inputMode="numeric" min="0" value={form.budget} onChange={(e) => set("budget", e.target.value)} placeholder="e.g. 50000" /></div>
          <small className="hintline">The most you can spend on everything for your farm: pipes, mulch, a pond, labour. {form.budget !== "" && <b>{inr(n(form.budget))}</b>}</small>
        </label>
        <div className="quick">
          {[25000, 50000, 100000, 200000, 500000].map((v) => (
            <button type="button" key={v} className={"chip pick" + (n(form.budget) === v && form.budget !== "" ? " on" : "")} onClick={() => set("budget", String(v))}>{inr(v)}</button>
          ))}
        </div>

        <div className="submit">
          {missing.length > 0
            ? <div className="need"><span>Still needed:</span>{missing.map((m) => <em key={m}>{m}</em>)}</div>
            : <p className="ready"><Ic n="✅" size={20} /> All set. Your plan is ready.</p>}
          <button className="btn primary wide" disabled={missing.length > 0} onClick={() => go("plan-result")}>Get my water plan</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- plan result (live API) ---------- */
const METHOD_ICONS = { drip: "💧", mulching: "🍂", farm_pond: "🏞️", rain_scheduling: "🌧️", terracing: "⛰️" };
const methodIcon = (id) => METHOD_ICONS[id] || "🌱";
const m3 = (v) => Math.round(n(v)).toLocaleString("en-IN") + " m³";
const costText = (v) => (n(v) === 0 ? "Free" : inr(v));
const shortDate = (iso) => { const [, mo, d] = (iso || "").split("-"); return d && mo ? `${d}/${mo}` : iso; };
const verdictInfo = (verdict = "") => {
  const s = String(verdict).toLowerCase();
  if (s === "viable") return { cls: "ok", icon: "✅", title: "This crop is viable with your plan." };
  if (/not|non|un|risk|fail|short|critical|drought/.test(s)) return { cls: "bad", icon: "🚨", title: "This crop is at risk on your water." };
  return { cls: "warn", icon: "⚠️", title: "Tight, but possible." };
};
const schemeView = (s) => typeof s === "string" ? { name: s } : {
  name: s.name || s.title || s.scheme || "Scheme",
  desc: s.description || s.benefit || s.benefits || s.summary || "",
  elig: s.eligibility || "",
  apply: s.how_to_apply || s.apply || "",
  url: /^https?:\/\//.test(s.url || s.link || "") ? (s.url || s.link) : "",
};

function SchemesModal({ schemes, note, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    const prev = document.body.style.overflow;
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  const list = schemes.map(schemeView);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="schemes-title">
        <div className="modal-head">
          <h3 id="schemes-title"><Ic n="🏛️" size={24} /> Government schemes for you</h3>
          <button className="modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-body">
          {list.length === 0 && <p className="mute">No schemes were suggested for your plan.</p>}
          {list.map((s, i) => (
            <article className="scheme" key={i}>
              <h4>{s.name}</h4>
              {s.desc && <p>{s.desc}</p>}
              {s.elig && <p><b>Who can apply:</b> {s.elig}</p>}
              {s.apply && <p><b>How to apply:</b> {s.apply}</p>}
              {s.url && <a href={s.url} target="_blank" rel="noreferrer">Read more ↗</a>}
            </article>
          ))}
          {note && <p className="scheme-note">{note}</p>}
        </div>
        <div className="modal-foot"><button className="btn primary" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

function StepList({ steps, afford, remaining = 0 }) {
  return (
    <ol className="plan">
      {steps.map((s) => (
        <li key={s.method_id} className={afford ? "" : "locked"}>
          <span className="pico"><Ic n={methodIcon(s.method_id)} size={26} /></span>
          <div className="pbody"><h4>{s.method}</h4><p>{s.reason}</p>
            <div className="meta">
              {afford
                ? <span className="chip ok">Saves {m3(s.water_saved_m3)}</span>
                : <span className="chip">Could save {m3(s.potential_water_saved_m3)}</span>}
              <span className="chip">{costText(s.total_cost_inr)}</span>
              <span className={"chip " + (afford ? "ok" : "over")}>{afford ? "Fits your budget" : `Needs ${inr(Math.max(0, n(s.total_cost_inr) - remaining))} more`}</span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Result({ form, go }) {
  const [state, setState] = useState({ status: "loading", data: null, error: "" });
  const [attempt, setAttempt] = useState(0);
  const [showSchemes, setShowSchemes] = useState(false);
  const district = nearestDistrict(form.lat, form.lng);
  const stored = storedLitres(form);

  useEffect(() => {
    const ctrl = new AbortController();
    setState({ status: "loading", data: null, error: "" });
    fetchWaterPlan(
      { lat: form.lat, lng: form.lng, crop: form.crop, acres: n(form.acres), soil: form.soil, sources: form.sources, reserveM3: stored / 1000, budget: n(form.budget) },
      ctrl.signal
    )
      .then((data) => setState({ status: "done", data, error: "" }))
      .catch((e) => { if (e.name !== "AbortError") setState({ status: "error", data: null, error: e.message }); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const head = (
    <div className="rhead">
      <button className="btn ghost small" onClick={() => go("plan")}>← Edit my details</button>
      <h2>Water plan for {form.acres} acres of {cropName(form)}</h2>
      <div className="tags">
        <span><Ic n="📍" size={16} /> {district} district</span><span><Ic n="🟫" size={16} /> {form.soil} soil</span><span><Ic n="💧" size={16} /> {form.sources.join(" + ")}</span><span><Ic n="💰" size={16} /> Budget {inr(n(form.budget))}</span>
        {stored > 0 && <span><Ic n="🪣" size={16} /> about {fmtL(stored)} stored</span>}
      </div>
    </div>
  );

  if (state.status === "loading") return (
    <div className="result">{head}
      <div className="loading" role="status"><span className="spinner" aria-hidden="true" /><b>Building your water plan…</b><p>Reading the rain forecast for your field and checking your options.</p></div>
    </div>
  );
  if (state.status === "error") return (
    <div className="result">{head}
      <div className="viab bad"><span className="vi"><Ic n="🚨" size={30} /></span><div><b>We could not get your plan.</b><p>{state.error}</p>
        <div className="row" style={{ marginTop: 12 }}><button className="btn primary" onClick={() => setAttempt((a) => a + 1)}>Try again</button></div></div></div>
    </div>
  );

  const d = state.data;
  const v = verdictInfo(d.verdict);
  const wb = d.water_budget || {};
  const rain = d.rain || {};
  const chart = d.rain_chart || [];
  const maxRain = Math.max(1, ...chart.map((r) => r.rain_mm));
  const barMax = Math.max(n(wb.need_m3), n(wb.after_plan_m3), n(wb.reserve_m3), 1);
  const bars = [["Water the crop needs", wb.need_m3, "need"], ["Need after your plan", wb.after_plan_m3, "after"], ["Water you have stored", wb.reserve_m3, "have"]];
  const affordable = d.affordable_steps || [], notAffordable = d.not_affordable_steps || [];
  const schemes = d.schemes || [];
  // Alternatives suggested by the API (null, a name, an object, or a list of either)
  const apiAlts = [].concat(d.alternative_crop || d.alternative_crops || []).filter(Boolean).map((a) =>
    typeof a === "string" ? { name: a, why: "" } : { name: a.name || a.crop, why: a.reason || a.description || "" }
  ).filter((a) => a.name);
  // Local fallback: crops from crops.json that fit the water this farmer has per acre
  const acres = Math.max(n(form.acres), 0.1);
  const haveM3 = n(wb.reserve_m3) + n(wb.rain_credit_m3);
  const haveAcre = haveM3 / acres;
  const apiNames = new Set(apiAlts.map((a) => a.name.toLowerCase()));
  const fitCrops = CROP_LIST
    .filter((c) => c.crop !== form.crop && !apiNames.has(c.crop.toLowerCase()) && c.water_limit_cubic_meters.min <= haveAcre)
    .sort((a, b) => a.water_limit_cubic_meters.max - b.water_limit_cubic_meters.max)
    .slice(0, 6);
  const remaining = n(wb.budget_inr) - n(wb.plan_cost_inr);
  const STORAGE_IDS = ["farm_pond", "check_dam", "rainwater_harvesting", "percolation_pond", "recharge_pit", "borewell_recharge", "water_storage_tank", "storage_tank"];
  const isStorage = (st) => STORAGE_IDS.includes(st.method_id) || /pond|harvest|storage|tank|recharge|check dam|store/i.test(st.method || "");
  const storageSteps = notAffordable.filter(isStorage);
  const otherOver = notAffordable.filter((st) => !isStorage(st));

  return (
    <div className="result">
      {head}
      <div className={"viab " + v.cls}><span className="vi"><Ic n={v.icon} size={30} /></span><div><b>{v.title}</b><p>{d.summary}</p></div></div>

      {(d.needs_support || schemes.length > 0) && (
        <div className="support">
          <span className="sup-ico"><Ic n="🏛️" size={28} /></span>
          <div><b>{d.needs_support ? "You may be able to get government support." : "Government schemes may help you."}</b><p>See schemes that could help with the cost.</p></div>
          <button className="btn primary" onClick={() => setShowSchemes(true)}>View schemes</button>
        </div>
      )}

      {apiAlts.length > 0 && (
        <section className="sample alts" aria-label="Crops suited to your region">
          <div className="sample-head"><b><Ic n="🌾" size={20} /> Crops suited to your region</b><span>{district} district</span></div>
          <ul className="altlist">
            {apiAlts.map((a) => <li key={a.name} className="rec"><b>{a.name}</b><span className="chip ok">Suited to your region</span>{a.why && <p>{a.why}</p>}</li>)}
          </ul>
        </section>
      )}

      {fitCrops.length > 0 && (
        <section className="sample alts" aria-label="Other crops that fit your water">
          <div className="sample-head"><b><Ic n="🌱" size={20} /> Other crops that fit your water</b><span>{m3(haveM3)} for {form.acres} acres</span></div>
          <p className="alts-note">These need less water than you have. We have not checked them for your region, so confirm with your Raitha Samparka Kendra before planting.</p>
          <ul className="altlist">
            {fitCrops.map((c) => (
              <li key={c.crop}><b>{c.crop}</b>
                <span className="chip">Needs {(c.water_limit_cubic_meters.min * acres).toLocaleString("en-IN")}–{(c.water_limit_cubic_meters.max * acres).toLocaleString("en-IN")} m³</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="sample" aria-label="Water budget">
        <div className="sample-head"><b><Ic n="📊" size={20} /> Season water budget</b><span>cubic metres (m³)</span></div>
        <div className="wbars">
          {bars.map(([label, val, cls]) => (
            <div className="wrow" key={cls}>
              <span className="wlabel">{label}</span>
              <div className="wtrack"><i className={"wfill " + cls} style={{ width: Math.max(2, (n(val) / barMax) * 100) + "%" }} /></div>
              <b className="wval">{m3(val)}</b>
            </div>
          ))}
        </div>
        <div className="stats">
          <div><small>Rain credit</small><b>{m3(wb.rain_credit_m3)}</b></div>
          <div><small>Plan cost</small><b>{inr(wb.plan_cost_inr)}</b></div>
          <div><small>Your budget</small><b>{inr(wb.budget_inr)}</b></div>
        </div>
      </section>

      <section className="sample" aria-label="Rain forecast">
        <div className="sample-head"><b><Ic n="🌦️" size={20} /> Rain · last 5 days and next 7</b><span>{district} · mm per day</span></div>
        <div className="bars">
          {chart.map((r, i) => (
            <div className="col" key={r.date} title={`${r.date}${r.is_forecast ? " (forecast)" : ""}: ${r.rain_mm} mm`}>
              <span className="wx"><Ic n={r.rain_mm >= 10 ? "🌧️" : r.rain_mm > 0 ? "🌤️" : "☀️"} size={18} /></span>
              <em className="mm">{r.rain_mm}</em>
              <i className={"bar" + (r.rain_mm === 0 ? " dry" : "") + (r.is_forecast ? "" : " past")} style={{ height: 6 + (r.rain_mm / maxRain) * 120, "--i": i }} />
              <small>{shortDate(r.date)}</small>
            </div>
          ))}
        </div>
        <div className="legend"><span><i className="lg fc" /> Forecast</span><span><i className="lg ps" /> Already fell</span></div>
        <p className="sample-note">
          <b>{rain.rain_next_mm} mm</b> expected soon (up to <b>{rain.max_rain_prob}%</b> chance on the wettest day). <b>{rain.rain_past_mm} mm</b> fell in the past days. Daily crop water loss is about <b>{rain.avg_et0_mm} mm</b>.
        </p>
      </section>

      <h3 className="plan-title">Your action plan, in order</h3>
      {affordable.length > 0 ? (
        <>
          <p className="budgetline"><Ic n="💰" size={18} /> These steps fit your budget of <b>{inr(wb.budget_inr)}</b> and cost about <b>{inr(wb.plan_cost_inr)}</b> together.</p>
          <StepList steps={affordable} afford />
        </>
      ) : <p className="budgetline"><Ic n="💰" size={18} /> No water-saving step fits your budget right now.</p>}

      {otherOver.length > 0 && (
        <>
          <h3 className="plan-title sub2">Steps over your budget</h3>
          <p className="budgetline over"><Ic n="💰" size={18} /> These steps cost more than the money you have left (<b>{inr(Math.max(0, remaining))}</b>). Look at schemes or plan them for later.</p>
          <StepList steps={otherOver} afford={false} remaining={Math.max(0, remaining)} />
        </>
      )}

      {storageSteps.length > 0 && (
        <>
          <h3 className="plan-title sub2">Ways to store water (over your budget)</h3>
          <p className="budgetline over"><Ic n="🪣" size={18} /> Storing rain for dry spells needs more money than you have left (<b>{inr(Math.max(0, remaining))}</b>). Government schemes often help with farm ponds.</p>
          <StepList steps={storageSteps} afford={false} remaining={Math.max(0, remaining)} />
        </>
      )}

      {showSchemes && <SchemesModal schemes={schemes} note={d.schemes_note} onClose={() => setShowSchemes(false)} />}
    </div>
  );
}

/* ---------- shell ---------- */
const EMPTY_FORM = { crop: "", acres: "", soil: "", sources: [], borewell: { dia: "", depth: "", fill: "" }, pond: { len: "", brd: "", dep: "", fill: "" }, place: "", budget: "", lat: null, lng: null };
// kept in sessionStorage: survives a reload, clears when the tab is closed
const load = (k, d) => { try { const v = sessionStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };

export default function App() {
  const [page, setPage] = useState(() => {
    const p = load("wsp.page", "home");
    const f = load("wsp.form", null);
    // a result page needs a complete form; otherwise return to the planner
    return p === "plan-result" && !(f && f.crop && f.lat != null) ? "plan" : p;
  });
  const [form, setForm] = useState(() => {
    const f = load("wsp.form", {});
    return { ...EMPTY_FORM, ...f, borewell: { ...EMPTY_FORM.borewell, ...f.borewell }, pond: { ...EMPTY_FORM.pond, ...f.pond } };
  });
  useEffect(() => { save("wsp.page", page); }, [page]);
  useEffect(() => { save("wsp.form", form); }, [form]);
  const go = (p) => { setPage(p === "plan" ? "plan" : p); window.scrollTo({ top: 0 }); };
  return (
    <div className="app">
      <style>{css}</style>
      <nav className="nav">
        <button className="brand" onClick={() => go("home")}><span className="logo"><Ic n="💧" size={22} /></span><span>Water-Saver Planner<small>ನೀರು ಉಳಿಸಿ</small></span></button>
        <div className="row">
          <button className={"link" + (page === "home" ? " cur" : "")} onClick={() => go("home")}>How it helps</button>
          <button className={"link" + (page !== "home" ? " cur" : "")} onClick={() => go("plan")}>Plan my field</button>
        </div>
      </nav>
      <main>
        {page === "home" && <Landing go={go} />}
        {page === "plan" && <Planner form={form} setForm={setForm} go={go} />}
        {page === "plan-result" && <Result form={form} go={go} />}
      </main>
      <footer className="foot">
        <div className="foot-in">
          <div><b className="fb"><span className="logo sm"><Ic n="💧" size={16} /></span> Water-Saver Planner</b><p>Practical water planning for dryland farmers in North Karnataka.</p></div>
          <div className="fl"><button onClick={() => go("home")}>How it helps</button><button onClick={() => go("plan")}>Plan my field</button></div>
          <p className="fine">Forecasts and costs are estimates. Check with your local Raita Samparka Kendra before large investments.</p>
        </div>
      </footer>
    </div>
  );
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
/* ---- live plan result ---- */
.mute{color:var(--mute)}
.loading{display:grid;justify-items:center;gap:6px;text-align:center;background:var(--card);border:1px solid var(--line);border-radius:26px;padding:48px 20px;box-shadow:var(--sh)}
.loading b{font:600 24px 'Fraunces',serif;color:var(--forest)}.loading p{margin:0;color:var(--mute)}
.spinner{width:46px;height:46px;border-radius:50%;border:5px solid var(--mint);border-top-color:var(--leaf2);animation:spin 1s linear infinite;margin-bottom:10px}
@keyframes spin{to{transform:rotate(360deg)}}
.support{display:flex;align-items:center;gap:14px;flex-wrap:wrap;background:#e6f3f9;border:1px solid #b5d9e8;border-radius:22px;padding:14px 18px;margin:0 0 22px}
.support>div{flex:1;min-width:200px}.support b{font:600 20px 'Fraunces',serif;color:var(--forest)}.support p{margin:2px 0 0;color:var(--mute);font-size:16px}
.sup-ico{display:grid;place-items:center;width:50px;height:50px;border-radius:15px;background:#fff}
.alts-note{margin:10px 0 14px;color:var(--mute);font-size:16px}
.altlist{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.altlist li{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:10px 14px}
.altlist li.rec{background:#fcf0d2;border-color:#ecc866}.altlist li b{font:600 19px 'Fraunces',serif;color:var(--forest)}
.altlist li p{flex-basis:100%;margin:0;color:var(--mute)}
.budgetline.over{background:#fbe5cf}
.altcrop{display:flex;gap:14px;align-items:center;background:#fcf0d2;border:1px solid #ecc866;border-radius:22px;padding:14px 18px;margin:0 0 22px}
.altcrop b{font:600 20px 'Fraunces',serif}.altcrop p{margin:2px 0 0}
.wbars{display:grid;gap:12px;margin:16px 0}
.wrow{display:grid;grid-template-columns:170px 1fr 100px;gap:12px;align-items:center}
.wlabel{font-weight:600;font-size:16px}.wval{text-align:right;font-size:16px}
.wtrack{background:#eef2e8;border-radius:99px;height:20px;overflow:hidden}
.wfill{display:block;height:100%;border-radius:99px;transform-origin:left;animation:growx .8s cubic-bezier(.2,.8,.2,1) both}
.wfill.need{background:var(--err)}.wfill.after{background:var(--wheat-d)}.wfill.have{background:var(--water)}
@keyframes growx{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.stats>div{background:var(--bg);border-radius:14px;padding:10px 14px}.stats small{display:block;color:var(--mute);font-size:14px}.stats b{font:600 20px 'Fraunces',serif;color:var(--forest)}
.bars{height:220px}.mm{font-style:normal;font-size:13px;font-weight:700;color:var(--mute)}
.col small{display:block;font-size:12px;color:var(--mute)}
.bar.past{background:linear-gradient(180deg,#9fb6c0,#6f8f9d)}
.legend{display:flex;gap:16px;margin:8px 0 0;font-size:14px;color:var(--mute)}.legend span{display:inline-flex;align-items:center;gap:6px}
.lg{width:12px;height:12px;border-radius:3px;display:inline-block}.lg.fc{background:var(--water)}.lg.ps{background:#6f8f9d}
.plan-title.sub2{margin-top:34px}
.plan li.locked{background:#fafbf8;border-style:dashed}.plan li.locked .pico{filter:grayscale(.5);opacity:.85}
.modal-back{position:fixed;inset:0;z-index:3000;background:rgba(10,44,33,.55);backdrop-filter:blur(3px);display:grid;place-items:center;padding:16px;animation:rise .2s ease both}
.modal{background:var(--card);border-radius:26px;width:min(620px,100%);max-height:88vh;display:flex;flex-direction:column;box-shadow:0 30px 70px rgba(0,0,0,.35)}
.modal-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:18px 22px;border-bottom:1px solid var(--line)}
.modal-head h3{font-size:24px;color:var(--forest);display:flex;align-items:center;gap:10px}
.modal-x{background:var(--bg);border:0;width:40px;height:40px;border-radius:50%;font-size:26px;line-height:1;color:var(--mute)}.modal-x:hover{background:var(--mint)}
.modal-body{padding:18px 22px;overflow:auto;display:grid;gap:12px}
.scheme{border:1px solid var(--line);border-radius:18px;padding:14px 16px;background:#fbfdfa}
.scheme h4{font-size:20px;color:var(--forest);margin-bottom:4px}.scheme p{margin:4px 0;font-size:16px}
.scheme a{color:var(--water);font-weight:700;font-size:16px}
.scheme-note{margin:0;background:#fcf0d2;border-radius:12px;padding:9px 14px;font-size:15px}
.modal-foot{padding:14px 22px;border-top:1px solid var(--line);display:flex;justify-content:flex-end}
@media(max-width:600px){.wrow{grid-template-columns:1fr auto;gap:4px 10px}.wtrack{grid-column:1/-1;order:3}.stats{grid-template-columns:1fr}.bars{gap:3px}.mm{font-size:11px}.col small{font-size:10px}.modal-back{align-items:end;padding:0}.modal{border-radius:26px 26px 0 0;max-height:92vh}}
`;
