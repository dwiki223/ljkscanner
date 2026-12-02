import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];
export const WORKSPACE_SCOPES = SHEETS_SCOPES;

export const firebaseApp =
  getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
export const firebaseAuth = getAuth(firebaseApp);

const firebaseProvider = new GoogleAuthProvider();
firebaseProvider.setCustomParameters({ prompt: 'select_account' });

const sheetsProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  sheetsProvider.addScope(scope);
}
sheetsProvider.setCustomParameters({ prompt: 'consent select_account' });

let isSigningIn = false;
let cachedAccessToken: string | null = null;

function formatFirebaseAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('auth/popup-blocked')) {
    return 'Popup login Google diblokir oleh browser. Izinkan pop-up untuk situs ini lalu coba lagi.';
  }
  if (msg.includes('auth/popup-closed-by-user') || msg.includes('auth/cancelled-popup-request')) {
    return 'Jendela login Google ditutup sebelum proses masuk selesai.';
  }
  if (msg.includes('auth/unauthorized-domain')) {
    return `Domain aplikasi (${window.location.hostname}) belum diizinkan pada Firebase Authentication. Tambahkan domain ini di Firebase Console > Authentication > Settings > Authorized domains.`;
  }
  if (msg.includes('auth/operation-not-allowed')) {
    return 'Provider Google Sign-In belum diaktifkan di Firebase Console > Authentication > Sign-in method.';
  }
  return msg || 'Gagal masuk dengan akun Google.';
}

export function initGoogleAuth(
  onUserChange: (user: User | null, sheetsToken: string | null) => void,
) {
  return onAuthStateChanged(firebaseAuth, (user) => {
    if (user) {
      onUserChange(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onUserChange(null, null);
    }
  });
}

/**
 * Connects Firebase Auth + Cloud Firestore using standard Google Sign-In.
 * Does not fail if Google Sheets scope wasn't requested yet.
 */
export async function signInWithFirebaseGoogle(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(firebaseAuth, firebaseProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

/**
 * Connects Firebase Auth AND requests Google Sheets OAuth access token in memory.
 */
export async function signInWithGoogleSheets(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(firebaseAuth, sheetsProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
}

export function getCachedAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogle(): Promise<void> {
  await firebaseAuth.signOut();
  cachedAccessToken = null;
}
