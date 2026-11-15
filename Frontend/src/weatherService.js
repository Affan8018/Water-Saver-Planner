const WEATHER_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const WEATHER_CACHE_KEY = "wsp.weatherCache.v1";
const WEATHER_CACHE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const asNumber = (value) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const sum = (rows, key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
const average = (rows, key) => {
  const values = rows.map((row) => asNumber(row[key])).filter((value) => value != null);
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
};

function cacheCoordinates(latitude, longitude) {
  return `${Number(latitude).toFixed(3)},${Number(longitude).toFixed(3)}`;
}

function saveWeatherCache(latitude, longitude, weather) {
  try {
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({
      coordinates: cacheCoordinates(latitude, longitude),
      savedAt: weather.retrievedAt,
      weather,
    }));
  } catch { /* local storage may be blocked or full */ }
}

export function getCachedFieldWeather(latitude, longitude, maxAgeMs = WEATHER_CACHE_MAX_AGE_MS) {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (record.coordinates !== cacheCoordinates(latitude, longitude) || !record.weather || !record.savedAt) return null;
    const age = Date.now() - new Date(record.savedAt).getTime();
    if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) return null;
    return { ...record.weather, fromCache: true };
  } catch { return null; }
}

export function weatherCodeLabel(code) {
  const labels = {
    0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Depositing rime fog", 51: "Light drizzle", 53: "Moderate drizzle", 55: "Dense drizzle",
    56: "Light freezing drizzle", 57: "Dense freezing drizzle", 61: "Slight rain", 63: "Moderate rain", 65: "Heavy rain",
    66: "Light freezing rain", 67: "Heavy freezing rain", 71: "Slight snow", 73: "Moderate snow", 75: "Heavy snow",
    77: "Snow grains", 80: "Slight rain showers", 81: "Moderate rain showers", 82: "Violent rain showers",
    85: "Slight snow showers", 86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm with slight hail", 99: "Thunderstorm with heavy hail",
  };
  return labels[Number(code)] || "Conditions unavailable";
}

/**
 * Fetches a location-specific weather model forecast directly from Open-Meteo.
 * No application backend is involved. Past rainfall is included for context;
 * daily forecasts and ET0 are normalised for the planner's weather widgets.
 */
export async function fetchFieldWeather(latitude, longitude, { signal, timeoutMs = 8000 } = {}) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new Error("A valid field location is required for weather data.");
  }

  const url = new URL(WEATHER_ENDPOINT);
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: "temperature_2m,relative_humidity_2m,rain,weather_code",
    daily: "rain_sum,precipitation_probability_max,et0_fao_evapotranspiration,temperature_2m_max,temperature_2m_min",
    past_days: "3",
    forecast_days: "12",
    timezone: "auto",
  }).toString();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Weather request timed out.")), timeoutMs);
  const forwardAbort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", forwardAbort, { once: true });
  try {
    const response = await fetch(url, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal, cache: "no-store" });
    if (!response.ok) throw new Error(`Weather service returned ${response.status}.`);
    const payload = await response.json();
    const daily = payload?.daily;
    if (!Array.isArray(daily?.time) || !Array.isArray(daily?.rain_sum)) {
      throw new Error("The weather service returned an incomplete forecast.");
    }

    const today = String(payload?.current?.time || daily.time.find(Boolean) || new Date().toISOString()).slice(0, 10);
    const allRows = daily.time.map((date, index) => ({
      date,
      rain_mm: asNumber(daily.rain_sum?.[index]) ?? 0,
      rain_probability: asNumber(daily.precipitation_probability_max?.[index]),
      et0_mm: asNumber(daily.et0_fao_evapotranspiration?.[index]),
      temp_max_c: asNumber(daily.temperature_2m_max?.[index]),
      temp_min_c: asNumber(daily.temperature_2m_min?.[index]),
      is_forecast: date >= today,
    }));
    const recentRows = allRows.filter((row) => row.date < today).slice(-3);
    const forecastRows = allRows.filter((row) => row.date >= today).slice(0, 12);
    if (!forecastRows.length) throw new Error("No future forecast days were returned for this location.");

    const nextThreeRain = sum(forecastRows.slice(0, 3), "rain_mm");
    const totalForecastRain = sum(forecastRows, "rain_mm");
    const probabilities = forecastRows.map((row) => row.rain_probability).filter((value) => value != null);
    const current = payload?.current || {};

    const weather = {
      source: "Open-Meteo",
      attributionUrl: "https://open-meteo.com/en/docs",
      retrievedAt: new Date().toISOString(),
      currentTime: current.time || null,
      timezone: payload.timezone || "Local time",
      rows: [...recentRows, ...forecastRows],
      recentRainMm: Number(sum(recentRows, "rain_mm").toFixed(1)),
      nextThreeRainMm: Number(nextThreeRain.toFixed(1)),
      totalForecastRainMm: Number(totalForecastRain.toFixed(1)),
      averageEt0Mm: average(forecastRows, "et0_mm") == null ? null : Number(average(forecastRows, "et0_mm").toFixed(2)),
      maxRainProbability: probabilities.length ? Math.max(...probabilities) : null,
      current: {
        temperatureC: asNumber(current.temperature_2m),
        humidityPct: asNumber(current.relative_humidity_2m),
        rainMm: asNumber(current.rain),
        weatherCode: asNumber(current.weather_code),
        condition: weatherCodeLabel(current.weather_code),
      },
    };
    saveWeatherCache(lat, lon, weather);
    return weather;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Weather lookup timed out. The planner will use its offline demo scenario.");
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", forwardAbort);
  }
}

export function mergeWeatherIntoPlan(plan, weather, acres) {
  const area = Math.max(0.1, Number(acres) || 1);
  const need = Number(plan?.water_budget?.need_m3) || 0;
  const rainCapturePotential = Math.min(need * 0.1, weather.totalForecastRainMm * area * 4.04686 * 0.45);
  const rainCapture = Math.max(0, Math.round(rainCapturePotential));
  const updatedPlan = {
    ...plan,
    mode: plan?.mode === "backend" ? "backend" : "local-estimates-with-weather-forecast",
    weather_mode: weather.fromCache ? "cached" : "forecast",
    forecast_source: `Open-Meteo model forecast · ${weather.timezone}`,
    weather_retrieved_at: weather.retrievedAt,
    weather_current_time: weather.currentTime,
    weather_timezone: weather.timezone,
    weather_attribution_url: weather.attributionUrl,
    demo_disclaimer: "Rainfall, precipitation probability and ET₀ are fetched from the Open-Meteo weather model for the selected field location. Crop-water references, action savings, costs and crop recommendations remain illustrative planning estimates, not verified local agronomic advice.",
    rain: {
      ...(plan.rain || {}),
      rain_past_mm: weather.recentRainMm,
      rain_next_mm: weather.nextThreeRainMm,
      rain_12d_mm: weather.totalForecastRainMm,
      avg_et0_mm: weather.averageEt0Mm,
      max_rain_prob: weather.maxRainProbability,
      current_temperature_c: weather.current.temperatureC,
      current_humidity_pct: weather.current.humidityPct,
      current_rain_mm: weather.current.rainMm,
      current_weather_code: weather.current.weatherCode,
      current_condition: weather.current.condition,
    },
    water_budget: {
      ...plan.water_budget,
      rain_capture_potential_m3: rainCapture,
    },
    rain_chart: weather.rows,
    summary: `Local planning scenario for ${plan.crop?.name || "your crop"} across ${area} acres. The weather model forecasts about ${weather.totalForecastRainMm} mm of rain over the next 12 forecast days. The rough field rain-capture potential is about ${rainCapture.toLocaleString("en-IN")} m³; this is not counted as seasonal water supply. Action costs and water-saving estimates are illustrative.`,
  };
  return updatedPlan;
}
