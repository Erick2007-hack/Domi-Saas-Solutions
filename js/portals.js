import {
  db, cleanPhone, createAuthUserWithoutLogout,
  collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, runTransaction, serverTimestamp,
  roundVillavoPrice, formatCOP, escapeHTML, showToast, setLoading, openModal, closeModal,
  formatDateTime, toDateObj, requestNotificationPermission, notifyUser,
  setupWakeLockButton, openOrderChatModal, exportTableToExcel, printTableReport,
  createVillavoMap, searchAddressVillavo
} from "./core.js";

export function distKm(lat1, lon1, lat2, lon2) {
  const R = 6371, dLat = ((lat2 - lat1) * Math.PI) / 180, dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function serviceLabel(type) {
  if (type === "mascotas") return "🐾 Mascotas";
  if (type === "personas") return "🛵 Personas";
  return "📦 Domicilio";
}

export function evaluateZonePricing(pointA, pointB, kmPrice, zones = [], serviceType = "domicilio", distanceKm = 0) {
  const zA = zones.filter((z) => distKm(pointA.lat, pointA.lng, z.lat, z.lng) <= (z.radiusKm || 1));
  const zB = zones.filter((z) => distKm(pointB.lat, pointB.lng, z.lat, z.lng) <= (z.radiusKm || 1));
  const anyRural = [...zA, ...zB].some((z) => z.zoneType === "rural");
  const anyUrban = zA.some((z) => z.zoneType === "urban") || zB.some((z) => z.zoneType === "urban");
  const hasUrban = zones.some((z) => z.zoneType === "urban");
  const areaType = anyRural || (hasUrban && !anyUrban) ? "Rural" : "Urbano";

  if (serviceType === "mascotas") {
    if (areaType === "Rural") {
      const p = roundVillavoPrice(20000 + (Number(distanceKm) || 0) * 2000);
      return { finalPrice: Math.max(22000, p), areaType: "Rural", zoneName: "", serviceType };
    }
    return { finalPrice: 20000, areaType: "Urbano", zoneName: "", serviceType };
  }

  if (serviceType === "personas") {
    const p = roundVillavoPrice((Number(distanceKm) || 0) * 2000);
    return { finalPrice: Math.max(8000, p), areaType, zoneName: "", serviceType };
  }

  const rural = [...zA, ...zB].filter((z) => z.zoneType === "rural").sort((a, b) => (b.fixedPrice || 0) - (a.fixedPrice || 0));
  if (rural.length > 0) {
    return { finalPrice: Math.max(8000, kmPrice, rural[0].fixedPrice), areaType: "Rural", zoneName: rural[0].name, serviceType };
  }
  const sameUrban = zA.filter((a) => a.zoneType === "urban" && zB.some((b) => b.id === a.id)).sort((a, b) => (a.radiusKm || 1) - (b.radiusKm || 1))[0];
  if (sameUrban) {
    return { finalPrice: Math.max(8000, sameUrban.fixedPrice), areaType: "Urbano", zoneName: sameUrban.name, serviceType };
  }
  return { finalPrice: Math.max(8000, kmPrice), areaType, zoneName: "", serviceType };
}

// =======================================================
// 1. PORTAL QR DEL CLIENTE (CON POPUP OBLIGATORIO TAMAÑO/PARADAS)
// =======================================================
let qrOrderUnsub = null;

export async function initQRClientPortal(companyId) {
  const container = document.getElementById("qr-content");
  const titleEl = document.getElementById("qr-company-title");
  setLoading(true, "Cargando...");
  requestNotificationPermission();

  try {
    const [compSnap, zonesSnap] = await Promise.all([
      getDoc(doc(db, "companies", companyId)),
      getDocs(query(collection(db, "company_zones"), where("companyId", "==", companyId)))
    ]);
    if (!compSnap.exists()) {
      setLoading(false);
      container.innerHTML = `<div class="card"><div class="alert alert-danger">QR inválido o empresa inactiva.</div></div>`;
      return;
    }
    const company = compSnap.data();
    const zones = zonesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    titleEl.textContent = company.name || "DOMI SAAS SOLUTIONS";

    const blocked = company.isBlocked === true || ((company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= -5000);
    if (blocked) {
      setLoading(false);
      container.innerHTML = `<div class="card"><h3>${escapeHTML(company.name)}</h3><div class="alert alert-warning" style="margin-top:8px;">Empresa temporalmente inactiva.</div></div>`;
      return;
    }
    setLoading(false);
    const savedId = localStorage.getItem(`domisaas_order_${companyId}`);
    if (savedId) renderQRLiveTracking(container, companyId, company.name, savedId);
    else renderQROrderForm(container, companyId, company, zones);
  } catch (err) {
    setLoading(false);
    container.innerHTML = `<div class="card"><div class="alert alert-danger">Error: ${escapeHTML(err.message)}</div></div>`;
  }
}

function renderQROrderForm(container, companyId, company, zones) {
  let rawQuote = null, currentQuote = null, isReg = false;
  const sizeFee = Number(company.largeSizeFee ?? 4000);
  const stopFee = Number(company.extraStopFee ?? 3000);

  container.innerHTML = `
    <div class="card">
      <div class="card-title"><span>Solicitar Servicio</span><span class="badge badge-info">${escapeHTML(company.name)}</span></div>
      <div class="form-group">
        <label>Tipo de Servicio</label>
        <select id="qr-service">
          <option value="domicilio">📦 Domicilio / Mandado</option>
          <option value="mascotas">🐾 Transporte de Mascotas</option>
          <option value="personas">🛵 Transporte de Personas</option>
        </select>
      </div>
      <div class="form-group">
        <label>Teléfono (Si estás registrado, cargan tus datos)</label>
        <div style="display:flex;gap:6px;"><input id="qr-phone" type="tel" inputmode="numeric" placeholder="Ej: 3101234567" /><button id="qr-lookup-btn" type="button" class="btn btn-primary btn-sm">Verificar</button></div>
        <small id="qr-client-status" style="color:var(--muted);display:block;margin-top:4px;"></small>
      </div>
      <div class="form-group"><label>Tu Nombre o Negocio</label><input id="qr-name" type="text" required /></div>
    </div>
    <div class="card">
      <div class="card-title"><span>Ubicaciones: Punto A y Punto B</span></div>
      <div class="form-group">
        <label style="color:var(--accent-dark);">📍 Punto A (Recoger)</label>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><input id="search-a" placeholder="Dirección o barrio A..." /><button id="btn-search-a" type="button" class="btn btn-primary btn-sm">Buscar</button><button id="btn-gps-a" type="button" class="btn btn-accent btn-sm">GPS</button></div>
        <div id="results-a" class="search-results hidden"></div>
        <input id="note-a" placeholder="Detalle A (casa, local...)" />
      </div>
      <div class="form-group">
        <label style="color:var(--danger);">🏁 Punto B (Entregar / Destino)</label>
        <div style="display:flex;gap:6px;margin-bottom:4px;"><input id="search-b" placeholder="Dirección o barrio B..." /><button id="btn-search-b" type="button" class="btn btn-primary btn-sm">Buscar</button><button id="btn-gps-b" type="button" class="btn btn-danger btn-sm">GPS</button></div>
        <div id="results-b" class="search-results hidden"></div>
        <input id="note-b" placeholder="Detalle B (apto, conjunto...)" />
      </div>
      <div style="display:flex;gap:8px;margin-bottom:6px;">
        <button id="pin-mode-a" type="button" class="btn btn-sm btn-accent" style="flex:1;">Poner Pin A</button>
        <button id="pin-mode-b" type="button" class="btn btn-sm btn-outline" style="flex:1;">Poner Pin B</button>
      </div>
      <div id="qr-map" class="map-box"></div>
      <div id="quote-box" class="alert alert-info">Marca <strong>A</strong> y <strong>B</strong> en el mapa para ver el valor base.</div>
    </div>
    <div class="card">
      <div class="form-group"><label>Detalles del Servicio</label><textarea id="qr-details" rows="2" placeholder="¿Qué se lleva, raza de mascota o indicaciones?"></textarea></div>
      <div class="row-2">
        <div class="form-group"><label>Pago</label><select id="qr-payment"><option value="Efectivo">Efectivo</option><option value="Transferencia">Transferencia / Nequi / Bre-B</option></select></div>
        <div class="form-group"><label>¿Necesitas vueltas? ($)</label><input id="qr-change" type="number" inputmode="numeric" min="0" value="0" /></div>
      </div>
      <button id="qr-submit-btn" type="button" class="btn btn-accent btn-full" disabled>Continuar y Confirmar</button>
    </div>
  `;

  function updateQuoteUI() {
    const box = document.getElementById("quote-box"), btn = document.getElementById("qr-submit-btn");
    if (!rawQuote || !rawQuote.ready) { currentQuote = null; btn.disabled = true; return; }
    const sType = document.getElementById("qr-service").value;
    const res = evaluateZonePricing(rawQuote.pointA, rawQuote.pointB, rawQuote.finalPrice, zones, sType, rawQuote.distanceKm);
    currentQuote = { ...rawQuote, ...res };
    btn.disabled = false; box.className = "alert alert-success";
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
      <div>${serviceLabel(sType)} • <strong>${res.areaType}</strong></div>
      <div style="font-size:1.2rem;font-weight:800;">Tarifa base: ${formatCOP(res.finalPrice)}</div>
    </div>`;
  }

  const mapCtrl = createVillavoMap("qr-map", (q) => { rawQuote = q; updateQuoteUI(); });
  document.getElementById("qr-service").addEventListener("change", updateQuoteUI);

  const btnA = document.getElementById("pin-mode-a"), btnB = document.getElementById("pin-mode-b");
  btnA.addEventListener("click", () => { mapCtrl.setMode("A"); btnA.className = "btn btn-sm btn-accent"; btnB.className = "btn btn-sm btn-outline"; });
  btnB.addEventListener("click", () => { mapCtrl.setMode("B"); btnB.className = "btn btn-sm btn-danger"; btnA.className = "btn btn-sm btn-outline"; });
  document.getElementById("btn-gps-a").addEventListener("click", () => mapCtrl.useGPS("A"));
  document.getElementById("btn-gps-b").addEventListener("click", () => mapCtrl.useGPS("B"));

  async function doSearch(which, inId, resId) {
    const resBox = document.getElementById(resId); resBox.classList.remove("hidden");
    resBox.innerHTML = `<div class="search-item">Buscando...</div>`;
    const items = await searchAddressVillavo(document.getElementById(inId).value);
    resBox.innerHTML = items.length === 0 ? `<div class="search-item">No hallado. Usa el mapa.</div>` : items.map((it, i) => `<div class="search-item" data-idx="${i}">📍 ${escapeHTML(it.label)}</div>`).join("");
    resBox.querySelectorAll(".search-item").forEach((el) => el.addEventListener("click", () => {
      const ch = items[Number(el.dataset.idx)]; if (!ch) return;
      mapCtrl.setPoint(which, ch.lat, ch.lng, ch.label); document.getElementById(inId).value = ch.label; resBox.classList.add("hidden");
    }));
  }
  document.getElementById("btn-search-a").addEventListener("click", () => doSearch("A", "search-a", "results-a"));
  document.getElementById("btn-search-b").addEventListener("click", () => doSearch("B", "search-b", "results-b"));

  document.getElementById("qr-lookup-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value), st = document.getElementById("qr-client-status");
    if (phone.length < 7) return showToast("Teléfono inválido.", "warning");
    setLoading(true, "Verificando...");
    const snap = await getDoc(doc(db, "clients", `${companyId}_${phone}`));
    setLoading(false);
    if (snap.exists()) {
      const cd = snap.data();
      document.getElementById("qr-name").value = cd.name || "";
      isReg = true; st.style.color = "var(--accent-dark)";
      if (cd.pickupLat && cd.pickupLng) {
        mapCtrl.setPoint("A", cd.pickupLat, cd.pickupLng, cd.pickupAddress || cd.name);
        document.getElementById("search-a").value = cd.pickupAddress || cd.name;
        mapCtrl.setMode("B"); btnB.className = "btn btn-sm btn-danger"; btnA.className = "btn btn-sm btn-outline";
        st.textContent = "✓ Negocio verificado. Punto A cargado (marca solo el Punto B).";
      } else { st.textContent = "✓ Cliente frecuente encontrado."; }
    } else {
      isReg = false; st.style.color = "var(--muted)"; st.textContent = "Cliente nuevo. Escribe tu nombre.";
    }
  });

  // VENTANA EMERGENTE OBLIGATORIA ANTES DE ENVIAR EL PEDIDO
  document.getElementById("qr-submit-btn").addEventListener("click", () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value);
    const name = document.getElementById("qr-name").value.trim();
    const details = document.getElementById("qr-details").value.trim();
    if (phone.length < 7 || !name || !currentQuote || !details) {
      return showToast("Completa teléfono, nombre, mapa y detalles primero.", "warning");
    }

    const sType = currentQuote.serviceType || "domicilio";
    const basePrice = currentQuote.finalPrice;
    const askSize = sType !== "personas";
    const sizeQuestion = sType === "mascotas"
      ? "¿La mascota o guacal es grande?"
      : "¿El pedido es grande o pesado (caja, bulto, mercado)?";

    openModal(
      `Confirmar Detalles • ${serviceLabel(sType)}`,
      `
      <div class="alert alert-info" style="font-size:0.84rem;">
        Responde estas preguntas obligatorias para calcular el valor exacto antes de enviar.
      </div>
      <form id="qr-confirm-modal-form">
        ${askSize ? `
          <div class="form-group">
            <label>${sizeQuestion}</label>
            <select id="qm-size" required>
              <option value="">-- Selecciona una opción --</option>
              <option value="0">No, tamaño normal ($0 extra)</option>
              <option value="1">Sí, es grande / pesado (+${formatCOP(sizeFee)})</option>
            </select>
          </div>
        ` : ""}
        <div class="form-group">
          <label>¿Tendrá paradas adicionales en el camino?</label>
          <select id="qm-stops" required>
            <option value="">-- Selecciona paradas --</option>
            <option value="0">0 paradas (Directo A → B)</option>
            <option value="1">1 parada adicional (+${formatCOP(stopFee)})</option>
            <option value="2">2 paradas adicionales (+${formatCOP(stopFee * 2)})</option>
            <option value="3">3 paradas adicionales (+${formatCOP(stopFee * 3)})</option>
          </select>
        </div>
        <div id="qm-total-box" class="alert alert-success" style="font-size:1rem; font-weight:800; text-align:center;">
          Tarifa base: ${formatCOP(basePrice)}
        </div>
        <button type="submit" class="btn btn-accent btn-full">✅ Confirmar y Enviar Solicitud</button>
      </form>
      `
    );

    const sizeSel = document.getElementById("qm-size");
    const stopsSel = document.getElementById("qm-stops");
    const totalBox = document.getElementById("qm-total-box");

    function calcModalTotal() {
      const isLarge = sizeSel ? sizeSel.value === "1" : false;
      const stops = Math.max(0, Number(stopsSel.value) || 0);
      const sCharge = isLarge ? sizeFee : 0;
      const stCharge = stops * stopFee;
      const total = basePrice + sCharge + stCharge;
      totalBox.innerHTML = `Total Final: ${formatCOP(total)}` +
        (sCharge + stCharge > 0 ? `<br/><small style="font-weight:500;">Base ${formatCOP(basePrice)}${sCharge ? ` + Tamaño ${formatCOP(sCharge)}` : ""}${stCharge ? ` + Paradas ${formatCOP(stCharge)}` : ""}</small>` : "");
      return { isLarge, stops, sCharge, stCharge, total };
    }

    if (sizeSel) sizeSel.addEventListener("change", calcModalTotal);
    stopsSel.addEventListener("change", calcModalTotal);

    document.getElementById("qr-confirm-modal-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (sizeSel && sizeSel.value === "") return showToast("Responde si el pedido es grande.", "warning");
      if (stopsSel.value === "") return showToast("Selecciona las paradas.", "warning");

      const { isLarge, stops, sCharge, stCharge, total } = calcModalTotal();
      closeModal();
      setLoading(true, "Enviando solicitud...");

      try {
        const ref = await addDoc(collection(db, "orders"), {
          companyId, clientPhone: phone, clientName: name, isRegisteredClient: isReg,
          serviceType: sType,
          pickup: { lat: currentQuote.pointA.lat, lng: currentQuote.pointA.lng, address: document.getElementById("search-a").value.trim() || currentQuote.pointA.address, note: document.getElementById("note-a").value.trim() },
          dropoff: { lat: currentQuote.pointB.lat, lng: currentQuote.pointB.lng, address: document.getElementById("search-b").value.trim() || currentQuote.pointB.address, note: document.getElementById("note-b").value.trim() },
          distanceKm: currentQuote.distanceKm,
          baseCalculatedPrice: basePrice,
          isLargeOrder: isLarge,
          extraStops: stops,
          sizeCharge: sCharge,
          stopsCharge: stCharge,
          calculatedPrice: total,
          finalPrice: total,
          areaType: currentQuote.areaType, specialZoneName: currentQuote.zoneName || "",
          details, paymentMethod: document.getElementById("qr-payment").value, changeRequired: Math.max(0, Number(document.getElementById("qr-change").value) || 0),
          status: "pendiente", driverId: null, driverName: "", driverPhone: "", createdAt: serverTimestamp()
        });
        localStorage.setItem(`domisaas_order_${companyId}`, ref.id);
        setLoading(false); renderQRLiveTracking(container, companyId, company.name, ref.id);
      } catch (err) { setLoading(false); showToast("Error: " + err.message, "danger"); }
    });
  });
}

function renderQRLiveTracking(container, companyId, companyName, orderId) {
  if (qrOrderUnsub) qrOrderUnsub();
  let lastStatus = null;
  qrOrderUnsub = onSnapshot(doc(db, "orders", orderId), (snap) => {
    if (!snap.exists()) { localStorage.removeItem(`domisaas_order_${companyId}`); location.reload(); return; }
    const o = snap.data();
    if (lastStatus && lastStatus !== o.status) notifyUser("Actualización", `Estado: ${o.status.toUpperCase()}`, false);
    lastStatus = o.status;
    const steps = {
      pendiente: { label: "Buscando conductor...", badge: "badge-warning", pct: 25 },
      asignado: { label: "Conductor asignado", badge: "badge-info", pct: 55 },
      en_camino: { label: "¡En camino!", badge: "badge-info", pct: 80 },
      entregado: { label: "✅ Finalizado", badge: "badge-success", pct: 100 },
      cancelado: { label: "❌ Cancelado", badge: "badge-danger", pct: 100 }
    };
    const st = steps[o.status] || steps.pendiente;
    const isActive = o.status !== "entregado" && o.status !== "cancelado";

    container.innerHTML = `
      <div class="card">
        <div class="card-title"><span>Pedido #${orderId.slice(0, 8)}</span><span class="badge ${st.badge}">${st.label}</span></div>
        <div style="background:#e2e8f0;height:10px;border-radius:8px;overflow:hidden;margin:8px 0 12px;"><div style="width:${st.pct}%;height:100%;background:var(--accent);transition:width 0.4s;"></div></div>
        <p style="font-size:0.82rem;color:var(--muted);margin-bottom:8px;">Empresa: <strong>${escapeHTML(companyName)}</strong> • <strong>${serviceLabel(o.serviceType)}</strong></p>
        ${o.driverName ? `<div class="alert alert-info">🛵 <strong>Asignado a:</strong> ${escapeHTML(o.driverName)} (Comunícate por el Chat)</div>` : `<div class="alert alert-warning">Esperando asignación...</div>`}
        <div style="font-size:0.86rem;display:grid;gap:5px;margin-bottom:12px;">
          <div><strong>Valor Total:</strong> ${formatCOP(o.finalPrice)} (${escapeHTML(o.paymentMethod)}) • ${escapeHTML(o.areaType || "Urbano")}</div>
          ${o.isLargeOrder ? `<div>📦 <strong>Recargo Tamaño Grande:</strong> +${formatCOP(o.sizeCharge || 0)}</div>` : ""}
          ${(o.extraStops || 0) > 0 ? `<div>🛑 <strong>Paradas Adicionales (${o.extraStops}):</strong> +${formatCOP(o.stopsCharge || 0)}</div>` : ""}
          ${o.changeRequired > 0 ? `<div><strong>Vueltas:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
          <div><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")}</div>
          <div><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")}</div>
          <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
          <div><strong>Hora:</strong> ${formatDateTime(o.createdAt)}</div>
        </div>
        ${isActive ? `<button id="qr-chat-btn" class="btn btn-primary btn-full">💬 Abrir Chat Temporal</button>` : `<button id="qr-new-btn" class="btn btn-accent btn-full">Hacer Otro Servicio</button>`}
      </div>
    `;
    document.getElementById("qr-chat-btn")?.addEventListener("click", () => openOrderChatModal(orderId, `#${orderId.slice(0, 6)}`, "cliente", o.clientName));
    document.getElementById("qr-new-btn")?.addEventListener("click", () => { localStorage.removeItem(`domisaas_order_${companyId}`); location.reload(); });
  });
}

// =======================================================
// PORTALES BANCARIOS Y APROBACIONES
// =======================================================
function renderMyPortalConfig(targetEl, authUser, userData, defaultLabel) {
  getDoc(doc(db, "payment_portals", authUser.uid)).then((snap) => {
    const p = snap.exists() ? snap.data() : { portalLabel: defaultLabel, bankMethod: "Nequi / Bancolombia / Bre-B", accountInfo: "", active: true };
    targetEl.innerHTML = `
      <div class="card">
        <div class="card-title"><span>💳 Mi Portal de Recarga (${escapeHTML(defaultLabel)})</span><span class="badge ${p.active !== false ? "badge-success" : "badge-dark"}">${p.active !== false ? "Activo" : "Pausado"}</span></div>
        <form id="my-portal-form">
          <div class="row-2">
            <div class="form-group"><label>Nombre Portal</label><input id="mp-label" value="${escapeHTML(p.portalLabel || defaultLabel)}" required /></div>
            <div class="form-group"><label>Banco / Medio</label><input id="mp-bank" value="${escapeHTML(p.bankMethod || "")}" required /></div>
          </div>
          <div class="form-group"><label>Cuenta / Llave Bre-B / Titular</label><input id="mp-acc" value="${escapeHTML(p.accountInfo || "")}" required /></div>
          <div style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;">
            <label class="day-chip"><input type="checkbox" id="mp-act" ${p.active !== false ? "checked" : ""} /> Visible para Gerentes</label>
            <button class="btn btn-sm btn-accent">Guardar Mi Banco</button>
          </div>
        </form>
      </div>`;
    document.getElementById("my-portal-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      await setDoc(doc(db, "payment_portals", authUser.uid), {
        ownerId: authUser.uid, ownerName: userData.name, ownerRole: userData.role,
        portalLabel: document.getElementById("mp-label").value.trim(),
        bankMethod: document.getElementById("mp-bank").value.trim(),
        accountInfo: document.getElementById("mp-acc").value.trim(),
        active: document.getElementById("mp-act").checked, updatedAt: serverTimestamp()
      }, { merge: true });
      showToast("Portal bancario guardado.", "success");
    });
  });
}

function openApproveRequestModal(req, company, actorUid, actorName, actorRole) {
  const isFirst = !company?.firstRechargeDone;
  openModal(`Revisar • ${req.companyName}`, `
    <div class="alert alert-info"><strong>Gerente:</strong> ${escapeHTML(req.managerName)}<br/><strong>Monto:</strong> ${formatCOP(req.amount)}<br/><strong>Ref:</strong> ${escapeHTML(req.reference)}</div>
    ${isFirst ? `<div class="alert alert-warning">🎁 <strong>¡PRIMERA RECARGA!</strong> Pon el bono +50% manual si aplica.</div>` : ""}
    <form id="apr-form">
      <div class="form-group"><label>Efectivo recibido en tu banco ($)</label><input id="apr-cash" type="number" min="1000" value="${req.amount}" required /></div>
      ${isFirst ? `<div class="form-group"><label>Bono 1ra Recarga ($)</label><input id="apr-bonus" type="number" min="0" value="0" /><button type="button" id="apr-50" class="btn btn-sm btn-outline" style="margin-top:4px;">Calcular 50%</button></div>` : ""}
      <button type="submit" class="btn btn-accent btn-full">✅ Aprobar y Cargar Saldo</button>
    </form>
    <hr style="margin:12px 0;border:none;border-top:1px solid #e2e8f0;"/>
    <div style="display:flex;gap:6px;"><input id="rej-reason" placeholder="Motivo rechazo..." /><button type="button" id="rej-btn" class="btn btn-sm btn-danger">❌ Rechazar</button></div>
  `);
  if (isFirst) document.getElementById("apr-50").addEventListener("click", () => { document.getElementById("apr-bonus").value = Math.round((Number(document.getElementById("apr-cash").value) || 0) * 0.5); });
  document.getElementById("apr-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cash = Number(document.getElementById("apr-cash").value) || 0, bonus = isFirst ? Math.max(0, Number(document.getElementById("apr-bonus").value) || 0) : 0, total = cash + bonus;
    setLoading(true, "Aprobando...");
    try {
      await runTransaction(db, async (tx) => {
        const cRef = doc(db, "companies", req.companyId), reqRef = doc(db, "recharge_requests", req.id);
        const [cSnap, rSnap] = await Promise.all([tx.get(cRef), tx.get(reqRef)]);
        if (!cSnap.exists() || !rSnap.exists()) throw new Error("No encontrado.");
        if (rSnap.data().status !== "pendiente") throw new Error("Ya atendida.");
        const newBal = (cSnap.data().balance || 0) + total;
        tx.update(cRef, { balance: newBal, firstRechargeDone: true, isBlocked: newBal <= -5000, updatedAt: serverTimestamp() });
        tx.update(reqRef, { status: "aprobado", approvedCash: cash, bonusAmount: bonus, creditedAmount: total, resolvedBy: actorName, resolvedAt: serverTimestamp() });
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
// 2. PANEL SUPER ADMIN
// =======================================================
let unsubAdm = [];

export function initAdminPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  requestNotificationPermission();
  let activeTab = "empresas", filterCompId = "";
  let companies = [], users = [], orders = [], clients = [], recharges = [], settlements = [], requests = [];
  let knownReqIds = new Set(), initReqLoad = false;

  container.innerHTML = `
    <div class="card" style="padding:12px 16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div><strong>Panel Super Admin</strong><div style="font-size:0.8rem;color:var(--muted);">${escapeHTML(userData.name)} • Control Total</div></div>
        <button id="adm-wake-btn" class="btn btn-sm btn-outline">💡 Pantalla: OFF</button>
      </div>
    </div>
    <div id="adm-my-portal-wrap"></div>
    <div id="adm-pending-reqs"></div>
    <div class="tabs">
      <button class="tab-btn active" data-tab="empresas">🏢 Empresas</button>
      <button class="tab-btn" data-tab="todo">👁️ Ver Todo</button>
      <button class="tab-btn" data-tab="cajeros">💵 Cajeros</button>
      <button class="tab-btn" data-tab="soporte">🛠️ Soporte</button>
    </div>
    <div id="admin-tab-body"></div>
  `;
  setupWakeLockButton("adm-wake-btn");
  renderMyPortalConfig(document.getElementById("adm-my-portal-wrap"), authUser, userData, "Portal 1 (Principal Admin)");

  const tabs = container.querySelectorAll(".tab-btn");
  tabs.forEach((b) => b.addEventListener("click", () => { tabs.forEach((x) => x.classList.remove("active")); b.classList.add("active"); activeTab = b.dataset.tab; renderTab(); }));

  unsubAdm.forEach((u) => u && u());
  unsubAdm = [
    onSnapshot(collection(db, "companies"), (s) => { companies = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawPendingReqs(); if (activeTab === "empresas" || activeTab === "todo") renderTab(); }),
    onSnapshot(collection(db, "users"), (s) => { users = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "todo" || activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "orders"), (s) => { orders = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0)); if (activeTab === "todo" || activeTab === "soporte") renderTab(); }),
    onSnapshot(collection(db, "clients"), (s) => { clients = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "todo") renderTab(); }),
    onSnapshot(collection(db, "recharges"), (s) => { recharges = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0)); if (activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "cashier_settlements"), (s) => { settlements = s.docs.map((d) => ({ id: d.id, ...d.data() })); if (activeTab === "cajeros") renderTab(); }),
    onSnapshot(collection(db, "recharge_requests"), (s) => {
      requests = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      const pendForMe = requests.filter((r) => r.status === "pendiente" && r.receiverId === authUser.uid);
      if (initReqLoad && pendForMe.some((r) => !knownReqIds.has(r.id))) notifyUser("💵 Solicitud de Recarga", "Nuevo comprobante para aprobar.", true);
      knownReqIds = new Set(pendForMe.map((r) => r.id)); initReqLoad = true;
      drawPendingReqs();
    })
  ];

  function drawPendingReqs() {
    const box = document.getElementById("adm-pending-reqs");
    if (!box) return;
    const pend = requests.filter((r) => r.status === "pendiente");
    if (!pend.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="card" style="border:2px solid var(--warning);">
      <div class="card-title"><span>🔔 Solicitudes Pendientes (${pend.length})</span></div>
      ${pend.map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:8px;border-bottom:1px solid #e2e8f0;">
        <div><strong>${escapeHTML(r.companyName)}</strong> • <strong>${formatCOP(r.amount)}</strong><br/><small>Para: ${escapeHTML(r.portalLabel)} • Ref: ${escapeHTML(r.reference)}</small></div>
        <button class="btn btn-sm btn-accent adm-rev-req" data-id="${r.id}">Revisar</button>
      </div>`).join("")}
    </div>`;
    box.querySelectorAll(".adm-rev-req").forEach((b) => b.addEventListener("click", () => {
      const r = requests.find((x) => x.id === b.dataset.id), comp = companies.find((c) => c.id === r.companyId);
      if (r) openApproveRequestModal(r, comp, authUser.uid, userData.name, "admin");
    }));
  }

  function renderTab() {
    const body = document.getElementById("admin-tab-body");
    if (!body) return;
    if (activeTab === "empresas") renderEmpresas(body);
    else if (activeTab === "todo") renderVerTodo(body);
    else if (activeTab === "cajeros") renderCajeros(body);
    else renderSoporte(body);
  }

  function renderEmpresas(body) {
    body.innerHTML = `
      <div class="stats-grid"><div class="stat-box"><div class="stat-label">Empresas</div><div class="stat-value">${companies.length}</div></div><div class="stat-box"><div class="stat-label">Saldo Total</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(companies.reduce((s, c) => s + (c.balance || 0), 0))}</div></div></div>
      <div class="card"><div class="card-title"><span>➕ Crear Empresa y Gerente</span></div>
        <form id="adm-new-comp"><div class="row-2"><div class="form-group"><label>Empresa</label><input id="nc-name" required /></div><div class="form-group"><label>Gerente</label><input id="nc-mgr" required /></div></div>
        <div class="row-2"><div class="form-group"><label>Teléfono</label><input id="nc-tel" type="tel" required /></div><div class="form-group"><label>Contraseña (mín. 6)</label><input id="nc-pass" minlength="6" required /></div></div>
        <button class="btn btn-accent btn-full">Crear Empresa (+25 Gratis y QR)</button></form>
      </div>
      <div class="card"><div class="card-title"><span>Empresas</span></div>
        ${companies.map((c) => {
          const domis = users.filter((u) => u.role === "domiciliario" && u.companyId === c.id).length;
          return `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;"><strong>${escapeHTML(c.name)}</strong><span class="badge ${c.isBlocked ? "badge-danger" : "badge-success"}">${c.isBlocked ? "Bloqueada" : "Activa"}</span></div>
            <div style="font-size:0.8rem;color:var(--muted);margin:4px 0;">Gerente: ${escapeHTML(c.managerName)} (${escapeHTML(c.managerPhone)}) • Domis: ${domis} • Saldo: <strong>${formatCOP(c.balance || 0)}</strong> • Gratis: ${c.freeOrdersRemaining || 0}/25</div>
            <div style="display:flex;gap:6px;"><button class="btn btn-sm btn-accent adm-rec" data-id="${c.id}">💵 Recarga Directa</button><button class="btn btn-sm btn-primary adm-qr" data-id="${c.id}">📱 QR</button></div>
          </div>`;
        }).join("") || `<p style="color:var(--muted);">Sin empresas.</p>`}
      </div>`;
    document.getElementById("adm-new-comp").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("nc-name").value.trim(), mgr = document.getElementById("nc-mgr").value.trim(), tel = cleanPhone(document.getElementById("nc-tel").value), pass = document.getElementById("nc-pass").value;
      if (tel.length < 7) return showToast("Teléfono inválido.", "warning");
      setLoading(true, "Creando...");
      try {
        const uid = await createAuthUserWithoutLogout(tel, pass), cRef = doc(collection(db, "companies"));
        await setDoc(cRef, { name, managerId: uid, managerName: mgr, managerPhone: tel, balance: 0, freeOrdersRemaining: 25, firstRechargeDone: false, isBlocked: false, driverPct: 80, largeSizeFee: 4000, extraStopFee: 3000, autoAssign: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
        await setDoc(doc(db, "users", uid), { name: mgr, phone: tel, role: "gerente", companyId: cRef.id, active: true, createdAt: serverTimestamp() });
        setLoading(false); e.target.reset(); showToast("Creada.", "success"); showCompanyQRModal(cRef.id, name);
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });
    body.querySelectorAll(".adm-rec").forEach((b) => b.addEventListener("click", () => { const c = companies.find((x) => x.id === b.dataset.id); if (c) openRechargeModal(c, authUser.uid, userData.name, "admin"); }));
    body.querySelectorAll(".adm-qr").forEach((b) => b.addEventListener("click", () => { const c = companies.find((x) => x.id === b.dataset.id); if (c) showCompanyQRModal(c.id, c.name); }));
  }

  function renderVerTodo(body) {
    const compName = (id) => companies.find((c) => c.id === id)?.name || "-";
    const domis = users.filter((u) => u.role === "domiciliario" && (!filterCompId || u.companyId === filterCompId));
    const filtOrders = orders.filter((o) => !filterCompId || o.companyId === filterCompId).slice(0, 40);
    const filtClients = clients.filter((cl) => !filterCompId || cl.companyId === filterCompId);
    body.innerHTML = `
      <div class="card"><select id="adm-fc"><option value="">🌐 Todas las empresas</option>${companies.map((c) => `<option value="${c.id}" ${filterCompId === c.id ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}</select></div>
      <div class="card"><div class="card-title"><span>🛵 Domiciliarios (${domis.length})</span></div>
        <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Empresa</th><th>Tel</th><th>Servicios</th><th>Estado</th><th>Base</th></tr></thead><tbody>
          ${domis.map((d) => `<tr><td><strong>${escapeHTML(d.name)}</strong></td><td>${escapeHTML(compName(d.companyId))}</td><td>${escapeHTML(d.phone)}</td><td>📦${d.canPets ? "🐾" : ""}${d.canPeople ? "🛵" : ""}</td><td>${d.isOnline ? "Activo" : "Off"}</td><td>${formatCOP(d.currentBase || 0)}</td></tr>`).join("") || `<tr><td colspan="6">Sin domiciliarios</td></tr>`}
        </tbody></table></div>
      </div>
      <div class="card"><div class="card-title"><span>📦 Pedidos en Vivo (${filtOrders.length})</span></div>
        <div class="table-wrap"><table><thead><tr><th>#ID</th><th>Tipo</th><th>Empresa</th><th>Cliente</th><th>Domi</th><th>Valor</th><th>Extras</th><th>Estado</th><th>Chat</th></tr></thead><tbody>
          ${filtOrders.map((o) => `<tr><td><code>${o.id.slice(0, 6)}</code></td><td>${serviceLabel(o.serviceType)}</td><td>${escapeHTML(compName(o.companyId))}</td><td>${escapeHTML(o.clientName)}</td><td>${escapeHTML(o.driverName || "-")}</td><td>${formatCOP(o.finalPrice)}</td><td>${o.isLargeOrder ? "📦" : ""}${(o.extraStops || 0) > 0 ? `🛑${o.extraStops}` : ""}</td><td>${o.status}</td><td>${o.status !== "entregado" && o.status !== "cancelado" ? `<button class="btn btn-sm btn-primary ac" data-id="${o.id}">💬</button>` : "-"}</td></tr>`).join("") || `<tr><td colspan="9">Sin pedidos</td></tr>`}
        </tbody></table></div>
      </div>
      <div class="card"><div class="card-title"><span>📒 Clientes (${filtClients.length})</span></div>
        <div style="font-size:0.84rem;">${filtClients.map((cl) => `• <strong>${escapeHTML(cl.name)}</strong> (${escapeHTML(cl.phone)}) ${cl.pickupLat ? "📍" : ""} — ${escapeHTML(compName(cl.companyId))}`).join("<br/>") || "Sin clientes."}</div>
      </div>`;
    document.getElementById("adm-fc").addEventListener("change", (e) => { filterCompId = e.target.value; renderVerTodo(body); });
    body.querySelectorAll(".ac").forEach((b) => b.addEventListener("click", () => openOrderChatModal(b.dataset.id, `#${b.dataset.id.slice(0, 6)}`, "admin", userData.name)));
  }

  function renderCajeros(body) {
    const cajeros = users.filter((u) => u.role === "cajero");
    const sum = cajeros.map((c) => {
      const rec = recharges.filter((r) => r.cajeroId === c.id).reduce((s, r) => s + (r.amount || 0), 0);
      const set = settlements.filter((x) => x.cajeroId === c.id).reduce((s, x) => s + (x.amountCollected || 0), 0);
      return { ...c, rec, set, pending: rec - set };
    });
    body.innerHTML = `
      <div class="card"><div class="card-title"><span>➕ Crear Cajero</span></div>
        <form id="ac-f"><div class="row-2"><div class="form-group"><label>Nombre</label><input id="cn" required /></div><div class="form-group"><label>Teléfono</label><input id="ct" type="tel" required /></div></div>
        <div class="form-group"><label>Contraseña (mín. 6)</label><input id="cp" minlength="6" required /></div><button class="btn btn-primary btn-full">Crear Cajero</button></form>
      </div>
      <div class="card"><div class="card-title"><span>Corte de Cajeros</span></div>
        ${sum.map((cs) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-bottom:8px;">
          <strong>${escapeHTML(cs.name)}</strong> (${escapeHTML(cs.phone)}) • Pendiente: <strong style="color:var(--accent-dark);">${formatCOP(cs.pending)}</strong>
          <div style="font-size:0.8rem;color:var(--muted);margin:4px 0;">Recaudado: ${formatCOP(cs.rec)} | Entregado: ${formatCOP(cs.set)}</div>
          <div style="display:flex;gap:6px;"><button class="btn btn-sm btn-accent cp" data-id="${cs.id}" data-n="${escapeHTML(cs.name)}" data-p="${cs.pending}">💰 Liquidar</button><button class="btn btn-sm btn-outline ct" data-id="${cs.id}" data-a="${cs.active !== false}">${cs.active !== false ? "Desactivar" : "Activar"}</button></div>
        </div>`).join("") || "Sin cajeros."}
      </div>
      <div class="card"><div class="card-title"><span>Historial Recargas</span><div><button id="rx" class="btn btn-sm btn-accent">📊 Excel</button> <button id="rp" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div>
        <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Cajero</th><th>Empresa</th><th>Efectivo</th><th>Bono</th><th>Total</th></tr></thead><tbody>
          ${recharges.map((r) => `<tr><td>${formatDateTime(r.createdAt)}</td><td>${escapeHTML(r.cajeroName)}</td><td>${escapeHTML(r.companyName)}</td><td>${formatCOP(r.amount)}</td><td>${formatCOP(r.bonusAmount || 0)}</td><td>${formatCOP(r.creditedAmount || r.amount)}</td></tr>`).join("") || `<tr><td colspan="6">Sin recargas</td></tr>`}
        </tbody></table></div>
      </div>`;
    document.getElementById("ac-f").addEventListener("submit", async (e) => {
      e.preventDefault(); setLoading(true, "Creando...");
      try {
        const tel = cleanPhone(document.getElementById("ct").value), uid = await createAuthUserWithoutLogout(tel, document.getElementById("cp").value);
        await setDoc(doc(db, "users", uid), { name: document.getElementById("cn").value.trim(), phone: tel, role: "cajero", active: true, createdAt: serverTimestamp() });
        setLoading(false); e.target.reset(); showToast("Cajero creado.", "success");
      } catch (err) { setLoading(false); showToast(err.message, "danger"); }
    });
    body.querySelectorAll(".cp").forEach((b) => b.addEventListener("click", () => {
      openModal(`Cobrar a ${b.dataset.n}`, `<form id="sf"><div class="form-group"><label>Monto ($)</label><input id="sa" type="number" min="1" value="${Math.max(0, Number(b.dataset.p))}" required /></div><button class="btn btn-accent btn-full">Guardar</button></form>`);
      document.getElementById("sf").addEventListener("submit", async (e) => {
        e.preventDefault(); await addDoc(collection(db, "cashier_settlements"), { cajeroId: b.dataset.id, cajeroName: b.dataset.n, amountCollected: Number(document.getElementById("sa").value), adminId: authUser.uid, createdAt: serverTimestamp() });
        closeModal(); showToast("Guardado.", "success");
      });
    }));
    body.querySelectorAll(".ct").forEach((b) => b.addEventListener("click", () => updateDoc(doc(db, "users", b.dataset.id), { active: b.dataset.a !== "true" })));
    const h = ["Fecha", "Cajero", "Empresa", "Efectivo", "Bono", "Saldo"], r = recharges.map((x) => [formatDateTime(x.createdAt), x.cajeroName, x.companyName, x.amount || 0, x.bonusAmount || 0, x.creditedAmount || x.amount || 0]);
    document.getElementById("rx").addEventListener("click", () => exportTableToExcel("Corte_Cajeros", "Recargas", h, r));
    document.getElementById("rp").addEventListener("click", () => printTableReport("Corte Cajeros", formatDateTime(new Date()), h, r));
  }

  function renderSoporte(body) {
    const act = orders.filter((o) => o.status !== "entregado" && o.status !== "cancelado");
    body.innerHTML = `<div class="card"><div class="card-title"><span>🛠️ Subir Tarifa Soporte</span></div>
      ${act.map((o) => `<div style="border-bottom:1px solid #e2e8f0;padding:8px 0;"><strong>${escapeHTML(o.clientName)}</strong> (${serviceLabel(o.serviceType)} • ${o.status}) • ${formatCOP(o.finalPrice)}<div style="display:flex;gap:6px;margin-top:4px;"><input id="sp-${o.id}" type="number" value="${o.finalPrice}" style="max-width:120px;" /><button class="btn btn-sm btn-warning sg" data-id="${o.id}">Subir</button></div></div>`).join("") || "Sin pedidos activos."}
    </div>`;
    body.querySelectorAll(".sg").forEach((b) => b.addEventListener("click", async () => {
      const p = Number(document.getElementById(`sp-${b.dataset.id}`).value);
      if (p < 8000) return showToast("Mínima $8.000.", "warning");
      await updateDoc(doc(db, "orders", b.dataset.id), { finalPrice: p, adjustedBySupport: true }); showToast("Actualizado.", "success");
    }));
  }
}

export function openRechargeModal(company, actorUid, actorName, actorRole) {
  const isFirst = !company.firstRechargeDone;
  openModal(`Recarga Directa • ${company.name}`, `${isFirst ? `<div class="alert alert-warning">🎁 ¡PRIMERA RECARGA!</div>` : ""}<form id="rec-form"><div class="form-group"><label>Efectivo ($)</label><input id="rec-cash" type="number" min="1000" step="500" required /></div>${isFirst ? `<div class="form-group"><label>Bono ($)</label><input id="rec-bonus" type="number" min="0" value="0" /><button type="button" id="b-50" class="btn btn-sm btn-outline" style="margin-top:4px;">50%</button></div>` : ""}<button class="btn btn-accent btn-full">Confirmar</button></form>`);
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

  container.innerHTML = `
    <div id="caj-portal-wrap"></div>
    <div id="caj-reqs-wrap"></div>
    <div class="alert alert-info">🔒 <strong>Cajero: ${escapeHTML(userData.name)}</strong> • Sin límite de cupo. Historial imborrable.</div>
    <div class="card"><div class="card-title"><span>Recarga Directa</span></div><input id="cj-find" placeholder="Buscar empresa..." /><div id="cj-list" style="margin-top:8px;"></div></div>
    <div class="card"><div class="card-title"><span>Mis Recargas</span><div><button id="cj-x" class="btn btn-sm btn-accent">📊 Excel</button> <button id="cj-p" class="btn btn-sm btn-primary">🖨️ PDF</button></div></div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Empresa</th><th>Efectivo</th><th>Total</th></tr></thead><tbody id="cj-tb"></tbody></table></div>
    </div>`;

  renderMyPortalConfig(document.getElementById("caj-portal-wrap"), authUser, userData, `Portal Cajero (${userData.name})`);
  document.getElementById("cj-find").addEventListener("input", (e) => { filter = e.target.value.toLowerCase(); drawComp(); });

  unsubCaj.forEach((u) => u && u());
  unsubCaj = [
    onSnapshot(collection(db, "companies"), (s) => { companies = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawComp(); drawReqs(); }),
    onSnapshot(query(collection(db, "recharges"), where("cajeroId", "==", authUser.uid)), (s) => {
      myRec = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      document.getElementById("cj-tb").innerHTML = myRec.map((r) => `<tr><td>${formatDateTime(r.createdAt)}</td><td>${escapeHTML(r.companyName)}</td><td>${formatCOP(r.amount)}</td><td>${formatCOP(r.creditedAmount || r.amount)}</td></tr>`).join("") || `<tr><td colspan="4">Sin recargas</td></tr>`;
    }),
    onSnapshot(query(collection(db, "recharge_requests"), where("receiverId", "==", authUser.uid)), (s) => {
      myReqs = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      const pend = myReqs.filter((r) => r.status === "pendiente");
      if (initReq && pend.some((r) => !knownReq.has(r.id))) notifyUser("💵 Solicitud de Recarga", "Nuevo pago en tu Portal.", true);
      knownReq = new Set(pend.map((r) => r.id)); initReq = true;
      drawReqs();
    })
  ];

  function drawReqs() {
    const box = document.getElementById("caj-reqs-wrap");
    if (!box) return;
    const pend = myReqs.filter((r) => r.status === "pendiente");
    if (!pend.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="card" style="border:2px solid var(--warning);">
      <div class="card-title"><span>🔔 Pagos por Aprobar (${pend.length})</span></div>
      ${pend.map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:8px;border-bottom:1px solid #e2e8f0;">
        <div><strong>${escapeHTML(r.companyName)}</strong> • <strong>${formatCOP(r.amount)}</strong><br/><small>Ref: ${escapeHTML(r.reference)}</small></div>
        <button class="btn btn-sm btn-accent cj-rev" data-id="${r.id}">Revisar</button>
      </div>`).join("")}
    </div>`;
    box.querySelectorAll(".cj-rev").forEach((b) => b.addEventListener("click", () => {
      const r = myReqs.find((x) => x.id === b.dataset.id), comp = companies.find((c) => c.id === r.companyId);
      if (r) openApproveRequestModal(r, comp, authUser.uid, userData.name, "cajero");
    }));
  }

  function drawComp() {
    const el = document.getElementById("cj-list");
    el.innerHTML = companies.filter((c) => (c.name || "").toLowerCase().includes(filter) || (c.managerPhone || "").includes(filter)).map((c) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px;border-bottom:1px solid #e2e8f0;">
        <div><strong>${escapeHTML(c.name)}</strong> ${!c.firstRechargeDone ? "🎁" : ""}<br/><small>Saldo: ${formatCOP(c.balance || 0)}</small></div>
        <button class="btn btn-sm btn-accent cj-rec" data-id="${c.id}">Recargar</button>
      </div>`).join("");
    el.querySelectorAll(".cj-rec").forEach((b) => b.addEventListener("click", () => { const c = companies.find((x) => x.id === b.dataset.id); if (c) openRechargeModal(c, authUser.uid, userData.name, "cajero"); }));
  }

  const h = ["Fecha", "Empresa", "Efectivo", "Bono", "Total"], rows = () => myRec.map((r) => [formatDateTime(r.createdAt), r.companyName, r.amount || 0, r.bonusAmount || 0, r.creditedAmount || r.amount || 0]);
  document.getElementById("cj-x").addEventListener("click", () => exportTableToExcel("Cajero_Recargas", "Recargas", h, rows()));
  document.getElementById("cj-p").addEventListener("click", () => printTableReport(`Cajero ${userData.name}`, formatDateTime(new Date()), h, rows()));
}