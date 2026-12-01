import {
  db,
  cleanPhone,
  collection,
  doc,
  getDoc,
  addDoc,
  onSnapshot,
  serverTimestamp
} from "./firebase-config.js";
import {
  formatCOP,
  escapeHTML,
  showToast,
  setLoading,
  formatDateTime,
  playBeep
} from "./utils.js";
import { createVillavoMap, searchAddressVillavo } from "./map-service.js";

let orderUnsubscribe = null;

export async function initQRClientPortal(companyId) {
  const container = document.getElementById("qr-content");
  const titleEl = document.getElementById("qr-company-title");
  setLoading(true, "Cargando empresa...");

  try {
    const compRef = doc(db, "companies", companyId);
    const compSnap = await getDoc(compRef);

    if (!compSnap.exists()) {
      setLoading(false);
      container.innerHTML = `
        <div class="card">
          <div class="alert alert-danger">Este código QR no corresponde a ninguna empresa activa.</div>
        </div>`;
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
            Esta empresa de domicilios se encuentra temporalmente inactiva. Por favor intenta más tarde.
          </div>
        </div>`;
      return;
    }

    setLoading(false);

    // Verificar si el cliente ya tiene un pedido activo guardado en este teléfono
    const savedOrderId = localStorage.getItem(`domisaas_order_${companyId}`);
    if (savedOrderId) {
      renderLiveTracking(container, companyId, company.name, savedOrderId);
    } else {
      renderOrderForm(container, companyId, company);
    }
  } catch (err) {
    setLoading(false);
    container.innerHTML = `<div class="card"><div class="alert alert-danger">Error cargando servicio: ${escapeHTML(err.message)}</div></div>`;
  }
}

function renderOrderForm(container, companyId, company) {
  let currentQuote = null;
  let isRegisteredClient = false;

  container.innerHTML = `
    <div class="card">
      <div class="card-title">
        <span>Solicitar Domicilio</span>
        <span class="badge badge-info">${escapeHTML(company.name)}</span>
      </div>

      <!-- Identificación rápida por teléfono -->
      <div class="form-group">
        <label>Tu Número de Teléfono (Si estás registrado, cargan tus datos)</label>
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
      <div class="card-title">
        <span>Ubicaciones (Obligatorio Punto A y Punto B)</span>
      </div>
      <p style="font-size:0.8rem; color:var(--muted); margin-bottom:10px;">
        Busca una dirección o toca el mapa para ubicar los pines. Puedes arrastrar cada pin para mayor exactitud.
      </p>

      <!-- Punto A -->
      <div class="form-group">
        <label style="color:var(--accent-dark);">📍 Punto A — ¿Dónde se recoge?</label>
        <div style="display:flex; gap:6px; margin-bottom:6px;">
          <input id="search-a" type="text" placeholder="Buscar dirección o barrio (Ej: Barzal)" />
          <button id="btn-search-a" type="button" class="btn btn-primary btn-sm">Buscar</button>
          <button id="btn-gps-a" type="button" class="btn btn-accent btn-sm">GPS</button>
        </div>
        <div id="results-a" class="search-results hidden"></div>
        <input id="note-a" type="text" placeholder="Detalle Punto A (Casa, local, portería, torre...)" />
      </div>

      <!-- Punto B -->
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

      <!-- Selector rápido de toque en mapa -->
      <div style="display:flex; gap:8px; margin-bottom:6px;">
        <button id="pin-mode-a" type="button" class="btn btn-sm btn-accent" style="flex:1;">Poner Pin A (Verde)</button>
        <button id="pin-mode-b" type="button" class="btn btn-sm btn-outline" style="flex:1;">Poner Pin B (Rojo)</button>
      </div>

      <div id="qr-map" class="map-box"></div>

      <!-- Cotización instantánea -->
      <div id="quote-box" class="alert alert-info">
        Marca el <strong>Punto A</strong> y el <strong>Punto B</strong> para cotizar automáticamente.
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>Detalles del Servicio y Vueltas</span></div>
      <div class="form-group">
        <label>¿Qué se debe hacer o llevar?</label>
        <textarea id="qr-details" rows="2" placeholder="Ej: Recoger 2 hamburguesas pagas / Llevar llaves / Pagar factura..."></textarea>
      </div>

      <div class="row-2">
        <div class="form-group">
          <label>Medio de Pago del Domicilio</label>
          <select id="qr-payment">
            <option value="Efectivo">Efectivo</option>
            <option value="Transferencia">Transferencia / Nequi / Bre-B</option>
          </select>
        </div>
        <div class="form-group">
          <label>¿Necesitas vueltas? (Monto del cambio en $)</label>
          <input id="qr-change" type="number" inputmode="numeric" min="0" value="0" placeholder="0 si no necesitas" />
          <small style="color:var(--muted); font-size:0.75rem;">Ej: Si necesitas $30.000 de cambio, escribe 30000.</small>
        </div>
      </div>

      <button id="qr-submit-btn" type="button" class="btn btn-accent btn-full" disabled>
        Confirmar y Pedir Domicilio
      </button>
    </div>
  `;

  // Inicializar Mapa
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
        <div>
          <strong>Distancia:</strong> ${quote.distanceKm} km ${quote.isEstimated ? "(estimada)" : "(ruta por calles)"}
        </div>
        <div style="font-size:1.2rem; font-weight:800;">
          Valor: ${formatCOP(quote.finalPrice)}
        </div>
      </div>
    `;
  });

  // Botones modo Pin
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

  // GPS
  document.getElementById("btn-gps-a").addEventListener("click", () => mapCtrl.useGPS("A"));
  document.getElementById("btn-gps-b").addEventListener("click", () => mapCtrl.useGPS("B"));

  // Buscador de direcciones A y B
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

    resBox.innerHTML = items
      .map(
        (it, idx) =>
          `<div class="search-item" data-idx="${idx}">📍 ${escapeHTML(it.label)}</div>`
      )
      .join("");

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

  // Búsqueda rápida de cliente registrado por número de teléfono
  document.getElementById("qr-lookup-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value);
    const statusEl = document.getElementById("qr-client-status");
    const nameInput = document.getElementById("qr-name");

    if (phone.length < 7) {
      showToast("Escribe un número de teléfono válido.", "warning");
      return;
    }

    setLoading(true, "Verificando teléfono...");
    try {
      const clientSnap = await getDoc(doc(db, "clients", `${companyId}_${phone}`));
      setLoading(false);
      if (clientSnap.exists()) {
        const cData = clientSnap.data();
        nameInput.value = cData.name || "";
        isRegisteredClient = true;
        statusEl.style.color = "var(--accent-dark)";
        statusEl.textContent = "✓ Cliente frecuente encontrado. Datos cargados (elige A y B en el mapa).";
      } else {
        isRegisteredClient = false;
        statusEl.style.color = "var(--muted)";
        statusEl.textContent = "Cliente nuevo. Escribe tu nombre abajo y cotiza en el mapa.";
      }
    } catch (err) {
      setLoading(false);
      showToast("No se pudo verificar el teléfono.", "danger");
    }
  });

  // Enviar pedido
  document.getElementById("qr-submit-btn").addEventListener("click", async () => {
    const phone = cleanPhone(document.getElementById("qr-phone").value);
    const name = document.getElementById("qr-name").value.trim();
    const details = document.getElementById("qr-details").value.trim();
    const paymentMethod = document.getElementById("qr-payment").value;
    const changeRequired = Math.max(0, Number(document.getElementById("qr-change").value) || 0);
    const noteA = document.getElementById("note-a").value.trim();
    const noteB = document.getElementById("note-b").value.trim();

    if (phone.length < 7) {
      showToast("Ingresa tu número de teléfono.", "warning");
      return;
    }
    if (!name) {
      showToast("Ingresa tu nombre o nombre del negocio.", "warning");
      return;
    }
    if (!currentQuote || !currentQuote.pointA || !currentQuote.pointB) {
      showToast("Debes marcar el Punto A y el Punto B en el mapa.", "warning");
      return;
    }
    if (!details) {
      showToast("Describe brevemente los detalles del servicio.", "warning");
      return;
    }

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
      showToast("¡Pedido enviado! Sigue el estado en vivo aquí.", "success");
      renderLiveTracking(container, companyId, company.name, orderRef.id);
    } catch (err) {
      setLoading(false);
      showToast("Error al crear pedido: " + err.message, "danger");
    }
  });
}

function renderLiveTracking(container, companyId, companyName, orderId) {
  if (orderUnsubscribe) orderUnsubscribe();

  let lastStatus = null;

  orderUnsubscribe = onSnapshot(doc(db, "orders", orderId), (snap) => {
    if (!snap.exists()) {
      localStorage.removeItem(`domisaas_order_${companyId}`);
      location.reload();
      return;
    }

    const o = snap.data();
    if (lastStatus && lastStatus !== o.status) {
      playBeep();
    }
    lastStatus = o.status;

    const steps = {
      pendiente: { label: "Esperando asignación...", badge: "badge-warning", pct: 25 },
      asignado: { label: "Domiciliario asignado (alistando)", badge: "badge-info", pct: 55 },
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
            ? `<div class="alert alert-info">
                🛵 <strong>Domiciliario:</strong> ${escapeHTML(o.driverName)}<br/>
                📞 <strong>Teléfono:</strong> ${escapeHTML(o.driverPhone || "")}
               </div>`
            : `<div class="alert alert-warning">Tu solicitud ya está en la central. En breve te asignan un domiciliario.</div>`
        }

        <div style="font-size:0.88rem; display:grid; gap:6px; margin-top:10px;">
          <div><strong>Valor a pagar:</strong> ${formatCOP(o.finalPrice)} (${escapeHTML(o.paymentMethod)})</div>
          ${o.changeRequired > 0 ? `<div><strong>Vueltas solicitadas:</strong> ${formatCOP(o.changeRequired)}</div>` : ""}
          <div><strong>Distancia:</strong> ${o.distanceKm} km</div>
          <div><strong>Recoger (A):</strong> ${escapeHTML(o.pickup?.address || "")} ${o.pickup?.note ? `(${escapeHTML(o.pickup.note)})` : ""}</div>
          <div><strong>Entregar (B):</strong> ${escapeHTML(o.dropoff?.address || "")} ${o.dropoff?.note ? `(${escapeHTML(o.dropoff.note)})` : ""}</div>
          <div><strong>Detalle:</strong> ${escapeHTML(o.details)}</div>
          <div><strong>Hora solicitud:</strong> ${formatDateTime(o.createdAt)}</div>
        </div>

        ${
          o.status === "entregado" || o.status === "cancelado"
            ? `<button id="qr-new-order-btn" class="btn btn-primary btn-full" style="margin-top:16px;">Hacer Otro Pedido</button>`
            : `<p style="text-align:center; font-size:0.78rem; color:var(--muted); margin-top:14px;">Esta pantalla se actualiza automáticamente en tiempo real.</p>`
        }
      </div>
    `;

    const newBtn = document.getElementById("qr-new-order-btn");
    if (newBtn) {
      newBtn.addEventListener("click", () => {
        localStorage.removeItem(`domisaas_order_${companyId}`);
        if (orderUnsubscribe) orderUnsubscribe();
        location.reload();
      });
    }
  });
  }
