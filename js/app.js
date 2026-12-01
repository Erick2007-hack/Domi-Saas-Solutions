import {
  auth,
  db,
  phoneToEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  doc,
  getDoc
} from "./firebase-config.js";
import { setLoading, showToast, closeModal } from "./utils.js";

const loginSection = document.getElementById("login-section");
const qrSection = document.getElementById("qr-section");
const appSection = document.getElementById("app-section");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const userBadge = document.getElementById("user-badge");
const logoutBtn = document.getElementById("logout-btn");
const modalCloseBtn = document.getElementById("modal-close-btn");

if (modalCloseBtn) {
  modalCloseBtn.addEventListener("click", closeModal);
}

if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    await signOut(auth);
    location.reload();
  });
}

// 1. Verificar si la URL trae el parámetro QR (?emp=ID_EMPRESA)
const urlParams = new URLSearchParams(window.location.search);
const empId = urlParams.get("emp");

if (empId) {
  loginSection.classList.add("hidden");
  appSection.classList.add("hidden");
  qrSection.classList.remove("hidden");
  import("./qr-client.js").then((mod) => {
    mod.initQRClientPortal(empId);
  });
} else {
  // 2. Flujo de Login Único Interno
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    loginError.classList.add("hidden");
    const phone = document.getElementById("login-phone").value;
    const password = document.getElementById("login-password").value;
    const email = phoneToEmail(phone);

    if (!email) {
      loginError.textContent = "Ingresa un número de teléfono válido.";
      loginError.classList.remove("hidden");
      return;
    }

    setLoading(true, "Iniciando sesión...");
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setLoading(false);
      loginError.textContent = "Teléfono o contraseña incorrectos.";
      loginError.classList.remove("hidden");
    }
  });

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      setLoading(false);
      appSection.classList.add("hidden");
      qrSection.classList.add("hidden");
      loginSection.classList.remove("hidden");
      return;
    }

    setLoading(true, "Cargando tu panel...");
    try {
      const userSnap = await getDoc(doc(db, "users", user.uid));
      if (!userSnap.exists()) {
        throw new Error("Tu usuario no tiene perfil asignado en Firestore.");
      }

      const userData = userSnap.data();
      if (userData.active === false) {
        await signOut(auth);
        setLoading(false);
        showToast("Tu cuenta fue desactivada. Contacta al administrador.", "danger");
        return;
      }

      loginSection.classList.add("hidden");
      qrSection.classList.add("hidden");
      appSection.classList.remove("hidden");
      userBadge.textContent = `${userData.name} (${userData.role.toUpperCase()})`;

      if (userData.role === "admin") {
        const mod = await import("./admin.js");
        mod.initAdminPanel(user, userData);
      } else if (userData.role === "cajero") {
        const mod = await import("./cashier.js");
        mod.initCashierPanel(user, userData);
      } else if (userData.role === "gerente") {
        try {
          const mod = await import("./manager.js");
          mod.initManagerPanel(user, userData);
        } catch (_) {
          document.getElementById("app-content").innerHTML = `<div class="card"><div class="alert alert-info">Panel Gerente en construcción (Paso 5).</div></div>`;
        }
      } else if (userData.role === "domiciliario") {
        try {
          const mod = await import("./driver.js");
          mod.initDriverPanel(user, userData);
        } catch (_) {
          document.getElementById("app-content").innerHTML = `<div class="card"><div class="alert alert-info">Panel Domiciliario en construcción (Paso 6).</div></div>`;
        }
      }

      setLoading(false);
    } catch (err) {
      setLoading(false);
      showToast(err.message, "danger");
      await signOut(auth);
    }
  });
}
