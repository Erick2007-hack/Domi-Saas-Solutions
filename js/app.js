import {
  auth,
  db,
  phoneToEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  doc,
  getDoc,
  setLoading,
  showToast,
  closeModal
} from "./core.js";

const loginSection = document.getElementById("login-section");
const qrSection = document.getElementById("qr-section");
const appSection = document.getElementById("app-section");
const loginForm = document.getElementById("login-form");
const loginError = document.getElementById("login-error");
const userBadge = document.getElementById("user-badge");
const logoutBtn = document.getElementById("logout-btn");
const modalCloseBtn = document.getElementById("modal-close-btn");

if (modalCloseBtn) modalCloseBtn.addEventListener("click", closeModal);
if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    await signOut(auth);
    location.reload();
  });
}

const urlParams = new URLSearchParams(window.location.search);
const empId = urlParams.get("emp");

if (empId) {
  loginSection.classList.add("hidden");
  appSection.classList.add("hidden");
  qrSection.classList.remove("hidden");
  import("./portals.js").then((mod) => mod.initQRClientPortal(empId));
} else {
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
      if (err.code === "auth/operation-not-allowed") {
        loginError.textContent = "Falta activar 'Correo electrónico/Contraseña' en Firebase Authentication.";
      } else if (err.code === "auth/too-many-requests") {
        loginError.textContent = "Demasiados intentos. Espera un par de minutos.";
      } else {
        loginError.textContent = "Teléfono o contraseña incorrectos.";
      }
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
        throw new Error("Tu usuario no tiene perfil en la colección 'users' de Firestore.");
      }

      const userData = userSnap.data();
      if (userData.active === false) {
        await signOut(auth);
        setLoading(false);
        showToast("Tu cuenta fue desactivada.", "danger");
        return;
      }

      loginSection.classList.add("hidden");
      qrSection.classList.add("hidden");
      appSection.classList.remove("hidden");
      userBadge.textContent = `${userData.name} (${userData.role.toUpperCase()})`;

      if (userData.role === "admin") {
        const mod = await import("./portals.js");
        mod.initAdminPanel(user, userData);
      } else if (userData.role === "cajero") {
        const mod = await import("./portals.js");
        mod.initCashierPanel(user, userData);
      } else if (userData.role === "gerente") {
        try {
          const mod = await import("./ops.js");
          mod.initManagerPanel(user, userData);
        } catch (_) {
          document.getElementById("app-content").innerHTML = `<div class="card"><div class="alert alert-info">Panel Gerente listo en el siguiente paso (ops.js).</div></div>`;
        }
      } else if (userData.role === "domiciliario") {
        try {
          const mod = await import("./ops.js");
          mod.initDriverPanel(user, userData);
        } catch (_) {
          document.getElementById("app-content").innerHTML = `<div class="card"><div class="alert alert-info">Panel Domiciliario listo en el siguiente paso (ops.js).</div></div>`;
        }
      }

      setLoading(false);
    } catch (err) {
      setLoading(false);
      loginError.textContent = err.message;
      loginError.classList.remove("hidden");
      await signOut(auth);
    }
  });
}