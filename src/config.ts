/** Firebase 網頁設定。這組值本來就會出現在瀏覽器裡，保護資料靠的是 Firestore 規則，不是藏這組值。 */
export const FIREBASE = {
  apiKey: 'AIzaSyCbOt1oq1pUjv7itsgNaTuDR3qw-5azbLU',
  authDomain: 'premium-wealth-command-center.firebaseapp.com',
  projectId: 'premium-wealth-command-center',
  storageBucket: 'premium-wealth-command-center.firebasestorage.app',
  messagingSenderId: '344662439136',
  appId: '1:344662439136:web:463fab492d7804f366cc85',
};

export const DEMO = import.meta.env.VITE_DEMO === '1';
/** 設了這個環境變數，就改用 Firebase 帳號登入 */
export const OWNER_LOGIN: string = import.meta.env.VITE_OWNER_LOGIN || '';

export const ls = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): boolean {
    try {
      localStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  },
  del(k: string) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* 無痕模式等情況 */
    }
  },
  json<T>(k: string): T | null {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
};

/* 兩本帳：同一個 Firebase 專案、不同文件＋不同本機鍵，完全分開 */
export type Book = 'me' | 'wife';
export const BOOK: Book = ls.get('agwr_active_book') === 'wife' ? 'wife' : 'me';
export const BOOK_LABEL: Record<Book, string> = { me: '我的帳本', wife: '老婆的帳本' };
export function openBook(b: Book) {
  if (b === BOOK) return;
  ls.set('agwr_active_book', b);
  location.reload();
}

const S = BOOK === 'wife' ? '_wife' : '';
/** 另一本帳，和它在這台裝置上的同步紀錄 */
export const OTHER_BOOK: Book = BOOK === 'wife' ? 'me' : 'wife';
export const OTHER_META = ['growth', 'alloc'].map((k) => `agwr_v2_sync_${k}${BOOK === 'wife' ? '' : '_wife'}`);
/* 本機鍵與雲端路徑沿用舊版，升級後資料直接接上 */
export const KEYS = {
  records: `bestea_asset_growth_cash_other_compact_v1${S}`,
  alloc: `asset_warroom_pro_v104_currency_final${S}`,
  goalFire: `agwr_goal_fire_backup${S}`,
  events: `agwr_scenario_events${S}`,
  swr: `agwr_fire_swr${S}`,
  inflation: `agwr_inflation${S}`,
  lastBackup: `agwr_last_backup${S}`,
  quoteAt: `agwr_v2_quote${S}`,
  odd: `agwr_v2_odd${S}`,
  bench: `agwr_v2_bench${S}`,
  snooze: `agwr_v2_snooze${S}`,
  seen: `agwr_v2_seen${S}`,
  history: `agwr_v2_history${S}`,
  monthly: `agwr_v2_monthly${S}`,
  growthMeta: `agwr_v2_sync_growth${S}`,
  allocMeta: `agwr_v2_sync_alloc${S}`,
  growthV2: `agwr_v2_growth${S}`,
  assume: `agwr_v2_assume${S}`,
  assumeWas: `agwr_v2_assume_was${S}`,
};
export const PATHS = {
  growth: ['warrooms', `asset-growth-war-room-v1${BOOK === 'wife' ? '-wife' : ''}`] as [string, string],
  alloc: ['warrooms', `shared_asset_warroom${S}`] as [string, string],
};
