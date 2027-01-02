import type { User } from 'firebase/auth';
import { recordNonFatal } from '../lib/safeError';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getFirebaseAuth,
  getFirestoreDb,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';

const MAX_DISPLAY_NAME = 80;

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  profileReady: boolean;
  authBusy: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function sanitizeDisplayName(user: User): string {
  const raw = (user.displayName ?? user.email?.split('@')[0] ?? 'Trader').trim();
  const clipped = raw.slice(0, MAX_DISPLAY_NAME);
  return clipped.length >= 1 ? clipped : 'Trader';
}

async function ensureUserProfile(user: User): Promise<void> {
  if (!user.emailVerified) return;
  const [{ doc, getDoc, getDocFromServer, serverTimestamp, setDoc }, db] = await Promise.all([
    import('firebase/firestore'),
    getFirestoreDb(),
  ]);
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    let snap;
    try {
      snap = await getDocFromServer(ref);
    } catch (err) {
      recordNonFatal('firebase:serverProfileFallback', err);
      snap = await getDoc(ref);
    }
    const existingData = snap.exists() ? (snap.data() as Record<string, unknown> | undefined) : undefined;
    if (!snap.exists() || existingData?.ownerId !== user.uid) {
      await setDoc(ref, {
        ownerId: user.uid,
        displayName: sanitizeDisplayName(user),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    void getFirebaseAuth()
      .then(({ auth, onAuthStateChanged }) => {
        if (!active) return;
        unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
          if (!active) return;
          setUser(nextUser);
          setProfileReady(false);
          if (nextUser) {
            setAuthError(null);
            try {
              await ensureUserProfile(nextUser);
              if (active) setProfileReady(true);
            } catch (err) {
              if (active) {
                setAuthError(err instanceof Error ? err.message : 'Profile sync error');
                setProfileReady(false);
              }
            }
          } else {
            setProfileReady(false);
          }
          if (active) setAuthReady(true);
        });
      })
      .catch((err) => {
        recordNonFatal('firebase:lazyAuthInit', err);
        if (active) setAuthReady(true);
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { auth, googleProvider, signInWithPopup } = await getFirebaseAuth();
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code: unknown }).code === 'string'
          ? (err as { code: string }).code
          : '';
      const msg = err instanceof Error ? err.message : String(err);
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('cancelled-popup-request')
      ) {
        return;
      }
      setAuthError(code ? `${code}: ${msg}` : msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { auth, signOut } = await getFirebaseAuth();
      await signOut(auth);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      authReady,
      profileReady,
      authBusy,
      authError,
      signInWithGoogle,
      signOutUser,
      clearAuthError,
    }),
    [user, authReady, profileReady, authBusy, authError, signInWithGoogle, signOutUser, clearAuthError],
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebaseAuth(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
}
