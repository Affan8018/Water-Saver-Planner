/** Optional Karnataka place search using OpenStreetMap Nominatim. */
export async function searchKarnatakaPlace(query) {
  const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&bounded=1&viewbox=74.0,18.5,78.6,11.5&q=" + encodeURIComponent(query);
  let response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    throw new Error("Could not reach place search. Check your internet, or tap the map.");
  }
  if (!response.ok) throw new Error("Place search is temporarily unavailable. Tap the map or choose a saved Karnataka place.");
  const data = await response.json();
  return data?.[0]
    ? { lat: Number(Number(data[0].lat).toFixed(5)), lng: Number(Number(data[0].lon).toFixed(5)) }
    : null;
}
