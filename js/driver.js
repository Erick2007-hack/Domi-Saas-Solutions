import {
  db, doc, updateDoc, query, where, collection, onSnapshot, runTransaction, serverTimestamp,
  COMMISSION_PER_ORDER, MANAGER_BLOCK_LIMIT,
  formatCOP, escapeHTML, showToast, setLoading, openModal, closeModal,
  formatDateTime, toDateObj, getPeriodRange, requestNotificationPermission,
  notifyUser, playBeep, setupWakeLockButton, openOrderChatModal, wipeOrderChat,
  exportTableToExcel, printTableReport
} from "./core.js";
import { serviceLabel } from "./portals.js";

function pastShiftEnd(s = "08:00", e = "20:00") {
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = s.split(":").map(Number), [eh, em] = e.split(":").map(Number);
  const start = sh * 60 + sm, end = eh * 60 + em;
  return end > start ? nm >= end : nm >= end && nm < start;
}

function minsSince(ts) {
  const t = toDateObj(ts)?.getTime();
  return t ? Math.max(0, Math.floor((Date.now() - t) / 60000)) : 0;
}

function injectDarkStyles() {
  if (document.getElementById("drv-dark-css")) return;
  const st = document.createElement("style");
  st.id = "drv-dark-css";
  st.textContent = `
    body.drv-dark { background: #0b1120 !important; color: #f8fafc !important; }
    body.drv-dark .card, body.drv-dark .stat-box { background: #1e293b !important; color: #f8fafc !important; border-color: #334155 !important; }
    body.drv-dark input, body.drv-dark select { background: #0f172a !important; color: #fff !important; border-color: #475569 !important; }
    body.drv-dark label, body.drv-dark .stat-label { color: #cbd5e1 !important; }
    body.drv-dark .tab-btn { background: #1e293b !important; color: #cbd5e1 !important; border-color: #475569 !important; }
    body.drv-dark .tab-btn.active { background: #10b981 !important; color: #0f172a !important; border-color: #10b981 !important; }
    body.drv-dark th { background: #0f172a !important; color: #f8fafc !important; }
    body.drv-dark td { border-color: #334155 !important; }
    body.drv-dark .btn-outline { color: #f8fafc !important; border-color: #64748b !important; }
  `;
  document.head.appendChild(st);
}

// DETALLE PARA DOMICILIARIO: SIN TELÉFONO DEL CLIENTE NI GANANCIAS DE LA EMPRESA
function openDriverOrderDetail(o) {
  const stLbl = o.status === "asignado" && o.arrivedAtPickup ? "En Punto A" : o.status;
  openModal(`Servicio #${o.id.slice(0, 6)} • ${serviceLabel(o.serviceType)}`, `
    <div style="font-size:0.86rem;display:grid;gap:6px;">
      <div><strong>Estado:</strong> <span class="badge badge-info">${escapeHTML(stLbl)}</span></div>
      <div><strong>Cliente:</strong> ${escapeHTML(o.clientName)}</div>
      <div><strong>📍 Recoger (A):</strong> ${escapeHTML(o.pickup?.address || "")} ${o.pickup?.note ? `(${escapeHTML(o.pickup.note)})` : ""}</div>
      <div><strong>🏁 Entregar (B):</strong> ${escapeHTML(o.dropoff?.address || "")} ${o.dropoff?.note ? `(${escapeHTML(o.dropoff.note)})` : ""}</div>
      <div><strong>📝 Detalle:</strong> ${escapeHTML(o.details)}</div>
      <div><strong>📏 Distancia / Zona:</strong> ${o.distanceKm} km • ${escapeHTML(o.areaType || "Urbano")}</div>
      ${o.isLargeOrder ? `<div>📦 <strong>Tamaño:</strong> Grande</div>` : ""}
      ${(o.extraStops || 0) > 0 ? `<div>🛑 <strong>Paradas adicionales:</strong> ${o.extraStops}</div>` : ""}
      <hr style="border:none;border-top:1px solid #e2e8f0;"/>
      <div><strong>💵 Cobrar al cliente:</strong> <strong>${formatCOP(o.finalPrice)}</strong> (${escapeHTML(o.paymentMethod)})</div>
      ${o.changeRequired > 0 ? `<div><strong>🪙 Llevar vueltas de:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
      ${o.status === "entregado" ? `<div><strong>💰 Tu ganancia (%):</strong> <strong style="color:var(--accent-dark);">${formatCOP(o.driverEarning || 0)}</strong> (${o.driverPctApplied || 80}%)</div>` : ""}
      <hr style="border:none;border-top:1px solid #e2e8f0;"/>
      <div style="font-size:0.78rem;color:var(--muted);">
        Asignado: ${formatDateTime(o.assignedAt || o.createdAt)}<br/>
        ${o.arrivedAt ? `Llegaste a A: ${formatDateTime(o.arrivedAt)}<br/>` : ""}
        ${o.onWayAt ? `En camino: ${formatDateTime(o.onWayAt)}<br/>` : ""}
        ${o.deliveredAt ? `Entregado: ${formatDateTime(o.deliveredAt)}<br/>` : ""}
        ${o.cancelledAt ? `Cancelado: ${formatDateTime(o.cancelledAt)}` : ""}
      </div>
    </div>`);
}

const PAUSE_REASONS = [
  "🍽️ Almuerzo / Comida",
  "🔧 Me varé / Falla mecánica",
  "⛽ Tanqueando gasolina",
  "🌧️ Escampando aguacero",
  "🏛️ Diligencia personal"
];

let unsubDrv = [], shiftTimer = null;

export function initDriverPanel(authUser, initialUser) {
  const container = document.getElementById("app-content");
  injectDarkStyles();
  requestNotificationPermission();
  if (localStorage.getItem("domisaas_drv_dark") === "1") document.body.classList.add("drv-dark");

  let userData = initialUser, orders = [], tab = "pedidos", period = "today", extended = false;
  let knownIds = new Set(), initLoad = false;
  const goalKey = `domisaas_goal_${authUser.uid}`;

  container.innerHTML = `<div id="drv-tools"></div><div id="drv-today"></div><div id="drv-st"></div><div id="drv-al"></div>
    <div class="tabs"><button class="tab-btn active" data-t="pedidos">🛵 Mis Servicios</button><button class="tab-btn" data-t="cortes">💰 Cortes e Historial</button></div>
    <div id="drv-bd"></div>`;

  drawTools();
  const tabs = container.querySelectorAll(".tab-btn");
  tabs.forEach((b) => b.addEventListener("click", () => { tabs.forEach((x) => x.classList.remove("active")); b.classList.add("active"); tab = b.dataset.t; drawBody(); }));

  unsubDrv.forEach((u) => u && u()); if (shiftTimer) clearInterval(shiftTimer);
  unsubDrv = [
    onSnapshot(doc(db, "users", authUser.uid), (s) => { if (s.exists()) { userData = s.data(); drawHead(); checkShift(); } }),
    onSnapshot(query(collection(db, "orders"), where("companyId", "==", userData.companyId)), (s) => {
      orders = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      const mine = orders.filter((o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino"));
      if (initLoad && mine.some((o) => !knownIds.has(o.id))) notifyUser("🛵 ¡Nuevo Servicio!", "Tienes un servicio asignado.", true);
      knownIds = new Set(mine.map((o) => o.id)); initLoad = true;
      drawTodayStats(); checkShift(); drawBody();
    })
  ];
  shiftTimer = setInterval(() => { checkShift(); if (userData.isPaused) drawHead(); }, 30000);

  function getTodayStats() {
    const rng = getPeriodRange("today");
    const myDelivAll = orders.filter((o) => o.driverId === authUser.uid && o.status === "entregado");
    const todayDeliv = myDelivAll.filter((o) => { const d = toDateObj(o.deliveredAt || o.createdAt); return d && d >= rng.start && d <= rng.end; });
    const myEarn = todayDeliv.reduce((s, o) => s + (o.driverEarning || 0), 0);
    const compEarn = todayDeliv.reduce((s, o) => s + (o.companyEarning ?? Math.max(0, (o.finalPrice || 0) - (o.driverEarning || 0))), 0);
    const totalPendingDebt = myDelivAll.filter((o) => !o.settledWithManager).reduce((s, o) => s + (o.companyEarning ?? Math.max(0, (o.finalPrice || 0) - (o.driverEarning || 0))), 0);
    return { count: todayDeliv.length, myEarn, compEarn, totalPendingDebt };
  }

  function updateQuietGPS() {
    navigator.geolocation?.getCurrentPosition((p) => updateDoc(doc(db, "users", authUser.uid), { lastLat: p.coords.latitude, lastLng: p.coords.longitude }), () => {}, { timeout: 2500 });
  }

  function drawTools() {
    const isDark = document.body.classList.contains("drv-dark");
    document.getElementById("drv-tools").innerHTML = `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      <button id="drv-wake" class="btn btn-sm btn-outline" style="flex:1;">💡 Pantalla: OFF</button>
      <button id="drv-sound" class="btn btn-sm btn-outline">🔔 Probar Timbre</button>
      <button id="drv-dark-btn" class="btn btn-sm btn-outline">${isDark ? "☀️ Claro" : "🌙 Oscuro"}</button>
    </div>`;
    setupWakeLockButton("drv-wake");
    document.getElementById("drv-sound").addEventListener("click", () => { playBeep(true); navigator.vibrate?.([200, 100, 200]); showToast("🔔 Timbre OK.", "success"); });
    document.getElementById("drv-dark-btn").addEventListener("click", () => { const dark = document.body.classList.toggle("drv-dark"); localStorage.setItem("domisaas_drv_dark", dark ? "1" : "0"); drawTools(); });
  }

  function drawTodayStats() {
    const el = document.getElementById("drv-today"); if (!el) return;
    const { count, myEarn, compEarn, totalPendingDebt } = getTodayStats();
    const goal = Math.max(10000, Number(localStorage.getItem(goalKey)) || 60000), pct = Math.min(100, Math.round((myEarn / goal) * 100));
    el.innerHTML = `
      <div class="stats-grid" style="margin-bottom:10px;">
        <div class="stat-box"><div class="stat-label">Servicios Hoy</div><div class="stat-value">${count}</div></div>
        <div class="stat-box"><div class="stat-label">Mi Ganancia (%)</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(myEarn)}</div></div>
        <div class="stat-box"><div class="stat-label">Por Entregar (Central)</div><div class="stat-value" style="color:${totalPendingDebt > 0 ? "var(--warning)" : "var(--accent-dark)"};">${totalPendingDebt > 0 ? formatCOP(totalPendingDebt) : "Al día"}</div></div>
      </div>
      <div class="card" style="padding:10px 14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.82rem;margin-bottom:6px;">
          <span>🎯 <strong>Meta hoy:</strong> ${formatCOP(myEarn)} / ${formatCOP(goal)} (<strong>${pct}%</strong>)</span>
          <button id="btn-edit-goal" class="btn btn-sm btn-outline">Editar Meta</button>
        </div>
        <div style="background:#cbd5e1;height:10px;border-radius:8px;overflow:hidden;"><div style="width:${pct}%;height:100%;background:var(--accent);transition:width 0.4s;"></div></div>
      </div>`;
    document.getElementById("btn-edit-goal").addEventListener("click", () => {
      openModal("Tu Meta Diaria ($)", `<form id="gf"><input id="gv" type="number" min="10000" step="5000" value="${goal}" required /><button class="btn btn-accent btn-full" style="margin-top:8px;">Guardar</button></form>`);
      document.getElementById("gf").addEventListener("submit", (e) => { e.preventDefault(); localStorage.setItem(goalKey, String(Math.max(10000, Number(document.getElementById("gv").value) || 60000))); closeModal(); drawTodayStats(); });
    });
  }

  function openPauseModal() {
    openModal("⏸️ Pausar Turno", `
      <p style="font-size:0.84rem;color:var(--muted);margin-bottom:10px;">El Gerente verá el motivo y no te caerán pedidos automáticos.</p>
      <div style="display:grid;gap:8px;margin-bottom:12px;">${PAUSE_REASONS.map((r) => `<button type="button" class="btn btn-outline btn-full p-opt" data-r="${escapeHTML(r)}" style="justify-content:flex-start;">${r}</button>`).join("")}</div>
      <form id="pof" style="display:flex;gap:6px;"><input id="pot" placeholder="✏️ Otro motivo..." required /><button class="btn btn-warning btn-sm">Pausar</button></form>`);
    const goPause = async (reason) => { await updateDoc(doc(db, "users", authUser.uid), { isPaused: true, pauseReason: reason, pausedAt: serverTimestamp() }); closeModal(); showToast(`En pausa: ${reason}`, "warning"); };
    document.querySelectorAll(".p-opt").forEach((b) => b.addEventListener("click", () => goPause(b.dataset.r)));
    document.getElementById("pof").addEventListener("submit", (e) => { e.preventDefault(); goPause(`✏️ ${document.getElementById("pot").value.trim()}`); });
  }

  function openCloseShiftSummary() {
    const { count, myEarn, compEarn, totalPendingDebt } = getTodayStats();
    openModal("🧾 Resumen de Tu Turno Hoy", `
      <div class="alert alert-info" style="font-size:0.92rem;display:grid;gap:6px;">
        <div>🛵 <strong>Servicios hoy:</strong> ${count}</div>
        <div>💰 <strong>Tu ganancia hoy (%):</strong> <strong style="color:var(--accent-dark);">${formatCOP(myEarn)}</strong></div>
        <div>🏢 <strong>De la empresa hoy:</strong> ${formatCOP(compEarn)}</div>
        <div>⏳ <strong>Pendiente total sin liquidar:</strong> <strong>${formatCOP(totalPendingDebt)}</strong></div>
      </div>
      <button id="conf-off-btn" class="btn btn-danger btn-full">🔴 Confirmar Salida de Turno</button>`);
    document.getElementById("conf-off-btn").addEventListener("click", async () => {
      await updateDoc(doc(db, "users", authUser.uid), { isOnline: false, isPaused: false, pauseReason: "", pausedAt: null });
      closeModal(); showToast("Turno cerrado.", "info");
    });
  }

  async function checkShift() {
    const al = document.getElementById("drv-al");
    if (!al || !userData.isOnline || !pastShiftEnd(userData.shiftStart, userData.shiftEnd)) { if (al) al.innerHTML = ""; return; }
    const pend = orders.filter((o) => o.status === "pendiente" || o.status === "asignado" || o.status === "en_camino");
    if (pend.length === 0) { await updateDoc(doc(db, "users", authUser.uid), { isOnline: false, isPaused: false, pauseReason: "", pausedAt: null }); al.innerHTML = ""; showToast("⏰ Turno cerrado.", "info"); }
    else if (!extended) {
      al.innerHTML = `<div class="alert alert-warning">⏰ Pasó tu salida (${userData.shiftEnd}), hay ${pend.length} pendientes. <div style="display:flex;gap:6px;margin-top:6px;"><button id="d-keep" class="btn btn-sm btn-accent">Seguir</button><button id="d-off" class="btn btn-sm btn-danger">Salir</button></div></div>`;
      document.getElementById("d-keep").addEventListener("click", () => { extended = true; al.innerHTML = ""; });
      document.getElementById("d-off").addEventListener("click", openCloseShiftSummary);
    }
  }

  function drawHead() {
    const isRest = (userData.restDays || []).includes(new Date().getDay());
    const badge = !userData.isOnline ? `<span class="badge badge-danger">🔴 OFF</span>` : userData.isPaused ? `<span class="badge badge-warning">🟡 EN PAUSA (${minsSince(userData.pausedAt)}m)</span>` : `<span class="badge badge-success">🟢 DISPONIBLE</span>`;
    document.getElementById("drv-st").innerHTML = `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px;">
        <div><strong>${escapeHTML(userData.name)}</strong> <span class="badge badge-dark">📦${userData.canPets ? "🐾" : ""}${userData.canPeople ? "🛵" : ""}</span><div style="font-size:0.78rem;color:var(--muted);">${userData.shiftStart || "08:00"}-${userData.shiftEnd || "20:00"}</div></div>
        ${badge}
      </div>
      ${isRest ? `<div class="alert alert-info">📅 Hoy es tu descanso.</div>` : ""}
      ${userData.isOnline && userData.isPaused ? `<div class="alert alert-warning" style="padding:8px;">⏸️ <strong>${escapeHTML(userData.pauseReason || "Pausa")}</strong> • ${minsSince(userData.pausedAt)} min</div>` : ""}
      <form id="bf" style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap;">
        <div style="flex:1;min-width:120px;"><label>Base efectivo ($)</label><input id="bv" type="number" min="0" value="${userData.currentBase || 0}" required /></div>
        <button class="btn btn-sm btn-accent">${userData.isOnline ? "Actualizar Base" : "🟢 Iniciar Turno"}</button>
        ${userData.isOnline && !userData.isPaused ? `<button type="button" id="bpause" class="btn btn-sm btn-warning">⏸️ Pausar</button>` : ""}
        ${userData.isOnline && userData.isPaused ? `<button type="button" id="bresume" class="btn btn-sm btn-accent">▶️ Volver</button>` : ""}
        ${userData.isOnline ? `<button type="button" id="boff" class="btn btn-sm btn-danger">🔴 Salir</button>` : ""}
      </form></div>`;
    document.getElementById("bf").addEventListener("submit", async (e) => {
      e.preventDefault(); extended = false;
      await updateDoc(doc(db, "users", authUser.uid), { currentBase: Math.max(0, Number(document.getElementById("bv").value) || 0), isOnline: true, isPaused: false, pauseReason: "", pausedAt: null });
      updateQuietGPS(); showToast("🟢 Disponible.", "success");
    });
    document.getElementById("bpause")?.addEventListener("click", openPauseModal);
    document.getElementById("bresume")?.addEventListener("click", async () => { await updateDoc(doc(db, "users", authUser.uid), { isPaused: false, pauseReason: "", pausedAt: null }); updateQuietGPS(); showToast("🟢 ¡Disponible!", "success"); });
    document.getElementById("boff")?.addEventListener("click", openCloseShiftSummary);
  }

  function drawBody() { const bd = document.getElementById("drv-bd"); if (bd) { if (tab === "pedidos") drawOrders(bd); else drawCuts(bd); } }

  function drawOrders(bd) {
    const my = orders.filter((o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino"))
      .sort((a, b) => (toDateObj(a.assignedAt || a.createdAt)?.getTime() || 0) - (toDateObj(b.assignedAt || b.createdAt)?.getTime() || 0));

    bd.innerHTML = my.map((o, i) => {
      const tp = (o.status === "asignado" && !o.arrivedAtPickup) ? o.pickup : o.dropoff;
      const gMaps = `https://www.google.com/maps/dir/?api=1&origin=${o.pickup?.lat},${o.pickup?.lng}&destination=${o.dropoff?.lat},${o.dropoff?.lng}`;
      const waze = `https://waze.com/ul?ll=${tp?.lat},${tp?.lng}&navigate=yes`;
      let mainBtn = `<button class="btn btn-accent btn-full dok" data-id="${o.id}" style="padding:12px;font-size:1rem;">✅ Marcar Entregado</button>`;
      if (o.status === "asignado" && !o.arrivedAtPickup) mainBtn = `<button class="btn btn-primary btn-full darr" data-id="${o.id}" style="padding:12px;font-size:1rem;">📍 Llegué a Recoger (Punto A)</button>`;
      else if (o.status === "asignado" && o.arrivedAtPickup) mainBtn = `<button class="btn btn-info btn-full dway" data-id="${o.id}" style="padding:12px;font-size:1rem;">🚀 Voy en Camino (Punto B)</button>`;

      return `<div class="card">
        <div class="card-title"><span>#${i + 1} • ${escapeHTML(o.clientName)}</span><div><span class="badge badge-dark">${serviceLabel(o.serviceType)}</span> <button class="btn btn-sm btn-outline dv" data-id="${o.id}">👁️</button></div></div>
        <div style="font-size:0.86rem;display:grid;gap:4px;margin-bottom:10px;">
          <div>💵 <strong>Cobrar: ${formatCOP(o.finalPrice)}</strong> (${escapeHTML(o.paymentMethod)}) • ${escapeHTML(o.areaType || "Urbano")}</div>
          ${o.isLargeOrder ? `<div>📦 <strong>Pedido Grande</strong></div>` : ""}
          ${(o.extraStops || 0) > 0 ? `<div>🛑 <strong>Paradas adicionales:</strong> ${o.extraStops}</div>` : ""}
          ${o.changeRequired > 0 ? `<div class="alert alert-warning" style="padding:6px;margin:2px 0;">🪙 <strong>Vueltas de:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
          <div><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")}</div>
          <div><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <a href="${gMaps}" target="_blank" class="btn btn-sm btn-outline" style="text-decoration:none;flex:1;">🗺️ Maps</a>
          <a href="${waze}" target="_blank" class="btn btn-sm btn-outline" style="text-decoration:none;flex:1;">🚙 Waze</a>
          <button class="btn btn-sm btn-primary dc" data-id="${o.id}" style="flex:1;">💬 Chat</button>
        </div>
        ${mainBtn}
        ${userData.isPaused && !o.reliefRequested ? `<button class="btn btn-sm btn-danger btn-full drel" data-id="${o.id}" style="margin-top:8px;">🆘 Pedir Relevo al Gerente</button>` : ""}
        ${o.reliefRequested ? `<div class="alert alert-danger" style="margin-top:8px;padding:7px;">🆘 Relevo solicitado. Espera al Gerente.</div>` : ""}
      </div>`;
    }).join("") || `<div class="card"><p style="text-align:center;color:var(--muted);">Sin servicios asignados.</p></div>`;

    bd.querySelectorAll(".dv").forEach((b) => b.addEventListener("click", () => { const o = orders.find((x) => x.id === b.dataset.id); if (o) openDriverOrderDetail(o); }));
    bd.querySelectorAll(".dc").forEach((b) => b.addEventListener("click", () => openOrderChatModal(b.dataset.id, `#${b.dataset.id.slice(0, 6)}`, "domiciliario", userData.name)));
    bd.querySelectorAll(".darr").forEach((b) => b.addEventListener("click", () => { updateDoc(doc(db, "orders", b.dataset.id), { arrivedAtPickup: true, arrivedAt: serverTimestamp() }); updateQuietGPS(); }));
    bd.querySelectorAll(".dway").forEach((b) => b.addEventListener("click", () => { updateDoc(doc(db, "orders", b.dataset.id), { status: "en_camino", onWayAt: serverTimestamp() }); updateQuietGPS(); }));
    bd.querySelectorAll(".drel").forEach((b) => b.addEventListener("click", async () => { await updateDoc(doc(db, "orders", b.dataset.id), { reliefRequested: true, reliefReason: userData.pauseReason || "Varado", reliefAt: serverTimestamp() }); showToast("🆘 Relevo pedido.", "warning"); }));
    bd.querySelectorAll(".dok").forEach((b) => b.addEventListener("click", async () => {
      const oid = b.dataset.id; setLoading(true, "Finalizando...");
      try {
        await runTransaction(db, async (tx) => {
          const oRef = doc(db, "orders", oid), cRef = doc(db, "companies", userData.companyId), dRef = doc(db, "users", authUser.uid);
          const [oS, cS] = await Promise.all([tx.get(oRef), tx.get(cRef)]);
          const od = oS.data(), cd = cS.data(); if (od.status === "entregado") throw new Error("Ya entregado.");
          let nf = cd.freeOrdersRemaining || 0, nb = cd.balance || 0, comm = 0;
          if (nf > 0) nf--; else { comm = COMMISSION_PER_ORDER; nb -= COMMISSION_PER_ORDER; }
          const pct = cd.driverPct ?? 80;
          tx.update(cRef, { freeOrdersRemaining: nf, balance: nb, isBlocked: nf <= 0 && nb <= MANAGER_BLOCK_LIMIT, updatedAt: serverTimestamp() });
          tx.update(oRef, { status: "entregado", reliefRequested: false, driverPctApplied: pct, driverEarning: Math.round((od.finalPrice || 0) * (pct / 100)), companyEarning: Math.round((od.finalPrice || 0) * ((100 - pct) / 100)), commissionCharged: comm, deliveredAt: serverTimestamp() });
          tx.update(dRef, { lastDeliveredAt: serverTimestamp() });
        });
        await wipeOrderChat(oid); updateQuietGPS(); setLoading(false); showToast("✅ ¡Finalizado!", "success");
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    }));
  }

  function drawCuts(bd) {
    const isCancelView = period === "cancelados";
    const rng = getPeriodRange(isCancelView ? "month" : period);
    const list = orders.filter((o) => {
      if (o.driverId !== authUser.uid) return false;
      if (isCancelView) return o.status === "cancelado";
      if (o.status !== "entregado") return false;
      const d = toDateObj(o.deliveredAt || o.createdAt);
      return d && d >= rng.start && d <= rng.end;
    }).sort((a, b) => (toDateObj(b.deliveredAt || b.cancelledAt || b.createdAt)?.getTime() || 0) - (toDateObj(a.deliveredAt || a.cancelledAt || a.createdAt)?.getTime() || 0));

    const tot = isCancelView ? 0 : list.reduce((s, o) => s + (o.driverEarning || 0), 0);

    bd.innerHTML = `<div class="card">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        <button class="btn btn-sm ${period === "today" ? "btn-primary" : "btn-outline"} dp" data-p="today">🌙 Noche</button>
        <button class="btn btn-sm ${period === "quincena" ? "btn-primary" : "btn-outline"} dp" data-p="quincena">📆 Quincenal</button>
        <button class="btn btn-sm ${period === "month" ? "btn-primary" : "btn-outline"} dp" data-p="month">🗓️ Mensual</button>
        <button class="btn btn-sm ${isCancelView ? "btn-danger" : "btn-outline"} dp" data-p="cancelados">❌ Cancelados</button>
      </div>
      ${!isCancelView ? `<div class="stats-grid"><div class="stat-box"><div class="stat-label">Servicios</div><div class="stat-value">${list.length}</div></div><div class="stat-box"><div class="stat-label">Tu Ganancia (%)</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(tot)}</div></div></div>
      <div style="display:flex;gap:6px;margin-bottom:8px;"><button id="dx" class="btn btn-sm btn-accent">📊 Excel</button><button id="dp" class="btn btn-sm btn-primary">🖨️ PDF</button></div>` : `<p style="font-size:0.84rem;color:var(--muted);margin-bottom:8px;">Servicios cancelados asignados a ti (${list.length})</p>`}
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Cliente</th><th>Valor</th>${isCancelView ? `<th>Estado</th>` : `<th>Tu %</th><th>Ganancia ($)</th>`}<th>Ver</th></tr></thead><tbody>
        ${list.map((o) => `<tr><td>${formatDateTime(o.deliveredAt || o.cancelledAt || o.createdAt)}</td><td>${serviceLabel(o.serviceType)}</td><td>${escapeHTML(o.clientName)}</td><td>${formatCOP(o.finalPrice)}</td>${isCancelView ? `<td><span class="badge badge-danger">Cancelado</span></td>` : `<td>${o.driverPctApplied || 80}%</td><td><strong>${formatCOP(o.driverEarning || 0)}</strong></td>`}<td><button class="btn btn-sm btn-outline cv" data-id="${o.id}">👁️</button></td></tr>`).join("") || `<tr><td colspan="7">Vacío</td></tr>`}
      </tbody></table></div></div>`;

    bd.querySelectorAll(".dp").forEach((b) => b.addEventListener("click", () => { period = b.dataset.p; drawCuts(bd); }));
    bd.querySelectorAll(".cv").forEach((b) => b.addEventListener("click", () => { const o = orders.find((x) => x.id === b.dataset.id); if (o) openDriverOrderDetail(o); }));
    if (!isCancelView) {
      const h = ["Fecha", "Tipo", "Cliente", "Valor", "Tu %", "Ganancia"], r = list.map((o) => [formatDateTime(o.deliveredAt || o.createdAt), serviceLabel(o.serviceType), o.clientName, o.finalPrice || 0, `${o.driverPctApplied || 80}%`, o.driverEarning || 0]);
      document.getElementById("dx").addEventListener("click", () => exportTableToExcel(`Corte_${period}_${userData.name}`, "Ganancias", h, r));
      document.getElementById("dp").addEventListener("click", () => printTableReport(`Corte ${period}`, rng.label, h, r, `<strong>Total:</strong> ${formatCOP(tot)}`));
    }
  }
}