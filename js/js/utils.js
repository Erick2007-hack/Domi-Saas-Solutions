// =======================================================
// UTILIDADES GENERALES - DOMI SAAS SOLUTIONS
// =======================================================

export const RATE_PER_KM = 2050;
export const MIN_PRICE = 8000;
export const COMMISSION_PER_ORDER = 1000;
export const MANAGER_BLOCK_LIMIT = -5000;

/**
 * Redondeo exacto:
 * Terminado en 300 o menos baja al mil anterior (8300 -> 8000)
 * Terminado en 301 o más sube al siguiente mil (8301 -> 9000)
 * Tarifa mínima obligatoria: $8.000
 */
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

// Manejo seguro de fechas Firestore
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

// Rangos para Cortes (Noche, Semanal, Quincenal, Mensual)
export function getPeriodRange(type, refDate = new Date()) {
  const now = new Date(refDate);
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();

  if (type === "today") {
    const start = new Date(year, month, day, 0, 0, 0, 0);
    const end = new Date(year, month, day, 23, 59, 59, 999);
    return { start, end, label: `Hoy (${formatDate(start)})` };
  }

  if (type === "week") {
    const dayOfWeek = now.getDay(); // 0 Dom, 1 Lun...
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const start = new Date(year, month, day + diffToMonday, 0, 0, 0, 0);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999);
    return { start, end, label: `Semana (${formatDate(start)} al ${formatDate(end)})` };
  }

  if (type === "quincena") {
    if (day <= 15) {
      const start = new Date(year, month, 1, 0, 0, 0, 0);
      const end = new Date(year, month, 15, 23, 59, 59, 999);
      return { start, end, label: `1ra Quincena (${formatDate(start)} al ${formatDate(end)})` };
    } else {
      const start = new Date(year, month, 16, 0, 0, 0, 0);
      const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
      return { start, end, label: `2da Quincena (${formatDate(start)} al ${formatDate(end)})` };
    }
  }

  if (type === "month") {
    const start = new Date(year, month, 1, 0, 0, 0, 0);
    const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
    return { start, end, label: `Mes (${formatDate(start)} al ${formatDate(end)})` };
  }

  return { start: new Date(0), end: new Date(), label: "Histórico" };
}

// Notificaciones visuales y sonido sin archivos externos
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
  const overlay = document.getElementById("loading-overlay");
  const label = document.getElementById("loading-text");
  if (!overlay) return;
  if (label) label.textContent = text;
  overlay.classList.toggle("hidden", !isLoading);
}

export function playBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  } catch (_) {
    // Silenciar si el navegador requiere interacción previa
  }
}

// Modal reutilizable
export function openModal(title, bodyHtml) {
  const modal = document.getElementById("modal-container");
  const modalTitle = document.getElementById("modal-title");
  const modalBody = document.getElementById("modal-body");
  if (!modal || !modalTitle || !modalBody) return;
  modalTitle.textContent = title;
  modalBody.innerHTML = bodyHtml;
  modal.classList.remove("hidden");
}

export function closeModal() {
  const modal = document.getElementById("modal-container");
  if (modal) modal.classList.add("hidden");
}

// Exportar tabla a Excel (.xlsx) con respaldo a CSV UTF-8
export function exportTableToExcel(filename, sheetName, headers, rows) {
  if (!rows || rows.length === 0) {
    showToast("No hay datos en esta tabla para exportar.", "warning");
    return;
  }
  const safeName = filename.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (window.XLSX) {
    const data = [headers, ...rows];
    const ws = window.XLSX.utils.aoa_to_sheet(data);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 30));
    window.XLSX.writeFile(wb, `${safeName}.xlsx`);
    showToast("Archivo Excel descargado.", "success");
    return;
  }

  // Respaldo CSV compatible con Excel en español (BOM + punto y coma)
  const csvRows = [headers, ...rows].map((row) =>
    row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(";")
  );
  const blob = new Blob(["\uFEFF" + csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("Tabla exportada en CSV.", "success");
}

export function printTableReport(title, subtitle, headers, rows, summaryHtml = "") {
  if (!rows || rows.length === 0) {
    showToast("No hay datos para imprimir.", "warning");
    return;
  }
  const thead = `<tr>${headers.map((h) => `<th>${escapeHTML(h)}</th>`).join("")}</tr>`;
  const tbody = rows
    .map((r) => `<tr>${r.map((c) => `<td>${escapeHTML(c)}</td>`).join("")}</tr>`)
    .join("");
  const win = window.open("", "_blank");
  if (!win) {
    showToast("Permite las ventanas emergentes para guardar en PDF.", "warning");
    return;
  }
  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <title>${escapeHTML(title)}</title>
      <style>
        body { font-family: Arial, sans-serif; padding: 20px; color: #0f172a; }
        h2 { margin: 0 0 4px; }
        p { margin: 0 0 14px; color: #475569; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
        th { background: #0f172a; color: #fff; }
        tr:nth-child(even) { background: #f8fafc; }
        .summary { margin-top: 16px; padding: 12px; background: #f1f5f9; border-radius: 6px; font-size: 13px; }
      </style>
    </head>
    <body>
      <h2>DOMI SAAS SOLUTIONS - ${escapeHTML(title)}</h2>
      <p>${escapeHTML(subtitle)}</p>
      <table><thead>${thead}</thead><tbody>${tbody}</tbody></table>
      ${summaryHtml ? `<div class="summary">${summaryHtml}</div>` : ""}
      <script>window.onload = () => { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
    }
