import {
  db,
  cleanPhone,
  createAuthUserWithoutLogout,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  formatCOP,
  escapeHTML,
  showToast,
  setLoading,
  openModal,
  closeModal,
  formatDateTime,
  toDateObj,
  playBeep,
  exportTableToExcel,
  printTableReport,
  createVillavoMap,
  searchAddressVillavo
} from "./core.js";

// =======================================================
// 1. PORTAL QR DEL CLIENTE
// =======================================================
let qrOrderUnsub = null;

export async function initQRClientPortal(companyId) {
  const container = document.getElementById("qr-content");
  const titleEl = document.getElementById("qr-company-title");
  setLoading(true, "Cargando empresa...");

  try {
    const compSnap = await getDoc(doc(db, "companies", companyId));
    if (!compSnap.exists()) {
      setLoading(false);
      container.innerHTML = `<div class="card"><div class="alert alert-danger">Este código QR no corresponde a ninguna empresa activa.</div></div>`;
      return;
    }

    const company = compSnap.data();
    titleEl.textContent = company.name || "DOMI SAAS SOLUTIONS";

    const isOutOfCredit =
      company.isBlocked === true ||
      ((company.freeOrdersRemaining || 0) <= 0 && (company.balance || 0) <= -5000);

    if (isOutOfCredit) {
      setLoading(false);
      container.innerHTML = `
        <div class="card">
          <h3>${escapeHTML(company.name)}</h3>
          <div class="alert alert-warning" style="margin-top:10px;">
            Esta empresa se encuentra temporalmente inactiva. Intenta más tarde.
          </div>
        </div>`;
      return;
    }

    setLoading(false);
    const savedOrderId = localStorage.getItem(`domisaas_order_${companyId}`);
    if (savedOrderId) {
      renderQRLiveTracking(container, companyId, company.name, savedOrderId);
    } else {
      renderQROrderForm(container, companyId, company);
    }
  } catch (err) {
    setLoading(false);
    container.innerHTML = `<div class="card"><div class="alert alert-danger">Error: ${escapeHTML(err.message)}</div></div>`;
  }
}

function renderQROrderForm(container, companyId, company) {
  let currentQuote = null;
  let isRegisteredClient = false;

  container.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>Solicitar Domicilio</span>
        <span class="badge badge-info">${escapeHTML(company.name)}</span>
      </div>
      <div class="form-group">
        <label>Tu Teléfono (Si estás registrado, cargan tus datos)</label>
        <div style="display:flex; gap:8px;">
          <input id="qr-phone" type="tel" inputmode="numeric" placeholder="Ej: 3101234567" />
          <button id="qr-lookup-btn" type="button" class="btn btn-primary btn-sm">Verificar</button>
        </div>
        <small id="qr-client-status" style="color:var(--muted); display:block; margin-top:4px;"></small>
      </div>
      <div class="form-group">
        <label>Tu Nombre o Nombre del Comercio</label>
        <input id="qr-name" type="text" placeholder="Ej: María Pérez / Asadero El Llano" required />
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>Ubicaciones (Obligatorio Punto A y Punto B)</span></div>
      <p style="font-size:0.8rem; color:var(--muted); margin-bottom:10px;">
        Busca una dirección o toca el mapa para poner los pines. Puedes arrastrarlos.
      </p>

      <div class="form-group">
        <label style="color:var(--accent-dark);">📍 Punto A — ¿Dónde se recoge?</label>
        <div style="display:flex; gap:6px; margin-bottom:6px;">
          <input id="search-a" type="text" placeholder="Buscar dirección o barrio (Ej: Barzal)" />
          <button id="btn-search-a" type="button" class="btn btn-primary btn-sm">Buscar</button>
          <button id="btn-gps-a" type="button" class="btn btn-accent btn-sm">GPS</button>
        </div>
        <div id="results-a" class="search-results hidden"></div>
        <input id="note-a" type="text" placeholder="Detalle Punto A (Casa, local, torre...)" />
      </div>

      <div class="form-group">
        <label style="color:var(--danger);">🏁 Punto B — ¿Dónde se entrega?</label>
        <div style="display:flex; gap:6px; margin-bottom:6px;">
          <input id="search-b" type="text" placeholder="Buscar dirección destino (Ej: La Grama)" />
          <button id="btn-search-b" type="button" class="btn btn-primary btn-sm">Buscar</button>
          <button id="btn-gps-b" type="button" class="btn btn-danger btn-sm">GPS</button>
        </div>
        <div id="results-b" class="search-results hidden"></div>
        <input id="note-b" type="text" placeholder="Detalle Punto B (Apto, conjunto, referencia...)" />
      </div>

      <div style="display:flex; gap:8px; margin-bottom:6px;">
        <button id="pin-mode-a" type="button" class="btn btn-sm btn-accent" style="flex:1;">Poner Pin A (Verde)</button>
        <button id="pin-mode-b" type="button" class="btn btn-sm btn-outline" style="flex:1;">Poner Pin B (Rojo)</button>
      </div>

      <div id="qr-map" class="map-box"></div>
      <div id="quote-box" class="alert alert-info">
        Marca el <strong>Punto A</strong> y el <strong>Punto B</strong> para cotizar automáticamente.
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>Detalles del Servicio y Vueltas</span></div>
      <div class="form-group">
        <label>¿Qué se debe hacer o llevar?</label>
        <textarea id="qr-details" rows="2" placeholder="Ej: Recoger 2 hamburguesas pagas / Llevar llaves..."></textarea>
      </div>
      <div class="row-2">
        <div class="form-group">
          <label>Medio de Pago</label>
          <select id="qr-payment">
            <option value="Efectivo">Efectivo</option>
            <option value="Transferencia">Transferencia / Nequi / Bre-B</option>
          </select>
        </div>
        <div class="form-group">
          <label>¿Necesitas vueltas? (Monto del cambio en $)</label>
          <input id="qr-change" type="number" inputmode="numeric" min="0" value="0" />
          <small style="color:var(--muted); font-size:0.75rem;">Ej: Si necesitas $30.000 de cambio, escribe 30000.</small>
        </div>
      </div>
      <button id="qr-submit-btn" type="button" class="btn btn-accent btn-full" disabled>
        Confirmar y Pedir Domicilio
      </button>
    </div>
  `;

  const mapCtrl = createVillavoMap("qr-map", (quote) => {
    const quoteBox = document.getElementById("quote-box");
    const submitBtn = document.getElementById("qr-submit-btn");
    if (!quote.ready) {
      currentQuote = null;
      submitBtn.disabled = true;
      return;
    }
    currentQuote = quote;
    submitBtn.disabled = false;
    quoteBox.className = "alert alert-success";
    quoteBox.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><strong>Distancia:</strong> ${quote.distanceKm} km ${quote.isEstimated ? "(estimada)" : "(ruta por calles)"}</div>
        <div style="font-size:1.2rem; font-weight:800;">Valor: ${formatCOP(quote.finalPrice)}</div>
      </div>`;
  });

  const btnModeA = document.getElementById("pin-mode-a");
  const btnModeB = document.getElementById("pin-mode-b");
  btnModeA.addEventListener("click", () => {
    mapCtrl.setMode("A");
    btnModeA.className = "btn btn-sm btn-accent";
    btnModeB.className = "btn btn-sm btn-outline";
  });
  btnModeB.addEventListener("click", () => {
    mapCtrl.setMode("B");
    btnModeB.className = "btn btn-sm btn-danger";
    btnModeA.className = "btn btn-sm btn-outline";
  });

  document.getElementById("btn-gps-a").addEventListener("click", () => mapCtrl.useGPS("A"));
  document.getElementById("btn-gps-b").addEventListener("click", () => mapCtrl.useGPS("B"));

  async function handleSearch(which, inputId, resultsId) {
    const q = document.getElementById(inputId).value;
    const resBox = document.getElementById(resultsId);
    resBox.innerHTML = `<div class="search-item">Buscando en Villavicencio...</div>`;
    resBox.classList.remove("hidden");
    const items = await searchAddressVillavo(q);
    if (items.length === 0) {
      resBox.innerHTML = `<div class="search-item">No encontrado. Ubica el Pin directamente en el mapa.</div>`;
      return;
    }
    resBox.innerHTML = items.map((it, idx) => `<div class="search-item" data-idx="${idx}">📍 ${escapeHTML(it.label)}</div>`).join("");
    resBox.querySelectorAll(".search-item").forEach((el) => {
      el.addEventListener("click", () => {
        const chosen = items[Number(el.dataset.idx)];
        mapCtrl.setPoint(which, chosen.lat, chosen.lng, chosen.label);
        document.getElementById(inputId).value = chosen.label;
        resBox.classList.add("hidden");
      });
    });
  }

  document.getElementById("btn-search-a").addEventListener("click", () => handleSearch("A", "search-a", "results-a"));
  document.getElementById("btn-search-b").addEventListener("click", () => handleSearch("B", "search-b", "results-b"));

  document.getElementById("qr-lookup-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value);
    const statusEl = document.getElementById("qr-client-status");
    const nameInput = document.getElementById("qr-name");
    if (phone.length < 7) return showToast("Escribe un teléfono válido.", "warning");

    setLoading(true, "Verificando...");
    try {
      const snap = await getDoc(doc(db, "clients", `${companyId}_${phone}`));
      setLoading(false);
      if (snap.exists()) {
        nameInput.value = snap.data().name || "";
        isRegisteredClient = true;
        statusEl.style.color = "var(--accent-dark)";
        statusEl.textContent = "✓ Cliente frecuente encontrado. Elige Punto A y B en el mapa.";
      } else {
        isRegisteredClient = false;
        statusEl.style.color = "var(--muted)";
        statusEl.textContent = "Cliente nuevo. Escribe tu nombre abajo.";
      }
    } catch (_) {
      setLoading(false);
      showToast("No se pudo verificar el teléfono.", "danger");
    }
  });

  document.getElementById("qr-submit-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value);
    const name = document.getElementById("qr-name").value.trim();
    const details = document.getElementById("qr-details").value.trim();
    const paymentMethod = document.getElementById("qr-payment").value;
    const changeRequired = Math.max(0, Number(document.getElementById("qr-change").value) || 0);
    const noteA = document.getElementById("note-a").value.trim();
    const noteB = document.getElementById("note-b").value.trim();

    if (phone.length < 7) return showToast("Ingresa tu teléfono.", "warning");
    if (!name) return showToast("Ingresa tu nombre.", "warning");
    if (!currentQuote) return showToast("Marca Punto A y Punto B en el mapa.", "warning");
    if (!details) return showToast("Describe los detalles del servicio.", "warning");

    setLoading(true, "Enviando solicitud...");
    try {
      const orderRef = await addDoc(collection(db, "orders"), {
        companyId,
        clientPhone: phone,
        clientName: name,
        isRegisteredClient,
        pickup: {
          lat: currentQuote.pointA.lat,
          lng: currentQuote.pointA.lng,
          address: document.getElementById("search-a").value.trim() || currentQuote.pointA.address,
          note: noteA
        },
        dropoff: {
          lat: currentQuote.pointB.lat,
          lng: currentQuote.pointB.lng,
          address: document.getElementById("search-b").value.trim() || currentQuote.pointB.address,
          note: noteB
        },
        distanceKm: currentQuote.distanceKm,
        calculatedPrice: currentQuote.finalPrice,
        finalPrice: currentQuote.finalPrice,
        details,
        paymentMethod,
        changeRequired,
        status: "pendiente",
        driverId: null,
        driverName: "",
        driverPhone: "",
        createdAt: serverTimestamp()
      });

      localStorage.setItem(`domisaas_order_${companyId}`, orderRef.id);
      setLoading(false);
      showToast("¡Pedido enviado!", "success");
      renderQRLiveTracking(container, companyId, company.name, orderRef.id);
    } catch (err) {
      setLoading(false);
      showToast("Error: " + err.message, "danger");
    }
  });
}

function renderQRLiveTracking(container, companyId, companyName, orderId) {
  if (qrOrderUnsub) qrOrderUnsub();
  let lastStatus = null;

  qrOrderUnsub = onSnapshot(doc(db, "orders", orderId), (snap) => {
    if (!snap.exists()) {
      localStorage.removeItem(`domisaas_order_${companyId}`);
      location.reload();
      return;
    }
    const o = snap.data();
    if (lastStatus && lastStatus !== o.status) playBeep();
    lastStatus = o.status;

    const steps = {
      pendiente: { label: "Esperando asignación...", badge: "badge-warning", pct: 25 },
      asignado: { label: "Domiciliario asignado", badge: "badge-info", pct: 55 },
      en_camino: { label: "¡Domiciliario en camino!", badge: "badge-info", pct: 80 },
      entregado: { label: "✅ Pedido Entregado", badge: "badge-success", pct: 100 },
      cancelado: { label: "❌ Pedido Cancelado", badge: "badge-danger", pct: 100 }
    };
    const st = steps[o.status] || steps.pendiente;

    container.innerHTML = `
      <div class="card">
        <div class="card-title">
          <span>Seguimiento en Vivo</span>
          <span class="badge ${st.badge}">${st.label}</span>
        </div>
        <div style="background:#e2e8f0; height:10px; border-radius:8px; overflow:hidden; margin:10px 0 14px;">
          <div style="width:${st.pct}%; height:100%; background:var(--accent); transition:width 0.4s;"></div>
        </div>
        <p style="font-size:0.85rem; color:var(--muted); margin-bottom:10px;">
          Empresa: <strong>${escapeHTML(companyName)}</strong> • Pedido: <code>${orderId.slice(0, 8)}</code>
        </p>
        ${
          o.driverName
            ? `<div class="alert alert-info">🛵 <strong>Domiciliario:</strong> ${escapeHTML(o.driverName)}<br/>📞 <strong>Teléfono:</strong> ${escapeHTML(o.driverPhone || "")}</div>`
            : `<div class="alert alert-warning">Tu pedido está en la central. En breve te asignan un domiciliario.</div>`
        }
        <div style="font-size:0.88rem; display:grid; gap:6px; margin-top:10px;">
          <div><strong>Valor a pagar:</strong> ${formatCOP(o.finalPrice)} (${escapeHTML(o.paymentMethod)})</div>
          ${o.changeRequired > 0 ? `<div><strong>Vueltas solicitadas:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
          <div><strong>Distancia:</strong> ${o.distanceKm} km</div>
          <div><strong>Recoger (A):</strong> ${escapeHTML(o.pickup?.address || "")}</div>
          <div><strong>Entregar (B):</strong> ${escapeHTML(o.dropoff?.address || "")}</div>
          <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
          <div><strong>Hora:</strong> ${formatDateTime(o.createdAt)}</div>
        </div>
        ${
          o.status === "entregado" || o.status === "cancelado"
            ? `<button id="qr-new-order-btn" class="btn btn-primary btn-full" style="margin-top:16px;">Hacer Otro Pedido</button>`
            : `<p style="text-align:center; font-size:0.78rem; color:var(--muted); margin-top:14px;">Actualización automática en tiempo real.</p>`
        }
      </div>
    `;

    const newBtn = document.getElementById("qr-new-order-btn");
    if (newBtn) {
      newBtn.addEventListener("click", () => {
        localStorage.removeItem(`domisaas_order_${companyId}`);
        if (qrOrderUnsub) qrOrderUnsub();
        location.reload();
      });
    }
  });
}

// =======================================================
// 2. PANEL SUPER ADMIN
// =======================================================
let unsubCompanies = null;
let unsubUsers = null;
let unsubRecharges = null;
let unsubSettlements = null;

export function initAdminPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  let activeTab = "empresas";
  let companiesList = [];
  let usersList = [];
  let rechargesList = [];
  let settlementsList = [];

  container.innerHTML = `
    <div class="card" style="padding:12px 16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="font-size:1rem;">Panel Super Admin</strong>
          <div style="font-size:0.8rem; color:var(--muted);">Hola, ${escapeHTML(userData.name)} • Control Global</div>
        </div>
        <span class="badge badge-dark">SUPER ADMIN</span>
      </div>
    </div>

    <div class="tabs">
      <button class="tab-btn active" data-tab="empresas">🏢 Empresas y Recargas</button>
      <button class="tab-btn" data-tab="cajeros">💵 Cajeros y Corte</button>
      <button class="tab-btn" data-tab="soporte">🛠️ Soporte Tarifas</button>
    </div>

    <div id="admin-tab-body"></div>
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

  if (unsubCompanies) unsubCompanies();
  if (unsubUsers) unsubUsers();
  if (unsubRecharges) unsubRecharges();
  if (unsubSettlements) unsubSettlements();

  unsubCompanies = onSnapshot(collection(db, "companies"), (snap) => {
    companiesList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    companiesList.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
    if (activeTab === "empresas") renderActiveTab();
  });

  unsubUsers = onSnapshot(collection(db, "users"), (snap) => {
    usersList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (activeTab === "cajeros") renderActiveTab();
  });

  unsubRecharges = onSnapshot(collection(db, "recharges"), (snap) => {
    rechargesList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rechargesList.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
    if (activeTab === "cajeros") renderActiveTab();
  });

  unsubSettlements = onSnapshot(collection(db, "cashier_settlements"), (snap) => {
    settlementsList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    settlementsList.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
    if (activeTab === "cajeros") renderActiveTab();
  });

  function renderActiveTab() {
    const body = document.getElementById("admin-tab-body");
    if (!body) return;
    if (activeTab === "empresas") renderCompaniesTab(body);
    else if (activeTab === "cajeros") renderCashiersTab(body);
    else renderSupportTab(body);
  }

  function renderCompaniesTab(body) {
    const totalBalance = companiesList.reduce((acc, c) => acc + (c.balance || 0), 0);
    const blockedCount = companiesList.filter((c) => c.isBlocked || ((c.freeOrdersRemaining || 0) <= 0 && (c.balance || 0) <= -5000)).length;

    body.innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-label">Empresas</div><div class="stat-value">${companiesList.length}</div></div>
        <div class="stat-box"><div class="stat-label">Saldo Activo</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(totalBalance)}</div></div>
        <div class="stat-box"><div class="stat-label">Bloqueadas</div><div class="stat-value" style="color:var(--danger);">${blockedCount}</div></div>
      </div>

      <div class="card">
        <div class="card-title"><span>➕ Registrar Nueva Empresa y Gerente</span></div>
        <form id="create-company-form">
          <div class="row-2">
            <div class="form-group">
              <label>Nombre de la Empresa</label>
              <input id="new-comp-name" type="text" placeholder="Ej: Domicilios Express Villavo" required />
            </div>
            <div class="form-group">
              <label>Nombre del Gerente</label>
              <input id="new-mgr-name" type="text" placeholder="Ej: Carlos Gómez" required />
            </div>
          </div>
          <div class="row-2">
            <div class="form-group">
              <label>Teléfono del Gerente (Usuario)</label>
              <input id="new-mgr-phone" type="tel" inputmode="numeric" placeholder="Ej: 3112223344" required />
            </div>
            <div class="form-group">
              <label>Contraseña (mín. 6 caracteres)</label>
              <input id="new-mgr-pass" type="text" minlength="6" placeholder="Ej: 123456" required />
            </div>
          </div>
          <button type="submit" class="btn btn-accent btn-full">Crear Empresa (+25 Pedidos Gratis y QR)</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title"><span>Listado de Empresas</span></div>
        <div id="companies-list-wrap"></div>
      </div>
    `;

    document.getElementById("create-company-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const compName = document.getElementById("new-comp-name").value.trim();
      const mgrName = document.getElementById("new-mgr-name").value.trim();
      const mgrPhone = cleanPhone(document.getElementById("new-mgr-phone").value);
      const mgrPass = document.getElementById("new-mgr-pass").value;
      if (mgrPhone.length < 7) return showToast("Teléfono inválido.", "warning");

      setLoading(true, "Creando empresa...");
      try {
        const uid = await createAuthUserWithoutLogout(mgrPhone, mgrPass);
        const compRef = doc(collection(db, "companies"));
        await setDoc(compRef, {
          name: compName,
          managerId: uid,
          managerName: mgrName,
          managerPhone: mgrPhone,
          balance: 0,
          freeOrdersRemaining: 25,
          firstRechargeDone: false,
          isBlocked: false,
          driverPct: 80,
          autoAssign: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        await setDoc(doc(db, "users", uid), {
          name: mgrName,
          phone: mgrPhone,
          role: "gerente",
          companyId: compRef.id,
          active: true,
          createdAt: serverTimestamp()
        });
        setLoading(false);
        showToast("Empresa creada con 25 pedidos gratis y QR.", "success");
        e.target.reset();
        showCompanyQRModal(compRef.id, compName);
      } catch (err) {
        setLoading(false);
        showToast(err.code === "auth/email-already-in-use" ? "Ese teléfono ya existe." : err.message, "danger");
      }
    });

    const listWrap = document.getElementById("companies-list-wrap");
    if (companiesList.length === 0) {
      listWrap.innerHTML = `<p style="color:var(--muted); font-size:0.88rem;">Aún no hay empresas creadas.</p>`;
      return;
    }

    listWrap.innerHTML = companiesList
      .map((c) => {
        const blocked = c.isBlocked || ((c.freeOrdersRemaining || 0) <= 0 && (c.balance || 0) <= -5000);
        const lowBal = !blocked && (c.freeOrdersRemaining || 0) <= 0 && (c.balance || 0) <= 0;
        const badge = blocked
          ? `<span class="badge badge-danger">Bloqueada (-$5.000)</span>`
          : lowBal
          ? `<span class="badge badge-warning">Aviso Saldo $0</span>`
          : `<span class="badge badge-success">Activa</span>`;

        return `
          <div style="border:1px solid #e2e8f0; border-radius:10px; padding:12px; margin-bottom:10px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
              <div>
                <strong>${escapeHTML(c.name)}</strong>
                <div style="font-size:0.82rem; color:var(--muted);">Gerente: ${escapeHTML(c.managerName)} • Tel: ${escapeHTML(c.managerPhone)}</div>
              </div>
              ${badge}
            </div>
            <div style="display:flex; gap:12px; flex-wrap:wrap; margin:8px 0; font-size:0.86rem;">
              <span><strong>Saldo:</strong> <span style="color:${(c.balance || 0) < 0 ? "var(--danger)" : "var(--accent-dark)"}; font-weight:700;">${formatCOP(c.balance || 0)}</span></span>
              <span><strong>Gratis:</strong> ${c.freeOrdersRemaining || 0} / 25</span>
              ${!c.firstRechargeDone ? `<span class="badge badge-warning">🎁 1ra Recarga (+50% aplica)</span>` : `<span class="badge badge-dark">Ya recargó</span>`}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn btn-sm btn-accent btn-recharge-comp" data-id="${c.id}">💵 Recargar Saldo</button>
              <button class="btn btn-sm btn-primary btn-qr-comp" data-id="${c.id}">📱 Ver QR</button>
            </div>
          </div>`;
      })
      .join("");

    listWrap.querySelectorAll(".btn-recharge-comp").forEach((btn) => {
      btn.addEventListener("click", () => {
        const comp = companiesList.find((x) => x.id === btn.dataset.id);
        if (comp) openRechargeModal(comp, authUser.uid, userData.name, "admin");
      });
    });
    listWrap.querySelectorAll(".btn-qr-comp").forEach((btn) => {
      btn.addEventListener("click", () => {
        const comp = companiesList.find((x) => x.id === btn.dataset.id);
        if (comp) showCompanyQRModal(comp.id, comp.name);
      });
    });
  }

  function renderCashiersTab(body) {
    const cajeros = usersList.filter((u) => u.role === "cajero");
    const summaries = cajeros.map((caj) => {
      const myRec = rechargesList.filter((r) => r.cajeroId === caj.id);
      const totalRec = myRec.reduce((s, r) => s + (r.amount || 0), 0);
      const mySet = settlementsList.filter((s) => s.cajeroId === caj.id);
      const totalSet = mySet.reduce((s, st) => s + (st.amountCollected || 0), 0);
      return { ...caj, count: myRec.length, totalRec, totalSet, pending: totalRec - totalSet };
    });
    const grandPending = summaries.reduce((s, x) => s + x.pending, 0);

    body.innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-label">Cajeros Activos</div><div class="stat-value">${cajeros.filter((c) => c.active !== false).length}</div></div>
        <div class="stat-box"><div class="stat-label">Por Cobrar a Cajeros</div><div class="stat-value" style="color:var(--accent-dark);">${formatCOP(grandPending)}</div></div>
      </div>

      <div class="card">
        <div class="card-title"><span>➕ Crear Cajero (Sin límite de saldo)</span></div>
        <form id="create-cajero-form">
          <div class="row-2">
            <div class="form-group"><label>Nombre</label><input id="caj-name" type="text" required /></div>
            <div class="form-group"><label>Teléfono</label><input id="caj-phone" type="tel" inputmode="numeric" required /></div>
          </div>
          <div class="form-group"><label>Contraseña (mín. 6 caracteres)</label><input id="caj-pass" type="text" minlength="6" required /></div>
          <button type="submit" class="btn btn-primary btn-full">Registrar Cajero</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title"><span>Corte de Cajeros (Anti-Fraude)</span></div>
        ${
          summaries.length === 0
            ? `<p style="color:var(--muted); font-size:0.88rem;">No hay cajeros registrados.</p>`
            : summaries
                .map(
                  (cs) => `
                <div style="border:1px solid #e2e8f0; border-radius:10px; padding:12px; margin-bottom:10px;">
                  <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
                    <div><strong>${escapeHTML(cs.name)}</strong> (${escapeHTML(cs.phone)}) ${cs.active === false ? `<span class="badge badge-danger">Desactivado</span>` : `<span class="badge badge-success">Activo</span>`}</div>
                    <strong style="color:var(--accent-dark);">Pendiente: ${formatCOP(cs.pending)}</strong>
                  </div>
                  <div style="font-size:0.82rem; color:var(--muted); margin:6px 0;">Recargas: ${cs.count} • Recaudado: ${formatCOP(cs.totalRec)} • Entregado: ${formatCOP(cs.totalSet)}</div>
                  <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button class="btn btn-sm btn-accent btn-settle-cajero" data-id="${cs.id}" data-pending="${cs.pending}" data-name="${escapeHTML(cs.name)}">💰 Registrar Cobro</button>
                    <button class="btn btn-sm btn-outline btn-toggle-cajero" data-id="${cs.id}" data-active="${cs.active !== false}">${cs.active !== false ? "Desactivar" : "Activar"}</button>
                  </div>
                </div>`
                )
                .join("")
        }
      </div>

      <div class="card">
        <div class="card-title">
          <span>Historial Inmutable de Recargas</span>
          <div style="display:flex; gap:6px;">
            <button id="exp-recharges-xlsx" class="btn btn-sm btn-accent">📊 Excel</button>
            <button id="exp-recharges-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Quien Recargó</th><th>Empresa</th><th>Efectivo</th><th>Bono</th><th>Total Saldo</th></tr></thead>
            <tbody>
              ${
                rechargesList.length === 0
                  ? `<tr><td colspan="6" style="text-align:center; color:var(--muted);">Sin recargas</td></tr>`
                  : rechargesList
                      .map(
                        (r) => `<tr>
                        <td>${formatDateTime(r.createdAt)}</td>
                        <td>${escapeHTML(r.cajeroName)} (${escapeHTML(r.cajeroRole || "cajero")})</td>
                        <td>${escapeHTML(r.companyName)} ${r.isFirstRecharge ? "🎁" : ""}</td>
                        <td><strong>${formatCOP(r.amount)}</strong></td>
                        <td>${formatCOP(r.bonusAmount || 0)}</td>
                        <td>${formatCOP(r.creditedAmount || r.amount)}</td>
                      </tr>`
                      )
                      .join("")
              }
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById("create-cajero-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = document.getElementById("caj-name").value.trim();
      const phone = cleanPhone(document.getElementById("caj-phone").value);
      const pass = document.getElementById("caj-pass").value;
      if (phone.length < 7) return showToast("Teléfono inválido.", "warning");
      setLoading(true, "Creando cajero...");
      try {
        const uid = await createAuthUserWithoutLogout(phone, pass);
        await setDoc(doc(db, "users", uid), { name, phone, role: "cajero", active: true, createdAt: serverTimestamp() });
        setLoading(false);
        showToast("Cajero registrado.", "success");
        e.target.reset();
      } catch (err) {
        setLoading(false);
        showToast(err.code === "auth/email-already-in-use" ? "Teléfono ya registrado." : err.message, "danger");
      }
    });

    body.querySelectorAll(".btn-settle-cajero").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cajeroId = btn.dataset.id;
        const pending = Number(btn.dataset.pending) || 0;
        const name = btn.dataset.name;
        openModal(`Cobrar Corte a ${name}`, `
          <p style="font-size:0.88rem; margin-bottom:10px;">Pendiente: <strong>${formatCOP(pending)}</strong></p>
          <form id="settle-form">
            <div class="form-group"><label>Monto recibido ($ COP)</label><input id="settle-amount" type="number" min="1" value="${Math.max(0, pending)}" required /></div>
            <div class="form-group"><label>Nota</label><input id="settle-note" type="text" placeholder="Ej: Efectivo / Transferencia" /></div>
            <button type="submit" class="btn btn-accent btn-full">Guardar Liquidación</button>
          </form>
        `);
        document.getElementById("settle-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          const amountCollected = Number(document.getElementById("settle-amount").value);
          const note = document.getElementById("settle-note").value.trim();
          if (amountCollected <= 0) return;
          setLoading(true, "Guardando...");
          try {
            await addDoc(collection(db, "cashier_settlements"), {
              cajeroId, cajeroName: name, amountCollected, note, adminId: authUser.uid, createdAt: serverTimestamp()
            });
            setLoading(false);
            closeModal();
            showToast("Entrega registrada.", "success");
          } catch (err) {
            setLoading(false);
            showToast("Error: " + err.message, "danger");
          }
        });
      });
    });

    body.querySelectorAll(".btn-toggle-cajero").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.id;
        const active = btn.dataset.active === "true";
        await updateDoc(doc(db, "users", uid), { active: !active });
        showToast(!active ? "Cajero activado." : "Cajero desactivado.", "info");
      });
    });

    const headers = ["Fecha", "Quien Recargó", "Rol", "Empresa", "1ra Recarga", "Efectivo Cobrado", "Bono", "Saldo Cargado"];
    const rows = rechargesList.map((r) => [
      formatDateTime(r.createdAt), r.cajeroName, r.cajeroRole || "cajero", r.companyName,
      r.isFirstRecharge ? "SI" : "NO", r.amount || 0, r.bonusAmount || 0, r.creditedAmount || r.amount || 0
    ]);
    document.getElementById("exp-recharges-xlsx").addEventListener("click", () => exportTableToExcel("Corte_Cajeros", "Recargas", headers, rows));
    document.getElementById("exp-recharges-pdf").addEventListener("click", () => {
      const total = rechargesList.reduce((s, r) => s + (r.amount || 0), 0);
      printTableReport("Corte General de Recargas", `Generado: ${formatDateTime(new Date())}`, headers, rows, `<strong>Total recaudado:</strong> ${formatCOP(total)}`);
    });
  }

  function renderSupportTab(body) {
    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>🛠️ Soporte: Ajuste Superior de Tarifa</span></div>
        <p style="font-size:0.84rem; color:var(--muted); margin-bottom:10px;">
          Los Gerentes solo pueden bajar precios; aquí puedes subir el precio de un pedido activo si lo piden por soporte.
        </p>
        <div class="form-group">
          <select id="sup-company-select">
            <option value="">-- Elige una empresa --</option>
            ${companiesList.map((c) => `<option value="${c.id}">${escapeHTML(c.name)}</option>`).join("")}
          </select>
        </div>
        <div id="sup-orders-list"></div>
      </div>
    `;
    document.getElementById("sup-company-select").addEventListener("change", async (e) => {
      const compId = e.target.value;
      const listEl = document.getElementById("sup-orders-list");
      if (!compId) { listEl.innerHTML = ""; return; }
      setLoading(true, "Cargando pedidos...");
      const snap = await getDocs(query(collection(db, "orders"), where("companyId", "==", compId)));
      setLoading(false);
      const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .filter((o) => o.status !== "entregado" && o.status !== "cancelado")
        .sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
      if (orders.length === 0) {
        listEl.innerHTML = `<p style="color:var(--muted); font-size:0.86rem;">Sin pedidos activos.</p>`;
        return;
      }
      listEl.innerHTML = orders.map((o) => `
        <div style="border:1px solid #e2e8f0; border-radius:8px; padding:10px; margin-bottom:8px;">
          <div style="font-size:0.85rem;"><strong>${escapeHTML(o.clientName)}</strong> (${o.status}) • ${o.distanceKm} km</div>
          <div style="font-size:0.82rem; color:var(--muted); margin:4px 0;">Cotizado: ${formatCOP(o.calculatedPrice)} | Actual: <strong>${formatCOP(o.finalPrice)}</strong></div>
          <div style="display:flex; gap:6px;"><input type="number" id="sup-price-${o.id}" value="${o.finalPrice}" style="max-width:140px;" /><button class="btn btn-sm btn-warning btn-sup-save" data-id="${o.id}">Actualizar</button></div>
        </div>
      `).join("");
      listEl.querySelectorAll(".btn-sup-save").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const oid = btn.dataset.id;
          const p = Number(document.getElementById(`sup-price-${oid}`).value);
          if (p < 8000) return showToast("Mínima $8.000.", "warning");
          await updateDoc(doc(db, "orders", oid), { finalPrice: p, adjustedBySupport: true });
          showToast("Precio actualizado por Soporte.", "success");
        });
      });
    });
  }
}

export function openRechargeModal(company, actorUid, actorName, actorRole) {
  const isFirst = !company.firstRechargeDone;
  openModal(
    `Recargar a ${company.name}`,
    `
    ${isFirst ? `<div class="alert alert-warning">🎁 <strong>¡PRIMERA RECARGA!</strong> Si otorgas el +50%, coloca el bono manual abajo.</div>` : `<div class="alert alert-info">Saldo actual: <strong>${formatCOP(company.balance || 0)}</strong></div>`}
    <form id="modal-recharge-form">
      <div class="form-group"><label>Efectivo Recibido ($ COP)</label><input id="rec-cash" type="number" inputmode="numeric" min="1000" step="500" placeholder="Ej: 50000" required /></div>
      ${isFirst ? `<div class="form-group"><label>Bono Primera Recarga ($ COP) — Manual</label><input id="rec-bonus" type="number" inputmode="numeric" min="0" value="0" /><button type="button" id="btn-calc-50" class="btn btn-sm btn-outline" style="margin-top:6px;">Calcular 50% sugerido</button></div>` : ""}
      <div id="rec-total-preview" style="margin-bottom:12px; font-weight:700; color:var(--accent-dark);"></div>
      <button type="submit" class="btn btn-accent btn-full">Confirmar Recarga (Irreversible)</button>
    </form>
  `
  );

  const cashInput = document.getElementById("rec-cash");
  const bonusInput = document.getElementById("rec-bonus");
  const preview = document.getElementById("rec-total-preview");

  function updatePreview() {
    const cash = Number(cashInput.value) || 0;
    const bonus = bonusInput ? Number(bonusInput.value) || 0 : 0;
    preview.textContent = `Total a sumar al saldo del Gerente: ${formatCOP(cash + bonus)}`;
  }
  cashInput.addEventListener("input", updatePreview);
  if (bonusInput) {
    bonusInput.addEventListener("input", updatePreview);
    document.getElementById("btn-calc-50").addEventListener("click", () => {
      bonusInput.value = Math.round((Number(cashInput.value) || 0) * 0.5);
      updatePreview();
    });
  }

  document.getElementById("modal-recharge-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cash = Number(cashInput.value) || 0;
    const bonus = bonusInput ? Math.max(0, Number(bonusInput.value) || 0) : 0;
    const creditedAmount = cash + bonus;
    if (cash <= 0) return showToast("El monto debe ser mayor a $0.", "warning");

    setLoading(true, "Aplicando recarga...");
    try {
      const compRef = doc(db, "companies", company.id);
      const rechargeRef = doc(collection(db, "recharges"));
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(compRef);
        if (!snap.exists()) throw new Error("Empresa no encontrada.");
        const newBal = (snap.data().balance || 0) + creditedAmount;
        tx.update(compRef, {
          balance: newBal,
          firstRechargeDone: true,
          isBlocked: newBal <= -5000,
          updatedAt: serverTimestamp()
        });
        tx.set(rechargeRef, {
          companyId: company.id, companyName: company.name,
          cajeroId: actorUid, cajeroName: actorName, cajeroRole: actorRole,
          amount: cash, bonusAmount: bonus, creditedAmount, isFirstRecharge: isFirst,
          createdAt: serverTimestamp()
        });
      });
      setLoading(false);
      closeModal();
      showToast(`Recarga exitosa de ${formatCOP(creditedAmount)}.`, "success");
    } catch (err) {
      setLoading(false);
      showToast("Error: " + err.message, "danger");
    }
  });
}

export function showCompanyQRModal(companyId, companyName) {
  const baseUrl = window.location.origin + window.location.pathname;
  const qrUrl = `${baseUrl}?emp=${companyId}`;
  openModal(`Código QR - ${companyName}`, `
    <div class="qr-preview">
      <div id="qr-canvas-box"></div>
      <p style="font-size:0.78rem; color:var(--muted); word-break:break-all; text-align:center;">${escapeHTML(qrUrl)}</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
        <button id="btn-copy-qr-link" class="btn btn-sm btn-primary">Copiar Enlace</button>
        <button id="btn-dl-qr-img" class="btn btn-sm btn-accent">Descargar Imagen QR</button>
      </div>
    </div>
  `);
  const box = document.getElementById("qr-canvas-box");
  new window.QRCode(box, { text: qrUrl, width: 220, height: 220, colorDark: "#0f172a", colorLight: "#ffffff" });
  document.getElementById("btn-copy-qr-link").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(qrUrl); showToast("Enlace copiado.", "success"); }
    catch (_) { showToast("Copia el enlace manualmente.", "info"); }
  });
  document.getElementById("btn-dl-qr-img").addEventListener("click", () => {
    const canvas = box.querySelector("canvas");
    const img = box.querySelector("img");
    const src = canvas ? canvas.toDataURL("image/png") : img ? img.src : null;
    if (!src) return;
    const link = document.createElement("a");
    link.href = src;
    link.download = `QR_${companyName.replace(/\s+/g, "_")}.png`;
    link.click();
  });
}

// =======================================================
// 3. PANEL CAJERO (SIN LÍMITE + ANTI-FRAUDE)
// =======================================================
let unsubCajComp = null;
let unsubMyRecharges = null;

export function initCashierPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  let companies = [];
  let myRecharges = [];
  let searchFilter = "";

  container.innerHTML = `
    <div class="card" style="padding:12px 16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div><strong>Panel de Cajero</strong><div style="font-size:0.8rem; color:var(--muted);">${escapeHTML(userData.name)} • Sin límite de cupo</div></div>
        <span class="badge badge-warning">CAJERO</span>
      </div>
    </div>
    <div class="alert alert-info">🔒 Toda recarga queda registrada de forma permanente y no puede editarse ni borrarse.</div>
    <div class="stats-grid">
      <div class="stat-box"><div class="stat-label">Mis Recargas</div><div class="stat-value" id="caj-stat-count">0</div></div>
      <div class="stat-box"><div class="stat-label">Total Recaudado</div><div class="stat-value" id="caj-stat-total" style="color:var(--accent-dark);">$0</div></div>
    </div>
    <div class="card">
      <div class="card-title"><span>💵 Recargar Saldo a Empresa</span></div>
      <div class="form-group"><input id="caj-search-comp" type="text" placeholder="Buscar por empresa o teléfono del gerente..." /></div>
      <div id="caj-companies-list"></div>
    </div>
    <div class="card">
      <div class="card-title">
        <span>Mi Historial de Recargas</span>
        <div style="display:flex; gap:6px;"><button id="caj-exp-xlsx" class="btn btn-sm btn-accent">📊 Excel</button><button id="caj-exp-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button></div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Empresa</th><th>Efectivo</th><th>Bono</th><th>Total Saldo</th></tr></thead><tbody id="caj-history-body"></tbody></table></div>
    </div>
  `;

  document.getElementById("caj-search-comp").addEventListener("input", (e) => {
    searchFilter = e.target.value.toLowerCase().trim();
    renderCompanies();
  });

  if (unsubCajComp) unsubCajComp();
  if (unsubMyRecharges) unsubMyRecharges();

  unsubCajComp = onSnapshot(collection(db, "companies"), (snap) => {
    companies = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCompanies();
  });

  unsubMyRecharges = onSnapshot(query(collection(db, "recharges"), where("cajeroId", "==", authUser.uid)), (snap) => {
    myRecharges = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    myRecharges.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
    renderHistory();
  });

  function renderCompanies() {
    const listEl = document.getElementById("caj-companies-list");
    if (!listEl) return;
    const filtered = companies.filter((c) => (c.name || "").toLowerCase().includes(searchFilter) || (c.managerPhone || "").includes(searchFilter));
    listEl.innerHTML = filtered.length === 0
      ? `<p style="color:var(--muted); font-size:0.85rem;">No se encontraron empresas.</p>`
      : filtered.map((c) => `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:10px; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:8px;">
          <div>
            <strong>${escapeHTML(c.name)}</strong> ${!c.firstRechargeDone ? `<span class="badge badge-warning">🎁 1ra Recarga</span>` : ""}
            <div style="font-size:0.8rem; color:var(--muted);">Gerente: ${escapeHTML(c.managerName)} (${escapeHTML(c.managerPhone)}) • Saldo: <strong>${formatCOP(c.balance || 0)}</strong></div>
          </div>
          <button class="btn btn-sm btn-accent btn-caj-rec" data-id="${c.id}">Recargar</button>
        </div>`).join("");

    listEl.querySelectorAll(".btn-caj-rec").forEach((btn) => {
      btn.addEventListener("click", () => {
        const comp = companies.find((x) => x.id === btn.dataset.id);
        if (comp) openRechargeModal(comp, authUser.uid, userData.name, "cajero");
      });
    });
  }

  function renderHistory() {
    const tbody = document.getElementById("caj-history-body");
    if (!tbody) return;
    const totalCash = myRecharges.reduce((s, r) => s + (r.amount || 0), 0);
    document.getElementById("caj-stat-count").textContent = myRecharges.length;
    document.getElementById("caj-stat-total").textContent = formatCOP(totalCash);
    tbody.innerHTML = myRecharges.length === 0
      ? `<tr><td colspan="5" style="text-align:center; color:var(--muted);">Sin recargas aún.</td></tr>`
      : myRecharges.map((r) => `<tr><td>${formatDateTime(r.createdAt)}</td><td>${escapeHTML(r.companyName)} ${r.isFirstRecharge ? "🎁" : ""}</td><td><strong>${formatCOP(r.amount)}</strong></td><td>${formatCOP(r.bonusAmount || 0)}</td><td>${formatCOP(r.creditedAmount || r.amount)}</td></tr>`).join("");
  }

  const headers = ["Fecha", "Empresa", "1ra Recarga", "Efectivo Cobrado", "Bono", "Saldo Cargado"];
  const getRows = () => myRecharges.map((r) => [formatDateTime(r.createdAt), r.companyName, r.isFirstRecharge ? "SI" : "NO", r.amount || 0, r.bonusAmount || 0, r.creditedAmount || r.amount || 0]);
  document.getElementById("caj-exp-xlsx").addEventListener("click", () => exportTableToExcel(`Historial_Cajero_${userData.phone}`, "MisRecargas", headers, getRows()));
  document.getElementById("caj-exp-pdf").addEventListener("click", () => {
    const totalCash = myRecharges.reduce((s, r) => s + (r.amount || 0), 0);
    printTableReport(`Historial - ${userData.name}`, `Tel: ${userData.phone}`, headers, getRows(), `<strong>Total recaudado:</strong> ${formatCOP(totalCash)}`);
  });
}
