import type { AllocDoc, Asset, Currency, RecordRow, RefData, Snapshot, Closing } from './types';
import { CASH, DEFAULT_CATEGORIES, EMERGENCY, OTHER, STAMPS } from './types';
import { recordDay } from './calc';
import { addMonths, dateOf, dayOf, isDay, isMonth, mdOf, monthEnd, monthOf, num, uid } from './format';
import { isAuto } from './qty';

export const defaultCurrency = (category: string): Currency =>
  category === '美股ETF' || category === '美股' ? 'USD' : 'TWD';

const DEFAULT_REF: RefData = { usdToTwd: 32, fxAuto: true, lastMonthValue: 0, startYearValue: 0 };

/** 很早以前的版本留下、現在兩個網站都沒在用的欄位。數字不可信（股數多半是 1），讀進來就丟掉 */
const STALE = ['ticker', 'shares', 'qty', 'px', 'pxPrev', 'pxDay', 'dca'];

/** 沒填就是沒有；大到不合理的一定是壞掉的資料，也當作沒有 */
const optional = (v: unknown) =>
  v === undefined || v === null || v === '' || !(Math.abs(Number(v)) < 1e15) ? undefined : Number(v);

export function normalizeAssets(list: unknown): Asset[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: Asset[] = [];
  for (const [i, raw] of (list as Partial<Asset>[]).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const category = String(raw.category || OTHER);
    // 缺 id 或重複時用固定規則補，每次讀到的結果才會一樣
    let id = String(raw.id || `a-${i}`);
    while (seen.has(id)) id += '~';
    seen.add(id);
    const a: Asset = {
      // 不認得的欄位原樣留著，另一個舊網站也在讀寫同一份資料
      ...(raw as Asset),
      id,
      category,
      name: String(raw.name ?? ''),
      value: Math.max(0, num(raw.value)),
      currency: raw.currency === 'USD' || raw.currency === 'TWD' ? raw.currency : defaultCurrency(category),
      targetPercent: category === EMERGENCY ? 0 : Math.min(100, Math.max(0, num(raw.targetPercent))),
    };
    for (const k of ['cap', 'sellLimit'] as const) {
      const v = optional(raw[k]);
      if (v === undefined) delete a[k];
      else a[k] = Math.max(0, v);
    }
    for (const k of ['noBuy', 'hold', 'noTarget', 'gone'] as const) {
      if (raw[k]) a[k] = true;
      else delete a[k];
    }
    if (a.targetPercent > 0 || category === CASH || category === EMERGENCY) delete a.noTarget;
    if (raw.payer) a.payer = String(raw.payer);
    else delete a.payer;
    for (const k of ['since', 'crossed'] as const) {
      if (num(raw[k]) > 0) a[k] = num(raw[k]);
      else delete a[k];
    }
    if (Array.isArray(raw.ops))
      a.ops = raw.ops
        // 調到剛好是 0 的（n 有寫本來是多少）、只改了金額的（c）、一股都沒有的時候拆股的（k）也要留著，不然之後還原不回來
        .filter(
          (o) =>
            o?.id &&
            (num(o.d) || num(o.c) || o.off || [o.to, o.n, o.t, o.k, o.mv].some((v) => optional(v) !== undefined))
        )
        .map((o) => ({
          id: String(o.id),
          d: num(o.d),
          ...(num(o.px) > 0 ? { px: num(o.px) } : {}),
          ...(num(o.fx) > 0 ? { fx: num(o.fx) } : {}),
          ...(num(o.c) ? { c: num(o.c) } : {}),
          ...(optional(o.t) !== undefined ? { t: num(o.t), tc: num(o.tc) } : {}),
          ...(o.all ? { all: true } : {}),
          ...(num(o.mv) ? { mv: num(o.mv) } : {}),
          ...(optional(o.h) !== undefined ? { h: num(o.h) } : {}),
          ...(o.off ? { off: true } : {}),
          ...(num(o.v) > 0 ? { v: num(o.v) } : {}),
          ...(num(o.w) > 0 ? { w: num(o.w) } : {}),
          ...(isDay(o.day) ? { day: String(o.day) } : {}),
          ...(optional(o.to) !== undefined ? { to: num(o.to) } : {}),
          ...(num(o.k) > 0 ? { k: num(o.k) } : {}),
          ...(o.fix ? { fix: true } : {}),
          ...(optional(o.n) !== undefined ? { n: num(o.n) } : {}),
          ...(num(o.s) > 0 ? { s: num(o.s) } : {}),
          ...(num(o.avg) > 0 ? { avg: num(o.avg) } : {}),
          ...(o.r ? { r: String(o.r) } : {}),
        }));
    else delete a.ops;
    for (const k of STALE) delete (a as unknown as Record<string, unknown>)[k];
    for (const k of ['livePx', 'livePrev', 'liveAvg'] as const) {
      const v = optional(raw[k]);
      if (v && v > 0) a[k] = v;
      else delete a[k];
    }
    // 股數可以是 0（賣光了）
    for (const k of ['liveQty', 'liveHeld'] as const) {
      const v = optional(raw[k]);
      if (v !== undefined && v >= 0) a[k] = v;
      else delete a[k];
    }
    const code = String(raw.liveCode ?? '')
      .trim()
      .toUpperCase();
    if (code) a.liveCode = code;
    else delete a.liveCode;
    if (isDay(raw.liveDay)) a.liveDay = String(raw.liveDay);
    else delete a.liveDay;
    const d = raw.liveDca;
    if (d && num(d.amount) > 0 && num(d.day) >= 1 && num(d.day) <= 31 && isMonth(d.last))
      a.liveDca = {
        day: Math.round(num(d.day)),
        amount: num(d.amount),
        last: String(d.last),
        ...(d.from ? { from: String(d.from) } : {}),
      };
    else delete a.liveDca;
    if (raw.liveEst && a.liveQty) a.liveEst = true;
    else delete a.liveEst;
    const m = raw.liveBase;
    // 測試版存過只有價格的，下次抓價會重算
    if (m && isMonth(m.month) && num(m.px) > 0 && optional(m.qty) !== undefined)
      a.liveBase = {
        month: String(m.month),
        px: num(m.px),
        qty: num(m.qty),
        cost: num(m.cost),
        twd: num(m.twd),
        ...(m.est ? { est: true } : {}),
        ...(isDay(m.near) ? { near: String(m.near) } : {}),
      };
    else delete a.liveBase;
    const u = raw.liveDue;
    if (u && isDay(u.day) && num(u.cash) > 0) a.liveDue = { day: String(u.day), cash: num(u.cash) };
    else delete a.liveDue;
    out.push(a);
  }
  return out;
}

const normalizeClosings = (list: unknown): Closing[] =>
  (Array.isArray(list) ? (list as Partial<Closing>[]) : [])
    .filter((c) => c && isDay(c.day) && Array.isArray(c.assets))
    .map((c) => ({
      day: String(c.day),
      assets: normalizeAssets(c.assets),
      ...(num(c.at) > 0 ? { at: num(c.at) } : {}),
      ...(c.rough ? { rough: true } : {}),
    }))
    .sort((x, y) => x.day.localeCompare(y.day))
    .slice(-6);

export function normalizeRef(raw: unknown): RefData {
  const {
    closings,
    fxBase: b,
    autoMonth,
    oldSite: old,
    ...r
  } = (raw && typeof raw === 'object' ? raw : {}) as Partial<RefData>;
  const fx = num(r.usdToTwd);
  const waiting = normalizeClosings(closings);
  // 時間要是數字。看不懂的拿掉，不然合併時永遠覺得兩邊不一樣，會一直上傳
  for (const k of STAMPS) {
    if (num(r[k]) > 0) r[k] = num(r[k]);
    else delete r[k];
  }
  return {
    ...(r as RefData),
    ...(isMonth(autoMonth) ? { autoMonth: String(autoMonth) } : {}),
    ...(waiting.length ? { closings: waiting } : {}),
    ...(b && isMonth(b.month) && num(b.rate) > 0
      ? { fxBase: { month: String(b.month), rate: num(b.rate), ...(b.est ? { est: true } : {}) } }
      : {}),
    ...(old && num(old.to) > 0 ? { oldSite: { from: num(old.from), to: num(old.to) } } : {}),
    usdToTwd: fx > 0 ? fx : DEFAULT_REF.usdToTwd,
    fxAuto: r.fxAuto !== false,
    lastMonthValue: num(r.lastMonthValue),
    startYearValue: num(r.startYearValue),
  };
}

export function normalizeSnapshots(list: unknown): Snapshot[] {
  if (!Array.isArray(list)) return [];
  const byMonth = new Map<string, Snapshot>();
  for (const s of list as Snapshot[]) {
    if (!s || !isMonth(s.monthKey)) continue;
    if (Number.isNaN(Date.parse(String(s.date)))) continue;
    const parts = (Array.isArray(s.categoryBreakdown) ? s.categoryBreakdown : []).filter(
      (c) => c && typeof c === 'object' && c.category
    );
    const { of, ...rest } = s;
    byMonth.set(s.monthKey, {
      ...rest,
      ...(isMonth(of) ? { of } : {}),
      id: String(s.id || `s-${s.monthKey}`),
      totalValue: num(s.totalValue),
      categoryBreakdown: parts.map((c) => ({
        ...c,
        category: String(c.category),
        value: num(c.value),
        percent: num(c.percent),
      })),
    });
  }
  return [...byMonth.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

export const toTwd = (a: Asset, fx: number) => (a.currency === 'USD' ? a.value * fx : a.value);
export const fromTwd = (v: number, c: Currency, fx: number) => (c === 'USD' ? v / fx : v);

interface Totals {
  total: number;
  emergency: number;
  /** 參與配置的部分＝總資產−緊急備用金 */
  investable: number;
  cash: number;
  other: number;
  /** 美元資產占多少，和其他占比一樣不含緊急備用金 */
  usdShare: number;
  /** 所有美元資產值多少台幣，備用金也算：匯率會動到的是這些 */
  usdTwd: number;
  targetSum: number;
}
export function totalsOf(assets: Asset[], fx: number): Totals {
  let total = 0,
    emergency = 0,
    cash = 0,
    other = 0,
    usdV = 0,
    usdTwd = 0,
    targetSum = 0;
  for (const a of assets) {
    const v = toTwd(a, fx);
    total += v;
    if (a.currency === 'USD') usdTwd += v;
    if (a.category === EMERGENCY) emergency += v;
    else {
      targetSum += a.targetPercent;
      if (a.currency === 'USD') usdV += v;
    }
    if (a.category === CASH) cash += v;
    if (a.category === OTHER) other += v;
  }
  return {
    total,
    emergency,
    investable: total - emergency,
    cash,
    other,
    usdShare: total > emergency ? (usdV / (total - emergency)) * 100 : 0,
    usdTwd,
    targetSum,
  };
}

export interface HoldingRow {
  asset: Asset;
  twd: number;
  pct: number;
  /** 目前占比 − 目標（百分點） */
  gapPct: number;
  /** 和目標差多少錢（正＝超過） */
  gapTwd: number;
  overCap: boolean;
}
export interface CategoryGroup {
  category: string;
  rows: HoldingRow[];
  twd: number;
  pct: number;
  target: number;
  gapPct: number;
  gapTwd: number;
  emergency: boolean;
}

export function orderedCategories(assets: Asset[], order: string[]): string[] {
  const used = new Set(assets.map((a) => a.category));
  return [...new Set([...order, ...DEFAULT_CATEGORIES, ...used])].filter((c) => used.has(c));
}

export function groupHoldings(assets: Asset[], fx: number, order: string[]): CategoryGroup[] {
  const t = totalsOf(assets, fx);
  return orderedCategories(assets, order).map((category) => {
    const emergency = category === EMERGENCY;
    const denom = emergency ? t.total : t.investable;
    const rows = assets
      .filter((a) => a.category === category)
      .map((asset): HoldingRow => {
        const v = toTwd(asset, fx);
        const p = denom > 0 ? (v / denom) * 100 : 0;
        return {
          asset,
          twd: v,
          pct: p,
          // 還沒決定目標的，不能說它多了或少了
          gapPct: emergency || asset.noTarget ? 0 : p - asset.targetPercent,
          gapTwd: emergency || asset.noTarget ? 0 : v - (denom * asset.targetPercent) / 100,
          overCap: !emergency && asset.cap !== undefined && p > asset.cap + 0.05,
        };
      });
    const sum = rows.reduce((s, r) => s + r.twd, 0);
    const target = emergency ? 0 : rows.reduce((s, r) => s + r.asset.targetPercent, 0);
    const p = denom > 0 ? (sum / denom) * 100 : 0;
    return {
      category,
      rows,
      twd: sum,
      pct: p,
      target,
      gapPct: emergency ? 0 : p - target,
      gapTwd: emergency ? 0 : sum - (denom * target) / 100,
      emergency,
    };
  });
}

/** 配置偏離度：每一檔和目標差多少，加起來 ÷ 2，就是有多少比例放錯地方。
    逐檔算，同一類裡一檔太多、一檔太少才不會互相抵銷；現金在哪個帳戶都一樣，合起來算 */
export const deviationOf = (groups: CategoryGroup[]) =>
  groups
    .filter((g) => !g.emergency)
    .flatMap((g) => (g.category === CASH ? [g.gapPct] : g.rows.map((r) => r.gapPct)))
    .reduce((s, x) => s + Math.abs(x), 0) / 2;

export const deviationLevel = (d: number): 'good' | 'watch' | 'act' => (d < 10 ? 'good' : d < 20 ? 'watch' : 'act');
export const deviationLabel = { good: '接近目標', watch: '稍微偏離', act: '需要調整' } as const;

/** 快照代表哪一天的狀態：以市值最後更新的時間為準，不是按下去的時間 */
export const snapDate = (s: Snapshot) => new Date(s.valuesAt && s.valuesAt < Date.parse(s.date) ? s.valuesAt : s.date);
/** 快照算是哪個月的。和哪個月的月結是同一個數字就是那個月；不然月初幾天留的，其實是上個月底的樣子 */
export const snapMonth = (s: Snapshot, records: RecordRow[] = []) => {
  if (s.of) return s.of;
  const d = snapDate(s),
    k = monthOf(d),
    last = addMonths(k, -1);
  const equal = (m: string) =>
    records.some(
      (r) =>
        r.month === m &&
        r.totalAssets > 0 &&
        Math.abs(r.totalAssets - s.totalValue) <= Math.max(1, r.totalAssets * 0.001)
    );
  return equal(k) ? k : equal(last) || d.getDate() <= 7 ? last : k;
};
/** 每個月用哪一張快照，舊到新 */
export const snapsByMonth = (list: Snapshot[], records: RecordRow[]) =>
  new Map(
    [...list]
      .sort((x, y) => x.monthKey.localeCompare(y.monthKey))
      .map((s): [string, Snapshot] => [snapMonth(s, records), s])
      .sort(([x], [y]) => x.localeCompare(y))
  );

/** 把每張快照是哪個月的定下來。改月結之前先做，數字改了之後才不會認錯月份 */
export const pinSnapshots = (list: Snapshot[], records: RecordRow[]): Snapshot[] =>
  list.some((s) => !s.of) ? list.map((s) => (s.of ? s : { ...s, of: snapMonth(s, records) })) : list;

export function buildSnapshot(assets: Asset[], ref: RefData, now: Date, id = uid(), of?: string): Snapshot {
  const fx = ref.usdToTwd;
  const total = totalsOf(assets, fx).total;
  const map = new Map<string, number>();
  assets.forEach((a) => map.set(a.category, (map.get(a.category) || 0) + toTwd(a, fx)));
  return {
    id,
    date: now.toISOString(),
    monthKey: monthOf(now),
    totalValue: total,
    usdToTwd: fx,
    ...(ref.valuesAt ? { valuesAt: ref.valuesAt } : {}),
    ...(of ? { of } : {}),
    assetCount: assets.filter((a) => !a.gone).length,
    categoryBreakdown: [...map.entries()]
      .filter(([, value]) => value > 0 || !assets.some((a) => a.gone))
      .map(([category, value]) => ({
        category,
        value,
        percent: total > 0 ? Number(((value / total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.value - a.value),
  };
}

export const upsertSnapshot = (list: Snapshot[], s: Snapshot) =>
  [s, ...list.filter((x) => x.monthKey !== s.monthKey)].sort((a, b) => b.monthKey.localeCompare(a.monthKey));

interface Baseline {
  value: number;
  date: Date;
  /** 畫面上直接寫明和哪一天比，例如「較 11/30」 */
  label: string;
  source: 'record' | 'snapshot' | 'closing';
  /** 月底的價格還沒定案，數字之後會補正 */
  est?: boolean;
}
export interface Held {
  day: string;
  assets: Asset[];
  rate: number;
  /** 有些價格或匯率還沒公布 */
  est: boolean;
}
/** 等著月結的月底持倉：價格用月底的，還沒公布的先用那時候最後看到的 */
export function closingHeld(a: Pick<AllocDoc, 'assets' | 'refData'>, last: string): Held | null {
  const c = a.refData.closings?.find((x) => x.day.startsWith(last));
  if (!c || !c.day.startsWith(last)) return null;
  const b = a.refData.fxBase?.month === last ? a.refData.fxBase : undefined;
  const now = new Map(a.assets.map((x) => [x.id, x]));
  let est = c.assets.some((x) => x.currency === 'USD' && x.value > 0) && (!b || !!b.est);
  const assets = c.assets.map((x) => {
    const p = isAuto(x) ? now.get(x.id)?.liveBase : undefined;
    const px = p?.month === last ? p.px : 0;
    if (isAuto(x) && x.value > 0 && (!px || p?.est)) est = true;
    return px ? { ...x, value: (x.liveQty as number) * px } : x;
  });
  return { day: c.day, assets, rate: b?.rate ?? a.refData.usdToTwd, est };
}

/**
 * 「本月變化」要跟哪個數字比：找最接近本月 1 號的已知總資產。
 * 舊版固定拿「上個月的快照」，但快照是每月 1 號拍的，等於一次比了兩個月。
 */
export function monthBaseline(
  now: Date,
  records: RecordRow[],
  a: Pick<AllocDoc, 'assets' | 'refData' | 'snapshots'>
): Baseline | null {
  const { snapshots } = a;
  const cur = monthOf(now);
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const cands: Baseline[] = [];
  for (const r of records)
    if (r.month < cur && r.totalAssets > 0) {
      const d = dateOf(recordDay(r));
      cands.push({
        value: r.totalAssets,
        date: d,
        label: `比 ${mdOf(d)}`,
        source: 'record',
        ...(r.rough?.length ? { est: true } : {}),
      });
    }
  for (const s of snapshots) {
    const d = snapDate(s);
    // 本月才拍的快照，只有月初 7 天內的可以當「月初」
    if (Number.isNaN(d.getTime()) || d.getTime() > now.getTime() || s.totalValue <= 0) continue;
    if (monthOf(d) === cur && d.getDate() > 7) continue;
    cands.push({ value: s.totalValue, date: d, label: `比 ${mdOf(d)}`, source: 'snapshot' });
  }
  const last = addMonths(cur, -1);
  const wait = closingHeld(a, last);
  const worth = wait ? totalsOf(wait.assets, wait.rate).total : 0;
  if (!cands.length && !(worth > 0)) return null;
  // 上個月月結過就用它：那是使用者認可的數字，存提款也是從那天之後開始算
  const close = records.find((r) => r.month === last && r.totalAssets > 0);
  if (wait && worth > 0 && !(close && recordDay(close) >= dayOf(monthEnd(last)))) {
    const d = monthEnd(last);
    return { value: worth, date: d, label: `比 ${mdOf(d)}`, source: 'closing', ...(wait.est ? { est: true } : {}) };
  }
  if (close) {
    const at = cands.find(
      (c) => c.source === 'record' && c.value === close.totalAssets && dayOf(c.date) === recordDay(close)
    );
    // 月底那天先按過月結的：價格到齊之後還會補正
    const later = !!close.fill && !!a.refData.closings?.some((c) => c.day.startsWith(last));
    return at ? { ...at, ...(later ? { est: true } : {}) } : null;
  }
  // 只比日期，不比時分；同一天的月結和快照，以月結為準
  const dist = (b: Baseline) =>
    Math.abs(new Date(b.date.getFullYear(), b.date.getMonth(), b.date.getDate()).getTime() - start) +
    (b.source === 'record' ? 0 : 432e5);
  return cands.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

/** 補登某個月時，找最接近該月月底（前後 7 天內）的快照 */
export function snapshotNearMonthEnd(month: string, snapshots: Snapshot[]): Snapshot | null {
  const end = monthEnd(month).getTime();
  let best: Snapshot | null = null;
  let bd = 7.5 * 864e5;
  for (const s of snapshots) {
    const d = Math.abs(snapDate(s).getTime() - end);
    if (d <= bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/** 中間漏掉的月份（前後都有紀錄，只有它沒有） */
export function gapMonths(records: RecordRow[]): string[] {
  const have = new Set(records.map((r) => r.month));
  const out: string[] = [];
  if (!records.length) return out;
  const last = records[records.length - 1].month;
  for (let m = addMonths(records[0].month, 1); m < last; m = addMonths(m, 1)) if (!have.has(m)) out.push(m);
  return out;
}

/** 還沒月結的月份（不含本月；最多回報 6 個） */
export function missingMonths(now: Date, records: RecordRow[]): string[] {
  if (!records.length) return [];
  const have = new Set(records.map((r) => r.month));
  const out: string[] = [];
  let m = addMonths(monthOf(now), -1);
  const last = records[records.length - 1].month;
  while (m > last && out.length < 6) {
    if (!have.has(m)) out.push(m);
    m = addMonths(m, -1);
  }
  return out.reverse();
}

export const emptyAlloc = (): AllocDoc => ({
  assets: [],
  removed: [],
  refData: { ...DEFAULT_REF },
  snapshots: [],
  categoryOrder: [...DEFAULT_CATEGORIES],
  clashes: [],
});
