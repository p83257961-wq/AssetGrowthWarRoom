import type { AllocDoc, Asset, Currency, RecordRow, RefData, Snapshot } from './types';
import { CASH, DEFAULT_CATEGORIES, EMERGENCY, OTHER } from './types';
import { recordDay } from './calc';
import { addMonths, dayOf, mdOf, monthEnd, monthOf, num, uid } from './format';

export const defaultCurrency = (category: string): Currency =>
  category === '美股ETF' || category === '美股' ? 'USD' : 'TWD';

export const DEFAULT_REF: RefData = { usdToTwd: 32, lastMonthValue: 0, startYearValue: 0 };

/** 很早以前的版本留下、現在兩個網站都沒在用的欄位。數字不可信（股數多半是 1），讀進來就丟掉 */
const STALE = ['ticker', 'shares', 'qty', 'px', 'pxPrev', 'pxDay', 'dca'];

const optional = (v: unknown) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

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
    for (const k of ['noBuy', 'hold'] as const) {
      if (raw[k]) a[k] = true;
      else delete a[k];
    }
    for (const k of STALE) delete (a as unknown as Record<string, unknown>)[k];
    for (const k of ['liveQty', 'livePx', 'livePrev'] as const) {
      const v = optional(raw[k]);
      if (v && v > 0) a[k] = v;
      else delete a[k];
    }
    const code = String(raw.liveCode ?? '').trim().toUpperCase();
    if (code) a.liveCode = code;
    else delete a.liveCode;
    if (/^\d{4}-\d\d-\d\d$/.test(String(raw.liveDay ?? ''))) a.liveDay = String(raw.liveDay);
    else delete a.liveDay;
    const d = raw.liveDca;
    if (d && num(d.amount) > 0 && num(d.day) >= 1 && num(d.day) <= 31 && /^\d{4}-\d\d$/.test(String(d.last ?? ''))) a.liveDca = { day: Math.round(num(d.day)), amount: num(d.amount), last: String(d.last) };
    else delete a.liveDca;
    out.push(a);
  }
  return out;
}

export function normalizeRef(raw: unknown): RefData {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<RefData>;
  const fx = num(r.usdToTwd);
  return {
    ...(r as RefData),
    usdToTwd: fx > 0 ? fx : DEFAULT_REF.usdToTwd,
    lastMonthValue: num(r.lastMonthValue),
    startYearValue: num(r.startYearValue),
  };
}

export function normalizeSnapshots(list: unknown): Snapshot[] {
  if (!Array.isArray(list)) return [];
  const byMonth = new Map<string, Snapshot>();
  for (const s of list as Snapshot[]) {
    if (!s || !/^\d{4}-\d{2}$/.test(String(s.monthKey ?? ''))) continue;
    byMonth.set(s.monthKey, { ...s, id: String(s.id || `s-${s.monthKey}`), totalValue: num(s.totalValue), categoryBreakdown: Array.isArray(s.categoryBreakdown) ? s.categoryBreakdown : [] });
  }
  return [...byMonth.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

export const toTwd = (a: Asset, fx: number) => (a.currency === 'USD' ? a.value * fx : a.value);
export const fromTwd = (v: number, c: Currency, fx: number) => (c === 'USD' ? v / fx : v);

export interface Totals {
  total: number;
  emergency: number;
  /** 參與配置的部分＝總資產−緊急備用金 */
  investable: number;
  cash: number;
  other: number;
  usdShare: number;
  targetSum: number;
}
export function totalsOf(assets: Asset[], fx: number): Totals {
  let total = 0, emergency = 0, cash = 0, other = 0, usdV = 0, targetSum = 0;
  for (const a of assets) {
    const v = toTwd(a, fx);
    total += v;
    if (a.currency === 'USD') usdV += v;
    if (a.category === EMERGENCY) emergency += v;
    else targetSum += a.targetPercent;
    if (a.category === CASH) cash += v;
    if (a.category === OTHER) other += v;
  }
  return { total, emergency, investable: total - emergency, cash, other, usdShare: total > 0 ? (usdV / total) * 100 : 0, targetSum };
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
          gapPct: emergency ? 0 : p - asset.targetPercent,
          gapTwd: emergency ? 0 : v - (denom * asset.targetPercent) / 100,
          overCap: !emergency && asset.cap !== undefined && p > asset.cap + 0.05,
        };
      });
    const sum = rows.reduce((s, r) => s + r.twd, 0);
    const target = emergency ? 0 : rows.reduce((s, r) => s + r.asset.targetPercent, 0);
    const p = denom > 0 ? (sum / denom) * 100 : 0;
    return { category, rows, twd: sum, pct: p, target, gapPct: emergency ? 0 : p - target, gapTwd: emergency ? 0 : sum - (denom * target) / 100, emergency };
  });
}

/** 配置偏離度：各類別與目標差距的總和 ÷ 2（和舊版同一個算法） */
export const deviationOf = (groups: CategoryGroup[]) =>
  groups.filter((g) => !g.emergency).reduce((s, g) => s + Math.abs(g.gapPct), 0) / 2;

export const deviationLevel = (d: number): 'good' | 'watch' | 'act' => (d < 8 ? 'good' : d < 15 ? 'watch' : 'act');
export const deviationLabel = { good: '接近目標', watch: '稍微偏離', act: '需要調整' } as const;

/** 快照代表哪一天的狀態：以市值最後更新的時間為準，不是按下去的時間 */
export const snapDate = (s: Snapshot) => new Date(s.valuesAt && s.valuesAt < Date.parse(s.date) ? s.valuesAt : s.date);

export function buildSnapshot(assets: Asset[], ref: RefData, now: Date, id = uid()): Snapshot {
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
    assetCount: assets.length,
    categoryBreakdown: [...map.entries()]
      .map(([category, value]) => ({ category, value, percent: total > 0 ? Number(((value / total) * 100).toFixed(1)) : 0 }))
      .sort((a, b) => b.value - a.value),
  };
}

export const upsertSnapshot = (list: Snapshot[], s: Snapshot) =>
  [s, ...list.filter((x) => x.monthKey !== s.monthKey)].sort((a, b) => b.monthKey.localeCompare(a.monthKey));

export interface Baseline {
  value: number;
  date: Date;
  /** 畫面上直接寫明和哪一天比，例如「較 11/30」 */
  label: string;
  source: 'record' | 'snapshot';
}

/**
 * 「本月變化」要跟哪個數字比：找最接近本月 1 號的已知總資產。
 * 舊版固定拿「上個月的快照」，但快照是每月 1 號拍的，等於一次比了兩個月。
 */
export function monthBaseline(now: Date, records: RecordRow[], snapshots: Snapshot[]): Baseline | null {
  const cur = monthOf(now);
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const cands: Baseline[] = [];
  for (const r of records)
    if (r.month < cur && r.totalAssets > 0) {
      const [y, mo, dd] = recordDay(r).split('-').map(Number);
      const d = new Date(y, mo - 1, dd);
      cands.push({ value: r.totalAssets, date: d, label: `較 ${mdOf(d)}`, source: 'record' });
    }
  for (const s of snapshots) {
    const d = snapDate(s);
    // 本月才拍的快照，只有月初 7 天內的可以當「月初」
    if (Number.isNaN(d.getTime()) || d.getTime() > now.getTime() || s.totalValue <= 0) continue;
    if (monthOf(d) === cur && d.getDate() > 7) continue;
    cands.push({ value: s.totalValue, date: d, label: `較 ${mdOf(d)}`, source: 'snapshot' });
  }
  if (!cands.length) return null;
  const dist = (b: Baseline) => Math.abs(b.date.getTime() - start) + (b.source === 'record' ? 0 : 1);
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

export const emptyAlloc = (): AllocDoc => ({ assets: [], refData: { ...DEFAULT_REF }, snapshots: [], categoryOrder: [...DEFAULT_CATEGORIES] });
export const today = () => dayOf(new Date());
