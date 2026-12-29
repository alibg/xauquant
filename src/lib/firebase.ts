import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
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

const app = initializeApp(resolvedFirebaseConfig);
export const db = getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
