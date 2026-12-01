import {
  db,
  collection,
  query,
  where,
  onSnapshot
} from "./firebase-config.js";
import {
  formatCOP,
  escapeHTML,
  formatDateTime,
  toDateObj,
  exportTableToExcel,
  printTableReport
} from "./utils.js";
import { openRechargeModal } from "./admin.js";

let unsubComp = null;
let unsubMyRecharges = null;

export function initCashierPanel(authUser, userData) {
  const container = document.getElementById("app-content");
  let companies = [];
  let myRecharges = [];
  let searchFilter = "";

  container.innerHTML = `
    <div class="card" style="padding:12px 16px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div>
          <strong style="font-size:1rem;">Panel de Cajero</strong>
          <div style="font-size:0.8rem; color:var(--muted);">${escapeHTML(userData.name)} • Sin límite de cupo</div>
        </div>
        <span class="badge badge-warning">CAJERO (AUDITORÍA ACTIVA)</span>
      </div>
    </div>

    <div class="alert alert-info">
      🔒 Toda recarga queda registrada de forma permanente y no puede editarse ni borrarse.
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-label">Mis Recargas Realizadas</div>
        <div class="stat-value" id="caj-stat-count">0</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">Total Recaudado por Entregar</div>
        <div class="stat-value" id="caj-stat-total" style="color:var(--accent-dark);">$0</div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>💵 Recargar Saldo a Empresa</span></div>
      <div class="form-group">
        <input id="caj-search-comp" type="text" placeholder="Buscar por nombre de empresa o teléfono del gerente..." />
      </div>
      <div id="caj-companies-list"></div>
    </div>

    <div class="card">
      <div class="card-title">
        <span>Mi Historial de Recargas</span>
        <div style="display:flex; gap:6px;">
          <button id="caj-exp-xlsx" class="btn btn-sm btn-accent">📊 Excel</button>
          <button id="caj-exp-pdf" class="btn btn-sm btn-primary">🖨️ PDF</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Empresa</th>
              <th>Efectivo Cobrado</th>
              <th>Bono</th>
              <th>Saldo Cargado</th>
            </tr>
          </thead>
          <tbody id="caj-history-body"></tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById("caj-search-comp").addEventListener("input", (e) => {
    searchFilter = e.target.value.toLowerCase().trim();
    renderCompanies();
  });

  if (unsubComp) unsubComp();
  if (unsubMyRecharges) unsubMyRecharges();

  unsubComp = onSnapshot(collection(db, "companies"), (snap) => {
    companies = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderCompanies();
  });

  const qRec = query(collection(db, "recharges"), where("cajeroId", "==", authUser.uid));
  unsubMyRecharges = onSnapshot(qRec, (snap) => {
    myRecharges = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    myRecharges.sort((a, b) => (toDateObj(b.createdAt)?.getTime() || 0) - (toDateObj(a.createdAt)?.getTime() || 0));
    renderHistory();
  });

  function renderCompanies() {
    const listEl = document.getElementById("caj-companies-list");
    if (!listEl) return;

    const filtered = companies.filter(
      (c) =>
        (c.name || "").toLowerCase().includes(searchFilter) ||
        (c.managerPhone || "").includes(searchFilter)
    );

    if (filtered.length === 0) {
      listEl.innerHTML = `<p style="color:var(--muted); font-size:0.85rem;">No se encontraron empresas.</p>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (c) => `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:10px; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:8px;">
          <div>
            <strong>${escapeHTML(c.name)}</strong>
            ${!c.firstRechargeDone ? `<span class="badge badge-warning">🎁 1ra Recarga</span>` : ""}
            <div style="font-size:0.8rem; color:var(--muted);">
              Gerente: ${escapeHTML(c.managerName)} (${escapeHTML(c.managerPhone)}) • Saldo: <strong>${formatCOP(c.balance || 0)}</strong>
            </div>
          </div>
          <button class="btn btn-sm btn-accent btn-caj-rec" data-id="${c.id}">Recargar</button>
        </div>
      `
      )
      .join("");

    listEl.querySelectorAll(".btn-caj-rec").forEach((btn) => {
      btn.addEventListener("click", () => {
        const comp = companies.find((x) => x.id === btn.dataset.id);
        if (comp) openRechargeModal(comp, authUser.uid, userData.name, "cajero");
      });
    });
  }

  function renderHistory() {
    const countEl = document.getElementById("caj-stat-count");
    const totalEl = document.getElementById("caj-stat-total");
    const tbody = document.getElementById("caj-history-body");
    if (!tbody) return;

    const totalCash = myRecharges.reduce((s, r) => s + (r.amount || 0), 0);
    countEl.textContent = myRecharges.length;
    totalEl.textContent = formatCOP(totalCash);

    if (myRecharges.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:var(--muted);">No has realizado recargas aún.</td></tr>`;
      return;
    }

    tbody.innerHTML = myRecharges
      .map(
        (r) => `
        <tr>
          <td>${formatDateTime(r.createdAt)}</td>
          <td>${escapeHTML(r.companyName)} ${r.isFirstRecharge ? "🎁" : ""}</td>
          <td><strong>${formatCOP(r.amount)}</strong></td>
          <td>${formatCOP(r.bonusAmount || 0)}</td>
          <td>${formatCOP(r.creditedAmount || r.amount)}</td>
        </tr>
      `
      )
      .join("");
  }

  const headers = ["Fecha", "Empresa", "1ra Recarga", "Efectivo Cobrado", "Bono", "Saldo Cargado"];
  const getRows = () =>
    myRecharges.map((r) => [
      formatDateTime(r.createdAt),
      r.companyName,
      r.isFirstRecharge ? "SI" : "NO",
      r.amount || 0,
      r.bonusAmount || 0,
      r.creditedAmount || r.amount || 0
    ]);

  document.getElementById("caj-exp-xlsx").addEventListener("click", () => {
    exportTableToExcel(`Historial_Cajero_${userData.phone}`, "MisRecargas", headers, getRows());
  });
  document.getElementById("caj-exp-pdf").addEventListener("click", () => {
    const totalCash = myRecharges.reduce((s, r) => s + (r.amount || 0), 0);
    printTableReport(
      `Historial de Recargas - ${userData.name}`,
      `Teléfono: ${userData.phone} • Generado: ${formatDateTime(new Date())}`,
      headers,
      getRows(),
      `<strong>Total efectivo recaudado:</strong> ${formatCOP(totalCash)}`
    );
  });
}