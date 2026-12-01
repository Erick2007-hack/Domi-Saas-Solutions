import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAwNiqUhwpw-cZiyExxlM-99z_cKxcwLlc",
  authDomain: "domi-saas-solution.firebaseapp.com",
  projectId: "domi-saas-solution",
  storageBucket: "domi-saas-solution.firebasestorage.app",
  messagingSenderId: "501673463888",
  appId: "1:501673463888:web:c8f58eb6b8dcbbe261c155"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

const secondaryApp = initializeApp(firebaseConfig, "SecondaryApp");
const secondaryAuth = getAuth(secondaryApp);

export function cleanPhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

export function phoneToEmail(phone) {
  const cleaned = cleanPhone(phone);
  if (!cleaned) return "";
  return `${cleaned}@domisaas.app`;
}

export async function createAuthUserWithoutLogout(phone, password) {
  const email = phoneToEmail(phone);
  if (!email) throw new Error("Número de teléfono inválido.");
  if (!password || password.length < 6) {
    throw new Error("La contraseña debe tener al menos 6 caracteres.");
  }
  const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
  const uid = cred.user.uid;
  await signOut(secondaryAuth);
  return uid;
}

export {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp
};

// =======================================================
// UTILIDADES, TARIFAS VILLAVICENCIO Y EXPORTACIÓN
// =======================================================
export const RATE_PER_KM = 2050;
export const MIN_PRICE = 8000;
export const COMMISSION_PER_ORDER = 1000;
export const MANAGER_BLOCK_LIMIT = -5000;

export function roundVillavoPrice(rawAmount) {
  const roundedInt = Math.round(Number(rawAmount) || 0);
  const baseThousand = Math.floor(roundedInt / 1000) * 1000;
  const remainder = roundedInt % 1000;
  const finalPrice = remainder >= 301 ? baseThousand + 1000 : baseThousand;
  return Math.max(MIN_PRICE, finalPrice);
}

export function calculateOrderPrice(distanceKm) {
  const km = Math.max(0, Number(distanceKm) || 0);
  const rawPrice = km * RATE_PER_KM;
  const finalPrice = roundVillavoPrice(rawPrice);
  return {
    distanceKm: Number(km.toFixed(2)),
    rawPrice: Math.round(rawPrice),
    finalPrice
  };
}

export function formatCOP(amount) {
  const n = Math.round(Number(amount) || 0);
  const absStr = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return n < 0 ? `-$${absStr}` : `$${absStr}`;
}

export function escapeHTML(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function toDateObj(ts) {
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  if (ts instanceof Date) return ts;
  if (typeof ts === "number") return new Date(ts);
  if (ts.seconds) return new Date(ts.seconds * 1000);
  return null;
}

export function formatDate(ts) {
  const d = toDateObj(ts);
  if (!d) return "--/--/----";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatTime(ts) {
  const d = toDateObj(ts);
  if (!d) return "--:--";
  return d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", hour12: true });
}

export function formatDateTime(ts) {
  const d = toDateObj(ts);
  if (!d) return "--";
  return `${formatDate(d)} ${formatTime(d)}`;
}

export function getPeriodRange(type, refDate = new Date()) {
  const now = new Date(refDate);
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  if (type === "today") {
    const start = new Date(year, month, day, 0, 0, 0, 0);
    const end = new Date(year, month, day, 23, 59, 59, 999);
    return { start, end, label: `Hoy (${formatDate(start)})` };
  }
  if (type === "week") {
    const dayOfWeek = now.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = new Date(year, month, day + diffToMonday, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    return { start, end, label: `Semana (${formatDate(start)} al ${formatDate(end)})` };
  }
  if (type === "quincena") {
    if (day <= 15) {
      const start = new Date(year, month, 1, 0, 0, 0, 0);
      const end = new Date(year, month, 15, 23, 59, 59, 999);
      return { start, end, label: `1ra Quincena (${formatDate(start)} al ${formatDate(end)})` };
    } else {
      const start = new Date(year, month, 16, 0, 0, 0, 0);
      const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
      return { start, end, label: `2da Quincena (${formatDate(start)} al ${formatDate(end)})` };
    }
  }
  if (type === "month") {
    const start = new Date(year, month, 1, 0, 0, 0, 0);
    const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
    return { start, end, label: `Mes (${formatDate(start)} al ${formatDate(end)})` };
  }
  return { start: new Date(0), end: new Date(), label: "Histórico" };
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("toast-hide");
    setTimeout(() => toast.remove(), 300);
  }, 3600);
}

export function setLoading(isLoading, text = "Cargando...") {
  const overlay = document.getElementById("loading-overlay");
  const label = document.getElementById("loading-text");
  if (!overlay) return;
  if (label) label.textContent = text;
  overlay.classList.toggle("hidden", !isLoading);
}

// =======================================================
// NOTIFICACIONES EN VIVO, TIMBRE, VIBRACIÓN Y WAKE LOCK
// =======================================================
export function playBeep(urgent = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = urgent ? [880, 1174, 880, 1174] : [880, 1046];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.14);
      gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.12);
    });
  } catch (_) {}
}

export async function requestNotificationPermission() {
  try {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
  } catch (_) {}
}

export function notifyUser(title, body, urgent = true) {
  playBeep(urgent);
  showToast(`${title}: ${body}`, urgent ? "warning" : "info");
  try {
    if (navigator.vibrate) {
      navigator.vibrate(urgent ? [250, 100, 250, 100, 250] : [180]);
    }
  } catch (_) {}
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification(title, { body, tag: "domisaas-alert" });
    }
  } catch (_) {}
}

let wakeLockSentinel = null;
export function setupWakeLockButton(btnId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (!("wakeLock" in navigator)) {
    btn.classList.add("hidden");
    return;
  }
  btn.addEventListener("click", async () => {
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release();
        wakeLockSentinel = null;
        btn.textContent = "💡 Pantalla Activa: OFF";
        btn.className = "btn btn-sm btn-outline";
        showToast("Ahorro de pantalla normal activado.", "info");
      } else {
        wakeLockSentinel = await navigator.wakeLock.request("screen");
        btn.textContent = "💡 Pantalla Activa: ON";
        btn.className = "btn btn-sm btn-accent";
        showToast("La pantalla no se apagará mientras tengas esta pestaña abierta.", "success");
      }
    } catch (_) {
      showToast("Tu navegador no permitió bloquear el apagado.", "warning");
    }
  });
}

// =======================================================
// MODAL Y CHAT TEMPORAL POR PEDIDO (SE BORRA AL FINALIZAR)
// =======================================================
let activeChatMsgsUnsub = null;
let activeChatOrderUnsub = null;

export function openModal(title, bodyHtml) {
  const modal = document.getElementById("modal-container");
  const modalTitle = document.getElementById("modal-title");
  const modalBody = document.getElementById("modal-body");
  if (!modal || !modalTitle || !modalBody) return;
  modalTitle.textContent = title;
  modalBody.innerHTML = bodyHtml;
  modal.classList.remove("hidden");
}

export function closeModal() {
  if (activeChatMsgsUnsub) { activeChatMsgsUnsub(); activeChatMsgsUnsub = null; }
  if (activeChatOrderUnsub) { activeChatOrderUnsub(); activeChatOrderUnsub = null; }
  const modal = document.getElementById("modal-container");
  if (modal) modal.classList.add("hidden");
}

export function openOrderChatModal(orderId, orderLabel, senderRole, senderName) {
  openModal(
    `💬 Chat Pedido • ${orderLabel}`,
    `
    <p style="font-size:0.78rem; color:var(--muted); margin-bottom:8px;">
      Chat temporal: se eliminará automáticamente al entregar o cancelar el pedido.
    </p>
    <div id="chat-messages-box" style="height:260px; overflow-y:auto; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:10px; margin-bottom:10px; display:flex; flex-direction:column; gap:8px;">
      <p style="color:var(--muted); font-size:0.82rem; text-align:center;">Cargando mensajes...</p>
    </div>
    <form id="chat-send-form" style="display:flex; gap:6px;">
      <input id="chat-msg-input" type="text" maxlength="450" placeholder="Escribe un mensaje..." required style="flex:1;" />
      <button type="submit" class="btn btn-accent btn-sm">Enviar</button>
    </form>
  `
  );

  let firstMsgLoad = true;
  let lastMsgCount = 0;

  // Cerrar chat si el pedido se entrega o cancela mientras está abierto
  activeChatOrderUnsub = onSnapshot(doc(db, "orders", orderId), (oSnap) => {
    if (!oSnap.exists()) return closeModal();
    const st = oSnap.data().status;
    if (st === "entregado" || st === "cancelado") {
      closeModal();
      showToast("El pedido finalizó; el chat temporal fue cerrado y eliminado.", "info");
    }
  });

  activeChatMsgsUnsub = onSnapshot(collection(db, "orders", orderId, "messages"), (snap) => {
    const box = document.getElementById("chat-messages-box");
    if (!box) return;
    const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    msgs.sort((a, b) => (toDateObj(a.createdAt)?.getTime() || Date.now()) - (toDateObj(b.createdAt)?.getTime() || Date.now()));

    if (!firstMsgLoad && msgs.length > lastMsgCount) {
      const newest = msgs[msgs.length - 1];
      if (newest && newest.senderRole !== senderRole) {
        playBeep(false);
      }
    }
    firstMsgLoad = false;
    lastMsgCount = msgs.length;

    if (msgs.length === 0) {
      box.innerHTML = `<p style="color:var(--muted); font-size:0.82rem; text-align:center;">No hay mensajes aún. Escribe para coordinar.</p>`;
      return;
    }

    const roleTags = {
      cliente: { label: "Cliente", bg: "#dbeafe", color: "#1e40af" },
      gerente: { label: "Gerente", bg: "#fef3c7", color: "#92400e" },
      domiciliario: { label: "Domi", bg: "#d1fae5", color: "#065f46" },
      admin: { label: "Admin", bg: "#e2e8f0", color: "#0f172a" }
    };

    box.innerHTML = msgs
      .map((m) => {
        const isMe = m.senderRole === senderRole;
        const tag = roleTags[m.senderRole] || roleTags.cliente;
        return `
          <div style="align-self:${isMe ? "flex-end" : "flex-start"}; max-width:85%; background:${isMe ? "#0f172a" : "#ffffff"}; color:${isMe ? "#fff" : "#0f172a"}; border:1px solid #cbd5e1; border-radius:10px; padding:7px 10px;">
            <div style="font-size:0.7rem; margin-bottom:2px; display:flex; gap:6px; align-items:center;">
              <span style="background:${tag.bg}; color:${tag.color}; padding:1px 5px; border-radius:6px; font-weight:700;">${tag.label}</span>
              <span style="opacity:0.8;">${escapeHTML(m.senderName)} • ${formatTime(m.createdAt)}</span>
            </div>
            <div style="font-size:0.86rem; word-break:break-word;">${escapeHTML(m.text)}</div>
          </div>`;
      })
      .join("");
    box.scrollTop = box.scrollHeight;
  });

  document.getElementById("chat-send-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("chat-msg-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    try {
      await addDoc(collection(db, "orders", orderId, "messages"), {
        senderRole,
        senderName: senderName || senderRole,
        text,
        createdAt: serverTimestamp()
      });
    } catch (err) {
      showToast("El chat ya no está disponible.", "warning");
    }
  });
}

export async function wipeOrderChat(orderId) {
  try {
    const snap = await getDocs(collection(db, "orders", orderId, "messages"));
    const deletes = snap.docs.map((d) => deleteDoc(d.ref));
    await Promise.all(deletes);
  } catch (_) {}
}

// =======================================================
// EXPORTAR TABLAS A EXCEL Y PDF
// =======================================================
export function exportTableToExcel(filename, sheetName, headers, rows) {
  if (!rows || rows.length === 0) {
    showToast("No hay datos en esta tabla para exportar.", "warning");
    return;
  }
  const safeName = filename.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (window.XLSX) {
    const data = [headers, ...rows];
    const ws = window.XLSX.utils.aoa_to_sheet(data);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 30));
    window.XLSX.writeFile(wb, `${safeName}.xlsx`);
    showToast("Archivo Excel descargado.", "success");
    return;
  }
  const csvRows = [headers, ...rows].map((row) =>
    row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(";")
  );
  const blob = new Blob(["\uFEFF" + csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("Tabla exportada en CSV.", "success");
}

export function printTableReport(title, subtitle, headers, rows, summaryHtml = "") {
  if (!rows || rows.length === 0) {
    showToast("No hay datos para imprimir.", "warning");
    return;
  }
  const thead = `<tr>${headers.map((h) => `<th>${escapeHTML(h)}</th>`).join("")}</tr>`;
  const tbody = rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHTML(c)}</td>`).join("")}</tr>`).join("");
  const win = window.open("", "_blank");
  if (!win) {
    showToast("Permite las ventanas emergentes para guardar en PDF.", "warning");
    return;
  }
  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>${escapeHTML(title)}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 20px; color: #0f172a; }
        h2 { margin: 0 0 4px; }
        p { margin: 0 0 14px; color: #475569; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
        th { background: #0f172a; color: #fff; }
        tr:nth-child(even) { background: #f8fafc; }
        .summary { margin-top: 16px; padding: 12px; background: #f1f5f9; border-radius: 6px; font-size: 13px; }
      </style>
    </head>
    <body>
      <h2>DOMI SAAS SOLUTIONS - ${escapeHTML(title)}</h2>
      <p>${escapeHTML(subtitle)}</p>
      <table><thead>${thead}</thead><tbody>${tbody}</tbody></table>
      ${summaryHtml ? `<div class="summary">${summaryHtml}</div>` : ""}
      <script>window.onload = () => { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
}

// =======================================================
// MAPAS DE VILLAVICENCIO Y RUTAS POR CALLES
// =======================================================
const VILLAVO_CENTER = [4.142, -73.6266];

export async function searchAddressVillavo(queryText) {
  const q = String(queryText || "").trim();
  if (q.length < 3) return [];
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
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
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
        return {
          km: route.distance / 1000,
          coords: route.geometry.coordinates.map((c) => [c[1], c[0]]),
          isEstimated: false
        };
      }
    }
  } catch (_) {}

  const straight = haversineKm(pointA.lat, pointA.lng, pointB.lat, pointB.lng);
  return {
    km: straight * 1.32,
    coords: [[pointA.lat, pointA.lng], [pointB.lat, pointB.lng]],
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

  let activePinMode = "A";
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
      onQuoteUpdate({ ready: true, pointA, pointB, isEstimated: route.isEstimated, ...pricing });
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
    setMode(mode) { activePinMode = mode; },
    getPoints() { return { pointA, pointB }; },
    setPoint,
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
        () => showToast("Activa el GPS del teléfono para ubicarte.", "warning"),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    },
    refreshSize() { setTimeout(() => map.invalidateSize(), 200); }
  };
}