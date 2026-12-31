import type { AllocDoc, Asset, GrowthDoc, RecordRow, RefData } from './types';
import { CASH, EMERGENCY, OTHER } from './types';
import { inOf, outOf } from './calc';
import { closingHeld, snapDate, snapshotNearMonthEnd, totalsOf } from './alloc';
import { addMonths, dayOf, mdOf, monthEnd, monthName, monthOf } from './format';
import { isValue } from './ops';
import { isAuto } from './qty';

/** 整張清單最後一次確認過是什麼時候。以前沒有分開記，就是最後一次動手的時間 */
const wholeAt = (r: RefData) => r.manualAt ?? r.handAt ?? r.valuesAt ?? 0;
/** 有人動手改了持倉。存提款、快照和自動月結都靠這兩個時間判斷數字是哪一天的。
    只改了其中一項，其他的還是原本那天的：第一次動手之前，先把原本的時間留下來 */
export const touched = (r: RefData): RefData => ({
  ...r,
  ...(wholeAt(r) ? { manualAt: wholeAt(r) } : {}),
  valuesAt: Date.now(),
  handAt: Date.now(),
});
/** 使用者看過整張清單、手動的市值都確認過了 */
export const confirmed = (r: RefData): RefData => ({ ...touched(r), manualAt: Date.now() });
/** 這一項手動填的數字是什麼時候的：最後一次重填、或整張清單最後一次確認，看哪個比較晚。
    買賣、存提款帶著加減的不算，那不是照著帳戶填的 */
export const typedAt = (x: Pick<Asset, 'ops'>, r: RefData): number =>
  Math.max(wholeAt(r), ...(x.ops ?? []).map((o) => ((o.to !== undefined || isValue(o.id)) && !o.off ? (o.w ?? 0) : 0)));

const largest = (list: Asset[]): Asset | undefined => [...list].sort((a, b) => b.value - a.value)[0];
/** 錢進出的主要現金帳戶：有設目標的那個，沒有就最大的 */
export const mainCash = (assets: Asset[]): Asset | undefined => {
  const list = assets.filter((a) => a.category === CASH);
  return list.find((a) => a.targetPercent > 0) ?? largest(list);
};
/** 買賣某一檔時，錢多半從哪個現金帳戶進出：上次用過的，再來是同幣別的，最後才是主要的那個 */
export const cashFor = (assets: Asset[], a?: Pick<Asset, 'currency' | 'payer'>): Asset | undefined => {
  const list = assets.filter((x) => x.category === CASH);
  return (
    list.find((x) => x.id === a?.payer) ??
    (a?.currency === 'USD' ? largest(list.filter((x) => x.currency === 'USD')) : undefined) ??
    mainCash(assets)
  );
};
/** 選帳戶的清單上怎麼寫：緊急備用金那個常常也叫「現金」，要分得出來 */
export const acctName = (x: Pick<Asset, 'name' | 'category'>) =>
  x.category === EMERGENCY && !x.name.includes('備用') ? `${EMERGENCY}：${x.name}` : x.name;
export const isCashLike = (a: Pick<Asset, 'category'>) => a.category === CASH || a.category === EMERGENCY;

interface Prefill {
  total: number;
  cash: number;
  other: number;
  netIn: number;
  netOut: number;
  debt: number;
  /** 帶入的數字是哪一天的 */
  asOf?: string;
  /** 帶入的總資產之後可以由系統補正：now＝現在的持倉，end＝月底的持倉 */
  fill?: RecordRow['fill'];
  from: string;
  inHint: string;
  /** 平常沒在記存提款的人：上個月存了多少，讓他一按就沿用 */
  same?: number;
}

type AllocPart = Pick<AllocDoc, 'assets' | 'refData' | 'snapshots'>;
/** 那個月月底的總資產，從最可靠的來源找起 */
function totalAt(
  month: string,
  a: AllocPart,
  now: Date
): Pick<Prefill, 'total' | 'cash' | 'other' | 'asOf' | 'fill' | 'from'> {
  const cur = monthOf(now);
  const name = monthName(month, now.getFullYear());
  const wait = closingHeld(a, month);
  if (wait) {
    const t = totalsOf(wait.assets, wait.rate);
    const from = `已帶入 ${mdOf(monthEnd(month))} 的總資產${wait.est ? '。有些月底價還沒公布，先用最後看到的' : ''}`;
    return { total: t.total, cash: t.cash + t.emergency, other: t.other, asOf: wait.day, fill: 'end', from };
  }
  const snap = month < cur ? snapshotNearMonthEnd(month, a.snapshots) : null;
  if (snap) {
    const of = (c: string) => snap.categoryBreakdown.find((x) => x.category === c)?.value ?? 0;
    const day = snapDate(snap);
    const from = `已帶入 ${mdOf(day)} 的總資產，最接近 ${name}底`;
    return { total: snap.totalValue, cash: of(CASH) + of(EMERGENCY), other: of(OTHER), asOf: dayOf(day), from };
  }
  // 那麼久以前的，現在的數字沒有參考價值，留空讓他自己填
  if (month < addMonths(cur, -1) || !a.assets.length)
    return { total: 0, cash: 0, other: 0, from: `找不到 ${name}底的數字，填當時的總資產` };
  const t = totalsOf(a.assets, a.refData.usdToTwd);
  const from =
    month < cur
      ? `找不到 ${name}底的總資產，先帶入現在的，請改成當時的數字`
      : `已帶入現在的總資產${a.assets.some(isAuto) ? '，月底的價格到齊會自動更新' : ''}`;
  const here = { total: t.total, cash: t.cash + t.emergency, other: t.other, asOf: dayOf(now), from };
  return month === cur ? { ...here, fill: 'now' } : here;
}

/** 月結某個月時，自動帶入最合理的數字，並說清楚從哪裡來 */
export function closePrefill(month: string, g: Pick<GrowthDoc, 'records' | 'flows'>, a: AllocPart, now: Date): Prefill {
  const prev = [...g.records].reverse().find((r) => r.month < month);
  const next = g.records.find((r) => r.month > month);
  const base = totalAt(month, a, now);
  // 存提款算到「數字那一天」為止，之後的留給下一期。補中間漏掉的月份時，要從下一筆裡拆出來
  const end = base.asOf ?? dayOf(monthEnd(month));
  const mine = prev ? g.flows.filter((f) => f.in === month || (f.in === next?.month && f.date <= end)) : [];
  // 平常有在記投入的人，沒有紀錄就是沒投入；沒在記的人不替他猜，只把上個月的金額放在旁邊
  const since = dayOf(new Date(now.getTime() - 75 * 864e5));
  const logs = g.flows.some((f) => inOf(f) > 0 && f.date >= since);
  const logged = mine.some((f) => inOf(f) > 0);
  const same = !logged && !logs ? prev?.netIn : 0;
  return {
    ...base,
    netIn: mine.reduce((s, f) => s + inOf(f), 0),
    netOut: mine.reduce((s, f) => s + outOf(f), 0),
    debt: prev?.liabilities ?? 0,
    inHint: logged ? '已帶入你記過的' : '從外面存進來的錢，不是買股金額',
    ...(same ? { same } : {}),
  };
}

interface TypedRecord {
  total: number;
  cash: number;
  other: number;
  netIn: number;
  netOut: number;
  debt: number;
  note: string;
}
/** 表單 → 一筆月結。kept＝總資產還是帶進來的那個數字，不是自己填的：日期照帶進來的，月底價到齊之後可以補正。
    自己改過的，這個月的算今天的數字，以前的算那個月月底的 */
export function recordRow(
  month: string,
  v: TypedRecord,
  o: { now: Date; kept: boolean; from: Pick<RecordRow, 'asOf' | 'fill' | 'rough' | 'parts'> }
): RecordRow {
  const asOf = o.kept ? o.from.asOf : month === monthOf(o.now) ? dayOf(o.now) : undefined;
  return {
    month,
    totalAssets: v.total,
    cashAssets: v.cash,
    otherAssets: v.other,
    netIn: v.netIn,
    netOut: v.netOut,
    liabilities: v.debt,
    note: v.note.trim(),
    ...(asOf ? { asOf } : {}),
    ...(o.kept && o.from.fill ? { fill: o.from.fill } : {}),
    ...(o.kept && o.from.rough?.length ? { rough: o.from.rough } : {}),
    ...(o.from.parts?.length ? { parts: o.from.parts } : {}),
  };
}

/** 總資產那一組：是哪一天的、怎麼來的，要一起換 */
const TOTAL = ['totalAssets', 'asOf', 'fill', 'rough', 'parts'] as const;
/** 表單開著的這段時間，別台或自動月結改了同一個月：只蓋掉他真的動過的欄位，其他的用新的。
    was＝打開時帶進表單的樣子，cur＝現在帳裡的（沒有就是還沒結過） */
export function mergeRow(was: RecordRow, typed: RecordRow, cur: RecordRow | undefined): RecordRow {
  if (!cur) return typed;
  // 看過、按了儲存，就不用再請他確認
  const { auto: _, ...rest } = cur;
  const out = { ...rest } as Record<string, unknown>;
  const put = (k: keyof RecordRow) => {
    if (typed[k] === undefined) delete out[k];
    else out[k] = typed[k];
  };
  if (typed.totalAssets !== was.totalAssets) TOTAL.forEach(put);
  for (const k of ['cashAssets', 'otherAssets', 'netIn', 'netOut', 'liabilities', 'note'] as const)
    if (typed[k] !== was[k]) put(k);
  return out as unknown as RecordRow;
}
