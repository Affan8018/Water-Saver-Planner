// All backend / network calls live here. Components never call fetch() directly.

// Set VITE_API_URL in .env to point at your backend (see .env.example).
const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000/api/";

// UI labels -> values the backend expects (must match soils in methods.json).
const SOIL_MAP = {
  "Black cotton": "black",
  Red: "red",
  Laterite: "laterite",
  "Sandy loam": "sandy_loam",
};
// The API takes one water_source. If the farmer picked several, the first match here wins.
const SOURCE_PRIORITY = [
  ["Borewell", "borewell"],
  ["Farm pond", "farm_pond"],
  ["Canal", "canal"],
  ["Rain-fed", "rainfed"],
];

/** Turns the planner form values into the request body the API expects. */
export function buildPlanPayload({ lat, lng, crop, acres, soil, sources, reserveM3, budget }) {
  const source = SOURCE_PRIORITY.find(([label]) => sources.includes(label));
  const payload = {
    location: { lat, lon: lng },
    crop,
    land_size: acres, // acres
    soil_type: SOIL_MAP[soil] || soil.toLowerCase().replace(/\s+/g, "_"),
    water_source: source ? source[1] : "rainfed",
    budget_inr: budget,
  };
  if (reserveM3 > 0) payload.reserve_m3 = Math.round(reserveM3);
  return payload;
}

async function errorMessage(res) {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return "The server could not accept some of your details. Please check them and try again.";
  } catch { /* body was not JSON */ }
  return `The server returned an error (${res.status}). Please try again.`;
}

/** POST the farm details, get back the full water plan. */
export async function fetchWaterPlan(input, signal) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPlanPayload(input)),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error("Could not reach the planner server. Check your internet and that the server is running.");
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/** Look up a place name in Karnataka. Returns { lat, lon } or null if not found. */
export async function geocodePlace(query, signal) {
  const url =
    "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&bounded=1&viewbox=74.0,18.5,78.6,11.5&q=" +
    encodeURIComponent(query);
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error("Place search failed");
  const d = await res.json();
  return d[0] ? { lat: +(+d[0].lat).toFixed(5), lon: +(+d[0].lon).toFixed(5) } : null;
}
