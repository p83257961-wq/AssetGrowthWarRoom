import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  inMemoryPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { doc, getFirestore, onSnapshot, runTransaction, serverTimestamp } from 'firebase/firestore';
import { FIREBASE, OWNER_LOGIN } from '../config';
import type { CloudPort } from './cloud';

const app = getApps().length ? getApp() : initializeApp(FIREBASE);
let auth: Auth;
try {
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence],
  });
} catch {
  auth = getAuth(app);
}
const db = getFirestore(app);

const firstUser = () =>
  new Promise<User | null>((resolve) => {
    const off = onAuthStateChanged(auth, (u) => {
      off();
      resolve(u);
    });
  });

let signing: Promise<unknown> | null = null;
async function ensureUser(): Promise<void> {
  const u = auth.currentUser ?? (await firstUser());
  if (u && (!OWNER_LOGIN || !u.isAnonymous)) return;
  if (OWNER_LOGIN) throw Object.assign(new Error('not signed in'), { code: 'unauthenticated' });
  signing ??= signInAnonymously(auth).finally(() => (signing = null));
  await signing;
}

export const ownerSignedIn = async () => {
  const u = auth.currentUser ?? (await firstUser());
  return !!u && !u.isAnonymous;
};
export const ownerSignIn = (password: string) => signInWithEmailAndPassword(auth, OWNER_LOGIN, password);
export const ownerSignOut = () => signOut(auth);

export function createPort(): CloudPort {
  return {
    subscribe(path, onData, onError, onOffline) {
      let off: (() => void) | null = null;
      let stopped = false;
      ensureUser()
        .then(() => {
          if (stopped) return;
          off = onSnapshot(
            doc(db, path[0], path[1]),
            { includeMetadataChanges: true },
            (snap) => {
              // 連不上時 SDK 會先丟一個「空的」本機快取。那是「還不知道」，不是「雲端沒資料」
              if (snap.metadata.fromCache) return onOffline();
              if (snap.metadata.hasPendingWrites) return;
              onData(snap.exists() ? snap.data() : null);
            },
            onError
          );
        })
        .catch(onError);
      return () => {
        stopped = true;
        off?.();
      };
    },
    async transact(path, fn) {
      await ensureUser();
      const ref = doc(db, path[0], path[1]);
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const { write, result } = fn(snap.exists() ? snap.data() : null);
        // 欄位名稱與型別維持舊版的寫法
        const stamp = path[1].startsWith('asset-growth')
          ? { updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid ?? 'anon' }
          : {};
        if (write) tx.set(ref, { ...write, ...stamp }, { merge: true });
        return result;
      });
    },
  };
}
