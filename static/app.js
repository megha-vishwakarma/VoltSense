const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const card = (label, value, cls = "") => `<div class="card ${cls}"><b>${esc(value)}</b><span>${esc(label)}</span></div>`;
const table = (heads, rows) => `<table><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>${rows
  .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;

const PLACES = {
  "Pune": [18.5204, 73.8567], "Mumbai": [19.076, 72.8777], "Nashik": [19.9975, 73.7898],
  "Kolhapur": [16.705, 74.2433], "Chhatrapati Sambhajinagar": [19.8762, 75.3433],
  "Solapur": [17.6599, 75.9064], "Bengaluru": [12.9716, 77.5946], "Delhi": [28.6139, 77.209], "Jaipur": [26.9124, 75.7873],
};
let soh = 100, socket = null, series = [], lastAnalysis = null;

async function api(url, options) {
  $("#error").hidden = true;
  try {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Please check the values you entered.");
    return data;
  } catch (e) {
    $("#error").textContent = e.message;
    $("#error").hidden = false;
    throw e;
  }
}
const postJson = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* Small dependency-free line chart */
function chart(canvas, ys, { xs, color = "#38bdf8" } = {}) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!w || !ys.length) return;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const g = canvas.getContext("2d");
  g.scale(dpr, dpr);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (max - min < 1) { max += 1; min -= 1; }
  xs = xs || ys.map((_, i) => i);
  const x0 = xs[0], x1 = xs[xs.length - 1] || 1;
  const X = (v) => 44 + ((v - x0) / (x1 - x0 || 1)) * (w - 52);
  const Y = (v) => 8 + (1 - (v - min) / (max - min)) * (h - 30);
  g.font = "11px system-ui"; g.fillStyle = "#93a4c0"; g.strokeStyle = "#26334d";
  for (let i = 0; i <= 3; i++) {
    const v = min + ((max - min) * i) / 3;
    g.beginPath(); g.moveTo(44, Y(v)); g.lineTo(w - 8, Y(v)); g.stroke();
    g.fillText(v.toFixed(max - min < 10 ? 1 : 0), 4, Y(v) + 4);
  }
  g.fillText(String(Math.round(x0)), 44, h - 6);
  g.textAlign = "right"; g.fillText(String(Math.round(x1)), w - 8, h - 6);
  g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
  ys.forEach((v, i) => (i ? g.lineTo(X(xs[i]), Y(v)) : g.moveTo(X(xs[i]), Y(v))));
  g.stroke();
}

function drawTelemetry(rows) {
  const xs = rows.map((r) => r.t / 60);
  chart($("#cTemp"), rows.map((r) => r.temperature), { xs, color: "#f59e0b" });
  chart($("#cVolt"), rows.map((r) => r.voltage), { xs });
  chart($("#cSoc"), rows.map((r) => r.soc), { xs, color: "#22c55e" });
}

function drawLife() {
  if (lastAnalysis) chart($("#cLife"), lastAnalysis.life.curve.map((p) => p.soh), { xs: lastAnalysis.life.curve.map((p) => p.cycle), color: "#a78bfa" });
}

function showAnalysis(d) {
  lastAnalysis = d; series = d.series; soh = Math.max(50, d.soh.soh);
  $("#sohNow").textContent = soh;
  const s = d.summary, grade = (v, ok, mid) => (v >= ok ? "good" : v >= mid ? "warn" : "bad");
  $("#kpis").innerHTML =
    card("State of health", `${d.soh.soh}%`, grade(d.soh.soh, 90, 80)) +
    card("Safety score", `${s.safety_score}/100`, grade(s.safety_score, 85, 60)) +
    card("Peak temperature", `${s.max_temp} °C`, s.max_temp >= 55 ? "bad" : s.max_temp >= 45 ? "warn" : "good") +
    card("Voltage range", `${Math.round(s.min_voltage)}–${Math.round(s.max_voltage)} V`) +
    card("Charge cycles", s.cycles) +
    card("Usable capacity", `${d.soh.capacity_kwh_usable} kWh`) +
    card(`Cycles left to 80% (about ${d.life.remaining_years} yr)`, d.life.remaining_cycles);
  $("#alerts").innerHTML = d.anomalies.map((a) => `<li class="${esc(a.severity)}">${esc(a.message)} (from minute ${Math.round(a.first_t / 60)})</li>`).join("") || "<li>No anomalies detected.</li>";
  $("#tips").innerHTML = d.tips.map((t) => `<li>${esc(t)}</li>`).join("");
  $("#sohDetail").textContent = `SOH confidence: ${d.soh.confidence}. Components: ${Object.entries(d.soh.components).map(([k, v]) => `${k.replace("_", " ")} ${v}%`).join(", ")}. Internal resistance: ${d.soh.resistance_mohm ?? "n/a"} mΩ.`;
  drawTelemetry(series); drawLife();
}

function stopLive() {
  if (socket) { socket.onmessage = socket.onclose = null; socket.close(); socket = null; }
  $("#live").textContent = "▶ Live stream";
  $("#liveStatus").hidden = true;
}

async function loadDemo() {
  stopLive();
  showAnalysis(await api(`/api/analyse?vehicle=${$("#vehicle").value}&scenario=${$("#scenario").value}`));
}

$("#live").onclick = () => {
  if (socket) { stopLive(); drawTelemetry(series); return; }
  const rows = [], scheme = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${scheme}://${location.host}/ws/telemetry?vehicle=${$("#vehicle").value}&scenario=${$("#scenario").value}`);
  $("#live").textContent = "■ Stop";
  $("#liveStatus").hidden = false;
  socket.onmessage = (e) => {
    const r = JSON.parse(e.data);
    rows.push(r); drawTelemetry(rows);
    $("#liveStatus").textContent = `Live (accelerated): minute ${(r.t / 60).toFixed(1)} · ${r.temperature} °C · ${r.voltage} V · ${r.current} A · SOC ${r.soc.toFixed(1)}%${r.alerts.length ? " · ⚠ " + r.alerts.join("; ") : ""}`;
  };
  socket.onclose = () => { socket = null; $("#live").textContent = "▶ Live stream"; };
};

$("#csv").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  stopLive();
  try {
    const n = Number($("#cycles").value) || 0;
    showAnalysis(await api(`/api/analyse/csv?vehicle=${$("#vehicle").value}&cycles=${n}`, { method: "POST", body: await file.text() }));
  } finally { e.target.value = ""; }
};
$("#print").onclick = () => window.print();

/* ---------- Trip planner ---------- */
let map, layer;
const points = {};
function initMap() {
  if (map) { map.invalidateSize(); return; }
  map = L.map("map").setView([18.8, 73.4], 8);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on("click", (e) => setCustom($("#pick").value, [e.latlng.lat, e.latlng.wrap().lng], "Map point"));
}
function setCustom(which, coords, label) {
  const sel = $(`#${which}`), name = `${label} (${coords[0].toFixed(3)}, ${coords[1].toFixed(3)})`;
  points[name] = coords;
  sel.add(new Option(name, name)); sel.value = name;
}
$("#locate").onclick = () => navigator.geolocation?.getCurrentPosition(
  (p) => setCustom("from", [p.coords.latitude, p.coords.longitude], "My location"),
  () => { $("#error").textContent = "Location is unavailable."; $("#error").hidden = false; });

document.querySelectorAll('#tripForm input[type=range]').forEach((i) => {
  const out = i.parentElement.querySelector("output");
  (i.oninput = () => (out.textContent = i.value))();
});

$("#tripForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), at = (n) => ({ lat: points[n][0], lon: points[n][1] });
  const body = {
    start: at($("#from").value), end: at($("#to").value), vehicle: $("#vehicle").value,
    soh: $("#useSoh").checked ? soh : 100, ac_on: f.has("ac_on"),
  };
  for (const k of ["soc", "reserve", "target", "speed_kmh", "temp_c", "load_kg", "min_power_kw"]) body[k] = Number(f.get(k));
  $("#tripMsg").textContent = "Planning...";
  let d;
  try { d = await postJson("/api/trip", body); } catch { $("#tripMsg").textContent = ""; return; }
  layer.clearLayers();
  const line = L.polyline(d.route.points, { color: "#2563eb", weight: 5 }).addTo(layer);
  const chosen = new Set(d.plan.stops.map((s) => s.id));
  d.stations.forEach((s) => L.circleMarker([s.lat, s.lon], {
    radius: chosen.has(s.id) ? 11 : 6, color: "#0b1220", weight: 2, fillOpacity: 1,
    fillColor: chosen.has(s.id) ? "#22c55e" : s.operational === false || s.free_plugs === 0 ? "#ef4444" : "#f59e0b",
  }).bindPopup(`<b>${esc(s.name)}</b><br>${esc(s.power_kw)} kW · ${esc(s.connectors.join(", "))}<br>${esc(status(s))}<br><a target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${Number(s.lat)},${Number(s.lon)}">Navigate</a>`).addTo(layer));
  L.marker(d.route.points[0]).bindTooltip("Start").addTo(layer);
  L.marker(d.route.points.at(-1)).bindTooltip("Destination").addTo(layer);
  map.fitBounds(line.getBounds(), { padding: [30, 30] });
  const mins = d.route.duration_min + d.plan.stops.reduce((t, s) => t + s.minutes, 0);
  $("#tripKpis").innerHTML =
    card("Distance", `${d.route.distance_km.toFixed(0)} km`) +
    card(d.plan.feasible ? "Drive + charge time" : "Drive time", `${Math.floor((d.plan.feasible ? mins : d.route.duration_min) / 60)} h ${Math.round((d.plan.feasible ? mins : d.route.duration_min) % 60)} m`) +
    card("Range before reserve", `${d.range_km} km`) +
    card("Consumption", `${d.consumption_wh_km} Wh/km`) +
    card("Arrival battery", d.plan.arrival_soc == null ? "Not reachable" : `${d.plan.arrival_soc}%`, d.plan.feasible ? "good" : "bad");
  $("#tripMsg").textContent = `${d.plan.message} Route: ${d.route.source}. Stations: ${d.station_source}.`;
  $("#stops").innerHTML = d.plan.stops.length ? table(["#", "Station", "At km", "Arrive", "Leave", "Minutes", "kWh", "Score"],
    d.plan.stops.map((s, i) => [i + 1, s.name, s.route_km, `${s.arrival_soc}%`, `${s.departure_soc}%`, s.minutes, s.energy_kwh, s.score])) : esc(d.plan.message);
  $("#stations").innerHTML = d.stations.length ? table(["Station", "At km", "Off route", "Power", "Connectors", "Status", "Price"],
    d.stations.map((s) => [s.name, s.route_km, `${s.off_route_km} km`, `${s.power_kw} kW`, s.connectors.join(", "), status(s), s.price_text ?? "Not listed"])) : "No stations found near this route.";
};
function status(s) {
  if (s.operational === false) return "Out of service";
  if (s.free_plugs != null) return `${s.free_plugs}/${s.plugs} free (simulated)`;
  return s.operational ? "Listed operational; live occupancy unknown" : "Status unknown";
}

/* ---------- Smart charging ---------- */
const hours = (t) => { const [h, m] = t.split(":").map(Number); return h + (m >= 30 ? 0.5 : 0); };
$("#smartForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const d = await postJson("/api/schedule", {
    vehicle: $("#vehicle").value, soh, soc: +f.get("soc"), target: +f.get("target"), charger_kw: +f.get("charger_kw"),
    plug_in_hour: hours(f.get("plug_in_hour")), ready_by_hour: hours(f.get("ready_by_hour")),
  });
  $("#smartKpis").innerHTML =
    card("Energy from grid", `${d.energy_kwh} kWh`) + card("Charging time", `${d.hours_needed} h`) +
    (d.feasible ? card("Optimised cost", `₹${d.smart_cost}`, "good") + card("Charge-now cost", `₹${d.charge_now_cost}`) + card("You save", `₹${d.savings}`, "good")
      : card("Not enough time to reach target", "⚠", "bad"));
  $("#timeline").innerHTML = d.slots.map((s) => `<div class="slot ${s.charging ? "on" : ""}">${String(Math.floor(s.start)).padStart(2, "0")}:${s.start % 1 ? "30" : "00"}<br>₹${s.price}</div>`).join("");
};

/* ---------- Demand forecast ---------- */
let demandData = null;
const drawDemand = () => demandData && chart($("#cDemand"), demandData.forecast.map((f) => f.soc_end), { xs: demandData.forecast.map((f) => f.day), color: "#22c55e" });
$("#demandForm").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const daily = f.get("daily").split(/[,\s]+/).filter(Boolean).map(Number);
  if (daily.some(Number.isNaN)) { $("#error").textContent = "Enter numbers only."; $("#error").hidden = false; return; }
  demandData = await postJson("/api/demand", { vehicle: $("#vehicle").value, soh, soc: +f.get("soc"), daily_km: daily });
  $("#demandKpis").innerHTML = card("Energy needed this week", `${demandData.weekly_kwh} kWh`) +
    card("Charge before", demandData.charge_needed_on_day ? `Day ${demandData.charge_needed_on_day}` : "Not this week", demandData.charge_needed_on_day ? "warn" : "good");
  $("#demandTable").innerHTML = table(["Day", "Predicted km", "kWh", "Battery at end of day (no charging)"],
    demandData.forecast.map((x) => [x.day, x.km, x.energy_kwh, `${x.soc_end}%`]));
  drawDemand();
};

/* ---------- Setup ---------- */
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("#tabs button, .tab").forEach((x) => x.classList.remove("active"));
  b.classList.add("active");
  $(`#${b.dataset.tab}`).classList.add("active");
  if (b.dataset.tab === "trip") initMap();
  if (b.dataset.tab === "health") { drawTelemetry(series); drawLife(); }
  if (b.dataset.tab === "predict") drawDemand();
}));
window.onresize = () => { drawTelemetry(series); drawLife(); drawDemand(); };

(async () => {
  Object.assign(points, PLACES);
  for (const name of Object.keys(PLACES)) { $("#from").add(new Option(name, name)); $("#to").add(new Option(name, name)); }
  $("#to").value = "Mumbai";
  const cars = await api("/api/vehicles");
  for (const [id, c] of Object.entries(cars)) $("#vehicle").add(new Option(c.name, id, id === "suv", id === "suv"));
  $("#vehicle").onchange = loadDemo;
  $("#scenario").onchange = loadDemo;
  loadDemo();
})();
