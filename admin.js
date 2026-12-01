import {
  db,
  cleanPhone,
  createAuthUserWithoutLogout,
  collection,
  doc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "./firebase-config.js";
import {
  formatCOP,
  escapeHTML,
  showToast,
  setLoading,
  openModal,
  closeModal,
  formatDateTime,
  toDateObj,
  exportTableToExcel,
  printTableReport
} from "./utils.js";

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

    <div class="tabs" id="admin-tabs">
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
    else if (activeTab === "soporte") renderSupportTab(body);
  }

  // =======================================================
  // PESTAÑA 1: EMPRESAS, CREAR GERENTE, QR Y RECARGAS
  // =======================================================
  function renderCompaniesTab(body) {
    const totalBalance = companiesList.reduce((acc, c) => acc + (c.balance || 0), 0);
    const blockedCount = companiesList.filter((c) => c.isBlocked || ((c.freeOrdersRemaining || 0) <= 0 && (c.balance || 0) <= -5000)).length;

    body.innerHTML = `
      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-label">Empresas Registradas</div>
          <div class="stat-value">${companiesList.length}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Saldo Total Activo</div>
          <div class="stat-value" style="color:var(--accent-dark);">${formatCOP(totalBalance)}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Empresas Bloqueadas</div>
          <div class="stat-value" style="color:var(--danger);">${blockedCount}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title">
          <span>➕ Registrar Nueva Empresa y Gerente</span>
        </div>
        <form id="create-company-form">
          <div class="row-2">
            <div class="form-group">
              <label>Nombre de la Empresa de Domicilios</label>
              <input id="new-comp-name" type="text" placeholder="Ej: Domicilios Express Villavo" required />
            </div>
            <div class="form-group">
              <label>Nombre del Gerente</label>
              <input id="new-mgr-name" type="text" placeholder="Ej: Carlos Gómez" required />
            </div>
          </div>
          <div class="row-2">
            <div class="form-group">
              <label>Teléfono del Gerente (Será su usuario)</label>
              <input id="new-mgr-phone" type="tel" inputmode="numeric" placeholder="Ej: 3112223344" required />
            </div>
            <div class="form-group">
              <label>Contraseña Inicial (mín. 6 caracteres)</label>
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

      if (mgrPhone.length < 7) {
        showToast("Teléfono inválido.", "warning");
        return;
      }

      setLoading(true, "Creando empresa y gerente...");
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
        showToast("Empresa creada con 25 pedidos gratis y su QR.", "success");
        e.target.reset();
        showCompanyQRModal(compRef.id, compName);
      } catch (err) {
        setLoading(false);
        const msg = err.code === "auth/email-already-in-use" ? "Ese teléfono ya está registrado." : err.message;
        showToast("Error: " + msg, "danger");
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
                <strong style="font-size:0.98rem;">${escapeHTML(c.name)}</strong>
                <div style="font-size:0.82rem; color:var(--muted);">
                  Gerente: ${escapeHTML(c.managerName)} • Tel: ${escapeHTML(c.managerPhone)}
                </div>
              </div>
              ${badge}
            </div>
            <div style="display:flex; gap:12px; flex-wrap:wrap; margin:8px 0; font-size:0.86rem;">
              <span><strong>Saldo:</strong> <span style="color:${(c.balance || 0) < 0 ? "var(--danger)" : "var(--accent-dark)"}; font-weight:700;">${formatCOP(c.balance || 0)}</span></span>
              <span><strong>Gratis restantes:</strong> ${c.freeOrdersRemaining || 0} / 25</span>
              ${!c.firstRechargeDone ? `<span class="badge badge-warning">🎁 Sin 1ra Recarga (+50% aplica)</span>` : `<span class="badge badge-dark">Ya recargó antes</span>`}
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn btn-sm btn-accent btn-recharge-comp" data-id="${c.id}">💵 Recargar Saldo</button>
              <button class="btn btn-sm btn-primary btn-qr-comp" data-id="${c.id}">📱 Ver QR</button>
            </div>
          </div>
        `;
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

  // =======================================================
  // PESTAÑA 2: CAJEROS Y CORTE INMUTABLE EXPORTABLE
  // =======================================================
  function renderCashiersTab(body) {
    const cajeros = usersList.filter((u) => u.role === "cajero");

    // Calcular corte por cajero
    const cashierSummaries = cajeros.map((caj) => {
      const myRecharges = rechargesList.filter((r) => r.cajeroId === caj.id);
      const totalRechargedCash = myRecharges.reduce((s, r) => s + (r.amount || 0), 0);
      const mySettlements = settlementsList.filter((s) => s.cajeroId === caj.id);
      const totalSettled = mySettlements.reduce((s, st) => s + (st.amountCollected || 0), 0);
      const pendingToCollect = totalRechargedCash - totalSettled;
      return {
        ...caj,
        rechargeCount: myRecharges.length,
        totalRechargedCash,
        totalSettled,
        pendingToCollect
      };
    });

    const grandPending = cashierSummaries.reduce((s, x) => s + x.pendingToCollect, 0);

    body.innerHTML = `
      <div class="stats-grid">
        <div class="stat-box">
          <div class="stat-label">Cajeros Activos</div>
          <div class="stat-value">${cajeros.filter((c) => c.active !== false).length}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">Por Cobrar a Cajeros</div>
          <div class="stat-value" style="color:var(--accent-dark);">${formatCOP(grandPending)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>➕ Crear Usuario Cajero (Sin límite de saldo)</span></div>
        <form id="create-cajero-form">
          <div class="row-2">
            <div class="form-group">
              <label>Nombre del Cajero</label>
              <input id="caj-name" type="text" placeholder="Ej: Laura Martínez" required />
            </div>
            <div class="form-group">
              <label>Teléfono (Usuario)</label>
              <input id="caj-phone" type="tel" inputmode="numeric" placeholder="Ej: 3205556677" required />
            </div>
          </div>
          <div class="form-group">
            <label>Contraseña (mín. 6 caracteres)</label>
            <input id="caj-pass" type="text" minlength="6" placeholder="Ej: 123456" required />
          </div>
          <button type="submit" class="btn btn-primary btn-full">Registrar Cajero</button>
        </form>
      </div>

      <div class="card">
        <div class="card-title">
          <span>Corte de Cajeros (Anti-Fraude)</span>
        </div>
        ${
          cashierSummaries.length === 0
            ? `<p style="color:var(--muted); font-size:0.88rem;">No hay cajeros registrados.</p>`
            : cashierSummaries
                .map(
                  (cs) => `
                <div style="border:1px solid #e2e8f0; border-radius:10px; padding:12px; margin-bottom:10px;">
                  <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div>
                      <strong>${escapeHTML(cs.name)}</strong> (${escapeHTML(cs.phone)})
                      ${cs.active === false ? `<span class="badge badge-danger">Desactivado</span>` : `<span class="badge badge-success">Activo</span>`}
                    </div>
                    <strong style="color:var(--accent-dark);">Pendiente por cobrar: ${formatCOP(cs.pendingToCollect)}</strong>
                  </div>
                  <div style="font-size:0.82rem; color:var(--muted); margin:6px 0;">
                    Recargas hechas: ${cs.rechargeCount} • Total recaudado: ${formatCOP(cs.totalRechargedCash)} • Ya entregado a ti: ${formatCOP(cs.totalSettled)}
                  </div>
                  <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    <button class="btn btn-sm btn-accent btn-settle-cajero" data-id="${cs.id}" data-pending="${cs.pendingToCollect}" data-name="${escapeHTML(cs.name)}">
                      💰 Registrar Entrega de Dinero
                    </button>
                    <button class="btn btn-sm btn-outline btn-toggle-cajero" data-id="${cs.id}" data-active="${cs.active !== false}">
                      ${cs.active !== false ? "Desactivar Cajero" : "Activar Cajero"}
                    </button>
                  </div>
                </div>
              `
                )
                .join("")
        }
      </div>

      <div class="card">
        <div class="card-title">
          <span>Historial Inmutable de Todas las Recargas</span>
          <div style="display:flex; gap:6px;">
            <button id="exp-recharges-xlsx" class="btn btn-sm btn-accent">📊 Excel</button>
            <button id="exp-recharges-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Quien Recargó</th>
                <th>Empresa</th>
                <th>Efectivo Cobrado</th>
                <th>Bono</th>
                <th>Saldo Cargado</th>
              </tr>
            </thead>
            <tbody>
              ${
                rechargesList.length === 0
                  ? `<tr><td colspan="6" style="text-align:center; color:var(--muted);">Sin recargas registradas</td></tr>`
                  : rechargesList
                      .map(
                        (r) => `
                      <tr>
                        <td>${formatDateTime(r.createdAt)}</td>
                        <td>${escapeHTML(r.cajeroName)} (${escapeHTML(r.cajeroRole || "cajero")})</td>
                        <td>${escapeHTML(r.companyName)} ${r.isFirstRecharge ? "🎁" : ""}</td>
                        <td><strong>${formatCOP(r.amount)}</strong></td>
                        <td>${formatCOP(r.bonusAmount || 0)}</td>
                        <td>${formatCOP(r.creditedAmount || r.amount)}</td>
                      </tr>
                    `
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

      if (phone.length < 7) {
        showToast("Teléfono inválido.", "warning");
        return;
      }

      setLoading(true, "Creando cajero...");
      try {
        const uid = await createAuthUserWithoutLogout(phone, pass);
        await setDoc(doc(db, "users", uid), {
          name,
          phone,
          role: "cajero",
          active: true,
          createdAt: serverTimestamp()
        });
        setLoading(false);
        showToast("Cajero registrado exitosamente.", "success");
        e.target.reset();
      } catch (err) {
        setLoading(false);
        const msg = err.code === "auth/email-already-in-use" ? "Ese teléfono ya está registrado." : err.message;
        showToast("Error: " + msg, "danger");
      }
    });

    body.querySelectorAll(".btn-settle-cajero").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cajeroId = btn.dataset.id;
        const pending = Number(btn.dataset.pending) || 0;
        const name = btn.dataset.name;
        openModal(
          `Cobrar Corte a ${name}`,
          `
          <p style="font-size:0.88rem; margin-bottom:10px;">Saldo pendiente por cobrarle: <strong>${formatCOP(pending)}</strong></p>
          <form id="settle-form">
            <div class="form-group">
              <label>Monto recibido del cajero ($ COP)</label>
              <input id="settle-amount" type="number" min="1" value="${Math.max(0, pending)}" required />
            </div>
            <div class="form-group">
              <label>Nota (opcional)</label>
              <input id="settle-note" type="text" placeholder="Ej: Pago en efectivo / Nequi" />
            </div>
            <button type="submit" class="btn btn-accent btn-full">Guardar Liquidación</button>
          </form>
        `
        );
        document.getElementById("settle-form").addEventListener("submit", async (e) => {
          e.preventDefault();
          const amountCollected = Number(document.getElementById("settle-amount").value);
          const note = document.getElementById("settle-note").value.trim();
          if (amountCollected <= 0) return;

          setLoading(true, "Registrando entrega...");
          try {
            await addDoc(collection(db, "cashier_settlements"), {
              cajeroId,
              cajeroName: name,
              amountCollected,
              note,
              adminId: authUser.uid,
              createdAt: serverTimestamp()
            });
            setLoading(false);
            closeModal();
            showToast("Entrega registrada en el corte.", "success");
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
        const currentlyActive = btn.dataset.active === "true";
        try {
          await updateDoc(doc(db, "users", uid), { active: !currentlyActive });
          showToast(!currentlyActive ? "Cajero activado." : "Cajero desactivado.", "info");
        } catch (err) {
          showToast("Error: " + err.message, "danger");
        }
      });
    });

    const headers = ["Fecha", "Quien Recargó", "Rol", "Empresa", "1ra Recarga", "Efectivo Cobrado", "Bono", "Saldo Cargado"];
    const rows = rechargesList.map((r) => [
      formatDateTime(r.createdAt),
      r.cajeroName,
      r.cajeroRole || "cajero",
      r.companyName,
      r.isFirstRecharge ? "SI" : "NO",
      r.amount || 0,
      r.bonusAmount || 0,
      r.creditedAmount || r.amount || 0
    ]);

    document.getElementById("exp-recharges-xlsx").addEventListener("click", () => {
      exportTableToExcel("Corte_Cajeros_Recargas", "Recargas", headers, rows);
    });
    document.getElementById("exp-recharges-pdf").addEventListener("click", () => {
      const totalCash = rechargesList.reduce((s, r) => s + (r.amount || 0), 0);
      printTableReport(
        "Corte General de Recargas y Cajeros",
        `Generado: ${formatDateTime(new Date())}`,
        headers,
        rows,
        `<strong>Total efectivo recaudado histórico:</strong> ${formatCOP(totalCash)}`
      );
    });
  }

  // =======================================================
  // PESTAÑA 3: SOPORTE TARIFAS (AUMENTAR PRECIO SI GERENTE LO PIDE)
  // =======================================================
  function renderSupportTab(body) {
    body.innerHTML = `
      <div class="card">
        <div class="card-title"><span>🛠️ Soporte: Ajuste Superior de Tarifa</span></div>
        <p style="font-size:0.84rem; color:var(--muted); margin-bottom:12px;">
          Recuerda: Los Gerentes solo pueden bajar precios; si uno solicita cobrar más caro un pedido por soporte, búscalo aquí y ajústalo.
        </p>
        <div class="form-group">
          <label>Selecciona Empresa</label>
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
      if (!compId) {
        listEl.innerHTML = "";
        return;
      }

      setLoading(true, "Cargando pedidos recientes...");
      try {
        const q = query(collection(db, "orders"), where("companyId", "==", compId));
        const snap = await getDocs(q);
        setLoading(false);
        const orders = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((o) => o.status !== "entregado" && o.status !== "cancelado")
          .sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));

        if (orders.length === 0) {
          listEl.innerHTML = `<p style="color:var(--muted); font-size:0.86rem;">Esta empresa no tiene pedidos activos en este momento.</p>`;
          return;
        }

        listEl.innerHTML = orders
          .map(
            (o) => `
            <div style="border:1px solid #e2e8f0; border-radius:8px; padding:10px; margin-bottom:8px;">
              <div style="font-size:0.85rem;">
                <strong>${escapeHTML(o.clientName)}</strong> (${escapeHTML(o.status)}) • ${o.distanceKm} km
              </div>
              <div style="font-size:0.82rem; color:var(--muted); margin:4px 0;">
                Cotizado: ${formatCOP(o.calculatedPrice)} | Actual: <strong>${formatCOP(o.finalPrice)}</strong>
              </div>
              <div style="display:flex; gap:6px; align-items:center;">
                <input type="number" class="sup-price-input" id="sup-price-${o.id}" value="${o.finalPrice}" style="max-width:140px;" />
                <button class="btn btn-sm btn-warning btn-sup-save" data-id="${o.id}">Actualizar Precio</button>
              </div>
            </div>
          `
          )
          .join("");

        listEl.querySelectorAll(".btn-sup-save").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const oid = btn.dataset.id;
            const newPrice = Number(document.getElementById(`sup-price-${oid}`).value);
            if (newPrice < 8000) {
              showToast("La mínima es $8.000.", "warning");
              return;
            }
            await updateDoc(doc(db, "orders", oid), { finalPrice: newPrice, adjustedBySupport: true });
            showToast("Precio actualizado por Soporte.", "success");
          });
        });
      } catch (err) {
        setLoading(false);
        showToast("Error: " + err.message, "danger");
      }
    });
  }
}

// Función compartida por Admin y Cajero para recargar saldo
export function openRechargeModal(company, actorUid, actorName, actorRole) {
  const isFirst = !company.firstRechargeDone;
  openModal(
    `Recargar a ${company.name}`,
    `
    ${
      isFirst
        ? `<div class="alert alert-warning">
            🎁 <strong>¡PRIMERA RECARGA DE ESTA EMPRESA!</strong><br/>
            Si le otorgas el +50% adicional, coloca abajo el bono manual que le sumas.
          </div>`
        : `<div class="alert alert-info">Saldo actual: <strong>${formatCOP(company.balance || 0)}</strong></div>`
    }
    <form id="modal-recharge-form">
      <div class="form-group">
        <label>Efectivo / Dinero Recibido ($ COP)</label>
        <input id="rec-cash" type="number" inputmode="numeric" min="1000" step="500" placeholder="Ej: 50000" required />
      </div>
      ${
        isFirst
          ? `<div class="form-group">
              <label>Bono Adicional Primera Recarga ($ COP) — Manual</label>
              <input id="rec-bonus" type="number" inputmode="numeric" min="0" value="0" placeholder="Ej: 25000 (50%)" />
              <button type="button" id="btn-calc-50" class="btn btn-sm btn-outline" style="margin-top:6px;">Calcular 50% sugerido</button>
            </div>`
          : ""
      }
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
      const cash = Number(cashInput.value) || 0;
      bonusInput.value = Math.round(cash * 0.5);
      updatePreview();
    });
  }

  document.getElementById("modal-recharge-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const cash = Number(cashInput.value) || 0;
    const bonus = bonusInput ? Math.max(0, Number(bonusInput.value) || 0) : 0;
    const creditedAmount = cash + bonus;

    if (cash <= 0) {
      showToast("El monto debe ser mayor a $0.", "warning");
      return;
    }

    setLoading(true, "Aplicando recarga...");
    try {
      const compRef = doc(db, "companies", company.id);
      const rechargeRef = doc(collection(db, "recharges"));

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(compRef);
        if (!snap.exists()) throw new Error("Empresa no encontrada.");
        const currentBal = snap.data().balance || 0;
        const newBal = currentBal + creditedAmount;

        tx.update(compRef, {
          balance: newBal,
          firstRechargeDone: true,
          isBlocked: newBal <= -5000,
          updatedAt: serverTimestamp()
        });

        tx.set(rechargeRef, {
          companyId: company.id,
          companyName: company.name,
          cajeroId: actorUid,
          cajeroName: actorName,
          cajeroRole: actorRole,
          amount: cash,
          bonusAmount: bonus,
          creditedAmount,
          isFirstRecharge: isFirst,
          createdAt: serverTimestamp()
        });
      });

      setLoading(false);
      closeModal();
      showToast(`Recarga exitosa de ${formatCOP(creditedAmount)}.`, "success");
    } catch (err) {
      setLoading(false);
      showToast("Error en recarga: " + err.message, "danger");
    }
  });
}

export function showCompanyQRModal(companyId, companyName) {
  const baseUrl = window.location.origin + window.location.pathname;
  const qrUrl = `${baseUrl}?emp=${companyId}`;

  openModal(
    `Código QR - ${companyName}`,
    `
    <div class="qr-preview">
      <div id="qr-canvas-box"></div>
      <p style="font-size:0.78rem; color:var(--muted); word-break:break-all; text-align:center;">${escapeHTML(qrUrl)}</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
        <button id="btn-copy-qr-link" class="btn btn-sm btn-primary">Copiar Enlace</button>
        <button id="btn-dl-qr-img" class="btn btn-sm btn-accent">Descargar Imagen QR</button>
      </div>
    </div>
  `
  );

  const box = document.getElementById("qr-canvas-box");
  new window.QRCode(box, {
    text: qrUrl,
    width: 220,
    height: 220,
    colorDark: "#0f172a",
    colorLight: "#ffffff"
  });

  document.getElementById("btn-copy-qr-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(qrUrl);
      showToast("Enlace copiado al portapapeles.", "success");
    } catch (_) {
      showToast("Copia manualmente el enlace mostrado abajo del QR.", "info");
    }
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