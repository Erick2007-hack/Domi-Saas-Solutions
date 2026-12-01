import {
  db,
  cleanPhone,
  createAuthUserWithoutLogout,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  COMMISSION_PER_ORDER,
  MANAGER_BLOCK_LIMIT,
  formatCOP,
  escapeHTML,
  showToast,
  setLoading,
  openModal,
  closeModal,
  formatDateTime,
  toDateObj,
  getPeriodRange,
  playBeep,
  exportTableToExcel,
  printTableReport,
  createVillavoMap,
  searchAddressVillavo
} from "./core.js";
import { showCompanyQRModal } from "./portals.js";

const DAY_NAMES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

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

function isPastShiftEnd(shiftStart = "08:00", shiftEnd = "20:00") {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = String(shiftStart || "08:00").split(":").map(Number);
  const [eh, em] = String(shiftEnd || "20:00").split(":").map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin > startMin) {
    return nowMin >= endMin;
  }
  return nowMin >= endMin && nowMin < startMin;
}

// =======================================================
// 1. PANEL DEL GERENTE
// =======================================================
let unsubMgrComp = null;
let unsubMgrOrders = null;
let unsubMgrDrivers = null;
let unsubMgrClients = null;

export function initManagerPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  const companyId = userData.companyId;

  let activeTab = "despacho";
  let company = null;
  let orders = [];
  let drivers = [];
  let clients = [];
  let knownPendingIds = new Set();
  let initialOrdersLoaded = false;
  let autoAssignBusy = false;

  container.innerHTML = `
    <div id="mgr-header-card"></div>
    <div id="mgr-balance-alert"></div>

    <div class="tabs">
      <button class="tab-btn active" data-tab="despacho">🛵 Despacho</button>
      <button class="tab-btn" data-tab="nuevo">➕ Nuevo Pedido</button>
      <button class="tab-btn" data-tab="domis">👥 Domiciliarios y Horarios</button>
      <button class="tab-btn" data-tab="clientes">📒 Clientes</button>
      <button class="tab-btn" data-tab="cortes">📊 Cortes</button>
    </div>

    <div id="mgr-tab-body"></div>
  `;

  const tabBtns = container.querySelectorAll(".tab-btn");
  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      renderActiveTab();
    });
  });

  if (unsubMgrComp) unsubMgrComp();
  if (unsubMgrOrders) unsubMgrOrders();
  if (unsubMgrDrivers) unsubMgrDrivers();
  if (unsubMgrClients) unsubMgrClients();

  unsubMgrComp = onSnapshot(doc(db, "companies", companyId), (snap) => {
    if (!snap.exists()) return;
    company = { id: snap.id, ...snap.data() };
    renderHeader();
    if (activeTab === "despacho" || activeTab === "cortes") renderActiveTab();
    runAutoAssignIfEnabled();
  });

  unsubMgrDrivers = onSnapshot(
    query(collection(db, "users"), where("companyId", "==", companyId)),
    (snap) => {
      drivers = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((u) => u.role === "domiciliario");
      if (activeTab === "domis" || activeTab === "despacho") renderActiveTab();
      runAutoAssignIfEnabled();
    }
  );

  unsubMgrClients = onSnapshot(
    query(collection(db, "clients"), where("companyId", "==", companyId)),
    (snap) => {
      clients = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (activeTab === "clientes") renderActiveTab();
    }
  );

  unsubMgrOrders = onSnapshot(
    query(collection(db, "orders"), where("companyId", "==", companyId)),
    (snap) => {
      orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      orders.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));

      const currentPending = orders.filter((o) => o.status === "pendiente");
      if (initialOrdersLoaded) {
        const hasNew = currentPending.some((o) => !knownPendingIds.has(o.id));
        if (hasNew) {
          playBeep();
          showToast("🔔 ¡Nuevo pedido recibido!", "info");
        }
      }
      knownPendingIds = new Set(currentPending.map((o) => o.id));
      initialOrdersLoaded = true;

      if (activeTab === "despacho" || activeTab === "cortes") renderActiveTab();
      runAutoAssignIfEnabled();
    }
  );

  function isCompanyBlocked() {
    if (!company) return false;
    return (
      company.isBlocked === true ||
      ((company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= MANAGER_BLOCK_LIMIT)
    );
  }

  function renderHeader() {
    if (!company) return;
    const headerEl = document.getElementById("mgr-header-card");
    const alertEl = document.getElementById("mgr-balance-alert");
    const blocked = isCompanyBlocked();
    const lowBalance = !blocked && (company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= 0;

    headerEl.innerHTML = `
      <div class="card" style="padding:12px 16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div>
            <strong style="font-size:1.05rem;">${escapeHTML(company.name)}</strong>
            <div style="font-size:0.8rem; color:var(--muted);">
              Gerente: ${escapeHTML(userData.name)} • Comisión domi: <strong>${company.driverPct ?? 80}%</strong>
            </div>
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <button id="mgr-btn-qr" class="btn btn-sm btn-primary">📱 Mi QR</button>
            <button id="mgr-btn-pct" class="btn btn-sm btn-outline">⚙️ % Domis</button>
          </div>
        </div>
        <div style="display:flex; gap:14px; flex-wrap:wrap; margin-top:10px; font-size:0.88rem;">
          <span>Saldo: <strong style="color:${(company.balance || 0) < 0 ? "var(--danger)" : "var(--accent-dark)"};">${formatCOP(company.balance || 0)}</strong></span>
          <span>Pedidos Gratis: <strong>${company.freeOrdersRemaining || 0} / 25</strong></span>
        </div>
      </div>
    `;

    alertEl.innerHTML = blocked
      ? `<div class="alert alert-danger">🚫 <strong>CUENTA BLOQUEADA:</strong> Llegaste a ${formatCOP(MANAGER_BLOCK_LIMIT)}. Recarga con un Cajero o Super Admin para seguir despachando.</div>`
      : lowBalance
      ? `<div class="alert alert-warning">⚠️ <strong>Recordatorio:</strong> Tu saldo está en ${formatCOP(company.balance || 0)}. Recarga pronto antes de llegar a -$5.000.</div>`
      : "";

    document.getElementById("mgr-btn-qr").addEventListener("click", () => {
      showCompanyQRModal(companyId, company.name);
    });

    document.getElementById("mgr-btn-pct").addEventListener("click", () => {
      openModal(
        "Porcentaje Único de Domiciliarios",
        `
        <p style="font-size:0.85rem; color:var(--muted); margin-bottom:10px;">
          Este porcentaje aplica para todos tus domiciliarios en sus cortes. El resto es la ganancia de tu empresa.
        </p>
        <form id="mgr-pct-form">
          <div class="form-group">
            <label>Porcentaje para el Domiciliario (%)</label>
            <input id="mgr-pct-val" type="number" min="1" max="99" value="${company.driverPct ?? 80}" required />
          </div>
          <button type="submit" class="btn btn-accent btn-full">Guardar Porcentaje</button>
        </form>
      `
      );
      document.getElementById("mgr-pct-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const pct = Number(document.getElementById("mgr-pct-val").value);
        if (pct < 1 || pct > 99) return showToast("Pon un porcentaje entre 1 y 99.", "warning");
        await updateDoc(doc(db, "companies", companyId), { driverPct: pct });
        closeModal();
        showToast(`Porcentaje actualizado a ${pct}% domiciliario / ${100 - pct}% empresa.`, "success");
      });
    });
  }

  async function runAutoAssignIfEnabled() {
    if (!company || !company.autoAssign || isCompanyBlocked() || autoAssignBusy) return;
    const pendingOrders = orders.filter((o) => o.status === "pendiente");
    if (pendingOrders.length === 0) return;

    const todayDay = new Date().getDay();
    const eligible = drivers.filter((d) => {
      if (d.active === false || !d.isOnline) return false;
      if (Array.isArray(d.restDays) && d.restDays.includes(todayDay)) return false;
      return true;
    });
    if (eligible.length === 0) return;

    autoAssignBusy = true;
    try {
      // Ordenar pendiente más antiguo primero
      const oldestPending = [...pendingOrders].reverse();
      for (const order of oldestPending) {
        // Calcular carga y cercanía para cada domiciliario elegible
        const ranked = eligible
          .map((d) => {
            const activeCount = orders.filter(
              (o) => o.driverId === d.id && (o.status === "asignado" || o.status === "en_camino")
            ).length;
            const dist =
              d.lastLat && d.lastLng && order.pickup?.lat
                ? haversineKm(d.lastLat, d.lastLng, order.pickup.lat, order.pickup.lng)
                : 999;
            const lastFree = toDateObj(d.lastDeliveredAt)?.getTime() || 0;
            return { driver: d, activeCount, dist, lastFree };
          })
          .sort((a, b) => {
            if (a.activeCount !== b.activeCount) return a.activeCount - b.activeCount;
            if (a.dist !== b.dist) return a.dist - b.dist;
            return a.lastFree - b.lastFree;
          });

        const chosen = ranked[0].driver;
        await updateDoc(doc(db, "orders", order.id), {
          status: "asignado",
          driverId: chosen.id,
          driverName: chosen.name,
          driverPhone: chosen.phone,
          assignedAt: serverTimestamp()
        });
      }
    } catch (_) {}
    autoAssignBusy = false;
  }

  function renderActiveTab() {
    const body = document.getElementById("mgr-tab-body");
    if (!body) return;
    if (activeTab === "despacho") renderDispatchTab(body);
    else if (activeTab === "nuevo") renderManualOrderTab(body);
    else if (activeTab === "domis") renderDriversTab(body);
    else if (activeTab === "clientes") renderClientsTab(body);
    else renderManagerReportsTab(body);
  }

  // -------------------------------------------------------
  // TAB 1: DESPACHO EN VIVO
  // -------------------------------------------------------
  function renderDispatchTab(body) {
    if (!company) return;
    const activeOrders = orders.filter((o) => o.status !== "entregado" && o.status !== "cancelado");
    const onlineDrivers = drivers.filter((d) => d.active !== false && d.isOnline);
    const blocked = isCompanyBlocked();

    body.innerHTML = `
      <div class="card">
        <div class="switch-row">
          <div>
            <strong>⚡ Asignación Automática</strong>
            <div style="font-size:0.78rem; color:var(--muted);">
              Asigna al domiciliario más cercano / rápido en desocuparse. Si falta base, te avisa.
            </div>
          </div>
          <button id="btn-toggle-auto" class="btn btn-sm ${company.autoAssign ? "btn-accent" : "btn-outline"}">
            ${company.autoAssign ? "ENCENDIDO" : "APAGADO"}
          </button>
        </div>
      </div>

      <div class="stats-grid">
        <div class="stat-box"><div class="stat-label">Pedidos Activos</div><div class="stat-value">${activeOrders.length}</div></div>
        <div class="stat-box"><div class="stat-label">Domis en Turno</div><div class="stat-value" style="color:var(--accent-dark);">${onlineDrivers.length}</div></div>
      </div>

      <div class="card">
        <div class="card-title"><span>📋 Pedidos en Curso (${activeOrders.length})</span></div>
        <div id="mgr-orders-list"></div>
      </div>
    `;

    document.getElementById("btn-toggle-auto").addEventListener("click", async () => {
      await updateDoc(doc(db, "companies", companyId), { autoAssign: !company.autoAssign });
      showToast(!company.autoAssign ? "Modo Automático activado." : "Modo Manual activado.", "info");
    });

    const listEl = document.getElementById("mgr-orders-list");
    if (activeOrders.length === 0) {
      listEl.innerHTML = `<p style="color:var(--muted); font-size:0.88rem;">No hay pedidos pendientes ni en camino ahora mismo.</p>`;
      return;
    }

    const todayDay = new Date().getDay();
    const availableDrivers = drivers.filter((d) => d.active !== false);

    listEl.innerHTML = activeOrders
      .map((o) => {
        const assignedDriver = drivers.find((d) => d.id === o.driverId);
        const needChange = o.changeRequired || 0;
        const driverBase = assignedDriver ? assignedDriver.currentBase || 0 : 0;
        const baseAlert =
          assignedDriver && needChange > 0 && driverBase < needChange
            ? `<div class="alert alert-warning" style="margin:6px 0; padding:8px;">
                ⚠️ <strong>ALERTA DE BASE:</strong> El cliente pidió vueltas de <strong>${formatCOP(needChange)}</strong>, pero <strong>${escapeHTML(assignedDriver.name)}</strong> solo reportó <strong>${formatCOP(driverBase)}</strong> de base. ¡Tú decides si lo dejas o lo reasignas!
              </div>`
            : "";

        const stBadge =
          o.status === "pendiente"
            ? `<span class="badge badge-warning">Pendiente</span>`
            : o.status === "asignado"
            ? `<span class="badge badge-info">Asignado</span>`
            : `<span class="badge badge-success">En camino</span>`;

        return `
          <div style="border:1px solid #cbd5e1; border-radius:10px; padding:12px; margin-bottom:10px; background:#fff;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
              <div><strong>${escapeHTML(o.clientName)}</strong> (${escapeHTML(o.clientPhone)})</div>
              ${stBadge}
            </div>
            <div style="font-size:0.82rem; color:var(--muted); margin:4px 0;">
              ${formatDateTime(o.createdAt)} • ${o.distanceKm} km • Pago: ${escapeHTML(o.paymentMethod)}
              ${needChange > 0 ? `• <strong>Vueltas: ${formatCOP(needChange)}</strong>` : ""}
            </div>
            <div style="font-size:0.84rem; margin:6px 0;">
              <div><strong>A:</strong> ${escapeHTML(o.pickup?.address || "")} ${o.pickup?.note ? `(${escapeHTML(o.pickup.note)})` : ""}</div>
              <div><strong>B:</strong> ${escapeHTML(o.dropoff?.address || "")} ${o.dropoff?.note ? `(${escapeHTML(o.dropoff.note)})` : ""}</div>
              <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin:8px 0;">
              <div>
                <strong>Valor: ${formatCOP(o.finalPrice)}</strong>
                ${o.finalPrice < o.calculatedPrice ? `<small style="color:var(--accent-dark);">(Rebajado de ${formatCOP(o.calculatedPrice)})</small>` : ""}
              </div>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-sm btn-outline btn-lower-price" data-id="${o.id}">💲 Bajar Precio</button>
                <button class="btn btn-sm btn-danger btn-cancel-order" data-id="${o.id}">✕ Cancelar</button>
              </div>
            </div>
            ${baseAlert}
            <div style="display:flex; gap:6px; align-items:center; margin-top:8px; flex-wrap:wrap;">
              <select class="sel-assign-driver" id="sel-drv-${o.id}" style="flex:1; min-width:190px;" ${blocked ? "disabled" : ""}>
                <option value="">-- Elegir domiciliario --</option>
                ${availableDrivers
                  .map((d) => {
                    const isRest = Array.isArray(d.restDays) && d.restDays.includes(todayDay);
                    const tag = !d.isOnline ? "(Offline)" : isRest ? "(Descanso)" : "(Activo)";
                    const warn = needChange > 0 && (d.currentBase || 0) < needChange ? "⚠️ Base baja" : "";
                    return `<option value="${d.id}" ${o.driverId === d.id ? "selected" : ""}>
                      ${escapeHTML(d.name)} ${tag} • Base: ${formatCOP(d.currentBase || 0)} ${warn}
                    </option>`;
                  })
                  .join("")}
              </select>
              <button class="btn btn-sm btn-primary btn-assign-go" data-id="${o.id}" ${blocked ? "disabled" : ""}>Asignar</button>
            </div>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll(".btn-assign-go").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.id;
        const drvId = document.getElementById(`sel-drv-${oid}`).value;
        if (!drvId) return showToast("Selecciona un domiciliario.", "warning");
        const drv = drivers.find((d) => d.id === drvId);
        await updateDoc(doc(db, "orders", oid), {
          status: "asignado",
          driverId: drv.id,
          driverName: drv.name,
          driverPhone: drv.phone,
          assignedAt: serverTimestamp()
        });
        showToast(`Asignado a ${drv.name}.`, "success");
      });
    });

    listEl.querySelectorAll(".btn-lower-price").forEach((btn) => {
      btn.addEventListener("click", () => {
        const order = orders.find((x) => x.id === btn.dataset.id);
        if (!order) return;
        openModal(
          "Modificar Precio (Solo Rebajar)",
          `
          <p style="font-size:0.85rem; margin-bottom:10px;">
            Tarifa cotizada por sistema: <strong>${formatCOP(order.calculatedPrice)}</strong>.<br/>
            <span style="color:var(--muted);">Puedes dejarlo más barato. Para cobrar más caro, habla con Soporte.</span>
          </p>
          <form id="lower-price-form">
            <div class="form-group">
              <label>Nuevo Valor ($ COP)</label>
              <input id="new-lower-price" type="number" min="1000" max="${order.calculatedPrice}" value="${order.finalPrice}" required />
            </div>
            <button type="submit" class="btn btn-accent btn-full">Aplicar Descuento</button>
          </form>
        `
        );
        document.getElementById("lower-price-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          const val = Number(document.getElementById("new-lower-price").value);
          if (val > order.calculatedPrice) {
            return showToast("No puedes subir el precio por encima de lo cotizado. Contacta a Soporte.", "danger");
          }
          if (val < 1000) return showToast("Valor inválido.", "warning");
          await updateDoc(doc(db, "orders", order.id), { finalPrice: val });
          closeModal();
          showToast("Precio rebajado.", "success");
        });
      });
    });

    listEl.querySelectorAll(".btn-cancel-order").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("¿Seguro deseas cancelar este pedido?")) return;
        await updateDoc(doc(db, "orders", btn.dataset.id), { status: "cancelado" });
        showToast("Pedido cancelado.", "info");
      });
    });
  }

  // -------------------------------------------------------
  // TAB 2: CREAR PEDIDO MANUAL (GERENTE)
  // -------------------------------------------------------
  function renderManualOrderTab(body) {
    if (isCompanyBlocked()) {
      body.innerHTML = `<div class="alert alert-danger">Tu cuenta está bloqueada por saldo en -$5.000. Recarga para crear pedidos.</div>`;
      return;
    }
    let quote = null;
    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>➕ Crear Pedido Manual</span></div>
        <div class="row-2">
          <div class="form-group"><label>Teléfono Cliente</label><input id="m-phone" type="tel" inputmode="numeric" /></div>
          <div class="form-group"><label>Nombre Cliente</label><input id="m-name" type="text" /></div>
        </div>
        <div class="form-group">
          <label style="color:var(--accent-dark);">📍 Punto A (Recogida)</label>
          <div style="display:flex; gap:6px; margin-bottom:6px;">
            <input id="m-search-a" type="text" placeholder="Buscar dirección A..." />
            <button id="m-btn-a" type="button" class="btn btn-sm btn-primary">Buscar</button>
          </div>
          <div id="m-res-a" class="search-results hidden"></div>
          <input id="m-note-a" type="text" placeholder="Detalle Punto A" />
        </div>
        <div class="form-group">
          <label style="color:var(--danger);">🏁 Punto B (Entrega)</label>
          <div style="display:flex; gap:6px; margin-bottom:6px;">
            <input id="m-search-b" type="text" placeholder="Buscar dirección B..." />
            <button id="m-btn-b" type="button" class="btn btn-sm btn-primary">Buscar</button>
          </div>
          <div id="m-res-b" class="search-results hidden"></div>
          <input id="m-note-b" type="text" placeholder="Detalle Punto B" />
        </div>
        <div style="display:flex; gap:8px; margin-bottom:6px;">
          <button id="m-pin-a" type="button" class="btn btn-sm btn-accent" style="flex:1;">Pin A</button>
          <button id="m-pin-b" type="button" class="btn btn-sm btn-outline" style="flex:1;">Pin B</button>
        </div>
        <div id="mgr-map" class="map-box"></div>
        <div id="m-quote-box" class="alert alert-info">Marca A y B en el mapa para cotizar.</div>
        <div class="form-group"><label>Detalles</label><textarea id="m-details" rows="2"></textarea></div>
        <div class="row-2">
          <div class="form-group">
            <label>Pago</label>
            <select id="m-pay"><option value="Efectivo">Efectivo</option><option value="Transferencia">Transferencia</option></select>
          </div>
          <div class="form-group"><label>Vueltas ($)</label><input id="m-change" type="number" min="0" value="0" /></div>
        </div>
        <button id="m-submit" class="btn btn-accent btn-full" disabled>Crear Pedido</button>
      </div>
    `;

    const mapCtrl = createVillavoMap("mgr-map", (q) => {
      const box = document.getElementById("m-quote-box");
      const btn = document.getElementById("m-submit");
      if (!q.ready) { quote = null; btn.disabled = true; return; }
      quote = q;
      btn.disabled = false;
      box.className = "alert alert-success";
      box.innerHTML = `<strong>${q.distanceKm} km</strong> • Tarifa: <strong>${formatCOP(q.finalPrice)}</strong>`;
    });

    document.getElementById("m-pin-a").addEventListener("click", () => mapCtrl.setMode("A"));
    document.getElementById("m-pin-b").addEventListener("click", () => mapCtrl.setMode("B"));

    async function doSearch(which, inId, resId) {
      const resBox = document.getElementById(resId);
      resBox.classList.remove("hidden");
      resBox.innerHTML = `<div class="search-item">Buscando...</div>`;
      const items = await searchAddressVillavo(document.getElementById(inId).value);
      resBox.innerHTML = items.length === 0
        ? `<div class="search-item">No encontrado. Usa el mapa.</div>`
        : items.map((it, idx) => `<div class="search-item" data-idx="${idx}">📍 ${escapeHTML(it.label)}</div>`).join("");
      resBox.querySelectorAll(".search-item").forEach((el) => {
        el.addEventListener("click", () => {
          const ch = items[Number(el.dataset.idx)];
          mapCtrl.setPoint(which, ch.lat, ch.lng, ch.label);
          document.getElementById(inId).value = ch.label;
          resBox.classList.add("hidden");
        });
      });
    }
    document.getElementById("m-btn-a").addEventListener("click", () => doSearch("A", "m-search-a", "m-res-a"));
    document.getElementById("m-btn-b").addEventListener("click", () => doSearch("B", "m-search-b", "m-res-b"));

    document.getElementById("m-submit").addEventListener("click", async () => {
      const phone = cleanPhone(document.getElementById("m-phone").value);
      const name = document.getElementById("m-name").value.trim();
      const details = document.getElementById("m-details").value.trim();
      if (phone.length < 7 || !name || !quote || !details) return showToast("Completa todos los campos.", "warning");
      setLoading(true, "Creando pedido...");
      try {
        await addDoc(collection(db, "orders"), {
          companyId,
          clientPhone: phone,
          clientName: name,
          isRegisteredClient: false,
          pickup: { lat: quote.pointA.lat, lng: quote.pointA.lng, address: document.getElementById("m-search-a").value || quote.pointA.address, note: document.getElementById("m-note-a").value.trim() },
          dropoff: { lat: quote.pointB.lat, lng: quote.pointB.lng, address: document.getElementById("m-search-b").value || quote.pointB.address, note: document.getElementById("m-note-b").value.trim() },
          distanceKm: quote.distanceKm,
          calculatedPrice: quote.finalPrice,
          finalPrice: quote.finalPrice,
          details,
          paymentMethod: document.getElementById("m-pay").value,
          changeRequired: Math.max(0, Number(document.getElementById("m-change").value) || 0),
          status: "pendiente",
          driverId: null,
          driverName: "",
          driverPhone: "",
          createdAt: serverTimestamp()
        });
        setLoading(false);
        showToast("Pedido creado.", "success");
        activeTab = "despacho";
        tabBtns.forEach((b) => b.classList.toggle("active", b.dataset.tab === "despacho"));
        renderActiveTab();
      } catch (err) {
        setLoading(false);
        showToast("Error: " + err.message, "danger");
      }
    });
  }

  // -------------------------------------------------------
  // TAB 3: DOMICILIARIOS, HORARIOS Y DESCANSOS
  // -------------------------------------------------------
  function renderDriversTab(body) {
    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>➕ Registrar Domiciliario</span></div>
        <form id="create-driver-form">
          <div class="row-2">
            <div class="form-group"><label>Nombre Completo</label><input id="drv-name" type="text" required /></div>
            <div class="form-group"><label>Teléfono (Usuario)</label><input id="drv-phone" type="tel" inputmode="numeric" required /></div>
          </div>
          <div class="row-2">
            <div class="form-group"><label>Contraseña (mín. 6)</label><input id="drv-pass" type="text" minlength="6" required /></div>
            <div class="form-group"><label>Placa / Moto (Opcional)</label><input id="drv-plate" type="text" placeholder="Ej: ABC12D" /></div>
          </div>
          <div class="row-2">
            <div class="form-group"><label>Hora de Entrada</label><input id="drv-start" type="time" value="08:00" required /></div>
            <div class="form-group"><label>Hora de Salida</label><input id="drv-end" type="time" value="20:00" required /></div>
          </div>
          <div class="form-group">
            <label>Días de Descanso</label>
            <div class="days-grid" id="new-drv-rest-days">
              ${DAY_NAMES.map((dn, i) => `<label class="day-chip"><input type="checkbox" value="${i}" ${i === 0 ? "checked" : ""} /> ${dn}</label>`).join("")}
            </div>
          </div>
          <button type="submit" class="btn btn-accent btn-full">Registrar Domiciliario</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title"><span>Mis Domiciliarios (${drivers.length})</span></div>
        <div id="drivers-list-wrap"></div>
      </div>
    `;

    document.getElementById("create-driver-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("drv-name").value.trim();
      const phone = cleanPhone(document.getElementById("drv-phone").value);
      const pass = document.getElementById("drv-pass").value;
      const plate = document.getElementById("drv-plate").value.trim().toUpperCase();
      const shiftStart = document.getElementById("drv-start").value;
      const shiftEnd = document.getElementById("drv-end").value;
      const restDays = Array.from(document.querySelectorAll("#new-drv-rest-days input:checked")).map((c) => Number(c.value));

      if (phone.length < 7) return showToast("Teléfono inválido.", "warning");
      setLoading(true, "Registrando domiciliario...");
      try {
        const uid = await createAuthUserWithoutLogout(phone, pass);
        await setDoc(doc(db, "users", uid), {
          name,
          phone,
          plate,
          role: "domiciliario",
          companyId,
          active: true,
          isOnline: false,
          currentBase: 0,
          shiftStart,
          shiftEnd,
          restDays,
          lastDeliveredAt: null,
          createdAt: serverTimestamp()
        });
        setLoading(false);
        showToast("Domiciliario creado.", "success");
        e.target.reset();
      } catch (err) {
        setLoading(false);
        showToast(err.code === "auth/email-already-in-use" ? "Teléfono ya existe." : err.message, "danger");
      }
    });

    const wrap = document.getElementById("drivers-list-wrap");
    if (drivers.length === 0) {
      wrap.innerHTML = `<p style="color:var(--muted); font-size:0.86rem;">No tienes domiciliarios aún.</p>`;
      return;
    }

    wrap.innerHTML = drivers
      .map((d) => {
        const restStr = (d.restDays || []).map((idx) => DAY_NAMES[idx]).join(", ") || "Ninguno";
        return `
          <div style="border:1px solid #e2e8f0; border-radius:10px; padding:12px; margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
              <div><strong>${escapeHTML(d.name)}</strong> (${escapeHTML(d.phone)}) ${d.plate ? `• 🏍️ ${escapeHTML(d.plate)}` : ""}</div>
              ${d.isOnline ? `<span class="badge badge-success">En Turno</span>` : `<span class="badge badge-dark">Desconectado</span>`}
            </div>
            <div style="font-size:0.82rem; color:var(--muted); margin:6px 0;">
              Horario: <strong>${d.shiftStart || "08:00"} - ${d.shiftEnd || "20:00"}</strong> • Descanso: <strong>${restStr}</strong> • Base: <strong>${formatCOP(d.currentBase || 0)}</strong>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn btn-sm btn-primary btn-edit-sched" data-id="${d.id}">⏰ Editar Horario / Descanso</button>
              <button class="btn btn-sm btn-outline btn-toggle-drv" data-id="${d.id}" data-active="${d.active !== false}">
                ${d.active !== false ? "Desactivar" : "Activar"}
              </button>
            </div>
          </div>`;
      })
      .join("");

    wrap.querySelectorAll(".btn-edit-sched").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = drivers.find((x) => x.id === btn.dataset.id);
        if (!d) return;
        openModal(
          `Horario de ${d.name}`,
          `
          <form id="edit-sched-form">
            <div class="row-2">
              <div class="form-group"><label>Entrada</label><input id="ed-start" type="time" value="${d.shiftStart || "08:00"}" required /></div>
              <div class="form-group"><label>Salida</label><input id="ed-end" type="time" value="${d.shiftEnd || "20:00"}" required /></div>
            </div>
            <div class="form-group">
              <label>Días de Descanso</label>
              <div class="days-grid" id="ed-rest-days">
                ${DAY_NAMES.map((dn, i) => `<label class="day-chip"><input type="checkbox" value="${i}" ${(d.restDays || []).includes(i) ? "checked" : ""} /> ${dn}</label>`).join("")}
              </div>
            </div>
            <button type="submit" class="btn btn-accent btn-full">Guardar Horario</button>
          </form>
        `
        );
        document.getElementById("edit-sched-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          const shiftStart = document.getElementById("ed-start").value;
          const shiftEnd = document.getElementById("ed-end").value;
          const restDays = Array.from(document.querySelectorAll("#ed-rest-days input:checked")).map((c) => Number(c.value));
          await updateDoc(doc(db, "users", d.id), { shiftStart, shiftEnd, restDays });
          closeModal();
          showToast("Horario actualizado.", "success");
        });
      });
    });

    wrap.querySelectorAll(".btn-toggle-drv").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const active = btn.dataset.active === "true";
        await updateDoc(doc(db, "users", btn.dataset.id), { active: !active, isOnline: false });
        showToast(!active ? "Domiciliario activado." : "Domiciliario desactivado.", "info");
      });
    });
  }

  // -------------------------------------------------------
  // TAB 4: CLIENTES FRECUENTES (POR TELÉFONO)
  // -------------------------------------------------------
  function renderClientsTab(body) {
    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>➕ Registrar Cliente Frecuente</span></div>
        <p style="font-size:0.8rem; color:var(--muted); margin-bottom:10px;">
          Al escanear el QR, solo digita su teléfono y sus datos cargan automáticamente.
        </p>
        <form id="create-client-form">
          <div class="row-2">
            <div class="form-group"><label>Nombre / Comercio</label><input id="cli-name" type="text" required /></div>
            <div class="form-group"><label>Teléfono</label><input id="cli-phone" type="tel" inputmode="numeric" required /></div>
          </div>
          <button type="submit" class="btn btn-accent btn-full">Guardar Cliente</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title"><span>Clientes Registrados (${clients.length})</span></div>
        <div id="clients-list-wrap">
          ${
            clients.length === 0
              ? `<p style="color:var(--muted); font-size:0.86rem;">Sin clientes registrados.</p>`
              : clients
                  .map(
                    (c) => `
                  <div style="display:flex; justify-content:space-between; align-items:center; padding:8px; border-bottom:1px solid #e2e8f0;">
                    <div><strong>${escapeHTML(c.name)}</strong> • ${escapeHTML(c.phone)}</div>
                    <button class="btn btn-sm btn-danger btn-del-cli" data-id="${c.id}">Eliminar</button>
                  </div>`
                  )
                  .join("")
          }
        </div>
      </div>
    `;

    document.getElementById("create-client-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("cli-name").value.trim();
      const phone = cleanPhone(document.getElementById("cli-phone").value);
      if (phone.length < 7) return showToast("Teléfono inválido.", "warning");
      await setDoc(doc(db, "clients", `${companyId}_${phone}`), {
        companyId,
        name,
        phone,
        createdAt: serverTimestamp()
      });
      showToast("Cliente registrado.", "success");
      e.target.reset();
    });

    body.querySelectorAll(".btn-del-cli").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await deleteDoc(doc(db, "clients", btn.dataset.id));
        showToast("Cliente eliminado.", "info");
      });
    });
  }

  // -------------------------------------------------------
  // TAB 5: CORTES EXPORTABLES DEL GERENTE (NOCHE + SEMANAL %)
  // -------------------------------------------------------
  function renderManagerReportsTab(body) {
    const todayRange = getPeriodRange("today");
    const weekRange = getPeriodRange("week");
    const delivered = orders.filter((o) => o.status === "entregado");

    const todayOrders = delivered.filter((o) => {
      const d = toDateObj(o.deliveredAt || o.createdAt);
      return d && d >= todayRange.start && d <= todayRange.end;
    });

    const weekOrders = delivered.filter((o) => {
      const d = toDateObj(o.deliveredAt || o.createdAt);
      return d && d >= weekRange.start && d <= weekRange.end;
    });

    // Agrupar Corte de Noche por domiciliario
    const nightMap = {};
    todayOrders.forEach((o) => {
      const key = o.driverId || "sin_asignar";
      if (!nightMap[key]) {
        nightMap[key] = {
          driverName: o.driverName || "Sin nombre",
          count: 0,
          gross: 0,
          driverShare: 0,
          companyShare: 0
        };
      }
      const pct = o.driverPctApplied ?? company?.driverPct ?? 80;
      const dEarn = o.driverEarning ?? Math.round((o.finalPrice || 0) * (pct / 100));
      const cEarn = o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100));
      nightMap[key].count += 1;
      nightMap[key].gross += o.finalPrice || 0;
      nightMap[key].driverShare += dEarn;
      nightMap[key].companyShare += cEarn;
    });
    const nightSummary = Object.values(nightMap);

    const totalNightCompany = nightSummary.reduce((s, x) => s + x.companyShare, 0);
    const totalWeekCompany = weekOrders.reduce((s, o) => {
      const pct = o.driverPctApplied ?? company?.driverPct ?? 80;
      return s + (o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100)));
    }, 0);

    body.innerHTML = `
      <!-- CORTE DE NOCHE -->
      <div class="card">
        <div class="card-title">
          <span>🌙 Corte de Noche (${todayRange.label})</span>
          <div style="display:flex; gap:6px;">
            <button id="mgr-night-xlsx" class="btn btn-sm btn-accent">📊 Excel</button>
            <button id="mgr-night-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button>
          </div>
        </div>
        <p style="font-size:0.84rem; margin-bottom:10px;">
          Pedidos entregados hoy: <strong>${todayOrders.length}</strong> • Tu ganancia (%) hoy: <strong style="color:var(--accent-dark);">${formatCOP(totalNightCompany)}</strong>
        </p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Domiciliario</th><th>Entregas</th><th>Total Recaudado</th><th>Parte Domi (%)</th><th>Ganancia Empresa (%)</th></tr></thead>
            <tbody>
              ${
                nightSummary.length === 0
                  ? `<tr><td colspan="5" style="text-align:center; color:var(--muted);">Sin entregas hoy</td></tr>`
                  : nightSummary
                      .map(
                        (r) => `<tr>
                        <td><strong>${escapeHTML(r.driverName)}</strong></td>
                        <td>${r.count}</td>
                        <td>${formatCOP(r.gross)}</td>
                        <td>${formatCOP(r.driverShare)}</td>
                        <td><strong style="color:var(--accent-dark);">${formatCOP(r.companyShare)}</strong></td>
                      </tr>`
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>

      <!-- CORTE SEMANAL (SOLO GANANCIAS % DEL GERENTE) -->
      <div class="card">
        <div class="card-title">
          <span>📅 Corte Semanal — Solo Tus Ganancias (%)</span>
          <div style="display:flex; gap:6px;">
            <button id="mgr-week-xlsx" class="btn btn-sm btn-accent">📊 Excel</button>
            <button id="mgr-week-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button>
          </div>
        </div>
        <p style="font-size:0.84rem; margin-bottom:10px;">
          ${weekRange.label} • Entregas: <strong>${weekOrders.length}</strong> • <strong>Tu Ganancia Neta Semanal (%):</strong> <span style="color:var(--accent-dark); font-size:1.05rem; font-weight:800;">${formatCOP(totalWeekCompany)}</span>
        </p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Cliente</th><th>Domiciliario</th><th>% Aplicado Empresa</th><th>Ganancia Gerente ($)</th></tr></thead>
            <tbody>
              ${
                weekOrders.length === 0
                  ? `<tr><td colspan="5" style="text-align:center; color:var(--muted);">Sin entregas esta semana</td></tr>`
                  : weekOrders
                      .map((o) => {
                        const pct = o.driverPctApplied ?? company?.driverPct ?? 80;
                        const cEarn = o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100));
                        return `<tr>
                          <td>${formatDateTime(o.deliveredAt || o.createdAt)}</td>
                          <td>${escapeHTML(o.clientName)}</td>
                          <td>${escapeHTML(o.driverName)}</td>
                          <td>${100 - pct}%</td>
                          <td><strong style="color:var(--accent-dark);">${formatCOP(cEarn)}</strong></td>
                        </tr>`;
                      })
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    const nHeaders = ["Domiciliario", "Entregas", "Total Recaudado", "Parte Domiciliario", "Ganancia Empresa"];
    const nRows = nightSummary.map((r) => [r.driverName, r.count, r.gross, r.driverShare, r.companyShare]);
    document.getElementById("mgr-night-xlsx").addEventListener("click", () => exportTableToExcel("Corte_Noche_Gerente", "CorteNoche", nHeaders, nRows));
    document.getElementById("mgr-night-pdf").addEventListener("click", () =>
      printTableReport("Corte de Noche", `${company?.name} • ${todayRange.label}`, nHeaders, nRows, `<strong>Ganancia Empresa Hoy:</strong> ${formatCOP(totalNightCompany)}`)
    );

    const wHeaders = ["Fecha", "Cliente", "Domiciliario", "% Empresa", "Ganancia Gerente ($)"];
    const wRows = weekOrders.map((o) => {
      const pct = o.driverPctApplied ?? company?.driverPct ?? 80;
      const cEarn = o.companyEarning ?? Math.round((o.finalPrice || 0) * ((100 - pct) / 100));
      return [formatDateTime(o.deliveredAt || o.createdAt), o.clientName, o.driverName, `${100 - pct}%`, cEarn];
    });
    document.getElementById("mgr-week-xlsx").addEventListener("click", () => exportTableToExcel("Corte_Semanal_Gerente", "CorteSemanal", wHeaders, wRows));
    document.getElementById("mgr-week-pdf").addEventListener("click", () =>
      printTableReport("Corte Semanal Gerente", `${company?.name} • ${weekRange.label}`, wHeaders, wRows, `<strong>Total Ganancia Semanal (%):</strong> ${formatCOP(totalWeekCompany)}`)
    );
  }
}

// =======================================================
// 2. PANEL DEL DOMICILIARIO
// =======================================================
let unsubDrvUser = null;
let unsubDrvOrders = null;
let shiftTimer = null;

export function initDriverPanel(authUser, initialUserData) {
  const container = document.getElementById("app-content");
  let userData = initialUserData;
  let companyOrders = [];
  let activeTab = "pedidos";
  let reportPeriod = "today";
  let extendedShiftToday = false;
  let knownAssignedIds = new Set();
  let initLoad = false;

  container.innerHTML = `
    <div id="drv-status-card"></div>
    <div id="drv-shift-alert"></div>
    <div class="tabs">
      <button class="tab-btn active" data-tab="pedidos">🛵 Mis Pedidos</button>
      <button class="tab-btn" data-tab="cortes">💰 Mis Cortes (%)</button>
    </div>
    <div id="drv-tab-body"></div>
  `;

  const tabBtns = container.querySelectorAll(".tab-btn");
  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      tabBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeTab = btn.dataset.tab;
      renderBody();
    });
  });

  if (unsubDrvUser) unsubDrvUser();
  if (unsubDrvOrders) unsubDrvOrders();
  if (shiftTimer) clearInterval(shiftTimer);

  unsubDrvUser = onSnapshot(doc(db, "users", authUser.uid), (snap) => {
    if (!snap.exists()) return;
    userData = snap.data();
    renderStatusCard();
    checkSmartShiftClose();
  });

  unsubDrvOrders = onSnapshot(
    query(collection(db, "orders"), where("companyId", "==", userData.companyId)),
    (snap) => {
      companyOrders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      const myActive = companyOrders.filter(
        (o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino")
      );
      if (initLoad && myActive.some((o) => !knownAssignedIds.has(o.id))) {
        playBeep();
        showToast("🛵 ¡Te asignaron un nuevo domicilio!", "success");
      }
      knownAssignedIds = new Set(myActive.map((o) => o.id));
      initLoad = true;
      checkSmartShiftClose();
      renderBody();
    }
  );

  shiftTimer = setInterval(checkSmartShiftClose, 30000);

  async function checkSmartShiftClose() {
    const alertBox = document.getElementById("drv-shift-alert");
    if (!alertBox || !userData.isOnline) {
      if (alertBox) alertBox.innerHTML = "";
      return;
    }
    const pastEnd = isPastShiftEnd(userData.shiftStart, userData.shiftEnd);
    if (!pastEnd) {
      alertBox.innerHTML = "";
      return;
    }

    const pendingOrActive = companyOrders.filter(
      (o) => o.status === "pendiente" || o.status === "asignado" || o.status === "en_camino"
    );

    if (pendingOrActive.length === 0) {
      // No hay pedidos pendientes -> se apaga automáticamente
      await updateDoc(doc(db, "users", authUser.uid), { isOnline: false });
      showToast("⏰ Hora de salida cumplida sin pedidos pendientes. Turno cerrado automáticamente.", "info");
      alertBox.innerHTML = "";
    } else if (!extendedShiftToday) {
      // Hay pedidos pendientes -> NO se apaga, deja decidir al domiciliario
      alertBox.innerHTML = `
        <div class="alert alert-warning">
          ⏰ <strong>Ya pasó tu hora de salida (${userData.shiftEnd || "20:00"})</strong>, pero aún hay <strong>${pendingOrActive.length} pedido(s) pendientes</strong>.<br/>
          ¿Deseas seguir conectado ayudando o cerrar tu turno?
          <div style="display:flex; gap:8px; margin-top:8px;">
            <button id="drv-keep-going" class="btn btn-sm btn-accent">Seguir Conectado</button>
            <button id="drv-end-now" class="btn btn-sm btn-danger">Cerrar Turno</button>
          </div>
        </div>
      `;
      document.getElementById("drv-keep-going").addEventListener("click", () => {
        extendedShiftToday = true;
        alertBox.innerHTML = "";
        showToast("Sigues activo apoyando los pedidos pendientes.", "success");
      });
      document.getElementById("drv-end-now").addEventListener("click", async () => {
        await updateDoc(doc(db, "users", authUser.uid), { isOnline: false });
        alertBox.innerHTML = "";
      });
    }
  }

  function renderStatusCard() {
    const el = document.getElementById("drv-status-card");
    if (!el) return;
    const todayDay = new Date().getDay();
    const isRestToday = Array.isArray(userData.restDays) && userData.restDays.includes(todayDay);
    const restStr = (userData.restDays || []).map((i) => DAY_NAMES[i]).join(", ") || "Ninguno";

    el.innerHTML = `
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
          <div>
            <strong>${escapeHTML(userData.name)}</strong>
            <div style="font-size:0.8rem; color:var(--muted);">
              Horario: ${userData.shiftStart || "08:00"} - ${userData.shiftEnd || "20:00"} • Descanso: ${restStr}
            </div>
          </div>
          ${userData.isOnline ? `<span class="badge badge-success">EN TURNO</span>` : `<span class="badge badge-dark">DESCONECTADO</span>`}
        </div>

        ${isRestToday ? `<div class="alert alert-info">📅 Hoy es tu día de descanso asignado por el Gerente.</div>` : ""}

        <form id="drv-base-form" style="display:flex; gap:8px; align-items:flex-end; flex-wrap:wrap;">
          <div style="flex:1; min-width:150px;">
            <label>Base en efectivo disponible ($ COP)</label>
            <input id="drv-base-input" type="number" inputmode="numeric" min="0" value="${userData.currentBase || 0}" required />
          </div>
          <button type="submit" class="btn btn-sm ${userData.isOnline ? "btn-primary" : "btn-accent"}">
            ${userData.isOnline ? "Actualizar Base" : "Iniciar Turno y Guardar Base"}
          </button>
          ${
            userData.isOnline
              ? `<button type="button" id="drv-go-offline" class="btn btn-sm btn-danger">Desconectarse</button>`
              : ""
          }
        </form>
      </div>
    `;

    document.getElementById("drv-base-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const baseVal = Math.max(0, Number(document.getElementById("drv-base-input").value) || 0);
      const updates = { currentBase: baseVal, isOnline: true };
      extendedShiftToday = false;

      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            await updateDoc(doc(db, "users", authUser.uid), {
              ...updates,
              lastLat: pos.coords.latitude,
              lastLng: pos.coords.longitude
            });
          },
          async () => {
            await updateDoc(doc(db, "users", authUser.uid), updates);
          },
          { timeout: 4000 }
        );
      } else {
        await updateDoc(doc(db, "users", authUser.uid), updates);
      }
      showToast(`Base actualizada: ${formatCOP(baseVal)}. Estás en turno.`, "success");
    });

    const offBtn = document.getElementById("drv-go-offline");
    if (offBtn) {
      offBtn.addEventListener("click", async () => {
        await updateDoc(doc(db, "users", authUser.uid), { isOnline: false });
        showToast("Te desconectaste del turno.", "info");
      });
    }
  }

  function renderBody() {
    const body = document.getElementById("drv-tab-body");
    if (!body) return;
    if (activeTab === "pedidos") renderMyOrders(body);
    else renderDriverReports(body);
  }

  function renderMyOrders(body) {
    // Pedidos asignados a este domiciliario en orden de llegada (más antiguo primero)
    const myOrders = companyOrders
      .filter((o) => o.driverId === authUser.uid && (o.status === "asignado" || o.status === "en_camino"))
      .sort((a, b) => (toDateObj(a.assignedAt || a.createdAt)?.getTime() || 0) - (toDateObj(b.assignedAt || b.createdAt)?.getTime() || 0));

    if (myOrders.length === 0) {
      body.innerHTML = `<div class="card"><p style="color:var(--muted); text-align:center;">No tienes pedidos asignados en este momento.</p></div>`;
      return;
    }

    body.innerHTML = myOrders
      .map((o, idx) => {
        const mapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${o.pickup?.lat},${o.pickup?.lng}&destination=${o.dropoff?.lat},${o.dropoff?.lng}`;
        return `
          <div class="card">
            <div class="card-title">
              <span>Pedido #${idx + 1} • ${escapeHTML(o.clientName)}</span>
              <span class="badge ${o.status === "en_camino" ? "badge-info" : "badge-warning"}">
                ${o.status === "en_camino" ? "En Camino" : "Asignado"}
              </span>
            </div>
            <div style="font-size:0.86rem; display:grid; gap:6px; margin-bottom:10px;">
              <div>📞 <strong>Tel Cliente:</strong> ${escapeHTML(o.clientPhone)}</div>
              <div>📍 <strong>Recoger (A):</strong> ${escapeHTML(o.pickup?.address || "")} ${o.pickup?.note ? `(${escapeHTML(o.pickup.note)})` : ""}</div>
              <div>🏁 <strong>Entregar (B):</strong> ${escapeHTML(o.dropoff?.address || "")} ${o.dropoff?.note ? `(${escapeHTML(o.dropoff.note)})` : ""}</div>
              <div>📝 <strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
              <div>💵 <strong>Cobrar:</strong> <strong style="font-size:1rem; color:var(--accent-dark);">${formatCOP(o.finalPrice)}</strong> (${escapeHTML(o.paymentMethod)})</div>
              ${o.changeRequired > 0 ? `<div class="alert alert-warning" style="margin:2px 0;">🪙 <strong>Llevar vueltas de:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <a href="${mapsUrl}" target="_blank" rel="noopener" class="btn btn-sm btn-outline" style="text-decoration:none; flex:1;">🗺️ Ver Ruta Mapa</a>
              ${
                o.status === "asignado"
                  ? `<button class="btn btn-sm btn-info btn-drv-onway" data-id="${o.id}" style="flex:1;">🚀 Voy en Camino</button>`
                  : ""
              }
              <button class="btn btn-sm btn-accent btn-drv-deliver" data-id="${o.id}" style="flex:1;">✅ Marcar Entregado</button>
            </div>
          </div>`;
      })
      .join("");

    body.querySelectorAll(".btn-drv-onway").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await updateDoc(doc(db, "orders", btn.dataset.id), { status: "en_camino" });
        showToast("Estado actualizado: En camino.", "info");
      });
    });

    // MARCAR ENTREGADO SIN CÓDIGO PIN + DESCUENTO ATÓMICO AL GERENTE
    body.querySelectorAll(".btn-drv-deliver").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.id;
        setLoading(true, "Finalizando entrega...");
        try {
          await runTransaction(db, async (tx) => {
            const orderRef = doc(db, "orders", oid);
            const compRef = doc(db, "companies", userData.companyId);
            const drvRef = doc(db, "users", authUser.uid);

            const oSnap = await tx.get(orderRef);
            const cSnap = await tx.get(compRef);
            if (!oSnap.exists() || !cSnap.exists()) throw new Error("Datos no encontrados.");
            const oData = oSnap.data();
            if (oData.status === "entregado") throw new Error("Este pedido ya fue entregado.");

            const cData = cSnap.data();
            const freeLeft = cData.freeOrdersRemaining || 0;
            const currentBal = cData.balance || 0;
            const driverPct = cData.driverPct ?? 80;

            let newFree = freeLeft;
            let newBal = currentBal;
            let commissionCharged = 0;

            if (freeLeft > 0) {
              newFree = freeLeft - 1;
            } else {
              commissionCharged = COMMISSION_PER_ORDER;
              newBal = currentBal - COMMISSION_PER_ORDER;
            }

            const newBlocked = newFree <= 0 && newBal <= MANAGER_BLOCK_LIMIT;
            const driverEarning = Math.round((oData.finalPrice || 0) * (driverPct / 100));
            const companyEarning = Math.round((oData.finalPrice || 0) * ((100 - driverPct) / 100));

            tx.update(compRef, {
              freeOrdersRemaining: newFree,
              balance: newBal,
              isBlocked: newBlocked,
              updatedAt: serverTimestamp()
            });

            tx.update(orderRef, {
              status: "entregado",
              driverPctApplied: driverPct,
              driverEarning,
              companyEarning,
              commissionCharged,
              deliveredAt: serverTimestamp()
            });

            tx.update(drvRef, {
              lastDeliveredAt: serverTimestamp()
            });
          });

          setLoading(false);
          showToast("✅ ¡Pedido entregado exitosamente!", "success");
        } catch (err) {
          setLoading(false);
          showToast("Error: " + err.message, "danger");
        }
      });
    });
  }

  // CORTES DEL DOMICILIARIO: NOCHE, QUINCENAL Y MENSUAL (SOLO SU %)
  function renderDriverReports(body) {
    const range = getPeriodRange(reportPeriod);
    const myDelivered = companyOrders
      .filter((o) => {
        if (o.driverId !== authUser.uid || o.status !== "entregado") return false;
        const d = toDateObj(o.deliveredAt || o.createdAt);
        return d && d >= range.start && d <= range.end;
      })
      .sort((a, b) => (toDateObj(b.deliveredAt || b.createdAt)?.getTime() || 0) - (toDateObj(a.deliveredAt || a.createdAt)?.getTime() || 0));

    const totalMyPct = myDelivered.reduce((s, o) => s + (o.driverEarning || 0), 0);

    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>💰 Mis Cortes — Solo Tu Porcentaje (%)</span></div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
          <button class="btn btn-sm ${reportPeriod === "today" ? "btn-primary" : "btn-outline"} btn-rep-per" data-p="today">🌙 Corte de Noche</button>
          <button class="btn btn-sm ${reportPeriod === "quincena" ? "btn-primary" : "btn-outline"} btn-rep-per" data-p="quincena">📆 Quincenal</button>
          <button class="btn btn-sm ${reportPeriod === "month" ? "btn-primary" : "btn-outline"} btn-rep-per" data-p="month">🗓️ Mensual</button>
        </div>

        <div class="stats-grid">
          <div class="stat-box"><div class="stat-label">Entregas (${range.label})</div><div class="stat-value">${myDelivered.length}</div></div>
          <div class="stat-box"><div class="stat-label">Tu Ganancia (%)</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(totalMyPct)}</div></div>
        </div>

        <div style="display:flex; gap:6px; margin-bottom:10px;">
          <button id="drv-exp-xlsx" class="btn btn-sm btn-accent">📊 Exportar Excel</button>
          <button id="drv-exp-pdf" class="btn btn-sm btn-primary">🖨️ Exportar PDF</button>
        </div>

        <div class="table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Cliente</th><th>Distancia</th><th>Valor Domicilio</th><th>Tu %</th><th>Tu Ganancia ($)</th></tr></thead>
            <tbody>
              ${
                myDelivered.length === 0
                  ? `<tr><td colspan="6" style="text-align:center; color:var(--muted);">No hay entregas en este periodo.</td></tr>`
                  : myDelivered
                      .map(
                        (o) => `<tr>
                        <td>${formatDateTime(o.deliveredAt || o.createdAt)}</td>
                        <td>${escapeHTML(o.clientName)}</td>
                        <td>${o.distanceKm} km</td>
                        <td>${formatCOP(o.finalPrice)}</td>
                        <td>${o.driverPctApplied || 80}%</td>
                        <td><strong style="color:var(--accent-dark);">${formatCOP(o.driverEarning || 0)}</strong></td>
                      </tr>`
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    body.querySelectorAll(".btn-rep-per").forEach((btn) => {
      btn.addEventListener("click", () => {
        reportPeriod = btn.dataset.p;
        renderDriverReports(body);
      });
    });

    const headers = ["Fecha", "Cliente", "Distancia (km)", "Valor Domicilio", "Tu %", "Tu Ganancia ($)"];
    const rows = myDelivered.map((o) => [
      formatDateTime(o.deliveredAt || o.createdAt),
      o.clientName,
      o.distanceKm,
      o.finalPrice || 0,
      `${o.driverPctApplied || 80}%`,
      o.driverEarning || 0
    ]);

    document.getElementById("drv-exp-xlsx").addEventListener("click", () =>
      exportTableToExcel(`Corte_${reportPeriod}_${userData.name}`, "MisGanancias", headers, rows)
    );
    document.getElementById("drv-exp-pdf").addEventListener("click", () =>
      printTableReport(
        `Corte ${reportPeriod.toUpperCase()} - ${userData.name}`,
        range.label,
        headers,
        rows,
        `<strong>Total Entregas:</strong> ${myDelivered.length} • <strong>Tu Ganancia Total (%):</strong> ${formatCOP(totalMyPct)}`
      )
    );
  }
}