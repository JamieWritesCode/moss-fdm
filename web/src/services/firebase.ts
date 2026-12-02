import { type Analytics, getAnalytics, isSupported } from "firebase/analytics";
import { getApps, initializeApp } from "firebase/app";

/**
 * Firebase app and analytics instances for the `moss-fdm` project. Web config values are public
 * identifiers (security lives in Firebase rules, not hidden client keys).
 */
const config = {
  apiKey: "AIzaSyDXAKQOUH8cWebnWwA83PO7DFkdzbe4i8Q",
  authDomain: "moss-fdm.firebaseapp.com",
  projectId: "moss-fdm",
  storageBucket: "moss-fdm.firebasestorage.app",
  messagingSenderId: "729092428331",
  appId: "1:729092428331:web:8ee1212b51b9713769d06e",
  measurementId: "G-D0HFR28LPE",
};

/**
 * The initialized Firebase app.
 */
export const app = getApps()[0] ?? initializeApp(config);

/**
 * Firebase Analytics, initialized when supported by the browser.
 */
export const analytics: Promise<Analytics | undefined> = isSupported().then((ok) =>
  ok ? getAnalytics(app) : undefined,
);
