import {
  db, cleanPhone, createAuthUserWithoutLogout,
  collection, doc, setDoc, addDoc, updateDoc, deleteDoc, query, where,
  onSnapshot, runTransaction, serverTimestamp,
  COMMISSION_PER_ORDER, MANAGER_BLOCK_LIMIT,
  formatCOP, escapeHTML, showToast, setLoading, openModal, closeModal,
  formatDateTime, toDateObj, getPeriodRange, requestNotificationPermission,
  notifyUser, setupWakeLockButton, openOrderChatModal, wipeOrderChat,
  exportTableToExcel, printTableReport, createVillavoMap, searchAddressVillavo
} from "./core.js";
import {
  showCompanyQRModal, distKm, evaluateZonePricing, serviceLabel,
  getSavedPlaces, saveClientPlace, deleteClientPlace
} from "./portals.js";

const DAYS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

function pastShiftEnd(s = "08:00", e = "20:00") {
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = s.split(":").map(Number), [eh, em] = e.split(":").map(Number);
  const start = sh * 60 + sm, end = eh * 60 + em;
  return end > start ? nm >= end : nm >= end && nm < start;
}

// =======================================================
// 1. PANEL GERENTE
// =======================================================
let unsubMgr = [];

export function initManagerPanel(authUser, userData) {
  const container = document.getElementById("app-content"), companyId = userData.companyId;
  const mgrPlacesKey = `domisaas_mgr_places_${companyId}`;
  requestNotificationPermission();

  let activeTab = "despacho", company = null, orders = [], drivers = [], clients = [], zones = [], portals = [], myReqs = [];
  let knownPending = new Set(), initLoad = false, autoLock = false;

  container.innerHTML = `<div id="mgr-head"></div><div id="mgr-alert"></div>
    <div class="tabs">
      <button class="tab-btn active" data-tab="despacho">🛵 Despacho</button>
      <button class="tab-btn" data-tab="sectores">🗺️ Sectores</button>
      <button class="tab-btn" data-tab="recargar">💳 Recargar</button>
      <button class="tab-btn" data-tab="nuevo">➕ Pedido</button>
      <button class="tab-btn" data-tab="domis">👥 Domis</button>
      <button class="tab-btn" data-tab="clientes">📒 Clientes</button>
      <button class="tab-btn" data-tab="cortes">📊 Cortes</button>
    </div><div id="mgr-body"></div>`;

  const tabs = container.querySelectorAll(".tab-btn");
  tabs.forEach((b) => b.addEventListener("click", () => { tabs.forEach((x) => x.classList.remove("active")); b.classList.add("active"); activeTab = b.dataset.tab; drawTab(); }));

  unsubMgr.forEach((u) => u && u());
  unsubMgr = [
    onSnapshot(doc(db, "companies", companyId), (s) => { if (s.exists()) { company = { id: s.id, ...s.data() }; drawHead(); if (activeTab === "despacho" || activeTab === "cortes") drawTab(); runAuto(); } }),
    onSnapshot(query(collection(db, "company_zones"), where("companyId", "==", companyId)), (s) => { zones = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "sectores") drawTab(); }),
    onSnapshot(collection(db, "payment_portals"), (s) => { portals = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.active !== false); if (activeTab === "recargar") drawTab(); }),
    onSnapshot(query(collection(db, "recharge_requests"), where("companyId", "==", companyId)), (s) => {
      myReqs = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      if (activeTab === "recargar") drawTab();
    }),
    onSnapshot(query(collection(db, "users"), where("companyId", "==", companyId)), (s) => { drivers = s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((u) => u.role === "domiciliario"); if (activeTab === "domis" || activeTab === "despacho") drawTab(); runAuto(); }),
    onSnapshot(query(collection(db, "clients"), where("companyId", "==", companyId)), (s) => { clients = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "clientes") drawTab(); }),
    onSnapshot(query(collection(db, "orders"), where("companyId", "==", companyId)), (s) => {
      orders = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      const pend = orders.filter((o) => o.status === "pendiente");
      if (initLoad && pend.some((o) => !knownPending.has(o.id))) notifyUser("🔔 Nuevo Pedido", "Entró una solicitud.", true);
      knownPending = new Set(pend.map((o) => o.id)); initLoad = true;
      if (activeTab === "despacho" || activeTab === "cortes") drawTab();
      runAuto();
    })
  ];

  const isBlocked = () => company && (company.isBlocked || ((company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= MANAGER_BLOCK_LIMIT));

  function drawHead() {
    const blocked = isBlocked(), low = !blocked && (company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= 0;
    const sizeF = Number(company.largeSizeFee ?? 4000), stopF = Number(company.extraStopFee ?? 3000);
    document.getElementById("mgr-head").innerHTML = `<div class="card" style="padding:12px 16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div><strong>${escapeHTML(company.name)}</strong><div style="font-size:0.8rem;color:var(--muted);">Saldo: <strong>${formatCOP(company.balance || 0)}</strong> • Gratis: ${company.freeOrdersRemaining || 0}/25 • % Domis: ${company.driverPct ?? 80}%<br/>Recargos: Tamaño ${formatCOP(sizeF)} • Parada ${formatCOP(stopF)}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;"><button id="mgr-wake" class="btn btn-sm btn-outline">💡 Pantalla: OFF</button><button id="mgr-qr" class="btn btn-sm btn-primary">📱 QR</button><button id="mgr-pct" class="btn btn-sm btn-outline">⚙️ Tarifas / %</button></div>
      </div></div>`;
    document.getElementById("mgr-alert").innerHTML = blocked ? `<div class="alert alert-danger">🚫 BLOQUEADA (-$5.000). Ve a <strong>💳 Recargar</strong>.</div>` : low ? `<div class="alert alert-warning">⚠️ Saldo en $0 o negativo. Recarga pronto.</div>` : "";
    setupWakeLockButton("mgr-wake");
    document.getElementById("mgr-qr").addEventListener("click", () => showCompanyQRModal(companyId, company.name));
    document.getElementById("mgr-pct").addEventListener("click", () => {
      openModal("Configurar % y Recargos", `<form id="pct-f">
        <div class="form-group"><label>% Conductores</label><input id="pct-v" type="number" min="1" max="99" value="${company.driverPct ?? 80}" required /></div>
        <div class="form-group"><label>Recargo Tamaño Grande ($)</label><input id="pct-sz" type="number" min="0" step="500" value="${sizeF}" required /></div>
        <div class="form-group"><label>Recargo por Parada ($)</label><input id="pct-st" type="number" min="0" step="500" value="${stopF}" required /></div>
        <button class="btn btn-accent btn-full">Guardar</button></form>`);
      document.getElementById("pct-f").addEventListener("submit", async (e) => {
        e.preventDefault();
        await updateDoc(doc(db, "companies", companyId), { driverPct: Number(document.getElementById("pct-v").value), largeSizeFee: Math.max(0, Number(document.getElementById("pct-sz").value) || 0), extraStopFee: Math.max(0, Number(document.getElementById("pct-st").value) || 0) });
        closeModal(); showToast("Tarifas guardadas.", "success");
      });
    });
  }

  async function runAuto() {
    if (!company || !company.autoAssign || isBlocked() || autoLock) return;
    const pend = orders.filter((o) => o.status === "pendiente"), today = new Date().getDay();
    const baseElig = drivers.filter((d) => d.active !== false && d.isOnline && !(d.restDays || []).includes(today));
    if (!pend.length || !baseElig.length) return;
    autoLock = true;
    try {
      for (const o of [...pend].reverse()) {
        const elig = baseElig.filter((d) => o.serviceType === "mascotas" ? d.canPets : o.serviceType === "personas" ? d.canPeople : true);
        if (!elig.length) continue;
        const chosen = elig.map((d) => ({ d, cnt: orders.filter((x) => x.driverId === d.id && (x.status === "asignado" || x.status === "en_camino")).length, km: d.lastLat && o.pickup?.lat ? distKm(d.lastLat, d.lastLng, o.pickup.lat, o.pickup.lng) : 999, free: toDateObj(d.lastDeliveredAt)?.getTime() || 0 })).sort((a, b) => a.cnt - b.cnt || a.km - b.km || a.free - b.free)[0].d;
        await updateDoc(doc(db, "orders", o.id), { status: "asignado", driverId: chosen.id, driverName: chosen.name, driverPhone: chosen.phone, assignedAt: serverTimestamp() });
      }
    } catch (_) {}
    autoLock = false;
  }

  function drawTab() {
    const body = document.getElementById("mgr-body"); if (!body) return;
    if (activeTab === "despacho") drawDispatch(body);
    else if (activeTab === "sectores") drawZonesTab(body);
    else if (activeTab === "recargar") drawRechargeTab(body);
    else if (activeTab === "nuevo") drawManualOrder(body);
    else if (activeTab === "domis") drawDrivers(body);
    else if (activeTab === "clientes") drawClients(body);
    else drawReports(body);
  }

  function drawZonesTab(body) {
    let zLat = null, zLng = null, marker = null, circle = null;
    body.innerHTML = `<div class="card"><div class="card-title"><span>🗺️ Mis Sectores</span></div>
      <p style="font-size:0.8rem;color:var(--muted);margin-bottom:8px;">• <strong>Urbano:</strong> mismo sector cobra fijo. Cruce calcula por km.<br/>• <strong>Rural:</strong> cobra ese fijo (o km si es mayor).</p>
      <div style="display:flex;gap:6px;margin-bottom:6px;"><input id="zn-find" placeholder="Buscar barrio..." /><button id="zn-btn" type="button" class="btn btn-sm btn-primary">Buscar</button></div>
      <div id="zn-res" class="search-results hidden"></div><div id="zn-map" class="map-box" style="height:220px;"></div>
      <form id="zn-form">
        <div class="row-2"><div class="form-group"><label>Nombre Sector</label><input id="zn-name" required /></div><div class="form-group"><label>Tipo</label><select id="zn-type"><option value="urban">Urbano</option><option value="rural">Rural</option></select></div></div>
        <div class="row-2"><div class="form-group"><label>Radio (km)</label><input id="zn-rad" type="number" step="0.2" min="0.4" max="20" value="1.5" required /></div><div class="form-group"><label>Fijo ($ mín 8000)</label><input id="zn-price" type="number" min="8000" step="1000" value="8000" required /></div></div>
        <button class="btn btn-accent btn-full">Guardar Sector</button>
      </form></div>
      <div class="card"><div class="card-title"><span>Guardados (${zones.length})</span></div>${zones.map((z) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px;border-bottom:1px solid #e2e8f0;"><div><strong>${escapeHTML(z.name)}</strong> <span class="badge ${z.zoneType === "rural" ? "badge-warning" : "badge-success"}">${z.zoneType}</span> • ${z.radiusKm} km • <strong>${formatCOP(z.fixedPrice)}</strong></div><button class="btn btn-sm btn-danger zn-del" data-id="${z.id}">✕</button></div>`).join("") || "Sin sectores."}</div>`;
    const L = window.L, zMap = L.map("zn-map").setView([4.142, -73.6266], 12);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OSM" }).addTo(zMap);
    setTimeout(() => zMap.invalidateSize(), 250);
    zones.forEach((z) => L.circle([z.lat, z.lng], { radius: (z.radiusKm || 1) * 1000, color: z.zoneType === "rural" ? "#f59e0b" : "#10b981", fillOpacity: 0.15 }).addTo(zMap));
    const drawPrev = () => {
      if (zLat === null) return;
      const rad = Math.max(0.4, Number(document.getElementById("zn-rad").value) || 1.5), col = document.getElementById("zn-type").value === "rural" ? "#f59e0b" : "#10b981";
      if (marker) zMap.removeLayer(marker); if (circle) zMap.removeLayer(circle);
      marker = L.marker([zLat, zLng]).addTo(zMap); circle = L.circle([zLat, zLng], { radius: rad * 1000, color: col, dashArray: "5,5", fillOpacity: 0.25 }).addTo(zMap);
    };
    zMap.on("click", (e) => { zLat = e.latlng.lat; zLng = e.latlng.lng; drawPrev(); });
    document.getElementById("zn-rad").addEventListener("input", drawPrev);
    document.getElementById("zn-type").addEventListener("change", drawPrev);
    document.getElementById("zn-btn").addEventListener("click", async () => {
      const rb = document.getElementById("zn-res"); rb.classList.remove("hidden");
      const items = await searchAddressVillavo(document.getElementById("zn-find").value);
      rb.innerHTML = items.map((it, i) => `<div class="search-item" data-i="${i}">📍 ${escapeHTML(it.label)}</div>`).join("") || `<div class="search-item">Toca mapa.</div>`;
      rb.querySelectorAll(".search-item").forEach((el) => el.addEventListener("click", () => { const ch = items[Number(el.dataset.i)]; if (!ch) return; zLat = ch.lat; zLng = ch.lng; zMap.setView([zLat, zLng], 14); drawPrev(); rb.classList.add("hidden"); }));
    });
    document.getElementById("zn-form").addEventListener("submit", async (e) => {
      e.preventDefault(); if (zLat === null) return showToast("Toca el mapa.", "warning");
      await addDoc(collection(db, "company_zones"), { companyId, name: document.getElementById("zn-name").value.trim(), zoneType: document.getElementById("zn-type").value, radiusKm: Number(document.getElementById("zn-rad").value), fixedPrice: Math.max(8000, Number(document.getElementById("zn-price").value)), lat: zLat, lng: zLng, createdAt: serverTimestamp() });
      showToast("Sector guardado.", "success");
    });
    body.querySelectorAll(".zn-del").forEach((b) => b.addEventListener("click", () => deleteDoc(doc(db, "company_zones", b.dataset.id))));
  }

  function drawRechargeTab(body) {
    body.innerHTML = `<div class="card"><div class="card-title"><span>💳 Solicitar Recarga</span></div>
      ${portals.length === 0 ? `<div class="alert alert-warning">Sin portales configurados.</div>` : `<form id="mrf">
        <div class="form-group"><label>Portal</label><select id="rqp" required><option value="">-- Selecciona --</option>${portals.map((p) => `<option value="${p.id}">${escapeHTML(p.portalLabel)} (${escapeHTML(p.bankMethod)})</option>`).join("")}</select></div>
        <div id="rqb" class="alert alert-info hidden"></div>
        <div class="row-2"><div class="form-group"><label>Monto ($)</label><input id="rqa" type="number" min="1000" step="500" required /></div><div class="form-group"><label>Referencia</label><input id="rqr" required /></div></div>
        <button class="btn btn-accent btn-full">Enviar Solicitud</button></form>`}</div>
      <div class="card"><div class="card-title"><span>Mis Solicitudes</span></div>${myReqs.map((r) => `<div style="padding:8px;border-bottom:1px solid #e2e8f0;font-size:0.84rem;"><strong>${formatCOP(r.amount)}</strong> • <span class="badge ${r.status === "aprobado" ? "badge-success" : r.status === "rechazado" ? "badge-danger" : "badge-warning"}">${r.status}</span><br/><small>${escapeHTML(r.portalLabel)} • Ref: ${escapeHTML(r.reference)}</small></div>`).join("") || "Vacío"}</div>`;
    const sel = document.getElementById("rqp");
    if (sel) {
      sel.addEventListener("change", () => { const p = portals.find((x) => x.id === sel.value), bx = document.getElementById("rqb"); if (!p) { bx.classList.add("hidden"); return; } bx.classList.remove("hidden"); bx.innerHTML = `🏦 <strong>${escapeHTML(p.portalLabel)}</strong><br/>${escapeHTML(p.bankMethod)}: <strong>${escapeHTML(p.accountInfo)}</strong>`; });
      document.getElementById("mrf").addEventListener("submit", async (e) => {
        e.preventDefault(); const p = portals.find((x) => x.id === sel.value); if (!p) return;
        await addDoc(collection(db, "recharge_requests"), { companyId, companyName: company.name, managerName: userData.name, receiverId: p.ownerId, portalLabel: p.portalLabel, amount: Number(document.getElementById("rqa").value), reference: document.getElementById("rqr").value.trim(), status: "pendiente", createdAt: serverTimestamp() });
        e.target.reset(); document.getElementById("rqb").classList.add("hidden"); showToast("Solicitud enviada.", "success");
      });
    }
  }

  function drawDispatch(body) {
    if (!company) return;
    const active = orders.filter((o) => o.status !== "entregado" && o.status !== "cancelado"), blocked = isBlocked();
    const sizeF = Number(company.largeSizeFee ?? 4000), stopF = Number(company.extraStopFee ?? 3000);
    body.innerHTML = `<div class="card"><div class="switch-row"><div><strong>⚡ Modo Automático</strong><div style="font-size:0.78rem;color:var(--muted);">Asigna según cercanía y servicio.</div></div><button id="ma" class="btn btn-sm ${company.autoAssign ? "btn-accent" : "btn-outline"}">${company.autoAssign ? "ON" : "OFF"}</button></div></div>
      <div class="card"><div class="card-title"><span>Activos (${active.length})</span></div>${active.map((o) => {
        const drv = drivers.find((d) => d.id === o.driverId);
        const bw = drv && (o.changeRequired || 0) > 0 && (drv.currentBase || 0) < o.changeRequired ? `<div class="alert alert-warning" style="padding:6px;margin:4px 0;">⚠️ Base baja: vueltas ${formatCOP(o.changeRequired)} y ${escapeHTML(drv.name)} tiene ${formatCOP(drv.currentBase || 0)}.</div>` : "";
        const elig = drivers.filter((d) => d.active !== false && (o.serviceType === "mascotas" ? d.canPets : o.serviceType === "personas" ? d.canPeople : true));
        return `<div style="border:1px solid #cbd5e1;border-radius:10px;padding:10px;margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;"><strong>#${o.id.slice(0, 6)} • ${escapeHTML(o.clientName)} (${escapeHTML(o.clientPhone)})</strong><div><span class="badge badge-dark">${serviceLabel(o.serviceType)}</span> <span class="badge badge-info">${o.status}</span></div></div>
          <div style="font-size:0.82rem;color:var(--muted);margin:4px 0;">${o.distanceKm} km • ${escapeHTML(o.areaType || "Urbano")} • ${escapeHTML(o.paymentMethod)} ${o.changeRequired > 0 ? `• Vueltas: ${formatCOP(o.changeRequired)}` : ""}</div>
          ${o.isLargeOrder || (o.extraStops || 0) > 0 ? `<div style="margin:4px 0;">${o.isLargeOrder ? `<span class="badge badge-warning">📦 Grande (+${formatCOP(o.sizeCharge || 0)})</span>` : ""} ${(o.extraStops || 0) > 0 ? `<span class="badge badge-warning">🛑 ${o.extraStops} Parada(s) (+${formatCOP(o.stopsCharge || 0)})</span>` : ""}</div>` : ""}
          <div style="font-size:0.83rem;"><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")}<br/><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")}<br/><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin:8px 0;"><strong>Valor: ${formatCOP(o.finalPrice)}</strong>
            <div style="display:flex;gap:4px;"><button class="btn btn-sm btn-primary mc" data-id="${o.id}">💬</button><button class="btn btn-sm btn-warning mr" data-id="${o.id}">➕ Recargo</button><button class="btn btn-sm btn-outline ml" data-id="${o.id}">💲 Bajar</button><button class="btn btn-sm btn-danger mx" data-id="${o.id}">✕</button></div>
          </div>${bw}
          <div style="display:flex;gap:6px;"><select id="sel-${o.id}" style="flex:1;" ${blocked ? "disabled" : ""}><option value="">-- Conductor --</option>${elig.map((d) => `<option value="${d.id}" ${o.driverId === d.id ? "selected" : ""}>${escapeHTML(d.name)} (${escapeHTML(d.phone)}) ${d.isOnline ? "🟢" : "⚫"} • Base ${formatCOP(d.currentBase || 0)}</option>`).join("")}</select><button class="btn btn-sm btn-primary ma" data-id="${o.id}" ${blocked ? "disabled" : ""}>Asignar</button></div>
        </div>`;
      }).join("") || `<p style="color:var(--muted);">Sin servicios activos.</p>`}</div>`;

    document.getElementById("ma").addEventListener("click", () => updateDoc(doc(db, "companies", companyId), { autoAssign: !company.autoAssign }));
    body.querySelectorAll(".mc").forEach((b) => b.addEventListener("click", () => openOrderChatModal(b.dataset.id, `#${b.dataset.id.slice(0, 6)}`, "gerente", userData.name)));
    body.querySelectorAll(".ma").forEach((b) => b.addEventListener("click", async () => {
      const drv = drivers.find((d) => d.id === document.getElementById(`sel-${b.dataset.id}`).value);
      if (!drv) return showToast("Elige conductor.", "warning");
      await updateDoc(doc(db, "orders", b.dataset.id), { status: "asignado", driverId: drv.id, driverName: drv.name, driverPhone: drv.phone, assignedAt: serverTimestamp() });
    }));
    body.querySelectorAll(".mr").forEach((b) => b.addEventListener("click", () => {
      const o = orders.find((x) => x.id === b.dataset.id), baseP = o.baseCalculatedPrice ?? Math.max(8000, (o.calculatedPrice || 8000) - (o.sizeCharge || 0) - (o.stopsCharge || 0));
      openModal(`Recargos • #${o.id.slice(0, 6)}`, `<p style="font-size:0.84rem;margin-bottom:8px;">Base recorrido: <strong>${formatCOP(baseP)}</strong></p><form id="rof">
        ${o.serviceType !== "personas" ? `<div class="form-group"><label class="day-chip"><input type="checkbox" id="rlg" ${o.isLargeOrder ? "checked" : ""} /> 📦 Tamaño Grande</label><input id="rszv" type="number" min="0" value="${o.isLargeOrder ? (o.sizeCharge ?? sizeF) : sizeF}" style="margin-top:6px;" /></div>` : ""}
        <div class="row-2"><div class="form-group"><label>🛑 Paradas</label><select id="rst">${[0, 1, 2, 3, 4].map((n) => `<option value="${n}" ${(o.extraStops || 0) === n ? "selected" : ""}>${n}</option>`).join("")}</select></div><div class="form-group"><label>Valor/parada</label><input id="rstv" type="number" min="0" value="${o.extraStops > 0 ? Math.round((o.stopsCharge || 0) / o.extraStops) : stopF}" /></div></div>
        <div id="rop" class="alert alert-success" style="font-weight:800;"></div><button class="btn btn-accent btn-full">Aplicar</button></form>`);
      const lg = document.getElementById("rlg"), szv = document.getElementById("rszv"), st = document.getElementById("rst"), stv = document.getElementById("rstv"), pr = document.getElementById("rop");
      const calcR = () => { const isL = lg ? lg.checked : false, sc = isL ? Math.max(0, Number(szv.value) || 0) : 0, stops = Number(st.value) || 0, stc = stops * Math.max(0, Number(stv.value) || 0), tot = baseP + sc + stc; pr.textContent = `Total: ${formatCOP(tot)}`; return { isL, sc, stops, stc, tot }; };
      [lg, szv, st, stv].forEach((x) => x && x.addEventListener("input", calcR)); calcR();
      document.getElementById("rof").addEventListener("submit", async (e) => { e.preventDefault(); const { isL, sc, stops, stc, tot } = calcR(); await updateDoc(doc(db, "orders", o.id), { baseCalculatedPrice: baseP, isLargeOrder: isL, extraStops: stops, sizeCharge: sc, stopsCharge: stc, calculatedPrice: tot, finalPrice: tot }); closeModal(); });
    }));
    body.querySelectorAll(".ml").forEach((b) => b.addEventListener("click", () => {
      const o = orders.find((x) => x.id === b.dataset.id);
      openModal("Rebajar Precio", `<form id="lf"><input id="lv" type="number" min="1000" max="${o.calculatedPrice}" value="${o.finalPrice}" required /><button class="btn btn-accent btn-full" style="margin-top:8px;">Guardar</button></form>`);
      document.getElementById("lf").addEventListener("submit", async (e) => { e.preventDefault(); const v = Number(document.getElementById("lv").value); if (v > o.calculatedPrice) return showToast("No puedes subirlo.", "danger"); await updateDoc(doc(db, "orders", o.id), { finalPrice: v }); closeModal(); });
    }));
    body.querySelectorAll(".mx").forEach((b) => b.addEventListener("click", async () => { if (confirm("¿Cancelar?")) { await updateDoc(doc(db, "orders", b.dataset.id), { status: "cancelado" }); await wipeOrderChat(b.dataset.id); } }));
  }

  function drawManualOrder(body) {
    if (isBlocked()) { body.innerHTML = `<div class="alert alert-danger">Cuenta bloqueada.</div>`; return; }
    let rawQuote = null, quote = null;
    const sizeF = Number(company?.largeSizeFee ?? 4000), stopF = Number(company?.extraStopFee ?? 3000);
    body.innerHTML = `<div class="card">
      <div class="card-title"><span>➕ Pedido Manual</span><button id="m-mgp" type="button" class="btn btn-sm btn-outline">⭐ Tiendas/Ubic.</button></div>
      <div class="form-group"><label>Servicio</label><select id="m-srv"><option value="domicilio">📦 Domicilio</option><option value="mascotas">🐾 Mascotas</option><option value="personas">🛵 Personas</option></select></div>
      <div class="form-group"><label>Negocio / Cliente Registrado</label><select id="m-cli"><option value="">-- Nuevo --</option>${clients.map((c) => `<option value="${c.id}">${escapeHTML(c.name)} (${escapeHTML(c.phone)})${c.pickupLat ? " 📍" : ""}</option>`).join("")}</select></div>
      <div class="row-2"><div class="form-group"><label>Teléfono</label><input id="m-tel" type="tel" /></div><div class="form-group"><label>Nombre</label><input id="m-nom" /></div></div>
      <div style="display:flex;gap:6px;margin-bottom:4px;"><select id="ms-a" style="flex:1;"></select><button id="msv-a" type="button" class="btn btn-sm btn-outline">💾 A</button></div>
      <div style="display:flex;gap:6px;margin-bottom:4px;"><select id="ms-b" style="flex:1;"></select><button id="msv-b" type="button" class="btn btn-sm btn-outline">💾 B</button></div>
      <div style="display:flex;gap:6px;margin-bottom:6px;"><input id="m-sa" placeholder="Buscar A..." /><button id="m-ba" class="btn btn-sm btn-primary">A</button><input id="m-sb" placeholder="Buscar B..." /><button id="m-bb" class="btn btn-sm btn-danger">B</button></div>
      <div id="m-res" class="search-results hidden"></div>
      <div style="display:flex;gap:6px;margin-bottom:6px;"><button id="mp-a" class="btn btn-sm btn-accent" style="flex:1;">Pin A</button><button id="mp-b" class="btn btn-sm btn-outline" style="flex:1;">Pin B</button></div>
      <div id="mgr-map" class="map-box"></div><div id="m-q" class="alert alert-info">Marca A y B</div>
      <div class="form-group"><label>Detalle</label><input id="m-det" /></div>
      <div class="row-2"><div class="form-group"><label>Pago</label><select id="m-pay"><option>Efectivo</option><option>Transferencia</option></select></div><div class="form-group"><label>Vueltas ($)</label><input id="m-chg" type="number" value="0" /></div></div>
      <button id="m-go" class="btn btn-accent btn-full" disabled>Continuar y Confirmar</button></div>`;

    const refPlaces = () => {
      const opts = getSavedPlaces(mgrPlacesKey).map((p) => `<option value="${p.id}">${p.kind === "tienda" ? "🏪" : "🏠"} ${escapeHTML(p.name)}</option>`).join("");
      document.getElementById("ms-a").innerHTML = `<option value="">⭐ Tienda/Ubicación A...</option>${opts}`;
      document.getElementById("ms-b").innerHTML = `<option value="">⭐ Tienda/Ubicación B...</option>${opts}`;
    };
    refPlaces();

    const updQ = () => {
      const box = document.getElementById("m-q"), btn = document.getElementById("m-go");
      if (!rawQuote || !rawQuote.ready) { quote = null; btn.disabled = true; return; }
      const sT = document.getElementById("m-srv").value, res = evaluateZonePricing(rawQuote.pointA, rawQuote.pointB, rawQuote.finalPrice, zones, sT, rawQuote.distanceKm);
      quote = { ...rawQuote, ...res }; btn.disabled = false; box.className = "alert alert-success";
      box.innerHTML = `${serviceLabel(sT)} • ${res.areaType} (${rawQuote.distanceKm} km) • Base: <strong>${formatCOP(res.finalPrice)}</strong>`;
    };
    const mc = createVillavoMap("mgr-map", (q) => { rawQuote = q; updQ(); });
    document.getElementById("m-srv").addEventListener("change", updQ);
    document.getElementById("mp-a").addEventListener("click", () => mc.setMode("A"));
    document.getElementById("mp-b").addEventListener("click", () => mc.setMode("B"));

    const pickS = (w, id) => { const p = getSavedPlaces(mgrPlacesKey).find((x) => x.id === id); if (!p) return; mc.setPoint(w, p.lat, p.lng, p.address || p.name); document.getElementById(w === "A" ? "m-sa" : "m-sb").value = p.address || p.name; };
    document.getElementById("ms-a").addEventListener("change", (e) => pickS("A", e.target.value));
    document.getElementById("ms-b").addEventListener("change", (e) => pickS("B", e.target.value));
    const saveM = (w) => {
      const pt = mc.getPoints()[w === "A" ? "pointA" : "pointB"]; if (!pt) return showToast(`Ubica Pin ${w}.`, "warning");
      openModal(`Guardar ${w}`, `<form id="msf"><div class="form-group"><label>Tipo</label><select id="msk"><option value="tienda">🏪 Tienda</option><option value="ubicacion">🏠 Ubicación</option></select></div><div class="form-group"><label>Nombre</label><input id="msn" required /></div><button class="btn btn-accent btn-full">Guardar</button></form>`);
      document.getElementById("msf").addEventListener("submit", (e) => { e.preventDefault(); saveClientPlace({ kind: document.getElementById("msk").value, name: document.getElementById("msn").value.trim(), lat: pt.lat, lng: pt.lng, address: document.getElementById(w === "A" ? "m-sa" : "m-sb").value || pt.address }, mgrPlacesKey); refPlaces(); closeModal(); showToast("Guardada.", "success"); });
    };
    document.getElementById("msv-a").addEventListener("click", () => saveM("A"));
    document.getElementById("msv-b").addEventListener("click", () => saveM("B"));
    document.getElementById("m-mgp").addEventListener("click", () => {
      const drawMM = () => {
        openModal("⭐ Tiendas/Ubicaciones", getSavedPlaces(mgrPlacesKey).map((p) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0;"><span>${p.kind === "tienda" ? "🏪" : "🏠"} <strong>${escapeHTML(p.name)}</strong></span><button class="btn btn-sm btn-danger mdp" data-id="${p.id}">🗑️</button></div>`).join("") || "Sin guardadas.");
        document.querySelectorAll(".mdp").forEach((b) => b.addEventListener("click", () => { deleteClientPlace(b.dataset.id, mgrPlacesKey); refPlaces(); drawMM(); }));
      };
      drawMM();
    });

    document.getElementById("m-cli").addEventListener("change", (e) => {
      const c = clients.find((x) => x.id === e.target.value); if (!c) return;
      document.getElementById("m-tel").value = c.phone || ""; document.getElementById("m-nom").value = c.name || "";
      if (c.pickupLat && c.pickupLng) { mc.setPoint("A", c.pickupLat, c.pickupLng, c.pickupAddress || c.name); document.getElementById("m-sa").value = c.pickupAddress || c.name; mc.setMode("B"); }
    });
    async function find(w, inId) {
      const rb = document.getElementById("m-res"); rb.classList.remove("hidden");
      const items = await searchAddressVillavo(document.getElementById(inId).value);
      rb.innerHTML = items.map((it, i) => `<div class="search-item" data-i="${i}">📍 ${escapeHTML(it.label)}</div>`).join("") || `<div class="search-item">Sin resultados</div>`;
      rb.querySelectorAll(".search-item").forEach((el) => el.addEventListener("click", () => { const ch = items[Number(el.dataset.i)]; if (!ch) return; mc.setPoint(w, ch.lat, ch.lng, ch.label); document.getElementById(inId).value = ch.label; rb.classList.add("hidden"); }));
    }
    document.getElementById("m-ba").addEventListener("click", () => find("A", "m-sa"));
    document.getElementById("m-bb").addEventListener("click", () => find("B", "m-sb"));

    document.getElementById("m-go").addEventListener("click", () => {
      const p = cleanPhone(document.getElementById("m-tel").value), n = document.getElementById("m-nom").value.trim(), d = document.getElementById("m-det").value.trim();
      if (p.length < 7 || !n || !d || !quote) return showToast("Completa todo.", "warning");
      const sT = quote.serviceType || "domicilio", baseP = quote.finalPrice, askSz = sT !== "personas";
      openModal(`Tamaño y Paradas • ${serviceLabel(sT)}`, `<form id="mgmf">
        ${askSz ? `<div class="form-group"><label>¿Tamaño grande?</label><select id="mmsz"><option value="0">No</option><option value="1">Sí (+${formatCOP(sizeF)})</option></select></div>` : ""}
        <div class="form-group"><label>Paradas adicionales</label><select id="mmst"><option value="0">0</option><option value="1">1 (+${formatCOP(stopF)})</option><option value="2">2 (+${formatCOP(stopF * 2)})</option><option value="3">3 (+${formatCOP(stopF * 3)})</option></select></div>
        <div id="mmtot" class="alert alert-success" style="font-weight:800;">Total: ${formatCOP(baseP)}</div><button class="btn btn-accent btn-full">Crear Servicio</button></form>`);
      const sz = document.getElementById("mmsz"), st = document.getElementById("mmst"), totEl = document.getElementById("mmtot");
      const calcM = () => { const isL = sz ? sz.value === "1" : false, stops = Number(st.value) || 0, sc = isL ? sizeF : 0, stc = stops * stopF, tot = baseP + sc + stc; totEl.textContent = `Total: ${formatCOP(tot)}`; return { isL, stops, sc, stc, tot }; };
      if (sz) sz.addEventListener("change", calcM); st.addEventListener("change", calcM);
      document.getElementById("mgmf").addEventListener("submit", async (e) => {
        e.preventDefault(); const { isL, stops, sc, stc, tot } = calcM(); closeModal();
        await addDoc(collection(db, "orders"), {
          companyId, clientPhone: p, clientName: n, isRegisteredClient: false, serviceType: sT,
          pickup: { lat: quote.pointA.lat, lng: quote.pointA.lng, address: document.getElementById("m-sa").value || quote.pointA.address, note: "" },
          dropoff: { lat: quote.pointB.lat, lng: quote.pointB.lng, address: document.getElementById("m-sb").value || quote.pointB.address, note: "" },
          distanceKm: quote.distanceKm, baseCalculatedPrice: baseP, isLargeOrder: isL, extraStops: stops, sizeCharge: sc, stopsCharge: stc, calculatedPrice: tot, finalPrice: tot,
          areaType: quote.areaType, specialZoneName: quote.zoneName || "", details: d, paymentMethod: document.getElementById("m-pay").value, changeRequired: Math.max(0, Number(document.getElementById("m-chg").value) || 0),
          status: "pendiente", driverId: null, driverName: "", driverPhone: "", createdAt: serverTimestamp()
        });
        showToast("Servicio creado.", "success"); activeTab = "despacho"; tabs.forEach((x) => x.classList.toggle("active", x.dataset.tab === "despacho")); drawTab();
      });
    });
  }

  function drawDrivers(body) {
    body.innerHTML = `<div class="card"><div class="card-title"><span>➕ Nuevo Conductor</span></div><form id="df">
      <div class="row-2"><div class="form-group"><label>Nombre</label><input id="dn" required /></div><div class="form-group"><label>Teléfono</label><input id="dt" type="tel" required /></div></div>
      <div class="row-2"><div class="form-group"><label>Clave (mín. 6)</label><input id="dp" minlength="6" required /></div><div class="form-group"><label>Placa</label><input id="dpl" /></div></div>
      <div class="row-2"><div class="form-group"><label>Entrada</label><input id="ds" type="time" value="08:00" /></div><div class="form-group"><label>Salida</label><input id="de" type="time" value="20:00" /></div></div>
      <div style="display:flex;gap:8px;margin-bottom:8px;"><label class="day-chip"><input type="checkbox" id="dpe" /> 🐾 Mascotas</label><label class="day-chip"><input type="checkbox" id="dpo" /> 🛵 Personas</label></div>
      <div class="days-grid" id="dr">${DAYS.map((x, i) => `<label class="day-chip"><input type="checkbox" value="${i}" ${i === 0 ? "checked" : ""}/>${x}</label>`).join("")}</div>
      <button class="btn btn-accent btn-full" style="margin-top:10px;">Crear</button></form></div>
      <div class="card"><div class="card-title"><span>Conductores (${drivers.length})</span></div>${drivers.map((d) => `<div style="border-bottom:1px solid #e2e8f0;padding:8px 0;"><strong>${escapeHTML(d.name)}</strong> (${escapeHTML(d.phone)}) ${d.isOnline ? "🟢" : "⚫"} 📦${d.canPets ? "🐾" : ""}${d.canPeople ? "🛵" : ""}<br/><small>${d.shiftStart || "08:00"}-${d.shiftEnd || "20:00"} • Base ${formatCOP(d.currentBase || 0)}</small><div style="display:flex;gap:6px;margin-top:4px;"><button class="btn btn-sm btn-primary ded" data-id="${d.id}">⏰ Horario/Serv.</button><button class="btn btn-sm btn-outline dtg" data-id="${d.id}" data-a="${d.active !== false}">${d.active !== false ? "Desactivar" : "Activar"}</button></div></div>`).join("")}</div>`;
    document.getElementById("df").addEventListener("submit", async (e) => {
      e.preventDefault(); const tel = cleanPhone(document.getElementById("dt").value); setLoading(true, "Creando...");
      try { const uid = await createAuthUserWithoutLogout(tel, document.getElementById("dp").value); await setDoc(doc(db, "users", uid), { name: document.getElementById("dn").value.trim(), phone: tel, plate: document.getElementById("dpl").value.trim(), role: "domiciliario", companyId, active: true, isOnline: false, currentBase: 0, canPets: document.getElementById("dpe").checked, canPeople: document.getElementById("dpo").checked, shiftStart: document.getElementById("ds").value, shiftEnd: document.getElementById("de").value, restDays: Array.from(document.querySelectorAll("#dr input:checked")).map((c) => Number(c.value)), lastDeliveredAt: null, createdAt: serverTimestamp() }); setLoading(false); e.target.reset(); showToast("Creado.", "success"); } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });
    body.querySelectorAll(".ded").forEach((b) => b.addEventListener("click", () => {
      const d = drivers.find((x) => x.id === b.dataset.id);
      openModal(`Editar ${d.name}`, `<form id="eds"><div class="row-2"><div class="form-group"><label>Entrada</label><input id="es" type="time" value="${d.shiftStart || "08:00"}"/></div><div class="form-group"><label>Salida</label><input id="ee" type="time" value="${d.shiftEnd || "20:00"}"/></div></div><div style="display:flex;gap:8px;margin-bottom:8px;"><label class="day-chip"><input type="checkbox" id="ep" ${d.canPets ? "checked" : ""}/> 🐾 Mascotas</label><label class="day-chip"><input type="checkbox" id="epe" ${d.canPeople ? "checked" : ""}/> 🛵 Personas</label></div><div class="days-grid" id="er">${DAYS.map((x, i) => `<label class="day-chip"><input type="checkbox" value="${i}" ${(d.restDays || []).includes(i) ? "checked" : ""}/>${x}</label>`).join("")}</div><button class="btn btn-accent btn-full" style="margin-top:10px;">Guardar</button></form>`);
      document.getElementById("eds").addEventListener("submit", async (e) => { e.preventDefault(); await updateDoc(doc(db, "users", d.id), { shiftStart: document.getElementById("es").value, shiftEnd: document.getElementById("ee").value, canPets: document.getElementById("ep").checked, canPeople: document.getElementById("epe").checked, restDays: Array.from(document.querySelectorAll("#er input:checked")).map((c) => Number(c.value)) }); closeModal(); showToast("Actualizado.", "success"); });
    }));
    body.querySelectorAll(".dtg").forEach((b) => b.addEventListener("click", () => updateDoc(doc(db, "users", b.dataset.id), { active: b.dataset.a !== "true", isOnline: false })));
  }

  function drawClients(body) {
    let cLat = null, cLng = null, cMarker = null;
    body.innerHTML = `<div class="card"><div class="card-title"><span>➕ Cliente / Restaurante Frecuente</span></div><form id="cf">
      <div class="row-2"><div class="form-group"><label>Nombre / Local</label><input id="cn" required /></div><div class="form-group"><label>Teléfono</label><input id="ct" type="tel" required /></div></div>
      <div class="form-group"><label>Despacho fijo (Opcional)</label><div style="display:flex;gap:6px;margin-bottom:4px;"><input id="cd" placeholder="Dirección..." /><button id="cfd" type="button" class="btn btn-sm btn-primary">Buscar</button></div><div id="cr" class="search-results hidden"></div><div id="cmap" class="map-box" style="height:180px;"></div></div>
      <button class="btn btn-accent btn-full">Guardar</button></form></div>
      <div class="card"><div class="card-title"><span>Registrados (${clients.length})</span></div>${clients.map((c) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0;"><span><strong>${escapeHTML(c.name)}</strong> (${escapeHTML(c.phone)}) ${c.pickupLat ? "📍" : ""}</span><button class="btn btn-sm btn-danger cdel" data-id="${c.id}">✕</button></div>`).join("")}</div>`;
    const L = window.L, cMap = L.map("cmap").setView([4.142, -73.6266], 13);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OSM" }).addTo(cMap);
    setTimeout(() => cMap.invalidateSize(), 250);
    const setPin = (la, ln) => { cLat = la; cLng = ln; if (cMarker) cMap.removeLayer(cMarker); cMarker = L.marker([la, ln]).addTo(cMap); };
    cMap.on("click", (e) => setPin(e.latlng.lat, e.latlng.lng));
    document.getElementById("cfd").addEventListener("click", async () => {
      const rb = document.getElementById("cr"); rb.classList.remove("hidden");
      const items = await searchAddressVillavo(document.getElementById("cd").value);
      rb.innerHTML = items.map((it, i) => `<div class="search-item" data-i="${i}">📍 ${escapeHTML(it.label)}</div>`).join("") || `<div class="search-item">Toca mapa.</div>`;
      rb.querySelectorAll(".search-item").forEach((el) => el.addEventListener("click", () => { const ch = items[Number(el.dataset.i)]; if (!ch) return; document.getElementById("cd").value = ch.label; cMap.setView([ch.lat, ch.lng], 15); setPin(ch.lat, ch.lng); rb.classList.add("hidden"); }));
    });
    document.getElementById("cf").addEventListener("submit", async (e) => {
      e.preventDefault(); const tel = cleanPhone(document.getElementById("ct").value);
      await setDoc(doc(db, "clients", `${companyId}_${tel}`), { companyId, name: document.getElementById("cn").value.trim(), phone: tel, pickupLat: cLat, pickupLng: cLng, pickupAddress: document.getElementById("cd").value.trim(), createdAt: serverTimestamp() });
      showToast("Guardado.", "success");
    });
    body.querySelectorAll(".cdel").forEach((b) => b.addEventListener("click", () => deleteDoc(doc(db, "clients", b.dataset.id))));
  }

  function drawReports(body) {
    const rT = getPeriodRange("today"), rW = getPeriodRange("week"), deliv = orders.filter((o) => o.status === "entregado");
    const tO = deliv.filter((o) => { const d = toDateObj(o.deliveredAt || o.createdAt); return d && d >= rT.start && d <= rT.end; });
    const wO = deliv.filter((o) => { const d = toDateObj(o.deliveredAt || o.createdAt); return d && d >= rW.start && d <= rW.end; });
    const nMap = {};
    tO.forEach((o) => {
      const k = o.driverId || "x"; if (!nMap[k]) nMap[k] = { name: o.driverName || "-", cnt: 0, gross: 0, dS: 0, cS: 0 };
      const pct = o.driverPctApplied ?? company?.driverPct ?? 80;
      nMap[k].cnt++; nMap[k].gross += o.finalPrice || 0; nMap[k].dS += o.driverEarning ?? Math.round((o.finalPrice || 0) * (pct / 100)); nMap[k].cS += o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100));
    });
    const nRows = Object.values(nMap), wTot = wO.reduce((s, o) => s + (o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - (o.driverPctApplied ?? company?.driverPct ?? 80)) / 100))), 0);
    body.innerHTML = `<div class="card"><div class="card-title"><span>🌙 Corte Noche</span><div><button id="mnx" class="btn btn-sm btn-accent">📊 Excel</button> <button id="mnp" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div>
      <div class="table-wrap"><table><thead><tr><th>Conductor</th><th>Serv.</th><th>Total</th><th>Cond. %</th><th>Emp. %</th></tr></thead><tbody>${nRows.map((r) => `<tr><td>${escapeHTML(r.name)}</td><td>${r.cnt}</td><td>${formatCOP(r.gross)}</td><td>${formatCOP(r.dS)}</td><td><strong>${formatCOP(r.cS)}</strong></td></tr>`).join("") || `<tr><td colspan="5">Vacío</td></tr>`}</tbody></table></div></div>
      <div class="card"><div class="card-title"><span>📅 Corte Semanal (Tu %)</span><div><button id="mwx" class="btn btn-sm btn-accent">📊 Excel</button> <button id="mwp" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div>
      <p style="font-size:0.86rem;margin-bottom:8px;">Ganancia Semanal: <strong>${formatCOP(wTot)}</strong></p>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Cliente</th><th>Cond.</th><th>% Emp</th><th>Ganancia</th></tr></thead><tbody>${wO.map((o) => { const pct = o.driverPctApplied ?? company?.driverPct ?? 80, ce = o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100)); return `<tr><td>${formatDateTime(o.deliveredAt || o.createdAt)}</td><td>${serviceLabel(o.serviceType)}</td><td>${escapeHTML(o.clientName)}</td><td>${escapeHTML(o.driverName)}</td><td>${100 - pct}%</td><td><strong>${formatCOP(ce)}</strong></td></tr>`; }).join("") || `<tr><td colspan="6">Vacío</td></tr>`}</tbody></table></div></div>`;
    const nh = ["Conductor", "Servicios", "Total", "Cond %", "Emp %"], nr = nRows.map((r) => [r.name, r.cnt, r.gross, r.dS, r.cS]);
    document.getElementById("mnx").addEventListener("click", () => exportTableToExcel("Corte_Noche", "Noche", nh, nr));
    document.getElementById("mnp").addEventListener("click", () => printTableReport("Corte Noche", rT.label, nh, nr));
    const wh = ["Fecha", "Tipo", "Cliente", "Conductor", "% Emp", "Ganancia"], wr = wO.map((o) => { const pct = o.driverPctApplied ?? company?.driverPct ?? 80; return [formatDateTime(o.deliveredAt || o.createdAt), serviceLabel(o.serviceType), o.clientName, o.driverName, `${100 - pct}%`, o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100))]; });
    document.getElementById("mwx").addEventListener("click", () => exportTableToExcel("Corte_Semanal", "Semana", wh, wr));
    document.getElementById("mwp").addEventListener("click", () => printTableReport("Corte Semanal", rW.label, wh, wr, `<strong>Total:</strong> ${formatCOP(wTot)}`));
  }
}

// =======================================================
// 2. PANEL CONDUCTOR / DOMICILIARIO
// =======================================================
let unsubDrv = [], shiftTimer = null;

export function initDriverPanel(authUser, initialUser) {
  const container = document.getElementById("app-content");
  requestNotificationPermission();
  let userData = initialUser, orders = [], tab = "pedidos", period = "today", extended = false, knownIds = new Set(), initLoad = false;

  container.innerHTML = `<div id="drv-st"></div><div id="drv-al"></div><div class="tabs"><button class="tab-btn active" data-t="pedidos">🛵 Mis Servicios</button><button class="tab-btn" data-t="cortes">💰 Mis Cortes (%)</button></div><div id="drv-bd"></div>`;
  const tabs = container.querySelectorAll(".tab-btn");
  tabs.forEach((b) => b.addEventListener("click", () => { tabs.forEach((x) => x.classList.remove("active")); b.classList.add("active"); tab = b.dataset.t; drawBody(); }));

  unsubDrv.forEach((u) => u && u()); if (shiftTimer) clearInterval(shiftTimer);
  unsubDrv = [
    onSnapshot(doc(db, "users", authUser.uid), (s) => { if (s.exists()) { userData = s.data(); drawHead(); checkShift(); } }),
    onSnapshot(query(collection(db, "orders"), where("companyId", "==", userData.companyId)), (s) => {
      orders = s.docs.map((d) => ({ id: d.id, ...d.data() }));
      const mine = orders.filter((o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino"));
      if (initLoad && mine.some((o) => !knownIds.has(o.id))) notifyUser("🛵 ¡Nuevo Servicio!", "Tienes un servicio asignado.", true);
      knownIds = new Set(mine.map((o) => o.id)); initLoad = true; checkShift(); drawBody();
    })
  ];
  shiftTimer = setInterval(checkShift, 30000);

  async function checkShift() {
    const al = document.getElementById("drv-al");
    if (!al || !userData.isOnline || !pastShiftEnd(userData.shiftStart, userData.shiftEnd)) { if (al) al.innerHTML = ""; return; }
    const pend = orders.filter((o) => o.status === "pendiente" || o.status === "asignado" || o.status === "en_camino");
    if (pend.length === 0) { await updateDoc(doc(db, "users", authUser.uid), { isOnline: false }); al.innerHTML = ""; showToast("⏰ Turno cerrado.", "info"); }
    else if (!extended) {
      al.innerHTML = `<div class="alert alert-warning">⏰ Pasó tu salida (${userData.shiftEnd}), hay ${pend.length} pendientes. <div style="display:flex;gap:6px;margin-top:6px;"><button id="d-keep" class="btn btn-sm btn-accent">Seguir</button><button id="d-off" class="btn btn-sm btn-danger">Salir</button></div></div>`;
      document.getElementById("d-keep").addEventListener("click", () => { extended = true; al.innerHTML = ""; });
      document.getElementById("d-off").addEventListener("click", () => { updateDoc(doc(db, "users", authUser.uid), { isOnline: false }); al.innerHTML = ""; });
    }
  }

  function drawHead() {
    const isRest = (userData.restDays || []).includes(new Date().getDay());
    document.getElementById("drv-st").innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;"><div><strong>${escapeHTML(userData.name)}</strong> <span class="badge badge-dark">📦${userData.canPets ? "🐾" : ""}${userData.canPeople ? "🛵" : ""}</span><div style="font-size:0.78rem;color:var(--muted);">${userData.shiftStart || "08:00"}-${userData.shiftEnd || "20:00"}</div></div>${userData.isOnline ? `<span class="badge badge-success">EN TURNO</span>` : `<span class="badge badge-dark">OFF</span>`}</div>
      ${isRest ? `<div class="alert alert-info">📅 Hoy es tu descanso.</div>` : ""}
      <form id="bf" style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap;"><div style="flex:1;"><label>Base efectivo ($)</label><input id="bv" type="number" min="0" value="${userData.currentBase || 0}" required /></div><button class="btn btn-sm btn-accent">${userData.isOnline ? "Actualizar Base" : "Iniciar Turno"}</button>${userData.isOnline ? `<button type="button" id="boff" class="btn btn-sm btn-danger">Salir</button>` : ""}</form></div>`;
    document.getElementById("bf").addEventListener("submit", async (e) => {
      e.preventDefault(); extended = false;
      const upd = { currentBase: Math.max(0, Number(document.getElementById("bv").value) || 0), isOnline: true };
      navigator.geolocation?.getCurrentPosition((p) => updateDoc(doc(db, "users", authUser.uid), { ...upd, lastLat: p.coords.latitude, lastLng: p.coords.longitude }), () => updateDoc(doc(db, "users", authUser.uid), upd), { timeout: 3000 });
      if (!navigator.geolocation) await updateDoc(doc(db, "users", authUser.uid), upd);
      showToast("Base guardada.", "success");
    });
    document.getElementById("boff")?.addEventListener("click", () => updateDoc(doc(db, "users", authUser.uid), { isOnline: false }));
  }

  function drawBody() { const bd = document.getElementById("drv-bd"); if (bd) { if (tab === "pedidos") drawOrders(bd); else drawCuts(bd); } }

  function drawOrders(bd) {
    const my = orders.filter((o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino")).sort((a, b) => (toDateObj(a.assignedAt || a.createdAt)?.getTime() || 0) - (toDateObj(b.assignedAt || b.createdAt)?.getTime() || 0));
    bd.innerHTML = my.map((o, i) => `<div class="card">
      <div class="card-title"><span>#${i + 1} • ${escapeHTML(o.clientName)}</span><div><span class="badge badge-dark">${serviceLabel(o.serviceType)}</span> <span class="badge badge-info">${o.status}</span></div></div>
      <div style="font-size:0.85rem;display:grid;gap:4px;margin-bottom:8px;">
        <div>💵 <strong>Cobrar: ${formatCOP(o.finalPrice)}</strong> (${escapeHTML(o.paymentMethod)}) • ${escapeHTML(o.areaType || "Urbano")}</div>
        ${o.isLargeOrder ? `<div>📦 <strong>Pedido Grande</strong></div>` : ""}
        ${(o.extraStops || 0) > 0 ? `<div>🛑 <strong>Paradas adicionales:</strong> ${o.extraStops}</div>` : ""}
        ${o.changeRequired > 0 ? `<div class="alert alert-warning" style="padding:6px;">🪙 Vueltas: ${formatCOP(o.changeRequired)}</div>` : ""}
        <div><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")} ${o.pickup?.note ? `(${escapeHTML(o.pickup.note)})` : ""}</div>
        <div><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")} ${o.dropoff?.note ? `(${escapeHTML(o.dropoff.note)})` : ""}</div>
        <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <a href="https://www.google.com/maps/dir/?api=1&origin=${o.pickup?.lat},${o.pickup?.lng}&destination=${o.dropoff?.lat},${o.dropoff?.lng}" target="_blank" class="btn btn-sm btn-outline" style="text-decoration:none;">🗺️ Mapa</a>
        <button class="btn btn-sm btn-primary dc" data-id="${o.id}">💬 Chat</button>
        ${o.status === "asignado" ? `<button class="btn btn-sm btn-info dw" data-id="${o.id}">🚀 En Camino</button>` : ""}
        <button class="btn btn-sm btn-accent dok" data-id="${o.id}">✅ Entregado</button>
      </div></div>`).join("") || `<div class="card"><p style="text-align:center;color:var(--muted);">Sin servicios asignados.</p></div>`;
    bd.querySelectorAll(".dc").forEach((b) => b.addEventListener("click", () => openOrderChatModal(b.dataset.id, `#${b.dataset.id.slice(0, 6)}`, "domiciliario", userData.name)));
    bd.querySelectorAll(".dw").forEach((b) => b.addEventListener("click", () => updateDoc(doc(db, "orders", b.dataset.id), { status: "en_camino" })));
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
          tx.update(oRef, { status: "entregado", driverPctApplied: pct, driverEarning: Math.round((od.finalPrice || 0) * (pct / 100)), companyEarning: Math.round((od.finalPrice || 0) * ((100 - pct) / 100)), commissionCharged: comm, deliveredAt: serverTimestamp() });
          tx.update(dRef, { lastDeliveredAt: serverTimestamp() });
        });
        await wipeOrderChat(oid); setLoading(false); showToast("✅ Finalizado.", "success");
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    }));
  }

  function drawCuts(bd) {
    const rng = getPeriodRange(period), list = orders.filter((o) => { if (o.driverId !== authUser.uid || o.status !== "entregado") return false; const d = toDateObj(o.deliveredAt || o.createdAt); return d && d >= rng.start && d <= rng.end; }).sort((a, b) => (toDateObj(b.deliveredAt || b.createdAt)?.getTime() || 0) - (toDateObj(a.deliveredAt || a.createdAt)?.getTime() || 0));
    const tot = list.reduce((s, o) => s + (o.driverEarning || 0), 0);
    bd.innerHTML = `<div class="card"><div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;"><button class="btn btn-sm ${period === "today" ? "btn-primary" : "btn-outline"} dp" data-p="today">🌙 Noche</button><button class="btn btn-sm ${period === "quincena" ? "btn-primary" : "btn-outline"} dp" data-p="quincena">📆 Quincenal</button><button class="btn btn-sm ${period === "month" ? "btn-primary" : "btn-outline"} dp" data-p="month">🗓️ Mensual</button></div>
      <div class="stats-grid"><div class="stat-box"><div class="stat-label">Servicios</div><div class="stat-value">${list.length}</div></div><div class="stat-box"><div class="stat-label">Tu Ganancia (%)</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(tot)}</div></div></div>
      <div style="display:flex;gap:6px;margin-bottom:8px;"><button id="dx" class="btn btn-sm btn-accent">📊 Excel</button><button id="dp" class="btn btn-sm btn-primary">🖨️ PDF</button></div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Cliente</th><th>Valor</th><th>Tu %</th><th>Ganancia ($)</th></tr></thead><tbody>${list.map((o) => `<tr><td>${formatDateTime(o.deliveredAt || o.createdAt)}</td><td>${serviceLabel(o.serviceType)}</td><td>${escapeHTML(o.clientName)}</td><td>${formatCOP(o.finalPrice)}</td><td>${o.driverPctApplied || 80}%</td><td><strong>${formatCOP(o.driverEarning || 0)}</strong></td></tr>`).join("") || `<tr><td colspan="6">Vacío</td></tr>`}</tbody></table></div></div>`;
    bd.querySelectorAll(".dp").forEach((b) => b.addEventListener("click", () => { period = b.dataset.p; drawCuts(bd); }));
    const h = ["Fecha", "Tipo", "Cliente", "Valor", "Tu %", "Ganancia"], r = list.map((o) => [formatDateTime(o.deliveredAt || o.createdAt), serviceLabel(o.serviceType), o.clientName, o.finalPrice || 0, `${o.driverPctApplied || 80}%`, o.driverEarning || 0]);
    document.getElementById("dx").addEventListener("click", () => exportTableToExcel(`Corte_${period}_${userData.name}`, "Ganancias", h, r));
    document.getElementById("dp").addEventListener("click", () => printTableReport(`Corte ${period}`, rng.label, h, r, `<strong>Total:</strong> ${formatCOP(tot)}`));
  }
}