import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAwNiqUhwpw-cZiyExxlM-99z_cKxcwLlc",
  authDomain: "domi-saas-solution.firebaseapp.com",
  projectId: "domi-saas-solution",
  storageBucket: "domi-saas-solution.firebasestorage.app",
  messagingSenderId: "501673463888",
  appId: "1:501673463888:web:c8f58eb6b8dcbbe261c155"
};

// App principal (sesión del usuario actual)
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// App secundaria (para crear Gerentes, Cajeros o Domiciliarios sin cerrar tu sesión)
const secondaryApp = initializeApp(firebaseConfig, "SecondaryApp");
const secondaryAuth = getAuth(secondaryApp);

export function cleanPhone(phone) {
  return String(phone || "").replace(/\D/g, "");
}

export function phoneToEmail(phone) {
  const cleaned = cleanPhone(phone);
  if (!cleaned) return "";
  return `${cleaned}@domisaas.app`;
}

export async function createAuthUserWithoutLogout(phone, password) {
  const email = phoneToEmail(phone);
  if (!email) throw new Error("Número de teléfono inválido.");
  if (!password || password.length < 6) {
    throw new Error("La contraseña debe tener al menos 6 caracteres.");
  }
  const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
  const uid = cred.user.uid;
  await signOut(secondaryAuth);
  return uid;
}

export {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp
};
