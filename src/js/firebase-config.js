/**
 * Firebase Modular SDK Graceful Initialization
 * Detects whether environment variables or window configuration exist.
 * If credentials are missing or placeholder, seamlessly provides null instances
 * without throwing errors, prompting storage.js to run in Offline/LocalStorage Mock Mode.
 */
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

// 1. Gather configuration from Vite env or global fallback
const env = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.apiKey) || '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.authDomain) || '',
  projectId: env.VITE_FIREBASE_PROJECT_ID || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.projectId) || '',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.storageBucket) || '',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.messagingSenderId) || '',
  appId: env.VITE_FIREBASE_APP_ID || (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__?.appId) || ''
};

// 2. Validate configuration credentials
export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.apiKey !== 'YOUR_API_KEY' &&
  !firebaseConfig.apiKey.includes('placeholder') &&
  firebaseConfig.projectId &&
  firebaseConfig.projectId !== 'YOUR_PROJECT_ID'
);

let app = null;
let db = null;
let auth = null;

if (isFirebaseConfigured) {
  try {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
    db = getFirestore(app);
    auth = getAuth(app);
    console.info('[Firebase] Modular SDK initialized successfully in Online Cloud mode.');
  } catch (error) {
    console.warn('[Firebase] Initialization error, falling back to LocalStorage Mock mode:', error.message);
    app = null;
    db = null;
    auth = null;
  }
} else {
  // Silent or info log in offline/mock mode
  if (typeof console !== 'undefined' && console.info) {
    console.info('[Firebase] No live credentials configured. Running in Dual-Mode Offline / LocalStorage Mock Mode.');
  }
}

export { app, db, auth };
