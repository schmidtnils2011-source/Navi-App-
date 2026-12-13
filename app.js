// Fahrzeuge: Routenprofil (Valhalla), Höchsttempo und Vorschlagswert
const FAHRZEUGE = {
  auto:     { profil: "auto",          max: 200, start: 100 },
  motorrad: { profil: "motorcycle",    max: 200, start: 100 },
  moped:    { profil: "motor_scooter", max: 45,  start: 45 },
  lkw:      { profil: "truck",         max: 80,  start: 80 }
};

const $ = id => document.getElementById(id);
const karte = L.map("karte").setView([51.16, 10.45], 6); // Deutschland
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
}).addTo(karte);

const ebene = L.layerGroup().addTo(karte); // Route und Markierungen
let route = null;     // letzte berechnete Route
let gpsStart = null;  // Koordinaten, falls Standort als Start
let watchId = null;
let ich = null;       // Punkt für den Live-Standort

const warte = ms => new Promise(r => setTimeout(r, ms));

async function holeJson(url) {
  const antwort = await fetch(url);
  const daten = await antwort.json();
  if (!antwort.ok) throw new Error(daten.error || "Der Kartendienst ist gerade nicht erreichbar.");
  return daten;
}

// Adresse -> Koordinaten (Nominatim)
async function sucheOrt(text) {
  const d = await holeJson("https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=de&q=" + encodeURIComponent(text));
  if (!d.length) throw new Error(`"${text}" nicht gefunden. Bitte mit Ort oder PLZ eingeben.`);
  return { lat: +d[0].lat, lon: +d[0].lon };
}

// Valhalla liefert die Linie verschlüsselt (6 Nachkommastellen)
function dekodiere(s) {
  const punkte = [];
  let i = 0, lat = 0, lon = 0;
  const zahl = () => {
    let b, shift = 0, wert = 0;
    do {
      b = s.charCodeAt(i++) - 63;
      wert |= (b & 31) << shift;
      shift += 5;
    } while (b >= 32);
    return wert & 1 ? ~(wert >> 1) : wert >> 1;
  };
  while (i < s.length) {
    lat += zahl();
    lon += zahl();
    punkte.push([lat / 1e6, lon / 1e6]);
  }
  return punkte;
}

const dauer = sek => {
  const min = Math.round(sek / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
const kmText = km => km.toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " km";

// Fahrzeit neu berechnen (ohne neue Anfrage an den Server)
function berechneZeit() {
  $("wert").textContent = $("tempo").value;
  if (!route) return;
  const max = FAHRZEUGE[route.fahrzeug].max;
  const v = Math.min(+$("tempo").value, max);
  // Pro Abschnitt zählt das Langsamere: dein Tempo oder die Straße
  const real = route.schritte.reduce((summe, s) => summe + Math.max(s.time, s.length / v * 3600), 0);
  $("zeit").textContent = dauer(real);
  $("km").textContent = kmText(route.km) + " (realistische Fahrzeit)";
  $("details").textContent =
    `Konstant ${v} km/h ohne Bremsen: ${dauer(route.km / v * 3600)}. ` +
    `Schätzung des Routendienstes: ${dauer(route.sek)}.` +
    (+$("tempo").value > max ? ` Für dieses Fahrzeug wird mit höchstens ${max} km/h gerechnet.` : "");
}

function zeigeRoute(trip, von, nach, fahrzeug) {
  const leg = trip.legs[0];
  const punkte = dekodiere(leg.shape);
  route = { schritte: leg.maneuvers, km: trip.summary.length, sek: trip.summary.time, fahrzeug };

  ebene.clearLayers();
  const linie = L.polyline(punkte, { color: "#0a4d9c", weight: 6 }).addTo(ebene);
  L.marker([von.lat, von.lon]).bindPopup("Start").addTo(ebene);
  L.marker([nach.lat, nach.lon]).bindPopup("Ziel").addTo(ebene);
  karte.fitBounds(linie.getBounds(), { padding: [30, 30] });

  $("schritte").replaceChildren(...leg.maneuvers.map(s => {
    const li = document.createElement("li");
    li.textContent = s.instruction;
    const info = document.createElement("small");
    info.textContent = [(s.street_names || []).join(", "), s.length ? kmText(s.length) : ""].filter(Boolean).join(": ");
    li.append(info);
    li.onclick = () => karte.setView(punkte[s.begin_shape_index], 17);
    return li;
  }));
  $("ergebnis").hidden = false;
  berechneZeit();
}

$("form").onsubmit = async e => {
  e.preventDefault();
  const fahrzeug = $("fahrzeug").value;
  $("los").disabled = true;
  $("status").textContent = "Route wird berechnet …";
  try {
    const von = gpsStart || await sucheOrt($("start").value);
    await warte(1100); // Nominatim erlaubt nur 1 Anfrage pro Sekunde
    const nach = await sucheOrt($("ziel").value);
    const anfrage = {
      locations: [von, nach],
      costing: FAHRZEUGE[fahrzeug].profil,
      units: "kilometers",
      language: "de-DE"
    };
    const d = await holeJson("https://valhalla1.openstreetmap.de/route?json=" + encodeURIComponent(JSON.stringify(anfrage)));
    zeigeRoute(d.trip, von, nach, fahrzeug);
    $("status").textContent = "";
  } catch (fehler) {
    $("status").textContent = "Fehler: " + fehler.message;
  }
  $("los").disabled = false;
};

// Geschwindigkeit
$("tempo").oninput = berechneZeit;
[30, 45, 60, 80, 100, 120].forEach(v => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = v;
  b.onclick = () => { $("tempo").value = v; berechneZeit(); };
  $("schnell").append(b);
});

// Anderes Fahrzeug = andere Straßen, also alte Route löschen
$("fahrzeug").onchange = () => {
  $("tempo").value = FAHRZEUGE[$("fahrzeug").value].start;
  route = null;
  ebene.clearLayers();
  $("ergebnis").hidden = true;
  berechneZeit();
};

// Standort
const gpsFehler = () => $("status").textContent = "Standort nicht verfügbar. Bitte im Browser erlauben (nur über https oder localhost).";

$("hier").onclick = () => navigator.geolocation.getCurrentPosition(p => {
  gpsStart = { lat: p.coords.latitude, lon: p.coords.longitude };
  $("start").value = "Mein Standort";
}, gpsFehler, { enableHighAccuracy: true });

$("start").oninput = () => gpsStart = null;

$("folgen").onclick = () => {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    if (ich) ich.remove();
    ich = null;
    $("folgen").textContent = "Live-Standort anzeigen";
    return;
  }
  $("folgen").textContent = "Live-Standort ausschalten";
  watchId = navigator.geolocation.watchPosition(p => {
    const pos = [p.coords.latitude, p.coords.longitude];
    if (!ich) ich = L.circleMarker(pos, { radius: 9, color: "#fff", fillColor: "#d00", fillOpacity: 1 }).addTo(karte);
    ich.setLatLng(pos);
    karte.setView(pos, Math.max(karte.getZoom(), 16));
  }, gpsFehler, { enableHighAccuracy: true });
};
