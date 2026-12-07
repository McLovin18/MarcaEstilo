// Inicialización de Firebase para el cliente (navegador)
import { initializeApp, getApps, getApp } from "firebase/app";

import { getAuth } from "firebase/auth";
import { initializeFirestore, getFirestore, memoryLocalCache } from "firebase/firestore";
import { getStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// Solo inicializa si no hay apps
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export { app };

export const auth = getAuth(app);

/**
 * Firestore configurado para WebViews de iOS (navegador de Instagram, Facebook, Safari):
 * - Long polling: el streaming WebChannel se bufferiza o se cuelga en WKWebView.
 * - Caché en memoria: IndexedDB puede bloquearse sin avisar y dejar las consultas colgadas.
 */
export const db = (() => {
  try {
    return initializeFirestore(app, {
      localCache: memoryLocalCache(),
      experimentalForceLongPolling: true,
    });
  } catch {
    // Ya estaba inicializado (HMR en desarrollo): se reutiliza la instancia existente
    return getFirestore(app);
  }
})();

export const storage = getStorage(app);