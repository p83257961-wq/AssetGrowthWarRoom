import type { AllocDoc, Asset, Flow, GrowthDoc, RecordRow, RefData } from './types';
import { CASH, EMERGENCY, OTHER } from './types';
import { snapDate, snapshotNearMonthEnd, totalsOf } from './alloc';
import { recordDay } from './calc';
import { dayOf, mdOf, monthEnd, monthName, monthOf } from './format';

/** 持倉有變動就更新時間；存提款和快照都靠它判斷數字是哪一天的 */
export const touched = (r: RefData): RefData => ({ ...r, valuesAt: Date.now() });
/** 使用者看過整張清單、手動的市值都確認過了 */
export const confirmed = (r: RefData): RefData => ({ ...r, valuesAt: Date.now(), manualAt: Date.now() });

/** 錢進出的主要現金帳戶：有設目標的那個，沒有就最大的 */
export const mainCash = (assets: Asset[]): Asset | undefined => {
  const list = assets.filter((a) => a.category === CASH);
  return list.find((a) => a.targetPercent > 0) ?? [...list].sort((a, b) => b.value - a.value)[0];
};
export const isCashLike = (a: Pick<Asset, 'category'>) => a.category === CASH || a.category === EMERGENCY;

export interface Prefill {
  total: number;
  cash: number;
  other: number;
  netIn: number;
  netOut: number;
  debt: number;
  /** 帶入的數字是哪一天的 */
  asOf?: string;
  from: string;
  inHint: string;
}

/** 月結某個月時，自動帶入最合理的數字，並說清楚從哪裡來 */
export function closePrefill(month: string, g: Pick<GrowthDoc, 'records' | 'flows'>, a: Pick<AllocDoc, 'assets' | 'refData' | 'snapshots'>, now: Date): Prefill {
  const cur = monthOf(now);
  const prev = [...g.records].reverse().find((r) => r.month < month);
  let total = 0, cash = prev?.cashAssets ?? 0, other = prev?.otherAssets ?? 0, from = '';
  let asOf: string | undefined;
  const snap = month < cur ? snapshotNearMonthEnd(month, a.snapshots) : null;
  if (snap) {
    const of = (c: string) => snap.categoryBreakdown.find((x) => x.category === c)?.value ?? 0;
    total = snap.totalValue;
    cash = of(CASH) + of(EMERGENCY);
    other = of(OTHER);
    asOf = dayOf(snapDate(snap));
    from = `已帶入 ${mdOf(snapDate(snap))} 的市值，最接近 ${monthName(month)}底`;
  } else if (a.assets.length) {
    const t = totalsOf(a.assets, a.refData.usdToTwd);
    total = t.total;
    cash = t.cash + t.emergency;
    other = t.other;
    asOf = dayOf(now);
    from = month < cur ? `找不到 ${monthName(month)}底的市值，先帶入現在的，請改成當時的數字` : '已帶入現在的持倉總額';
  }
  // 存提款算到「數字那一天」為止，之後的留給下一期
  const start = prev ? recordDay(prev) : '';
  const end = asOf ?? dayOf(monthEnd(month));
  const mine = prev ? g.flows.filter((f) => f.date > start && f.date <= end) : [];
  // 平常有在記投入的人，沒有紀錄就是沒投入；沒在記的人沿用上個月的例行金額
  const since = dayOf(new Date(now.getTime() - 75 * 864e5));
  const logs = g.flows.some((f) => f.amount > 0 && f.date >= since);
  const logged = mine.some((f) => f.amount > 0);
  const carry = !logged && !logs && !!prev?.netIn;
  return {
    total, cash, other, asOf, from,
    netIn: carry ? (prev as RecordRow).netIn : mine.reduce((s, f) => s + Math.max(0, f.amount), 0),
    netOut: mine.reduce((s, f) => s + Math.max(0, -f.amount), 0),
    debt: prev?.liabilities ?? 0,
    inHint: carry ? '沿用上個月，沒有就清掉' : logged ? '已帶入你記下的投入' : '從外面放進來的錢，不是買股金額',
  };
}

/** 現金變多變少，是外面進出還是跟別的標的互換？先猜一個最可能的 */
export const guessCashMove = (dCash: number, dOther: number): 'flow' | 'swap' =>
  Math.sign(dCash) !== Math.sign(dOther) && Math.abs(dOther) >= Math.abs(dCash) * 0.5 ? 'swap' : 'flow';
export const ASK_CASH = 10000;

export const cashFlow = (amount: number, note: string, id: string, date = dayOf(new Date())): Flow => ({ id, date, amount: Math.round(amount), note });
