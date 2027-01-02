import type { FirebaseApp } from 'firebase/app';
import type { Auth, GoogleAuthProvider } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

function readEnvOverride(key: string): string | undefined {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const value = env?.[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const resolvedFirebaseConfig = {
  ...defaultFirebaseConfig,
  apiKey: readEnvOverride('VITE_FIREBASE_API_KEY') ?? defaultFirebaseConfig.apiKey,
  authDomain: readEnvOverride('VITE_FIREBASE_AUTH_DOMAIN') ?? defaultFirebaseConfig.authDomain,
  projectId: readEnvOverride('VITE_FIREBASE_PROJECT_ID') ?? defaultFirebaseConfig.projectId,
  storageBucket: readEnvOverride('VITE_FIREBASE_STORAGE_BUCKET') ?? defaultFirebaseConfig.storageBucket,
  messagingSenderId: readEnvOverride('VITE_FIREBASE_MESSAGING_SENDER_ID') ?? defaultFirebaseConfig.messagingSenderId,
  appId: readEnvOverride('VITE_FIREBASE_APP_ID') ?? defaultFirebaseConfig.appId,
  firestoreDatabaseId:
    readEnvOverride('VITE_FIREBASE_DATABASE_ID') ?? defaultFirebaseConfig.firestoreDatabaseId,
};

export const firebaseProjectId = resolvedFirebaseConfig.projectId;
export const firebaseAuthDomain = resolvedFirebaseConfig.authDomain;

let appPromise: Promise<FirebaseApp> | null = null;
function getFirebaseApp(): Promise<FirebaseApp> {
  if (!appPromise) {
    appPromise = import('firebase/app').then(({ getApp, getApps, initializeApp }) =>
      getApps().length > 0 ? getApp() : initializeApp(resolvedFirebaseConfig),
    );
  }
  return appPromise;
}

export interface FirebaseAuthModule {
  auth: Auth;
  googleProvider: GoogleAuthProvider;
  onAuthStateChanged: typeof import('firebase/auth')['onAuthStateChanged'];
  signInWithPopup: typeof import('firebase/auth')['signInWithPopup'];
  signOut: typeof import('firebase/auth')['signOut'];
}

let authPromise: Promise<FirebaseAuthModule> | null = null;
/** Lazily loads firebase/app and firebase/auth outside the initial render critical path. */
export function getFirebaseAuth(): Promise<FirebaseAuthModule> {
  if (!authPromise) {
    authPromise = Promise.all([import('firebase/auth'), getFirebaseApp()]).then(
      ([{ getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut }, app]) => {
        const auth = getAuth(app);
        const googleProvider = new GoogleAuthProvider();
        googleProvider.setCustomParameters({ prompt: 'select_account' });
        return { auth, googleProvider, onAuthStateChanged, signInWithPopup, signOut };
      },
    );
  }
  return authPromise;
}

let dbPromise: Promise<Firestore> | null = null;
/** Lazily loads firebase/firestore on first cloud database interaction. */
export function getFirestoreDb(): Promise<Firestore> {
  if (!dbPromise) {
    dbPromise = Promise.all([import('firebase/firestore'), getFirebaseApp()]).then(
      ([{ getFirestore }, app]) => getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId),
    );
  }
  return dbPromise;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  console.error('Firestore Error:', {
    operationType,
    path,
    ...(code ? { code } : {}),
    message: rawMessage,
  });
  const safeMessage = code && !rawMessage.includes(code) ? `${rawMessage} (${code})` : rawMessage;
  throw new Error(safeMessage || `Firestore ${operationType} failed.`);
}
