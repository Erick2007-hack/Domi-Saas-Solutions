import {
  db, cleanPhone, createAuthUserWithoutLogout,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc,
  query, where, onSnapshot, runTransaction, serverTimestamp,
  roundVillavoPrice, formatCOP, escapeHTML, showToast, setLoading, openModal, closeModal,
  openChangeMyPasswordModal, formatDateTime, toDateObj, requestNotificationPermission,
  notifyUser, setupWakeLockButton, openOrderChatModal, exportTableToExcel, printTableReport,
  createVillavoMap, searchAddressVillavo
} from "./core.js";

export function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371, dLat = ((lat2 - lat1) * Math.PI) / 180, dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function serviceLabel(t) {
  return t === "mascotas" ? "🐾 Mascotas" : t === "personas" ? "🛵 Personas" : "📦 Domicilio";
}

export function evaluateZonePricing(pointA, pointB, kmPrice, zones = [], serviceType = "domicilio", distanceKm = 0) {
  const zA = zones.filter((z) => distKm(pointA.lat, pointA.lng, z.lat, z.lng) <= (z.radiusKm || 1));
  const zB = zones.filter((z) => distKm(pointB.lat, pointB.lng, z.lat, z.lng) <= (z.radiusKm || 1));
  const anyRural = [...zA, ...zB].some((z) => z.zoneType === "rural");
  const anyUrban = zA.some((z) => z.zoneType === "urban") || zB.some((z) => z.zoneType === "urban");
  const hasUrban = zones.some((z) => z.zoneType === "urban");
  const areaType = anyRural || (hasUrban && !anyUrban) ? "Rural" : "Urbano";

  if (serviceType === "mascotas") {
    if (areaType === "Rural") return { finalPrice: Math.max(22000, roundVillavoPrice(20000 + (Number(distanceKm) || 0) * 2000)), areaType: "Rural", zoneName: "", serviceType };
    return { finalPrice: 20000, areaType: "Urbano", zoneName: "", serviceType };
  }
  if (serviceType === "personas") {
    return { finalPrice: Math.max(8000, roundVillavoPrice((Number(distanceKm) || 0) * 2000)), areaType, zoneName: "", serviceType };
  }
  const rural = [...zA, ...zB].filter((z) => z.zoneType === "rural").sort((a, b) => (b.fixedPrice || 0) - (a.fixedPrice || 0));
  if (rural.length > 0) return { finalPrice: Math.max(8000, kmPrice, rural[0].fixedPrice), areaType: "Rural", zoneName: rural[0].name, serviceType };
  const sameUrban = zA.filter((a) => a.zoneType === "urban" && zB.some((b) => b.id === a.id)).sort((a, b) => (a.radiusKm || 1) - (b.radiusKm || 1))[0];
  if (sameUrban) return { finalPrice: Math.max(8000, sameUrban.fixedPrice), areaType: "Urbano", zoneName: sameUrban.name, serviceType };
  return { finalPrice: Math.max(8000, kmPrice), areaType, zoneName: "", serviceType };
}

export function getSavedPlaces(key = "domisaas_client_places") {
  try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch (_) { return []; }
}
export function saveClientPlace(place, key = "domisaas_client_places") {
  const list = getSavedPlaces(key); list.unshift({ id: String(Date.now()), ...place });
  localStorage.setItem(key, JSON.stringify(list));
}
export function deleteClientPlace(id, key = "domisaas_client_places") {
  localStorage.setItem(key, JSON.stringify(getSavedPlaces(key).filter((p) => p.id !== id)));
}

// =======================================================
// 1. PORTAL QR DEL CLIENTE
// =======================================================
let qrOrderUnsub = null;

export async function initQRClientPortal(companyId) {
  const container = document.getElementById("qr-content"), titleEl = document.getElementById("qr-company-title");
  setLoading(true, "Cargando..."); requestNotificationPermission();
  try {
    const [compSnap, zonesSnap] = await Promise.all([
      getDoc(doc(db, "companies", companyId)),
      getDocs(query(collection(db, "company_zones"), where("companyId", "==", companyId)))
    ]);
    if (!compSnap.exists()) { setLoading(false); container.innerHTML = `<div class="card"><div class="alert alert-danger">QR inválido.</div></div>`; return; }
    const company = compSnap.data(), zones = zonesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    titleEl.textContent = company.name || "DOMI SAAS SOLUTIONS";
    if (company.isBlocked === true || ((company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= -5000)) {
      setLoading(false); container.innerHTML = `<div class="card"><h3>${escapeHTML(company.name)}</h3><div class="alert alert-warning">Empresa temporalmente inactiva.</div></div>`; return;
    }
    setLoading(false);
    const savedId = localStorage.getItem(`domisaas_order_${companyId}`);
    if (savedId) renderQRLiveTracking(container, companyId, company.name, savedId);
    else renderQROrderForm(container, companyId, company, zones);
  } catch (err) { setLoading(false); container.innerHTML = `<div class="card"><div class="alert alert-danger">${escapeHTML(err.message)}</div></div>`; }
}

function renderQROrderForm(container, companyId, company, zones) {
  let rawQuote = null, currentQuote = null, isReg = false;
  const sizeFee = Number(company.largeSizeFee ?? 4000), stopFee = Number(company.extraStopFee ?? 3000);
  container.innerHTML = `
    <div class="card">
      <div class="card-title"><span>Solicitar Servicio</span><span class="badge badge-info">${escapeHTML(company.name)}</span></div>
      <div class="form-group"><label>Servicio</label><select id="qr-service"><option value="domicilio">📦 Domicilio / Mandado</option><option value="mascotas">🐾 Mascotas</option><option value="personas">🛵 Personas</option></select></div>
      <div class="form-group"><label>Teléfono (Si estás registrado, cargan tus datos)</label><div style="display:flex;gap:6px;"><input id="qr-phone" type="tel" inputmode="numeric" placeholder="3101234567" /><button id="qr-lookup-btn" type="button" class="btn btn-primary btn-sm">Verificar</button></div><small id="qr-client-status" style="color:var(--muted);display:block;margin-top:4px;"></small></div>
      <div class="form-group"><label>Tu Nombre o Negocio</label><input id="qr-name" type="text" required /></div>
    </div>
    <div class="card">
      <div class="card-title"><span>Ubicaciones A y B</span><button id="qr-manage-places" type="button" class="btn btn-sm btn-outline">⭐ Mis Tiendas/Ubic.</button></div>
      <div class="form-group"><label style="color:var(--accent-dark);">📍 Punto A (Recoger)</label>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><select id="saved-a" style="flex:1;"></select><button id="save-a-btn" type="button" class="btn btn-sm btn-outline">💾 Guardar</button></div>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><input id="search-a" placeholder="Dirección A..." /><button id="btn-search-a" type="button" class="btn btn-primary btn-sm">Buscar</button><button id="btn-gps-a" type="button" class="btn btn-accent btn-sm">GPS</button></div>
        <div id="results-a" class="search-results hidden"></div><input id="note-a" placeholder="Detalle A..." />
      </div>
      <div class="form-group"><label style="color:var(--danger);">🏁 Punto B (Entregar)</label>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><select id="saved-b" style="flex:1;"></select><button id="save-b-btn" type="button" class="btn btn-sm btn-outline">💾 Guardar</button></div>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><input id="search-b" placeholder="Dirección B..." /><button id="btn-search-b" type="button" class="btn btn-primary btn-sm">Buscar</button><button id="btn-gps-b" type="button" class="btn btn-danger btn-sm">GPS</button></div>
        <div id="results-b" class="search-results hidden"></div><input id="note-b" placeholder="Detalle B..." />
      </div>
      <div style="display:flex;gap:8px;margin-bottom:6px;"><button id="pin-mode-a" type="button" class="btn btn-sm btn-accent" style="flex:1;">Pin A</button><button id="pin-mode-b" type="button" class="btn btn-sm btn-outline" style="flex:1;">Pin B</button></div>
      <div id="qr-map" class="map-box"></div><div id="quote-box" class="alert alert-info">Marca <strong>A</strong> y <strong>B</strong> en el mapa.</div>
    </div>
    <div class="card">
      <div class="form-group"><label>Detalles</label><textarea id="qr-details" rows="2"></textarea></div>
      <div class="row-2"><div class="form-group"><label>Pago</label><select id="qr-payment"><option>Efectivo</option><option value="Transferencia">Transferencia / Nequi / Bre-B</option></select></div><div class="form-group"><label>¿Vueltas de? ($)</label><input id="qr-change" type="number" min="0" value="0" /></div></div>
      <button id="qr-submit-btn" type="button" class="btn btn-accent btn-full" disabled>Continuar y Confirmar</button>
    </div>`;

  const refPlaces = () => {
    const opts = getSavedPlaces().map((p) => `<option value="${p.id}">${p.kind === "tienda" ? "🏪" : "🏠"} ${escapeHTML(p.name)}</option>`).join("");
    document.getElementById("saved-a").innerHTML = `<option value="">⭐ Tienda/Ubicación...</option>${opts}`;
    document.getElementById("saved-b").innerHTML = `<option value="">⭐ Ubicación/Tienda...</option>${opts}`;
  };
  refPlaces();

  function updQ() {
    const box = document.getElementById("quote-box"), btn = document.getElementById("qr-submit-btn");
    if (!rawQuote || !rawQuote.ready) { currentQuote = null; btn.disabled = true; return; }
    const sT = document.getElementById("qr-service").value, res = evaluateZonePricing(rawQuote.pointA, rawQuote.pointB, rawQuote.finalPrice, zones, sT, rawQuote.distanceKm);
    currentQuote = { ...rawQuote, ...res }; btn.disabled = false; box.className = "alert alert-success";
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><span>${serviceLabel(sT)} • <strong>${res.areaType}</strong></span><strong style="font-size:1.15rem;">Valor: ${formatCOP(res.finalPrice)}</strong></div>`;
  }
  const mapCtrl = createVillavoMap("qr-map", (q) => { rawQuote = q; updQ(); });
  document.getElementById("qr-service").addEventListener("change", updQ);
  const bA = document.getElementById("pin-mode-a"), bB = document.getElementById("pin-mode-b");
  bA.addEventListener("click", () => { mapCtrl.setMode("A"); bA.className = "btn btn-sm btn-accent"; bB.className = "btn btn-sm btn-outline"; });
  bB.addEventListener("click", () => { mapCtrl.setMode("B"); bB.className = "btn btn-sm btn-danger"; bA.className = "btn btn-sm btn-outline"; });
  document.getElementById("btn-gps-a").addEventListener("click", () => mapCtrl.useGPS("A"));
  document.getElementById("btn-gps-b").addEventListener("click", () => mapCtrl.useGPS("B"));

  const applyS = (w, id) => { const p = getSavedPlaces().find((x) => x.id === id); if (!p) return; mapCtrl.setPoint(w, p.lat, p.lng, p.address || p.name); document.getElementById(w === "A" ? "search-a" : "search-b").value = p.address || p.name; document.getElementById(w === "A" ? "note-a" : "note-b").value = p.note || ""; };
  document.getElementById("saved-a").addEventListener("change", (e) => applyS("A", e.target.value));
  document.getElementById("saved-b").addEventListener("change", (e) => applyS("B", e.target.value));

  const saveP = (w) => {
    const pt = mapCtrl.getPoints()[w === "A" ? "pointA" : "pointB"]; if (!pt) return showToast(`Ubica Pin ${w}.`, "warning");
    const addr = document.getElementById(w === "A" ? "search-a" : "search-b").value.trim() || pt.address, note = document.getElementById(w === "A" ? "note-a" : "note-b").value.trim();
    openModal(`Guardar ${w}`, `<form id="spf"><div class="form-group"><label>Tipo</label><select id="spk"><option value="${w === "A" ? "tienda" : "ubicacion"}">${w === "A" ? "🏪 Tienda" : "🏠 Ubicación"}</option><option value="${w === "A" ? "ubicacion" : "tienda"}">${w === "A" ? "🏠 Ubicación" : "🏪 Tienda"}</option></select></div><div class="form-group"><label>Nombre</label><input id="spn" required /></div><button class="btn btn-accent btn-full">Guardar</button></form>`);
    document.getElementById("spf").addEventListener("submit", (e) => { e.preventDefault(); saveClientPlace({ kind: document.getElementById("spk").value, name: document.getElementById("spn").value.trim(), lat: pt.lat, lng: pt.lng, address: addr, note }); refPlaces(); closeModal(); showToast("Guardado.", "success"); });
  };
  document.getElementById("save-a-btn").addEventListener("click", () => saveP("A"));
  document.getElementById("save-b-btn").addEventListener("click", () => saveP("B"));
  document.getElementById("qr-manage-places").addEventListener("click", () => {
    const dm = () => {
      openModal("⭐ Mis Tiendas/Ubicaciones", getSavedPlaces().map((p) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0;"><span>${p.kind === "tienda" ? "🏪" : "🏠"} <strong>${escapeHTML(p.name)}</strong></span><button class="btn btn-sm btn-danger dp" data-id="${p.id}">🗑️</button></div>`).join("") || "Sin guardadas.");
      document.querySelectorAll(".dp").forEach((b) => b.addEventListener("click", () => { deleteClientPlace(b.dataset.id); refPlaces(); dm(); }));
    };
    dm();
  });

  async function doS(w, iId, rId) {
    const rb = document.getElementById(rId); rb.classList.remove("hidden");
    const items = await searchAddressVillavo(document.getElementById(iId).value);
    rb.innerHTML = items.map((it, i) => `<div class="search-item" data-idx="${i}">📍 ${escapeHTML(it.label)}</div>`).join("") || `<div class="search-item">Usa mapa.</div>`;
    rb.querySelectorAll(".search-item").forEach((el) => el.addEventListener("click", () => { const ch = items[Number(el.dataset.idx)]; if (!ch) return; mapCtrl.setPoint(w, ch.lat, ch.lng, ch.label); document.getElementById(iId).value = ch.label; rb.classList.add("hidden"); }));
  }
  document.getElementById("btn-search-a").addEventListener("click", () => doS("A", "search-a", "results-a"));
  document.getElementById("btn-search-b").addEventListener("click", () => doS("B", "search-b", "results-b"));

  document.getElementById("qr-lookup-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value), st = document.getElementById("qr-client-status");
    if (phone.length < 7) return showToast("Teléfono inválido.", "warning");
    setLoading(true, "Verificando..."); const snap = await getDoc(doc(db, "clients", `${companyId}_${phone}`)); setLoading(false);
    if (snap.exists()) {
      const cd = snap.data(); document.getElementById("qr-name").value = cd.name || ""; isReg = true; st.style.color = "var(--accent-dark)";
      if (cd.pickupLat && cd.pickupLng) { mapCtrl.setPoint("A", cd.pickupLat, cd.pickupLng, cd.pickupAddress || cd.name); document.getElementById("search-a").value = cd.pickupAddress || cd.name; mapCtrl.setMode("B"); bB.className = "btn btn-sm btn-danger"; bA.className = "btn btn-sm btn-outline"; st.textContent = "✓ Negocio verificado. Punto A cargado."; }
      else st.textContent = "✓ Cliente frecuente encontrado.";
    } else { isReg = false; st.style.color = "var(--muted)"; st.textContent = "Cliente nuevo."; }
  });

  document.getElementById("qr-submit-btn").addEventListener("click", () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value), name = document.getElementById("qr-name").value.trim(), details = document.getElementById("qr-details").value.trim();
    if (phone.length < 7 || !name || !currentQuote || !details) return showToast("Completa teléfono, nombre, mapa y detalles.", "warning");
    const sT = currentQuote.serviceType || "domicilio", baseP = currentQuote.finalPrice, askSz = sT !== "personas";
    openModal(`Detalles • ${serviceLabel(sT)}`, `<form id="qmf">
      ${askSz ? `<div class="form-group"><label>${sT === "mascotas" ? "¿Mascota o guacal grande?" : "¿Pedido grande o pesado?"}</label><select id="qmsz" required><option value="">-- Selecciona --</option><option value="0">No, tamaño normal</option><option value="1">Sí, es grande / pesado</option></select></div>` : ""}
      <div class="form-group"><label>¿Tendrá paradas adicionales?</label><select id="qmst" required><option value="">-- Selecciona --</option><option value="0">Ninguna (Directo)</option><option value="1">1 parada</option><option value="2">2 paradas</option><option value="3">3 paradas</option></select></div>
      <div id="qmtot" class="alert alert-success" style="font-size:1.1rem;font-weight:800;text-align:center;">Valor final: ${formatCOP(baseP)}</div>
      <button class="btn btn-accent btn-full">✅ Confirmar y Enviar</button></form>`);
    const szEl = document.getElementById("qmsz"), stEl = document.getElementById("qmst"), totEl = document.getElementById("qmtot");
    const calcM = () => { const isL = szEl ? szEl.value === "1" : false, stops = Math.max(0, Number(stEl.value) || 0), sc = isL ? sizeFee : 0, stc = stops * stopFee, tot = baseP + sc + stc; totEl.textContent = `Valor final a pagar: ${formatCOP(tot)}`; return { isL, stops, sc, stc, tot }; };
    if (szEl) szEl.addEventListener("change", calcM); stEl.addEventListener("change", calcM);
    document.getElementById("qmf").addEventListener("submit", async (e) => {
      e.preventDefault(); if ((szEl && szEl.value === "") || stEl.value === "") return showToast("Responde las preguntas.", "warning");
      const { isL, stops, sc, stc, tot } = calcM(); closeModal(); setLoading(true, "Enviando...");
      try {
        const ref = await addDoc(collection(db, "orders"), {
          companyId, clientPhone: phone, clientName: name, isRegisteredClient: isReg, serviceType: sT,
          pickup: { lat: currentQuote.pointA.lat, lng: currentQuote.pointA.lng, address: document.getElementById("search-a").value.trim() || currentQuote.pointA.address, note: document.getElementById("note-a").value.trim() },
          dropoff: { lat: currentQuote.pointB.lat, lng: currentQuote.pointB.lng, address: document.getElementById("search-b").value.trim() || currentQuote.pointB.address, note: document.getElementById("note-b").value.trim() },
          distanceKm: currentQuote.distanceKm, baseCalculatedPrice: baseP, isLargeOrder: isL, extraStops: stops, sizeCharge: sc, stopsCharge: stc, calculatedPrice: tot, finalPrice: tot,
          areaType: currentQuote.areaType, specialZoneName: currentQuote.zoneName || "", details, paymentMethod: document.getElementById("qr-payment").value, changeRequired: Math.max(0, Number(document.getElementById("qr-change").value) || 0),
          status: "pendiente", arrivedAtPickup: false, driverId: null, driverName: "", driverPhone: "", createdAt: serverTimestamp()
        });
        localStorage.setItem(`domisaas_order_${companyId}`, ref.id); setLoading(false); renderQRLiveTracking(container, companyId, company.name, ref.id);
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });
  });
}

function renderQRLiveTracking(container, companyId, companyName, orderId) {
  if (qrOrderUnsub) qrOrderUnsub();
  let lastKey = null;
  qrOrderUnsub = onSnapshot(doc(db, "orders", orderId), (snap) => {
    if (!snap.exists()) { localStorage.removeItem(`domisaas_order_${companyId}`); location.reload(); return; }
    const o = snap.data(), key = `${o.status}_${o.arrivedAtPickup ? "1" : "0"}`;
    if (lastKey && lastKey !== key) notifyUser("Actualización", o.arrivedAtPickup && o.status === "asignado" ? "Llegó al Punto A" : `Estado: ${o.status.toUpperCase()}`, false);
    lastKey = key;
    let lbl = "Buscando conductor...", bg = "badge-warning", pct = 20;
    if (o.status === "asignado" && !o.arrivedAtPickup) { lbl = "Asignado"; bg = "badge-info"; pct = 45; }
    else if (o.status === "asignado" && o.arrivedAtPickup) { lbl = "📍 Recogiendo en A"; bg = "badge-info"; pct = 65; }
    else if (o.status === "en_camino") { lbl = "🚀 ¡En camino!"; bg = "badge-info"; pct = 85; }
    else if (o.status === "entregado") { lbl = "✅ Finalizado"; bg = "badge-success"; pct = 100; }
    else if (o.status === "cancelado") { lbl = "❌ Cancelado"; bg = "badge-danger"; pct = 100; }
    const isActive = o.status !== "entregado" && o.status !== "cancelado";

    container.innerHTML = `<div class="card">
      <div class="card-title"><span>Pedido #${orderId.slice(0, 8)}</span><span class="badge ${bg}">${lbl}</span></div>
      <div style="background:#e2e8f0;height:10px;border-radius:8px;overflow:hidden;margin:8px 0 12px;"><div style="width:${pct}%;height:100%;background:var(--accent);transition:width 0.4s;"></div></div>
      <p style="font-size:0.82rem;color:var(--muted);margin-bottom:8px;">Empresa: <strong>${escapeHTML(companyName)}</strong> • <strong>${serviceLabel(o.serviceType)}</strong></p>
      ${o.driverName ? `<div class="alert alert-info">🛵 <strong>Asignado a:</strong> ${escapeHTML(o.driverName)} (Usa el Chat)</div>` : `<div class="alert alert-warning">Esperando asignación...</div>`}
      <div style="font-size:0.86rem;display:grid;gap:5px;margin-bottom:12px;">
        <div><strong>Valor Total:</strong> ${formatCOP(o.finalPrice)} (${escapeHTML(o.paymentMethod)}) • ${escapeHTML(o.areaType || "Urbano")}</div>
        ${o.isLargeOrder ? `<div>📦 <strong>Tamaño:</strong> Grande</div>` : ""}
        ${(o.extraStops || 0) > 0 ? `<div>🛑 <strong>Paradas:</strong> ${o.extraStops}</div>` : ""}
        ${o.changeRequired > 0 ? `<div><strong>Vueltas:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
        <div><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")}</div><div><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")}</div>
        <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
      </div>
      ${isActive ? `<button id="qr-chat-btn" class="btn btn-primary btn-full">💬 Chat Temporal</button>` : `<button id="qr-new-btn" class="btn btn-accent btn-full">Hacer Otro Servicio</button>`}
    </div>`;
    document.getElementById("qr-chat-btn")?.addEventListener("click", () => openOrderChatModal(orderId, `#${orderId.slice(0, 6)}`, "cliente", o.clientName));
    document.getElementById("qr-new-btn")?.addEventListener("click", () => { localStorage.removeItem(`domisaas_order_${companyId}`); location.reload(); });
  });
}

// =======================================================
// PORTALES BANCARIOS Y APROBACIONES
// =======================================================
function renderMyPortalConfig(targetEl, authUser, userData, defaultLabel) {
  getDoc(doc(db, "payment_portals", authUser.uid)).then((snap) => {
    const p = snap.exists() ? snap.data() : { portalLabel: defaultLabel, bankMethod: "Nequi / Bre-B", accountInfo: "", active: true };
    targetEl.innerHTML = `<div class="card"><div class="card-title"><span>💳 Mi Portal (${escapeHTML(defaultLabel)})</span><span class="badge ${p.active !== false ? "badge-success" : "badge-dark"}">${p.active !== false ? "Activo" : "Pausado"}</span></div>
      <form id="my-portal-form"><div class="row-2"><div class="form-group"><label>Nombre Portal</label><input id="mp-label" value="${escapeHTML(p.portalLabel || defaultLabel)}" required /></div><div class="form-group"><label>Banco / Medio</label><input id="mp-bank" value="${escapeHTML(p.bankMethod || "")}" required /></div></div>
      <div class="form-group"><label>Cuenta / Llave Bre-B / Titular</label><input id="mp-acc" value="${escapeHTML(p.accountInfo || "")}" required /></div>
      <div style="display:flex;gap:8px;justify-content:space-between;align-items:center;"><label class="day-chip"><input type="checkbox" id="mp-act" ${p.active !== false ? "checked" : ""} /> Visible</label><button class="btn btn-sm btn-accent">Guardar Banco</button></div></form></div>`;
    document.getElementById("my-portal-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      await setDoc(doc(db, "payment_portals", authUser.uid), { ownerId: authUser.uid, ownerName: userData.name, ownerRole: userData.role, portalLabel: document.getElementById("mp-label").value.trim(), bankMethod: document.getElementById("mp-bank").value.trim(), accountInfo: document.getElementById("mp-acc").value.trim(), active: document.getElementById("mp-act").checked, updatedAt: serverTimestamp() }, { merge: true });
      showToast("Portal guardado.", "success");
    });
  });
}

function openApproveRequestModal(req, company, actorUid, actorName, actorRole) {
  const isFirst = !company?.firstRechargeDone;
  openModal(`Revisar • ${req.companyName}`, `<div class="alert alert-info"><strong>Gerente:</strong> ${escapeHTML(req.managerName)}<br/><strong>Monto:</strong> ${formatCOP(req.amount)}<br/><strong>Ref:</strong> ${escapeHTML(req.reference)}</div>
    ${isFirst ? `<div class="alert alert-warning">🎁 <strong>¡PRIMERA RECARGA!</strong> Bono +50% manual si aplica.</div>` : ""}
    <form id="apr-form"><div class="form-group"><label>Efectivo recibido ($)</label><input id="apr-cash" type="number" min="1000" value="${req.amount}" required /></div>
      ${isFirst ? `<div class="form-group"><label>Bono ($)</label><input id="apr-bonus" type="number" min="0" value="0" /><button type="button" id="apr-50" class="btn btn-sm btn-outline" style="margin-top:4px;">Calcular 50%</button></div>` : ""}
      <button class="btn btn-accent btn-full">✅ Aprobar y Cargar</button></form><hr style="margin:10px 0;"/>
    <div style="display:flex;gap:6px;"><input id="rej-reason" placeholder="Motivo rechazo..." /><button type="button" id="rej-btn" class="btn btn-sm btn-danger">❌ Rechazar</button></div>`);
  if (isFirst) document.getElementById("apr-50").addEventListener("click", () => { document.getElementById("apr-bonus").value = Math.round((Number(document.getElementById("apr-cash").value) || 0) * 0.5); });
  document.getElementById("apr-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cash = Number(document.getElementById("apr-cash").value) || 0, bonus = isFirst ? Math.max(0, Number(document.getElementById("apr-bonus").value) || 0) : 0, total = cash + bonus;
    setLoading(true, "Aprobando...");
    try {
      await runTransaction(db, async (tx) => {
        const cRef = doc(db, "companies", req.companyId), rRef = doc(db, "recharge_requests", req.id);
        const [cS, rS] = await Promise.all([tx.get(cRef), tx.get(rRef)]);
        if (!cS.exists() || rS.data().status !== "pendiente") throw new Error("Ya atendida.");
        const newBal = (cS.data().balance || 0) + total;
        tx.update(cRef, { balance: newBal, firstRechargeDone: true, isBlocked: newBal <= -5000, updatedAt: serverTimestamp() });
        tx.update(rRef, { status: "aprobado", approvedCash: cash, bonusAmount: bonus, creditedAmount: total, resolvedBy: actorName, resolvedAt: serverTimestamp() });
        tx.set(doc(collection(db, "recharges")), { companyId: req.companyId, companyName: req.companyName, cajeroId: actorUid, cajeroName: actorName, cajeroRole: actorRole, amount: cash, bonusAmount: bonus, creditedAmount: total, isFirstRecharge: isFirst, requestId: req.id, createdAt: serverTimestamp() });
      });
      setLoading(false); closeModal(); showToast(`Aprobado ${formatCOP(total)}.`, "success");
    } catch (err) { setLoading(false); showToast(err.message, "danger"); }
  });
  document.getElementById("rej-btn").addEventListener("click", async () => {
    await updateDoc(doc(db, "recharge_requests", req.id), { status: "rechazado", rejectionReason: document.getElementById("rej-reason").value.trim() || "No verificado", resolvedBy: actorName, resolvedAt: serverTimestamp() });
    closeModal(); showToast("Rechazada.", "info");
  });
}

// =======================================================
// 2. PANEL SUPER ADMIN (EDITAR GERENTES + CLAVES + DOMIS: X REAL)
// =======================================================
let unsubAdm = [];
export function initAdminPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  requestNotificationPermission();
  let activeTab = "empresas", filterCompId = "", companies = [], users = [], orders = [], clients = [], recharges = [], settlements = [], requests = [], knownReq = new Set(), initReq = false;

  container.innerHTML = `
    <div class="card" style="padding:12px 16px;"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
      <div><strong>Super Admin</strong><div style="font-size:0.8rem;color:var(--muted);">${escapeHTML(userData.name)}</div></div>
      <div style="display:flex;gap:6px;"><button id="adm-pass-btn" class="btn btn-sm btn-outline">🔒 Mi Clave</button><button id="adm-wake-btn" class="btn btn-sm btn-outline">💡 Pantalla: OFF</button></div>
    </div></div>
    <div id="adm-my-portal-wrap"></div><div id="adm-pending-reqs"></div>
    <div class="tabs"><button class="tab-btn active" data-tab="empresas">🏢 Empresas</button><button class="tab-btn" data-tab="todo">👁️ Ver Todo</button><button class="tab-btn" data-tab="cajeros">💵 Cajeros</button><button class="tab-btn" data-tab="soporte">🛠️ Soporte</button></div>
    <div id="admin-tab-body"></div>`;
  setupWakeLockButton("adm-wake-btn");
  document.getElementById("adm-pass-btn").addEventListener("click", openChangeMyPasswordModal);
  renderMyPortalConfig(document.getElementById("adm-my-portal-wrap"), authUser, userData, "Portal 1 (Principal Admin)");
  const tabs = container.querySelectorAll(".tab-btn");
  tabs.forEach((b) => b.addEventListener("click", () => { tabs.forEach((x) => x.classList.remove("active")); b.classList.add("active"); activeTab = b.dataset.tab; renderTab(); }));

  unsubAdm.forEach((u) => u && u());
  unsubAdm = [
    onSnapshot(collection(db, "companies"), (s) => { companies = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawPending(); if (activeTab === "empresas" || activeTab === "todo") renderTab(); }),
    onSnapshot(collection(db, "users"), (s) => { users = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "empresas" || activeTab === "todo" || activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "orders"), (s) => { orders = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0)); if (activeTab === "todo" || activeTab === "soporte") renderTab(); }),
    onSnapshot(collection(db, "clients"), (s) => { clients = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "todo") renderTab(); }),
    onSnapshot(collection(db, "recharges"), (s) => { recharges = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0)); if (activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "cashier_settlements"), (s) => { settlements = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "recharge_requests"), (s) => {
      requests = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      const pMe = requests.filter((r) => r.status === "pendiente" && r.receiverId === authUser.uid);
      if (initReq && pMe.some((r) => !knownReq.has(r.id))) notifyUser("💵 Solicitud", "Nuevo comprobante.", true);
      knownReq = new Set(pMe.map((r) => r.id)); initReq = true; drawPending();
    })
  ];

  function drawPending() {
    const box = document.getElementById("adm-pending-reqs"), pend = requests.filter((r) => r.status === "pendiente");
    if (!box) return;
    if (!pend.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="card" style="border:2px solid var(--warning);"><div class="card-title"><span>🔔 Solicitudes (${pend.length})</span></div>${pend.map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #e2e8f0;"><div><strong>${escapeHTML(r.companyName)}</strong> • ${formatCOP(r.amount)}<br/><small>${escapeHTML(r.portalLabel)} • Ref: ${escapeHTML(r.reference)}</small></div><button class="btn btn-sm btn-accent arr" data-id="${r.id}">Revisar</button></div>`).join("")}</div>`;
    box.querySelectorAll(".arr").forEach((b) => b.addEventListener("click", () => { const r = requests.find((x) => x.id === b.dataset.id); if (r) openApproveRequestModal(r, companies.find((c) => c.id === r.companyId), authUser.uid, userData.name, "admin"); }));
  }

  function renderTab() {
    const b = document.getElementById("admin-tab-body"); if (!b) return;
    if (activeTab === "empresas") renderEmp(b); else if (activeTab === "todo") renderTodo(b); else if (activeTab === "cajeros") renderCaj(b); else renderSop(b);
  }

  function renderEmp(b) {
    b.innerHTML = `
      <div class="card"><div class="card-title"><span>➕ Crear Empresa y Gerente</span></div><form id="anc"><div class="row-2"><div class="form-group"><label>Empresa</label><input id="nc-n" required /></div><div class="form-group"><label>Gerente</label><input id="nc-m" required /></div></div><div class="row-2"><div class="form-group"><label>Teléfono</label><input id="nc-t" type="tel" required /></div><div class="form-group"><label>Clave (mín. 6)</label><input id="nc-p" minlength="6" required /></div></div><button class="btn btn-accent btn-full">Crear (+25 Gratis y QR)</button></form></div>
      <div class="card"><div class="card-title"><span>Empresas (${companies.length})</span></div>${companies.map((c) => {
        const domisCount = users.filter((u) => u.role === "domiciliario" && u.companyId === c.id).length;
        return `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-bottom:8px;">
          <div style="display:flex;justify-content:space-between;align-items:center;"><strong>${escapeHTML(c.name)}</strong><span class="badge ${c.isBlocked ? "badge-danger" : "badge-success"}">${c.isBlocked ? "Bloqueada" : "Activa"}</span></div>
          <div style="font-size:0.82rem;color:var(--muted);margin:4px 0;">Gerente: ${escapeHTML(c.managerName)} • Tel: ${escapeHTML(c.managerPhone)}<br/>Saldo: <strong>${formatCOP(c.balance || 0)}</strong> • Gratis: ${c.freeOrdersRemaining || 0}/25 • Domis: <strong>${domisCount}</strong></div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px;">
            <button class="btn btn-sm btn-accent ar" data-id="${c.id}">💵 Recargar</button>
            <button class="btn btn-sm btn-primary aq" data-id="${c.id}">📱 QR</button>
            <button class="btn btn-sm btn-outline aed" data-id="${c.id}">✏️ Editar</button>
            <button class="btn btn-sm btn-warning akey" data-id="${c.id}">🔑 Clave</button>
          </div></div>`;
      }).join("")}</div>`;

    document.getElementById("anc").addEventListener("submit", async (e) => {
      e.preventDefault(); const n = document.getElementById("nc-n").value.trim(), m = document.getElementById("nc-m").value.trim(), t = cleanPhone(document.getElementById("nc-t").value), p = document.getElementById("nc-p").value;
      setLoading(true, "Creando...");
      try {
        const uid = await createAuthUserWithoutLogout(t, p), cRef = doc(collection(db, "companies"));
        await setDoc(cRef, { name: n, managerId: uid, managerName: m, managerPhone: t, balance: 0, freeOrdersRemaining: 25, firstRechargeDone: false, isBlocked: false, driverPct: 80, largeSizeFee: 4000, extraStopFee: 3000, autoAssign: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        await setDoc(doc(db, "users", uid), { name: m, phone: t, role: "gerente", companyId: cRef.id, active: true, createdAt: serverTimestamp() });
        setLoading(false); e.target.reset(); showCompanyQRModal(cRef.id, n);
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });

    b.querySelectorAll(".ar").forEach((x) => x.addEventListener("click", () => openRechargeModal(companies.find((c) => c.id === x.dataset.id), authUser.uid, userData.name, "admin")));
    b.querySelectorAll(".aq").forEach((x) => x.addEventListener("click", () => { const c = companies.find((y) => y.id === x.dataset.id); showCompanyQRModal(c.id, c.name); }));

    b.querySelectorAll(".aed").forEach((x) => x.addEventListener("click", () => {
      const c = companies.find((y) => y.id === x.dataset.id); if (!c) return;
      openModal(`Editar • ${c.name}`, `<form id="ec-f">
        <div class="form-group"><label>Nombre Empresa</label><input id="ec-n" value="${escapeHTML(c.name)}" required /></div>
        <div class="form-group"><label>Nombre Gerente</label><input id="ec-m" value="${escapeHTML(c.managerName)}" required /></div>
        <div class="row-2"><div class="form-group"><label>Teléfono Contacto</label><input id="ec-t" type="tel" value="${escapeHTML(c.managerPhone)}" required /></div><div class="form-group"><label>Gratis Restantes</label><input id="ec-g" type="number" min="0" value="${c.freeOrdersRemaining || 0}" required /></div></div>
        <label class="day-chip" style="margin-bottom:10px;"><input type="checkbox" id="ec-blk" ${c.isBlocked ? "checked" : ""} /> 🔒 Bloquear empresa manualmente</label>
        <button class="btn btn-accent btn-full">Guardar Cambios</button></form>`);
      document.getElementById("ec-f").addEventListener("submit", async (e) => {
        e.preventDefault();
        const name = document.getElementById("ec-n").value.trim(), mgr = document.getElementById("ec-m").value.trim(), tel = cleanPhone(document.getElementById("ec-t").value);
        await updateDoc(doc(db, "companies", c.id), { name, managerName: mgr, managerPhone: tel, freeOrdersRemaining: Number(document.getElementById("ec-g").value), isBlocked: document.getElementById("ec-blk").checked, updatedAt: serverTimestamp() });
        if (c.managerId) try { await updateDoc(doc(db, "users", c.managerId), { name: mgr, phone: tel }); } catch (_) {}
        closeModal(); showToast("Empresa actualizada.", "success");
      });
    }));

    b.querySelectorAll(".akey").forEach((x) => x.addEventListener("click", () => {
      const c = companies.find((y) => y.id === x.dataset.id); if (!c) return;
      openModal(`Nueva Clave Gerente • ${c.name}`, `
        <div class="alert alert-info" style="font-size:0.82rem;">
          • <strong>Con nuevo teléfono:</strong> solo escríbelo abajo con la nueva clave.<br/>
          • <strong>Con el MISMO teléfono (${escapeHTML(c.managerPhone)}):</strong> primero elimina ese usuario en <em>Firebase Console → Authentication → Usuarios</em> y luego dale guardar aquí.
        </div>
        <form id="ak-f">
          <div class="form-group"><label>Teléfono de acceso</label><input id="ak-t" type="tel" value="${escapeHTML(c.managerPhone)}" required /></div>
          <div class="form-group"><label>Nueva Contraseña (mín. 6)</label><input id="ak-p" minlength="6" required /></div>
          <button class="btn btn-warning btn-full">🔑 Asignar Nuevo Acceso</button>
        </form>`);
      document.getElementById("ak-f").addEventListener("submit", async (e) => {
        e.preventDefault(); const tel = cleanPhone(document.getElementById("ak-t").value), pass = document.getElementById("ak-p").value;
        setLoading(true, "Reasignando acceso...");
        try {
          const newUid = await createAuthUserWithoutLogout(tel, pass);
          await setDoc(doc(db, "users", newUid), { name: c.managerName, phone: tel, role: "gerente", companyId: c.id, active: true, createdAt: serverTimestamp() });
          await updateDoc(doc(db, "companies", c.id), { managerId: newUid, managerPhone: tel, updatedAt: serverTimestamp() });
          if (c.managerId && c.managerId !== newUid) try { await updateDoc(doc(db, "users", c.managerId), { active: false }); } catch (_) {}
          setLoading(false); closeModal(); showToast("✅ Nuevo acceso listo sin perder la empresa.", "success");
        } catch (err) {
          setLoading(false);
          showToast(err.code === "auth/email-already-in-use" ? "Ese teléfono ya existe en Firebase Auth. Bórralo primero en Firebase Authentication o usa otro número." : err.message, "danger");
        }
      });
    }));
  }

  function renderTodo(b) {
    const cn = (id) => companies.find((c) => c.id === id)?.name || "-";
    const domis = users.filter((u) => u.role === "domiciliario" && (!filterCompId || u.companyId === filterCompId));
    const ords = orders.filter((o) => !filterCompId || o.companyId === filterCompId).slice(0, 40);
    const clis = clients.filter((cl) => !filterCompId || cl.companyId === filterCompId);
    b.innerHTML = `<div class="card"><select id="afc"><option value="">🌐 Todas</option>${companies.map((c) => `<option value="${c.id}" ${filterCompId === c.id ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}</select></div>
      <div class="card"><div class="card-title"><span>🛵 Domis (${domis.length})</span></div><div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Empresa</th><th>Tel</th><th>Serv.</th><th>Estado</th><th>Base</th><th>Acción</th></tr></thead><tbody>${domis.map((d) => `<tr><td>${escapeHTML(d.name)} ${d.active === false ? "❌" : ""}</td><td>${escapeHTML(cn(d.companyId))}</td><td>${escapeHTML(d.phone)}</td><td>📦${d.canPets ? "🐾" : ""}${d.canPeople ? "🛵" : ""}</td><td>${d.isPaused ? `🟡 ${escapeHTML(d.pauseReason || "Pausa")}` : d.isOnline ? "🟢 On" : "⚫ Off"}</td><td>${formatCOP(d.currentBase || 0)}</td><td><button class="btn btn-sm btn-outline adt" data-id="${d.id}" data-a="${d.active !== false}">${d.active !== false ? "Bloquear" : "Activar"}</button></td></tr>`).join("") || `<tr><td colspan="7">Vacío</td></tr>`}</tbody></table></div></div>
      <div class="card"><div class="card-title"><span>📦 Pedidos (${ords.length})</span></div><div class="table-wrap"><table><thead><tr><th>#</th><th>Tipo</th><th>Empresa</th><th>Cliente</th><th>Domi</th><th>Valor</th><th>Estado</th><th>Chat</th></tr></thead><tbody>${ords.map((o) => `<tr><td>${o.id.slice(0, 6)}</td><td>${serviceLabel(o.serviceType)}</td><td>${escapeHTML(cn(o.companyId))}</td><td>${escapeHTML(o.clientName)}</td><td>${escapeHTML(o.driverName || "-")}</td><td>${formatCOP(o.finalPrice)}</td><td>${o.status}</td><td>${o.status !== "entregado" && o.status !== "cancelado" ? `<button class="btn btn-sm btn-primary ac" data-id="${o.id}">💬</button>` : "-"}</td></tr>`).join("") || `<tr><td colspan="8">Vacío</td></tr>`}</tbody></table></div></div>
      <div class="card"><div class="card-title"><span>📒 Clientes (${clis.length})</span></div><div style="font-size:0.84rem;">${clis.map((cl) => `• ${escapeHTML(cl.name)} (${escapeHTML(cl.phone)}) ${cl.pickupLat ? "📍" : ""} — ${escapeHTML(cn(cl.companyId))}`).join("<br/>") || "Vacío"}</div></div>`;
    document.getElementById("afc").addEventListener("change", (e) => { filterCompId = e.target.value; renderTodo(b); });
    b.querySelectorAll(".adt").forEach((x) => x.addEventListener("click", () => updateDoc(doc(db, "users", x.dataset.id), { active: x.dataset.a !== "true", isOnline: false, isPaused: false })));
    b.querySelectorAll(".ac").forEach((x) => x.addEventListener("click", () => openOrderChatModal(x.dataset.id, `#${x.dataset.id.slice(0, 6)}`, "admin", userData.name)));
  }

  function renderCaj(b) {
    const cajeros = users.filter((u) => u.role === "cajero");
    const sum = cajeros.map((c) => {
      const rec = recharges.filter((r) => r.cajeroId === c.id).reduce((s, r) => s + (r.amount || 0), 0);
      const set = settlements.filter((x) => x.cajeroId === c.id).reduce((s, x) => s + (x.amountCollected || 0), 0);
      return { ...c, rec, set, pending: rec - set };
    });
    b.innerHTML = `<div class="card"><div class="card-title"><span>➕ Crear Cajero</span></div><form id="acf"><div class="row-2"><div class="form-group"><label>Nombre</label><input id="cn" required /></div><div class="form-group"><label>Teléfono</label><input id="ct" type="tel" required /></div></div><div class="form-group"><label>Clave (mín. 6)</label><input id="cp" minlength="6" required /></div><button class="btn btn-primary btn-full">Crear Cajero</button></form></div>
      <div class="card"><div class="card-title"><span>Corte Cajeros</span></div>${sum.map((cs) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-bottom:8px;"><strong>${escapeHTML(cs.name)}</strong> (${escapeHTML(cs.phone)}) • Pendiente: <strong>${formatCOP(cs.pending)}</strong><br/><small>Recaudado: ${formatCOP(cs.rec)} | Entregado: ${formatCOP(cs.set)}</small><div style="display:flex;gap:6px;margin-top:6px;"><button class="btn btn-sm btn-accent cp" data-id="${cs.id}" data-n="${escapeHTML(cs.name)}" data-p="${cs.pending}">💰 Liquidar</button><button class="btn btn-sm btn-outline ct" data-id="${cs.id}" data-a="${cs.active !== false}">${cs.active !== false ? "Desactivar" : "Activar"}</button></div></div>`).join("") || "Sin cajeros."}</div>
      <div class="card"><div class="card-title"><span>Recargas</span><div><button id="rx" class="btn btn-sm btn-accent">📊 Excel</button> <button id="rp" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div><div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Cajero</th><th>Empresa</th><th>Efectivo</th><th>Total</th></tr></thead><tbody>${recharges.map((r) => `<tr><td>${formatDateTime(r.createdAt)}</td><td>${escapeHTML(r.cajeroName)}</td><td>${escapeHTML(r.companyName)}</td><td>${formatCOP(r.amount)}</td><td>${formatCOP(r.creditedAmount || r.amount)}</td></tr>`).join("")}</tbody></table></div></div>`;
    document.getElementById("acf").addEventListener("submit", async (e) => {
      e.preventDefault(); setLoading(true, "Creando...");
      try { const tel = cleanPhone(document.getElementById("ct").value), uid = await createAuthUserWithoutLogout(tel, document.getElementById("cp").value); await setDoc(doc(db, "users", uid), { name: document.getElementById("cn").value.trim(), phone: tel, role: "cajero", active: true, createdAt: serverTimestamp() }); setLoading(false); e.target.reset(); } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });
    b.querySelectorAll(".cp").forEach((x) => x.addEventListener("click", () => {
      openModal(`Cobrar a ${x.dataset.n}`, `<form id="sf"><input id="sa" type="number" min="1" value="${Math.max(0, Number(x.dataset.p))}" required /><button class="btn btn-accent btn-full" style="margin-top:8px;">Guardar</button></form>`);
      document.getElementById("sf").addEventListener("submit", async (e) => { e.preventDefault(); await addDoc(collection(db, "cashier_settlements"), { cajeroId: x.dataset.id, cajeroName: x.dataset.n, amountCollected: Number(document.getElementById("sa").value), adminId: authUser.uid, createdAt: serverTimestamp() }); closeModal(); });
    }));
    b.querySelectorAll(".ct").forEach((x) => x.addEventListener("click", () => updateDoc(doc(db, "users", x.dataset.id), { active: x.dataset.a !== "true" })));
    const h = ["Fecha", "Cajero", "Empresa", "Efectivo", "Bono", "Saldo"], r = recharges.map((x) => [formatDateTime(x.createdAt), x.cajeroName, x.companyName, x.amount || 0, x.bonusAmount || 0, x.creditedAmount || x.amount || 0]);
    document.getElementById("rx").addEventListener("click", () => exportTableToExcel("Corte_Cajeros", "Recargas", h, r));
    document.getElementById("rp").addEventListener("click", () => printTableReport("Corte Cajeros", formatDateTime(new Date()), h, r));
  }

  function renderSop(b) {
    const act = orders.filter((o) => o.status !== "entregado" && o.status !== "cancelado");
    b.innerHTML = `<div class="card"><div class="card-title"><span>🛠️ Soporte Tarifas</span></div>${act.map((o) => `<div style="border-bottom:1px solid #e2e8f0;padding:8px 0;"><strong>${escapeHTML(o.clientName)}</strong> (${serviceLabel(o.serviceType)}) • ${formatCOP(o.finalPrice)}<div style="display:flex;gap:6px;margin-top:4px;"><input id="sp-${o.id}" type="number" value="${o.finalPrice}" style="max-width:120px;" /><button class="btn btn-sm btn-warning sg" data-id="${o.id}">Subir</button></div></div>`).join("") || "Sin activos."}</div>`;
    b.querySelectorAll(".sg").forEach((x) => x.addEventListener("click", async () => { const p = Number(document.getElementById(`sp-${x.dataset.id}`).value); if (p >= 8000) { await updateDoc(doc(db, "orders", x.dataset.id), { finalPrice: p, adjustedBySupport: true }); showToast("Actualizado.", "success"); } }));
  }
}

export function openRechargeModal(company, actorUid, actorName, actorRole) {
  const isFirst = !company.firstRechargeDone;
  openModal(`Recarga • ${company.name}`, `${isFirst ? `<div class="alert alert-warning">🎁 ¡PRIMERA RECARGA!</div>` : ""}<form id="rec-form"><div class="form-group"><label>Efectivo ($)</label><input id="rec-cash" type="number" min="1000" step="500" required /></div>${isFirst ? `<div class="form-group"><label>Bono ($)</label><input id="rec-bonus" type="number" min="0" value="0" /><button type="button" id="b-50" class="btn btn-sm btn-outline" style="margin-top:4px;">50%</button></div>` : ""}<button class="btn btn-accent btn-full">Confirmar</button></form>`);
  if (isFirst) document.getElementById("b-50").addEventListener("click", () => { document.getElementById("rec-bonus").value = Math.round((Number(document.getElementById("rec-cash").value) || 0) * 0.5); });
  document.getElementById("rec-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cash = Number(document.getElementById("rec-cash").value) || 0, bonus = isFirst ? Math.max(0, Number(document.getElementById("rec-bonus").value) || 0) : 0, total = cash + bonus;
    setLoading(true, "Cargando...");
    try {
      await runTransaction(db, async (tx) => {
        const cRef = doc(db, "companies", company.id), snap = await tx.get(cRef), newBal = (snap.data().balance || 0) + total;
        tx.update(cRef, { balance: newBal, firstRechargeDone: true, isBlocked: newBal <= -5000, updatedAt: serverTimestamp() });
        tx.set(doc(collection(db, "recharges")), { companyId: company.id, companyName: company.name, cajeroId: actorUid, cajeroName: actorName, cajeroRole: actorRole, amount: cash, bonusAmount: bonus, creditedAmount: total, isFirstRecharge: isFirst, createdAt: serverTimestamp() });
      });
      setLoading(false); closeModal(); showToast(`Recargado ${formatCOP(total)}.`, "success");
    } catch (err) { setLoading(false); showToast(err.message, "danger"); }
  });
}

export function showCompanyQRModal(companyId, companyName) {
  const url = `${window.location.origin + window.location.pathname}?emp=${companyId}`;
  openModal(`QR - ${companyName}`, `<div class="qr-preview"><div id="qr-box"></div><small style="word-break:break-all;text-align:center;">${escapeHTML(url)}</small><div style="display:flex;gap:8px;"><button id="qr-cp" class="btn btn-sm btn-primary">Copiar</button><button id="qr-dl" class="btn btn-sm btn-accent">Descargar</button></div></div>`);
  const box = document.getElementById("qr-box");
  new window.QRCode(box, { text: url, width: 210, height: 210, colorDark: "#0f172a", colorLight: "#ffffff" });
  document.getElementById("qr-cp").addEventListener("click", () => { navigator.clipboard?.writeText(url); showToast("Copiado.", "success"); });
  document.getElementById("qr-dl").addEventListener("click", () => { const src = box.querySelector("canvas")?.toDataURL("image/png") || box.querySelector("img")?.src; if (src) { const a = document.createElement("a"); a.href = src; a.download = `QR_${companyName}.png`; a.click(); } });
}

// =======================================================
// 3. PANEL CAJERO
// =======================================================
let unsubCaj = [];
export function initCashierPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  requestNotificationPermission();
  let companies = [], myRec = [], myReqs = [], filter = "", knownReq = new Set(), initReq = false;
  container.innerHTML = `<div class="card" style="padding:10px 14px;display:flex;justify-content:space-between;align-items:center;"><span>🔒 <strong>Cajero: ${escapeHTML(userData.name)}</strong></span><button id="cj-pass-btn" class="btn btn-sm btn-outline">🔒 Mi Clave</button></div>
    <div id="caj-portal-wrap"></div><div id="caj-reqs-wrap"></div>
    <div class="card"><div class="card-title"><span>Recarga Directa</span></div><input id="cj-find" placeholder="Buscar empresa..." /><div id="cj-list" style="margin-top:8px;"></div></div>
    <div class="card"><div class="card-title"><span>Mis Recargas</span><div><button id="cj-x" class="btn btn-sm btn-accent">📊 Excel</button> <button id="cj-p" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div><div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Empresa</th><th>Efectivo</th><th>Total</th></tr></thead><tbody id="cj-tb"></tbody></table></div></div>`;
  document.getElementById("cj-pass-btn").addEventListener("click", openChangeMyPasswordModal);
  renderMyPortalConfig(document.getElementById("caj-portal-wrap"), authUser, userData, `Portal Cajero (${userData.name})`);
  document.getElementById("cj-find").addEventListener("input", (e) => { filter = e.target.value.toLowerCase(); drawComp(); });
  unsubCaj.forEach((u) => u && u());
  unsubCaj = [
    onSnapshot(collection(db, "companies"), (s) => { companies = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawComp(); drawReqs(); }),
    onSnapshot(query(collection(db, "recharges"), where("cajeroId", "==", authUser.uid)), (s) => {
      myRec = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      document.getElementById("cj-tb").innerHTML = myRec.map((r) => `<tr><td>${formatDateTime(r.createdAt)}</td><td>${escapeHTML(r.companyName)}</td><td>${formatCOP(r.amount)}</td><td>${formatCOP(r.creditedAmount || r.amount)}</td></tr>`).join("") || `<tr><td colspan="4">Vacío</td></tr>`;
    }),
    onSnapshot(query(collection(db, "recharge_requests"), where("receiverId", "==", authUser.uid)), (s) => {
      myReqs = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      const pend = myReqs.filter((r) => r.status === "pendiente");
      if (initReq && pend.some((r) => !knownReq.has(r.id))) notifyUser("💵 Solicitud", "Nuevo pago en tu Portal.", true);
      knownReq = new Set(pend.map((r) => r.id)); initReq = true; drawReqs();
    })
  ];
  function drawReqs() {
    const box = document.getElementById("caj-reqs-wrap"), pend = myReqs.filter((r) => r.status === "pendiente");
    if (!box) return;
    if (!pend.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="card" style="border:2px solid var(--warning);"><div class="card-title"><span>🔔 Pagos por Aprobar (${pend.length})</span></div>${pend.map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #e2e8f0;"><div><strong>${escapeHTML(r.companyName)}</strong> • ${formatCOP(r.amount)}<br/><small>Ref: ${escapeHTML(r.reference)}</small></div><button class="btn btn-sm btn-accent cj-rev" data-id="${r.id}">Revisar</button></div>`).join("")}</div>`;
    box.querySelectorAll(".cj-rev").forEach((b) => b.addEventListener("click", () => { const r = myReqs.find((x) => x.id === b.dataset.id); if (r) openApproveRequestModal(r, companies.find((c) => c.id === r.companyId), authUser.uid, userData.name, "cajero"); }));
  }
  function drawComp() {
    const el = document.getElementById("cj-list");
    el.innerHTML = companies.filter((c) => (c.name || "").toLowerCase().includes(filter) || (c.managerPhone || "").includes(filter)).map((c) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px;border-bottom:1px solid #e2e8f0;"><div><strong>${escapeHTML(c.name)}</strong> ${!c.firstRechargeDone ? "🎁" : ""}<br/><small>Saldo: ${formatCOP(c.balance || 0)}</small></div><button class="btn btn-sm btn-accent cj-rec" data-id="${c.id}">Recargar</button></div>`).join("");
    el.querySelectorAll(".cj-rec").forEach((b) => b.addEventListener("click", () => openRechargeModal(companies.find((x) => x.id === b.dataset.id), authUser.uid, userData.name, "cajero")));
  }
  const h = ["Fecha", "Empresa", "Efectivo", "Bono", "Total"], rows = () => myRec.map((r) => [formatDateTime(r.createdAt), r.companyName, r.amount || 0, r.bonusAmount || 0, r.creditedAmount || r.amount || 0]);
  document.getElementById("cj-x").addEventListener("click", () => exportTableToExcel("Cajero_Recargas", "Recargas", h, rows()));
  document.getElementById("cj-p").addEventListener("click", () => printTableReport(`Cajero ${userData.name}`, formatDateTime(new Date()), h, rows()));
}