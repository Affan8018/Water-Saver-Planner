import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { PHOTOS } from "./photoAssets.js";

const localDate = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

const NUM = (value) => Math.round(Number(value) || 0).toLocaleString("en-IN");

const readLocal = (key, fallback) => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};
const readLocalArray = (key) => {
  const value = readLocal(key, []);
  return Array.isArray(value) ? value : [];
};
const writeLocal = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be disabled */ } };
export function RainChart({ rows = [], isForecast = false, updatedAt = null, forecastOnly = false }) {
  rows = Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
  if (forecastOnly) rows = rows.filter((row) => row.is_forecast);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const futureCount = rows.filter((row) => new Date(`${row.date}T00:00:00`) >= today).length;
  const max = Math.max(1, ...rows.map((row) => Number(row.rain_mm) || 0));
  return <section className="widget-card rain-widget">
    <div className="widget-head"><div><span className="eyebrow">{isForecast ? "LOCATION-SPECIFIC WEATHER" : "WEATHER SCENARIO"}</span><h3>{forecastOnly ? "12-day rain forecast" : "Recent rain + 12-day outlook"}</h3></div><div className="chart-legend"><span><i className="legend-future"/> {isForecast ? "Model forecast" : "Demo forecast"}</span></div></div>
    {rows.length ? <>
      {futureCount === 0 && <div className="stale-warning" role="status">No future dates are present in this sample timeline. Generate a fresh demo plan to see a new 12-day scenario.</div>}
      <div className="rain-chart" role="img" aria-label="Daily rainfall bars in millimetres">
        {rows.map((row, index) => {
          const amount = Math.max(0, Number(row.rain_mm) || 0);
          const date = new Date(`${row.date}T00:00:00`);
          const label = Number.isNaN(date.getTime()) ? row.date : date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
          return <div className="rain-column" key={`${row.date}-${index}`} title={`${label}: ${amount} mm${row.is_forecast ? " forecast" : " recent model"}`}>
            <b>{amount.toFixed(amount % 1 ? 1 : 0)}</b><i className={row.is_forecast ? "forecast" : "observed"} style={{ height: `${Math.max(4, amount / max * 118)}px` }}/><small>{label}</small>
          </div>;
        })}
      </div>
      <div className="chart-foot"><span>{isForecast ? (forecastOnly ? `${futureCount} forecast days · Open-Meteo` : `${rows.filter((row) => !row.is_forecast).length} recent days + ${futureCount} forecast days · Open-Meteo`) : `${rows.length} illustrative daily values · not live weather`}</span><span>{isForecast && updatedAt ? `Fetched ${new Date(updatedAt).toLocaleString("en-IN")}` : "mm / day"}</span></div>
    </> : <p className="empty-note">No daily rainfall data was returned for this plan.</p>}
  </section>;
}

const displayValue = (value, fallback = "Not supplied") => {
  if (value == null || value === "") return fallback;
  if (typeof value === "string" || typeof value === "number") return String(value);
  try { return JSON.stringify(value); } catch { return fallback; }
};
function formatScheme(scheme, index) {
  if (typeof scheme === "string") return { title: scheme, description: "This suggestion has no additional description in the demo data." };
  if (!scheme || typeof scheme !== "object") return { title: `Suggested scheme ${index + 1}`, description: displayValue(scheme) };
  const title = displayValue(scheme.name || scheme.title || scheme.scheme_name || scheme.scheme, `Suggested scheme ${index + 1}`);
  const description = displayValue(scheme.description || scheme.details || scheme.benefit || scheme.note, "No additional details are available in this demo.");
  return { title, description, url: typeof (scheme.url || scheme.link || scheme.official_url) === "string" ? (scheme.url || scheme.link || scheme.official_url) : "" };
}

export function SchemesDialog({ open, onClose, schemes = [], note = "" }) {
  if (!open) return null;
  const items = Array.isArray(schemes) ? schemes : [];
  return createPortal(<div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="modal schemes-modal" role="dialog" aria-modal="true" aria-labelledby="schemes-title">
      <button className="modal-close" type="button" onClick={onClose} aria-label="Close">×</button>
      <span className="eyebrow">FARMER SUPPORT</span><h2 id="schemes-title">Government support suggestions</h2>
      <p>These are programme categories to investigate. Confirm active schemes, eligibility, documents and application dates with your nearest Raitha Samparka Kendra or agriculture office.</p>
      {items.length ? <div className="scheme-list">{items.map((raw, index) => { const item = formatScheme(raw, index); return <article className="scheme-card" key={index}><h3>{item.title}</h3><p>{item.description}</p>{item.url && /^https?:\/\//i.test(item.url) && <a href={item.url} target="_blank" rel="noreferrer">Check official information ↗</a>}</article>; })}</div> : <div className="stale-warning">No scheme suggestions are available. Ask your local agriculture office or Raitha Samparka Kendra about current support options.</div>}
      {note && <p className="scheme-note">{note}</p>}
      <div className="modal-actions"><button className="btn primary" onClick={onClose}>Done</button></div>
    </section>
  </div>, document.body);
}

export function IrrigationTracker({ fieldKey = "current-field", recordFieldKey = fieldKey }) {
  const [logs, setLogs] = useState(() => readLocalArray("wsp.irrigationLogs"));
  const [date, setDate] = useState(localDate());
  const [litres, setLitres] = useState("");
  const [duration, setDuration] = useState("");
  const [method, setMethod] = useState("Drip");
  const [note, setNote] = useState("");
  const [historyRange, setHistoryRange] = useState("30");
  const [methodFilter, setMethodFilter] = useState("All methods");
  const [reminderDate, setReminderDate] = useState("");
  const [reminderText, setReminderText] = useState("Check soil moisture and irrigation need");
  const [reminders, setReminders] = useState(() => readLocalArray("wsp.irrigationReminders"));
  const [message, setMessage] = useState("");
  const current = useMemo(() => logs.filter((item) => item && typeof item === "object" && typeof item.date === "string" && Number.isFinite(Number(item.litres)) && (fieldKey === "all-fields" || item.fieldKey === fieldKey)).sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))), [logs, fieldKey]);
  const total = current.reduce((sum, item) => sum + Number(item.litres || 0), 0);
  const now = new Date(); const startWeek = new Date(now); startWeek.setDate(now.getDate() - 6); startWeek.setHours(0, 0, 0, 0);
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const recentWeek = current.filter((item) => new Date(`${item.date}T00:00:00`) >= startWeek).reduce((sum, item) => sum + Number(item.litres || 0), 0);
  const monthTotal = current.filter((item) => new Date(`${item.date}T00:00:00`) >= startMonth).reduce((sum, item) => sum + Number(item.litres || 0), 0);
  const historyStart = new Date(); historyStart.setHours(0, 0, 0, 0);
  if (historyRange !== "all") historyStart.setDate(historyStart.getDate() - Number(historyRange));
  const visibleRows = current.filter((item) => (historyRange === "all" || new Date(`${item.date}T00:00:00`) >= historyStart) && (methodFilter === "All methods" || item.method === methodFilter));
  const visibleTotal = visibleRows.reduce((sum, item) => sum + Number(item.litres || 0), 0);
  const lastSeven = visibleRows.slice(0, 7).reverse();
  const methodTotals = ["Drip", "Sprinkler", "Flood", "Furrow", "Other"].map((name) => ({ name, litres: visibleRows.filter((item) => item.method === name).reduce((sum, item) => sum + Number(item.litres || 0), 0) })).filter((item) => item.litres > 0);
  const biggestMethodTotal = Math.max(1, ...methodTotals.map((item) => item.litres));
  const addLog = (event) => {
    event.preventDefault();
    if (!date || !(Number(litres) > 0)) { setMessage("Enter a date and a water quantity greater than zero."); return; }
    const record = { id: `${Date.now()}`, fieldKey: recordFieldKey || fieldKey, date, litres: Number(litres), duration: duration ? Number(duration) : null, method, note: note.trim() };
    const next = [record, ...logs]; setLogs(next); writeLocal("wsp.irrigationLogs", next);
    setLitres(""); setDuration(""); setNote(""); setMessage("Irrigation record saved on this device.");
  };
  const removeLog = (id) => { const next = logs.filter((item) => item && item.id !== id); setLogs(next); writeLocal("wsp.irrigationLogs", next); };
  const exportCsv = () => {
    if (!current.length) { setMessage("There are no irrigation records to export yet."); return; }
    const columns = ["date", "fieldKey", "litres", "duration_minutes", "method", "note"];
    const escape = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [columns.join(","), ...current.map((item) => [item.date, item.fieldKey, item.litres, item.duration ?? "", item.method, item.note].map(escape).join(","))].join("\n");
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `water-saver-irrigation-${localDate()}.csv`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("Your irrigation history was exported as a CSV file.");
  };
  const addReminder = (event) => {
    event.preventDefault(); if (!reminderDate || !reminderText.trim()) return;
    const next = [{ id: `${Date.now()}`, fieldKey: recordFieldKey || fieldKey, date: reminderDate, text: reminderText.trim() }, ...reminders];
    setReminders(next); writeLocal("wsp.irrigationReminders", next); setMessage("Reminder saved. It will appear here when you reopen the planner; this app does not send background notifications.");
  };
  const today = localDate();
  const due = reminders.filter((item) => item && typeof item === "object" && typeof item.date === "string" && (fieldKey === "all-fields" || item.fieldKey === fieldKey) && item.date <= today);
  return <section className="widget-card tracker-widget">
    <div className="tracker-hero"><img src={PHOTOS.paddy} alt="Irrigation water flowing through a crop field" loading="lazy" onError={(event) => { const img = event.currentTarget; if (img.dataset.fallback !== "1") { img.dataset.fallback = "1"; img.src = PHOTOS.field; } else img.classList.add("image-unavailable"); }}/><div><span className="eyebrow">LOCAL FARM JOURNAL</span><h3>Irrigation activity tracker</h3><p>Record field watering and review your own water-use history.</p></div></div>
    <div className="widget-head tracker-subhead"><div><span className="local-pill">Saved on this device</span></div></div>
    <div className="tracker-stats"><div><small>Total logged water</small><b>{NUM(total)} L</b></div><div><small>Last 7 days</small><b>{NUM(recentWeek)} L</b></div><div><small>This month</small><b>{NUM(monthTotal)} L</b></div><div><small>Records</small><b>{current.length}</b></div><div><small>Latest entry</small><b>{current[0]?.date || "—"}</b></div></div>
    <div className="tracker-actions"><span className="local-pill">{fieldKey === "all-fields" ? "All field records" : "Current field records"}</span><button type="button" className="btn secondary small" onClick={exportCsv} disabled={!current.length}>Export irrigation history (.csv)</button></div>
    <form className="tracker-form" onSubmit={addLog}>
      <label className="field">Date<input type="date" max={localDate()} value={date} onChange={(e) => setDate(e.target.value)} required/></label>
      <label className="field">Water used (litres)<input type="number" min="1" step="1" value={litres} onChange={(e) => setLitres(e.target.value)} placeholder="e.g. 1200" required/><small className="hintline">Quick entry</small><span className="litre-presets">{[500, 1000, 2500, 5000].map((amount) => <button key={amount} type="button" className={Number(litres) === amount ? "active" : ""} onClick={() => setLitres(String(amount))}>{amount.toLocaleString("en-IN")} L</button>)}</span></label>
      <label className="field">Method<select value={method} onChange={(e) => setMethod(e.target.value)}><option>Drip</option><option>Sprinkler</option><option>Flood</option><option>Furrow</option><option>Other</option></select><span className="method-photo-preview"><img src={method === "Drip" ? PHOTOS.drip : method === "Flood" ? PHOTOS.paddy : method === "Sprinkler" ? PHOTOS.field : PHOTOS.borewell} alt={`${method} irrigation`} loading="lazy"/><small>{method} irrigation</small></span></label>
      <label className="field">Duration (minutes)<input type="number" min="0" value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="Optional"/></label>
      <label className="field tracker-note">Note<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional observation"/></label>
      <button className="btn primary" type="submit">Add irrigation record</button>
    </form>
    {message && <p className="helper-message" role="status">{message}</p>}
    <div className="journal-analytics-head"><div><span className="eyebrow">WATER USE ANALYTICS</span><h4>Field activity timeline</h4></div><div className="journal-filters"><select aria-label="History period" value={historyRange} onChange={(e) => setHistoryRange(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All records</option></select><select aria-label="Filter by irrigation method" value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}>{["All methods", "Drip", "Sprinkler", "Flood", "Furrow", "Other"].map((value) => <option key={value}>{value}</option>)}</select></div></div>
    <div className="journal-kpi-strip"><div><small>Filtered water use</small><b>{NUM(visibleTotal)} L</b></div><div><small>Entries in view</small><b>{visibleRows.length}</b></div><div><small>Average per entry</small><b>{visibleRows.length ? `${NUM(visibleTotal / visibleRows.length)} L` : "—"}</b></div></div>
    {visibleRows.length > 0 ? <div className="journal-chart-grid"><div className="usage-chart"><div className="usage-chart-title"><h4>Recent water use</h4><span>{historyRange === "all" ? "All time" : `Last ${historyRange} days`}</span></div><div className="usage-bars">{lastSeven.map((item) => { const highest = Math.max(...lastSeven.map((row) => row.litres), 1); return <div key={item.id} title={`${item.date}: ${NUM(item.litres)} L`}><i style={{ height: `${Math.max(5, item.litres / highest * 112)}px` }}/><small>{item.date.slice(5)}</small></div>; })}</div></div><div className="method-breakdown"><h4>Use by method</h4>{methodTotals.length ? methodTotals.map((item) => <div key={item.name}><span>{item.name}<b>{NUM(item.litres)} L</b></span><i><em style={{ width: `${item.litres / biggestMethodTotal * 100}%` }}/></i></div>) : <p className="micro-note">No entries for this filter.</p>}</div></div> : <div className="journal-empty-state"><img src={PHOTOS.field} alt="Agricultural field awaiting irrigation records" loading="lazy"/><div><b>{current.length ? "No entries match these filters." : "Your journal is ready for the first field entry."}</b><p>{current.length ? "Try a different period or irrigation method." : "Add a watering record above. Your totals, charts and activity history will populate automatically."}</p></div></div>}
    {visibleRows.length > 0 && <div className="log-list"><div className="log-list-heading"><h4>Recent field records</h4><span>{visibleRows.length} matching entries</span></div>{visibleRows.slice(0, 16).map((item) => <article key={item.id}><div><b>{item.date} · {item.method}</b><p>{NUM(item.litres)} L{item.duration ? ` · ${item.duration} min` : ""}{item.note ? ` · ${item.note}` : ""}</p></div><button className="text-button" type="button" onClick={() => removeLog(item.id)}>Delete</button></article>)}</div>}
    <details className="reminder-box"><summary>Set a local irrigation reminder</summary><form onSubmit={addReminder} className="reminder-form"><label className="field">Reminder date<input type="date" min={today} value={reminderDate} onChange={(e) => setReminderDate(e.target.value)} required/></label><label className="field">Reminder<input value={reminderText} onChange={(e) => setReminderText(e.target.value)} required/></label><button className="btn secondary" type="submit">Save reminder</button></form>{due.length > 0 && <div className="stale-warning">{due.map((item) => <p key={item.id}><b>Due {item.date}:</b> {item.text}</p>)}</div>}{reminders.filter((item) => item && typeof item === "object" && (fieldKey === "all-fields" || item.fieldKey === fieldKey) && item.date > today).slice(0, 4).map((item) => <p className="micro-note" key={item.id}>{item.date}: {item.text}</p>)}</details>
    <p className="micro-note">Irrigation entries and reminders are stored locally in this browser and are not synced across devices.</p>
  </section>;
}

export function OfflineStatus() {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => { const on = () => setOnline(true); const off = () => setOnline(false); window.addEventListener("online", on); window.addEventListener("offline", off); return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); }; }, []);
  return !online ? <div className="offline-banner" role="status">You are offline. Your irrigation records remain available on this device. Map tiles and place search may need an internet connection.</div> : null;
}
