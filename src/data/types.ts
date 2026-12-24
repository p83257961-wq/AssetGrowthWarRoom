export type Currency = 'TWD' | 'USD';

/** 每月月底的一筆結算 */
export interface RecordRow {
  month: string; // YYYY-MM
  totalAssets: number;
  cashAssets: number;
  otherAssets: number;
  netIn: number;
  netOut: number;
  liabilities: number;
  note: string;
  /** 這個總資產是哪一天的數字；沒寫就是月底。存提款依這個日期歸到對的一期 */
  asOf?: string;
}

export interface Asset {
  id: string;
  category: string;
  name: string;
  /** 以 currency 計價的市值 */
  value: number;
  currency: Currency;
  targetPercent: number;
  /** 占比上限（%），超過就提醒；不填＝不設上限 */
  cap?: number;
  /** 調倉時最多可賣的金額（原幣）；不填＝不限，0＝不賣 */
  sellLimit?: number;
  /** 調倉時不再加碼 */
  noBuy?: boolean;
  /** 調倉時完全不動（按鎖頭）；和上面兩個分開存，解鎖後原本的限制還在 */
  hold?: boolean;
  /* 自動更新市值：有代號和股數，市值就由股數 × 收盤價算出來。
     一律用 live 開頭：舊資料裡躺著沒在用的 ticker、shares（多半是 1），同名會被當成真的股數 */
  liveCode?: string;
  liveQty?: number;
  /** 最近收盤價、再前一個交易日的收盤價、收盤日 */
  livePx?: number;
  livePrev?: number;
  liveDay?: string;
  /** 定期定額：每月幾號、扣多少台幣；last＝已經記到哪個月 */
  liveDca?: { day: number; amount: number; last: string };
}

export interface RefData {
  usdToTwd: number;
  /** 舊版網站會檢查這兩個欄位存在，保留不刪 */
  lastMonthValue: number;
  startYearValue: number;
  /** 匯率最後一次自動更新的時間 */
  fxAt?: number;
  /** false＝手動匯率 */
  fxAuto?: boolean;
  /** 持倉最後一次變動的時間（更新市值、新增、記存提款、調倉、抓到新股價） */
  valuesAt?: number;
  /** 手動填的市值最後一次確認的時間。有自動股價時 valuesAt 每天都在動，不能拿來提醒 */
  manualAt?: number;
}

export interface Snapshot {
  id: string;
  date: string; // ISO
  monthKey: string;
  totalValue: number;
  usdToTwd: number;
  /** 拍快照時，市值是哪一天更新的 */
  valuesAt?: number;
  assetCount: number;
  categoryBreakdown: { category: string; value: number; percent: number }[];
}

/** 未來的一次性收支 */
export interface PlanEvent {
  id: string;
  /** 發生年月 YYYY-MM */
  at: string;
  amount: number;
  label: string;
}

/** 資金進出：錢從外面進來（＋）或拿出去用（−） */
export interface Flow {
  id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  note: string;
}

export interface GrowthDoc {
  records: RecordRow[];
  goalValue: number;
  fireExpense: number;
  firePassiveIncome: number;
  scenarioEvents: PlanEvent[];
  flows: Flow[];
  fireSwr: number;
  inflationPct: number;
  /** 目前每月生活費，用來算現金撐多久（和 FIRE 的目標年支出分開） */
  monthlyExpense: number;
}

export interface AllocDoc {
  assets: Asset[];
  refData: RefData;
  snapshots: Snapshot[];
  categoryOrder: string[];
}

export const EMERGENCY = '緊急備用金';
export const CASH = '現金';
export const OTHER = '其他';
export const DEFAULT_CATEGORIES = ['美股ETF', '美股', '台股', '基金', CASH, '虛擬貨幣', EMERGENCY, OTHER];
