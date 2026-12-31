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
  /** 系統自動月結、使用者還沒看過。看過或改過就拿掉 */
  auto?: boolean;
  /** 總資產是系統帶的（使用者沒有自己填過），月底價格到齊之後還可以補正。
      now＝按下月結時帶入的，end＝月底之後用月底的持倉結的 */
  fill?: 'now' | 'end';
  /** 還在用暫估價的是哪幾檔。補正之後就拿掉 */
  rough?: string[];
  /** 那個月每一檔賺賠多少（台幣），照影響大小排。匯率的 id 是 fx */
  parts?: MonthPart[];
}
export interface MonthPart {
  id: string;
  name: string;
  twd: number;
  /** 查不到上個月底那天的淨值，是從哪一天算起的 */
  from?: string;
}

/** 改了一次數量（現金是金額、自動更新的是股數） */
export interface Op {
  id: string;
  /** 差多少 */
  d: number;
  /** 一股多少原幣、當時的美元匯率。台幣現金兩個都沒有 */
  px?: number;
  fx?: number;
  /** 花的錢和 d × px 不一樣，差多少原幣：改以前那筆買賣的金額時，股數可能根本沒變 */
  c?: number;
  /** 改、刪以前的某一筆：連同更早改過的，那一筆一共差多少。t＝數量（照當時的單位）、tc＝原幣金額。
      兩台各動過同一筆時照先後重算，才不會退兩次 */
  t?: number;
  tc?: number;
  /** 整筆不要了：那一筆實際動了多少就退多少（別台可能讓它變了） */
  all?: boolean;
  /** 按了復原，這一次不算了。留著編號，別台後來改過它、或還沒聽說的，才知道不用再算 */
  off?: boolean;
  /** 刪掉的時候，那一筆最後一次改是什麼時候：別台更晚才改的，就算改的 */
  v?: number;
  /** 什麼時候記的（毫秒） */
  w?: number;
  /** 哪一天成交的。和記的那天不同才寫：平均成本照成交的先後算 */
  day?: string;
  /** 不是加減，是整個重填成多少 */
  to?: number;
  /** 拆股，變成幾倍 */
  k?: number;
  /** 只是把數字改正確，沒有錢進出 */
  fix?: boolean;
  /** 這一次另外記了存提款，那一筆的編號。持倉和紀錄是分開送的，只送到一邊時才看得出來 */
  r?: string;
  /** 當初記的時候以為差多少。後來發現另一台更早就改過同一個帳戶，實際的差額（d）就會不一樣 */
  n?: number;
  /** 重填之後別台又扣了這麼多，那時其實還留著：每次合併都重新算 */
  s?: number;
  /** 賣的時候的平均成本：之後賣光了又買，才知道原本是多少 */
  avg?: number;
  /** 這筆買賣的錢，後來改成從這個帳戶進出。寫的是換好之後，這一筆一共花了多少台幣（賣的是負的） */
  mv?: number;
  /** 付錢的帳戶那時候已經移除，錢從這裡進出：和當初比，那一筆一共差多少台幣。之後帳戶又復原了，才知道要換回去多少 */
  h?: number;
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
  /** 調整時完全不動；和上面兩個分開存，取消後原本的限制還在 */
  hold?: boolean;
  /** 還沒決定目標占比（和「目標就是 0」不同），試算時先不動它 */
  noTarget?: boolean;
  /** 上次買賣用哪個現金帳戶，下次先選好 */
  payer?: string;
  /** 拆過股之後，什麼時候又開關過自動更新、換過代號：數量的單位從這裡開始不一樣，兩台合起來時要照金額換算，
      之前的買賣也不能再改 */
  since?: number;
  /** 上次換幣別時用的美元匯率。兩台合起來時，另一台那幾筆也照同一個匯率換，才對得起來 */
  crossed?: number;
  /** 已經從帳裡移除。改過哪幾次的紀錄留一陣子：別台裝置同時動過它，合起來錢才不會多出來或不見 */
  gone?: boolean;
  /** 最近改過哪幾次數量。兩台裝置同時改同一個帳戶時，靠這個分得出誰做了什麼，同一筆只算一次 */
  ops?: Op[];
  /* 自動更新市值：有代號和股數，市值就由股數 × 收盤價算出來。
     一律用 live 開頭：舊資料裡躺著沒在用的 ticker、shares（多半是 1），同名會被當成真的股數 */
  liveCode?: string;
  liveQty?: number;
  /** 最近收盤價、再前一個交易日的收盤價、收盤日 */
  livePx?: number;
  livePrev?: number;
  liveDay?: string;
  /** 股數是用市值反推的，使用者還沒填過確切數字 */
  liveEst?: boolean;
  /** 抓到最近這個收盤價的時候手上有幾股。之後才買賣的，不算在那天的漲跌裡 */
  liveHeld?: number;
  /** 平均成本，一股多少原幣。選填；填過之後，買賣會自己算進去 */
  liveAvg?: number;
  /** 上個月底的價格和股數。cost＝那時的市值，加上這個月買的、減掉賣的，twd 是同一件事換成台幣；
      現在的市值減掉它就是這個月賺賠多少。est＝月底價還沒定案；near＝查不到月底那天的，用的是哪一天的。
      美元現金也有一份（價格是 1），匯率的影響才算得準 */
  liveBase?: { month: string; px: number; qty: number; cost: number; twd: number; est?: boolean; near?: string };
  /** 除息了、還沒記進來的股息（原幣，扣掉大概的稅） */
  liveDue?: { day: string; cash: number };
  /** 定期定額：每月幾號、扣多少台幣；last＝已經記到哪個月；from＝從哪個帳戶扣，沒有就是外面的錢 */
  liveDca?: { day: number; amount: number; last: string; from?: string };
}

/** RefData 裡記「什麼時候」的那幾欄 */
export const STAMPS = ['valuesAt', 'manualAt', 'handAt', 'fxAt'] as const;
export interface RefData {
  usdToTwd: number;
  /** 舊版網站會檢查這兩個欄位存在，保留不刪 */
  lastMonthValue: number;
  startYearValue: number;
  /** 匯率最後一次自動更新的時間 */
  fxAt?: number;
  /** false＝手動匯率。一定要明白寫出來，不寫的話雲端會留著舊的 */
  fxAuto?: boolean;
  /** 持倉最後一次變動的時間（更新市值、新增、記存提款、調倉、抓到新股價） */
  valuesAt?: number;
  /** 手動填的市值最後一次確認的時間。有自動股價時 valuesAt 每天都在動，不能拿來提醒 */
  manualAt?: number;
  /** 最後一次有人動手改持倉的時間，不含自動抓價。月底之後才改過，就不能拿現在的持倉當月底的 */
  handAt?: number;
  /** 哪個月已經做過月初那一次（留快照、準備月結）。快照被刪掉也不會再長回來 */
  autoMonth?: string;
  /** 上個月底的匯率。est＝還沒公布，先用當時手上的 */
  fxBase?: { month: string; rate: number; est?: boolean };
  /** 舊網站存檔會蓋掉整份持倉：它手上的是 from 那時候的，to 是什麼時候存的 */
  oldSite?: { from: number; to: number };
  /** 等收盤價到齊才能算的月底持倉，一個月底一份，舊的在前面 */
  closings?: Closing[];
}

/** 月底那天手上有什麼。at＝什麼時候記下來的；rough＝已經先用最後看到的價格結了，價格到齊再補正 */
export interface Closing {
  day: string;
  assets: Asset[];
  at?: number;
  rough?: boolean;
}

export interface Snapshot {
  id: string;
  date: string; // ISO
  monthKey: string;
  totalValue: number;
  usdToTwd: number;
  /** 拍快照時，市值是哪一天更新的 */
  valuesAt?: number;
  /** 算是哪個月底的樣子。定了就不再變，之後改月結的數字也不會換到別的月份去 */
  of?: string;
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

/** 資金進出：錢從外面進來（＋）或拿出去用（−），還有更正 */
export interface Flow {
  id: string;
  /** 實際發生的日期 YYYY-MM-DD */
  date: string;
  amount: number;
  note: string;
  /** 算進哪個月的月結了。沒有＝還沒算進任何一筆，不管日期是哪天，都屬於最後一次月結之後的這一期 */
  in?: string;
  /** 記的時候一起改了哪個帳戶的餘額 */
  acct?: string;
  /** 最後一次改、或刪掉又復原是什麼時候；by＝是因為改了哪一筆買賣，金額才跟著變 */
  w?: number;
  by?: string;
  /** 持倉那邊也有這一次，什麼時候記的 */
  o?: number;
  /** 更正：把記錯的數字改對，總資產會跟著變，但不是存提款，也不是投資賺賠 */
  fix?: boolean;
  /** 大筆存提款：記的當下、還沒加進去之前的總資產。報酬從這裡切成兩段算，才不會被放進來的錢影響 */
  was?: number;
}

/** 一筆買賣。只是紀錄，股數和餘額在記的當下就改好了 */
export interface Trade {
  id: string;
  date: string;
  /** 哪一檔（編號和當時的名稱） */
  asset: string;
  name: string;
  /** 股數，負的是賣 */
  qty: number;
  /** 花了多少台幣，負的是拿回來的 */
  twd: number;
  /** 成交價（原幣） */
  px?: number;
  currency: Currency;
  /** 錢從哪個帳戶進出（編號） */
  acct?: string;
  /** 定期定額自動記的 */
  auto?: boolean;
  /** 最後一次改是什麼時候。兩台都改過就用比較晚的 */
  w?: number;
  /** 後來改過的話，本來是幾股、多少台幣 */
  was?: { qty: number; twd: number };
  /** 持倉那邊也有這一次，什麼時候記的 */
  o?: number;
  /** 月結之後才補記的：日期是以前的，股數和錢是記的那天才動的 */
  late?: boolean;
  /** 兩台各賣了一次同一批，這是照實際的改小過的。整筆都是多的就是 0 股 0 元，畫面上不列 */
  cut?: boolean;
}

/** 試算好、等著去下單的清單 */
export interface Order {
  at: number;
  /** 拿錢出來是負的、放錢進去是正的、單純調整是 0 */
  flow: number;
  mode: 'rebalance' | 'in' | 'out';
  list: { id: string; name: string; qty?: number; twd: number }[];
}

/** 兩台裝置把同一個數字改成不一樣的：系統會先用其中一個，但要讓使用者知道 */
export interface Clash {
  kind: 'asset' | 'record';
  id: string;
  name: string;
  what: string;
  /** 兩邊各填了多少、現在用的是哪個 */
  a: number;
  b: number;
  kept: number;
}

/** 每台裝置都要一樣的設定 */
export interface Prefs {
  gain?: 'green' | 'red';
  /** 按過「不再提醒」的 */
  hide: string[];
  /** 這個月先不提的：哪一件、哪個月按的 */
  later?: Record<string, string>;
}

/** 未來試算的假設，跟著帳本走，每台裝置算出來才會一樣 */
export interface Assume {
  r: number;
  vol: number;
  /** 每月投入；null＝依近一年的例行投入 */
  add: number | null;
  grow: number;
  years: number;
  real: boolean;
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
  assume: Assume;
  prefs: Prefs;
  /** 買賣紀錄，新的在前面 */
  trades: Trade[];
  order: Order | null;
  clashes: Clash[];
}

export interface AllocDoc {
  assets: Asset[];
  /** 最近移除的，見 Asset.gone。畫面上看不到 */
  removed: Asset[];
  refData: RefData;
  snapshots: Snapshot[];
  categoryOrder: string[];
  clashes: Clash[];
}

export const EMERGENCY = '緊急備用金';
export const CASH = '現金';
export const OTHER = '其他';
export const DEFAULT_CATEGORIES = ['美股ETF', '美股', '台股', '基金', CASH, '虛擬貨幣', EMERGENCY, OTHER];
