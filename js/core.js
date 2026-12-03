import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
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
  const year = now.getFullYear(), month = now.getMonth(), day = now.getDate();

  if (type === "today") {
    return { start: new Date(year, month, day, 0, 0, 0, 0), end: new Date(year, month, day, 23, 59, 59, 999), label: `Hoy (${formatDate(now)})` };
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
      const start = new Date(year, month, 1, 0, 0, 0, 0), end = new Date(year, month, 15, 23, 59, 59, 999);
      return { start, end, label: `1ra Quincena (${formatDate(start)} al ${formatDate(end)})` };
    }
    const start = new Date(year, month, 16, 0, 0, 0, 0), end = new Date(year, month + 1, 0, 23, 59, 59, 999);
    return { start, end, label: `2da Quincena (${formatDate(start)} al ${formatDate(end)})` };
  }
  if (type === "month") {
    const start = new Date(year, month, 1, 0, 0, 0, 0), end = new Date(year, month + 1, 0, 23, 59, 59, 999);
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
  const overlay = document.getElementById("loading-overlay"), label = document.getElementById("loading-text");
  if (!overlay) return;
  if (label) label.textContent = text;
  overlay.classList.toggle("hidden", !isLoading);
}

export function playBeep(urgent = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = urgent ? [880, 1174, 880, 1174] : [880, 1046];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.14);
      gain.gain.setValueAtTime(0.12, ctx.currentTime + idx * 0.14);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.12);
    });
  } catch (_) {}
}

export async function requestNotificationPermission() {
  try {
    if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
  } catch (_) {}
}

export function notifyUser(title, body, urgent = true) {
  playBeep(urgent);
  showToast(`${title}: ${body}`, urgent ? "warning" : "info");
  try { if (navigator.vibrate) navigator.vibrate(urgent ? [250, 100, 250, 100, 250] : [180]); } catch (_) {}
  try { if ("Notification" in window && Notification.permission === "granted") new Notification(title, { body, tag: "domisaas-alert" }); } catch (_) {}
}

let wakeLockSentinel = null;
export function setupWakeLockButton(btnId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  if (!("wakeLock" in navigator)) { btn.classList.add("hidden"); return; }
  btn.addEventListener("click", async () => {
    try {
      if (wakeLockSentinel) {
        await wakeLockSentinel.release(); wakeLockSentinel = null;
        btn.textContent = "💡 Pantalla: OFF"; btn.className = "btn btn-sm btn-outline";
      } else {
        wakeLockSentinel = await navigator.wakeLock.request("screen");
        btn.textContent = "💡 Pantalla: ON"; btn.className = "btn btn-sm btn-accent";
      }
    } catch (_) { showToast("No se pudo bloquear el apagado.", "warning"); }
  });
}

// =======================================================
// MODAL, CAMBIO DE CLAVE PROPIA Y CHAT TEMPORAL
// =======================================================
let activeChatMsgsUnsub = null, activeChatOrderUnsub = null;

export function openModal(title, bodyHtml) {
  const modal = document.getElementById("modal-container"), modalTitle = document.getElementById("modal-title"), modalBody = document.getElementById("modal-body");
  if (!modal || !modalTitle || !modalBody) return;
  modalTitle.textContent = title; modalBody.innerHTML = bodyHtml; modal.classList.remove("hidden");
}

export function closeModal() {
  if (activeChatMsgsUnsub) { activeChatMsgsUnsub(); activeChatMsgsUnsub = null; }
  if (activeChatOrderUnsub) { activeChatOrderUnsub(); activeChatOrderUnsub = null; }
  const modal = document.getElementById("modal-container");
  if (modal) modal.classList.add("hidden");
}

export function openChangeMyPasswordModal() {
  const user = auth.currentUser;
  if (!user) return;
  openModal("🔒 Cambiar Mi Contraseña", `
    <form id="chg-pass-form">
      <div class="form-group"><label>Contraseña Actual</label><input id="cp-old" type="password" required /></div>
      <div class="form-group"><label>Nueva Contraseña (mín. 6 caracteres)</label><input id="cp-new" type="password" minlength="6" required /></div>
      <div class="form-group"><label>Confirmar Nueva Contraseña</label><input id="cp-new2" type="password" minlength="6" required /></div>
      <button class="btn btn-accent btn-full">Guardar Nueva Contraseña</button>
    </form>
  `);
  document.getElementById("chg-pass-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const oldP = document.getElementById("cp-old").value, newP = document.getElementById("cp-new").value, newP2 = document.getElementById("cp-new2").value;
    if (newP !== newP2) return showToast("Las contraseñas nuevas no coinciden.", "warning");
    if (newP.length < 6) return showToast("Mínimo 6 caracteres.", "warning");
    setLoading(true, "Actualizando clave...");
    try {
      const cred = EmailAuthProvider.credential(user.email, oldP);
      await reauthenticateWithCredential(user, cred);
      await updatePassword(user, newP);
      setLoading(false); closeModal(); showToast("✅ Contraseña actualizada.", "success");
    } catch (err) {
      setLoading(false);
      showToast(err.code === "auth/wrong-password" || err.code === "auth/invalid-credential" ? "La contraseña actual es incorrecta." : err.message, "danger");
    }
  });
}

export function openOrderChatModal(orderId, orderLabel, senderRole, senderName) {
  openModal(`💬 Chat • ${orderLabel}`, `
    <p style="font-size:0.78rem;color:var(--muted);margin-bottom:8px;">Chat temporal: se elimina al entregar o cancelar.</p>
    <div id="chat-messages-box" style="height:250px;overflow-y:auto;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:10px;margin-bottom:10px;display:flex;flex-direction:column;gap:8px;"></div>
    <form id="chat-send-form" style="display:flex;gap:6px;"><input id="chat-msg-input" type="text" maxlength="450" placeholder="Escribe un mensaje..." required style="flex:1;" /><button class="btn btn-accent btn-sm">Enviar</button></form>
  `);
  let firstMsgLoad = true, lastMsgCount = 0;
  activeChatOrderUnsub = onSnapshot(doc(db, "orders", orderId), (oSnap) => {
    if (!oSnap.exists()) return closeModal();
    const st = oSnap.data().status;
    if (st === "entregado" || st === "cancelado") { closeModal(); showToast("Servicio finalizado; chat cerrado.", "info"); }
  });
  activeChatMsgsUnsub = onSnapshot(collection(db, "orders", orderId, "messages"), (snap) => {
    const box = document.getElementById("chat-messages-box");
    if (!box) return;
    const msgs = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(a.createdAt)?.getTime() || Date.now()) - (toDateObj(b.createdAt)?.getTime() || Date.now()));
    if (!firstMsgLoad && msgs.length > lastMsgCount && msgs[msgs.length - 1]?.senderRole !== senderRole) playBeep(false);
    firstMsgLoad = false; lastMsgCount = msgs.length;
    if (!msgs.length) { box.innerHTML = `<p style="color:var(--muted);font-size:0.82rem;text-align:center;">Sin mensajes aún.</p>`; return; }
    const tags = { cliente: ["Cliente", "#dbeafe", "#1e40af"], gerente: ["Gerente", "#fef3c7", "#92400e"], domiciliario: ["Domi", "#d1fae5", "#065f46"], admin: ["Admin", "#e2e8f0", "#0f172a"] };
    box.innerHTML = msgs.map((m) => {
      const isMe = m.senderRole === senderRole, [lbl, bg, col] = tags[m.senderRole] || tags.cliente;
      return `<div style="align-self:${isMe ? "flex-end" : "flex-start"};max-width:85%;background:${isMe ? "#0f172a" : "#fff"};color:${isMe ? "#fff" : "#0f172a"};border:1px solid #cbd5e1;border-radius:10px;padding:7px 10px;">
        <div style="font-size:0.7rem;margin-bottom:2px;"><span style="background:${bg};color:${col};padding:1px 5px;border-radius:6px;font-weight:700;">${lbl}</span> ${escapeHTML(m.senderName)} • ${formatTime(m.createdAt)}</div>
        <div style="font-size:0.86rem;word-break:break-word;">${escapeHTML(m.text)}</div></div>`;
    }).join("");
    box.scrollTop = box.scrollHeight;
  });
  document.getElementById("chat-send-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const input = document.getElementById("chat-msg-input"), text = input.value.trim();
    if (!text) return; input.value = "";
    try { await addDoc(collection(db, "orders", orderId, "messages"), { senderRole, senderName: senderName || senderRole, text, createdAt: serverTimestamp() }); }
    catch (_) { showToast("Chat cerrado.", "warning"); }
  });
}

export async function wipeOrderChat(orderId) {
  try {
    const snap = await getDocs(collection(db, "orders", orderId, "messages"));
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (_) {}
}

// =======================================================
// EXPORTACIÓN Y MAPAS
// =======================================================
export function exportTableToExcel(filename, sheetName, headers, rows) {
  if (!rows || rows.length === 0) return showToast("No hay datos para exportar.", "warning");
  const safeName = filename.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (window.XLSX) {
    const ws = window.XLSX.utils.aoa_to_sheet([headers, ...rows]), wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 30));
    window.XLSX.writeFile(wb, `${safeName}.xlsx`);
    showToast("Excel descargado.", "success"); return;
  }
  const csvRows = [headers, ...rows].map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";"));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF" + csvRows.join("\n")], { type: "text/csv;charset=utf-8;" }));
  link.download = `${safeName}.csv`; link.click();
}

export function printTableReport(title, subtitle, headers, rows, summaryHtml = "") {
  if (!rows || rows.length === 0) return showToast("No hay datos para imprimir.", "warning");
  const win = window.open("", "_blank"); if (!win) return showToast("Permite ventanas emergentes.", "warning");
  win.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>${escapeHTML(title)}</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:10px;font-size:12px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left}th{background:#0f172a;color:#fff}.summary{margin-top:14px;padding:10px;background:#f1f5f9}</style></head><body><h2>DOMI SAAS SOLUTIONS - ${escapeHTML(title)}</h2><p>${escapeHTML(subtitle)}</p><table><thead><tr>${headers.map((h) => `<th>${escapeHTML(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHTML(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>${summaryHtml ? `<div class="summary">${summaryHtml}</div>` : ""}<script>window.onload=()=>window.print();<\/script></body></html>`);
  win.document.close();
}

const VILLAVO_CENTER = [4.142, -73.6266];

export async function searchAddressVillavo(queryText) {
  const q = String(queryText || "").trim(); if (q.length < 3) return [];
  try {
    const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q + " Villavicencio Meta")}&lat=${VILLAVO_CENTER[0]}&lon=${VILLAVO_CENTER[1]}&limit=5`);
    if (res.ok) {
      const data = await res.json();
      if (data.features?.length) return data.features.map((f) => { const p = f.properties || {}; return { label: [p.name, p.street, p.housenumber, p.district, p.city].filter(Boolean).join(", ") || q, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] }; });
    }
  } catch (_) {}
  try {
    const res2 = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q + ", Villavicencio, Meta, Colombia")}&limit=5`);
    if (res2.ok) return (await res2.json()).map((i) => ({ label: i.display_name.split(",").slice(0, 3).join(", "), lat: parseFloat(i.lat), lng: parseFloat(i.lon) }));
  } catch (_) {}
  return [];
}

export async function getStreetRoute(pointA, pointB) {
  try {
    const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${pointA.lng},${pointA.lat};${pointB.lng},${pointB.lat}?overview=full&geometries=geojson`);
    if (res.ok) {
      const data = await res.json();
      if (data.routes?.length) return { km: data.routes[0].distance / 1000, coords: data.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]), isEstimated: false };
    }
  } catch (_) {}
  const R = 6371, dLa = ((pointB.lat - pointA.lat) * Math.PI) / 180, dLo = ((pointB.lng - pointA.lng) * Math.PI) / 180;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos((pointA.lat * Math.PI) / 180) * Math.cos((pointB.lat * Math.PI) / 180) * Math.sin(dLo / 2) ** 2;
  return { km: R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.32, coords: [[pointA.lat, pointA.lng], [pointB.lat, pointB.lng]], isEstimated: true };
}

export function createVillavoMap(containerId, onQuoteUpdate) {
  const L = window.L, map = L.map(containerId).setView(VILLAVO_CENTER, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OSM", maxZoom: 19 }).addTo(map);
  setTimeout(() => map.invalidateSize(), 250);
  let mode = "A", pointA = null, pointB = null, mA = null, mB = null, line = null;
  const mkIcon = (txt, bg) => L.divIcon({ className: "custom-pin", html: `<div style="background:${bg};color:#fff;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.4);">${txt}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
  const iA = mkIcon("A", "#10b981"), iB = mkIcon("B", "#ef4444");

  async function recalc() {
    if (!pointA || !pointB) { onQuoteUpdate?.({ ready: false, pointA, pointB }); return; }
    const r = await getStreetRoute(pointA, pointB);
    if (line) map.removeLayer(line);
    line = L.polyline(r.coords, { color: r.isEstimated ? "#f59e0b" : "#0f172a", weight: 5, opacity: 0.85 }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [35, 35] });
    onQuoteUpdate?.({ ready: true, pointA, pointB, isEstimated: r.isEstimated, ...calculateOrderPrice(r.km) });
  }
  function setPoint(w, lat, lng, addr = "") {
    const lbl = addr || `Pin (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
    if (w === "A") {
      pointA = { lat, lng, address: lbl }; if (mA) map.removeLayer(mA);
      mA = L.marker([lat, lng], { icon: iA, draggable: true }).addTo(map);
      mA.on("dragend", (e) => { const p = e.target.getLatLng(); pointA = { lat: p.lat, lng: p.lng, address: pointA.address }; recalc(); });
    } else {
      pointB = { lat, lng, address: lbl }; if (mB) map.removeLayer(mB);
      mB = L.marker([lat, lng], { icon: iB, draggable: true }).addTo(map);
      mB.on("dragend", (e) => { const p = e.target.getLatLng(); pointB = { lat: p.lat, lng: p.lng, address: pointB.address }; recalc(); });
    }
    map.panTo([lat, lng]); recalc();
  }
  map.on("click", (e) => { setPoint(mode, e.latlng.lat, e.latlng.lng); if (mode === "A" && !pointB) { mode = "B"; showToast("Pin A puesto. Ahora pon Pin B.", "info"); } });
  return {
    setMode(m) { mode = m; },
    getPoints() { return { pointA, pointB }; },
    setPoint,
    useGPS(w) {
      if (!navigator.geolocation) return showToast("Sin soporte GPS.", "warning");
      navigator.geolocation.getCurrentPosition((pos) => { setPoint(w, pos.coords.latitude, pos.coords.longitude, "Mi ubicación GPS"); showToast(`GPS puesto en ${w}.`, "success"); }, () => showToast("Activa el GPS.", "warning"), { enableHighAccuracy: true, timeout: 8000 });
    },
    refreshSize() { setTimeout(() => map.invalidateSize(), 200); }
  };
}