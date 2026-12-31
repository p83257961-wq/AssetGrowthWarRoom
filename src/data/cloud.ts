import type { DocumentData } from 'firebase/firestore';

export type Raw = DocumentData | null;
/** 資料層只認這個介面；正式環境接 Firebase，測試時換成記憶體版 */
export interface CloudPort {
  subscribe(
    path: [string, string],
    onData: (raw: Raw) => void,
    onError: (e: unknown) => void,
    onOffline: () => void
  ): () => void;
  /** 讀最新 → 計算 → 寫回，全程原子化；兩台裝置同時存也不會互蓋 */
  transact<T>(
    path: [string, string],
    fn: (raw: Raw) => { write: Record<string, unknown> | null; result: T }
  ): Promise<T>;
}

/** Firebase SDK 比整個 App 還大，等畫面出來才載入 */
let port: Promise<CloudPort> | null = null;
export const firebasePort = () =>
  (port ??= import('./firebase')
    .then((m) => m.createPort())
    .catch((e) => {
      port = null; // 下載失敗不要記住，重試時才會真的重抓
      throw e;
    }));
