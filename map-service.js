import { calculateOrderPrice, showToast } from "./utils.js";

// Centro de Villavicencio, Meta
const VILLAVO_CENTER = [4.142, -73.6266];

export async function searchAddressVillavo(queryText) {
  const q = String(queryText || "").trim();
  if (q.length < 3) return [];

  // 1. Intentar con Photon (rápido y amigable con móviles)
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q + " Villavicencio Meta")}&lat=${VILLAVO_CENTER[0]}&lon=${VILLAVO_CENTER[1]}&limit=5`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.features && data.features.length > 0) {
        return data.features.map((f) => {
          const p = f.properties || {};
          const parts = [p.name, p.street, p.housenumber, p.district, p.city].filter(Boolean);
          return {
            label: parts.join(", ") || q,
            lat: f.geometry.coordinates[1],
            lng: f.geometry.coordinates[0]
          };
        });
      }
    }
  } catch (_) {}

  // 2. Respaldo con Nominatim (OpenStreetMap)
  try {
    const url2 = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q + ", Villavicencio, Meta, Colombia")}&limit=5`;
    const res2 = await fetch(url2);
    if (res2.ok) {
      const list = await res2.json();
      return list.map((item) => ({
        label: item.display_name.split(",").slice(0, 3).join(", "),
        lat: parseFloat(item.lat),
        lng: parseFloat(item.lon)
      }));
    }
  } catch (_) {}

  return [];
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function getStreetRoute(pointA, pointB) {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${pointA.lng},${pointA.lat};${pointB.lng},${pointB.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      if (data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const km = route.distance / 1000;
        const coords = route.geometry.coordinates.map((c) => [c[1], c[0]]);
        return { km, coords, isEstimated: false };
      }
    }
  } catch (_) {}

  // Respaldo si OSRM falla momentáneamente por red
  const straight = haversineKm(pointA.lat, pointA.lng, pointB.lat, pointB.lng);
  return {
    km: straight * 1.32,
    coords: [
      [pointA.lat, pointA.lng],
      [pointB.lat, pointB.lng]
    ],
    isEstimated: true
  };
}

export function createVillavoMap(containerId, onQuoteUpdate) {
  const L = window.L;
  const map = L.map(containerId).setView(VILLAVO_CENTER, 13);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap",
    maxZoom: 19
  }).addTo(map);

  setTimeout(() => map.invalidateSize(), 250);

  let activePinMode = "A"; // 'A' o 'B'
  let pointA = null;
  let pointB = null;
  let markerA = null;
  let markerB = null;
  let routeLine = null;

  const iconA = L.divIcon({
    className: "custom-pin",
    html: `<div style="background:#10b981;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);">A</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });

  const iconB = L.divIcon({
    className: "custom-pin",
    html: `<div style="background:#ef4444;color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);">B</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14]
  });

  async function recalc() {
    if (!pointA || !pointB) {
      if (onQuoteUpdate) onQuoteUpdate({ ready: false, pointA, pointB });
      return;
    }
    const route = await getStreetRoute(pointA, pointB);
    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(route.coords, {
      color: route.isEstimated ? "#f59e0b" : "#0f172a",
      weight: 5,
      opacity: 0.85
    }).addTo(map);

    map.fitBounds(routeLine.getBounds(), { padding: [35, 35] });

    const pricing = calculateOrderPrice(route.km);
    if (onQuoteUpdate) {
      onQuoteUpdate({
        ready: true,
        pointA,
        pointB,
        isEstimated: route.isEstimated,
        ...pricing
      });
    }
  }

  function setPoint(which, lat, lng, addressText = "") {
    const label = addressText || `Pin en mapa (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    if (which === "A") {
      pointA = { lat, lng, address: label };
      if (markerA) map.removeLayer(markerA);
      markerA = L.marker([lat, lng], { icon: iconA, draggable: true }).addTo(map);
      markerA.on("dragend", (e) => {
        const pos = e.target.getLatLng();
        pointA = { lat: pos.lat, lng: pos.lng, address: pointA.address };
        recalc();
      });
    } else {
      pointB = { lat, lng, address: label };
      if (markerB) map.removeLayer(markerB);
      markerB = L.marker([lat, lng], { icon: iconB, draggable: true }).addTo(map);
      markerB.on("dragend", (e) => {
        const pos = e.target.getLatLng();
        pointB = { lat: pos.lat, lng: pos.lng, address: pointB.address };
        recalc();
      });
    }
    map.panTo([lat, lng]);
    recalc();
  }

  map.on("click", (e) => {
    setPoint(activePinMode, e.latlng.lat, e.latlng.lng);
    if (activePinMode === "A" && !pointB) {
      activePinMode = "B";
      showToast("Pin A puesto. Ahora toca el mapa para poner el Pin B (Entrega).", "info");
    }
  });

  return {
    setMode(mode) {
      activePinMode = mode;
    },
    getMode() {
      return activePinMode;
    },
    setPoint,
    getPoints() {
      return { pointA, pointB };
    },
    useGPS(which) {
      if (!navigator.geolocation) {
        showToast("Tu navegador no soporta GPS.", "warning");
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setPoint(which, pos.coords.latitude, pos.coords.longitude, "Mi ubicación GPS actual");
          showToast(`Ubicación GPS puesta en Punto ${which}.`, "success");
        },
        () => showToast("No se pudo obtener tu ubicación. Activa el GPS.", "warning"),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    },
    refreshSize() {
      setTimeout(() => map.invalidateSize(), 200);
    }
  };
                      }
