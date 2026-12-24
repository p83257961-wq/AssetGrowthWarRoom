import type { AllocDoc, Asset, Flow, GrowthDoc, RecordRow } from './types';
import { closePrefill } from './close';
import { missingMonths, snapDate } from './alloc';
import { addMonths, dayOf, monthEnd, monthOf, pad2 } from './format';
import { closeOn, getQuotes, isAuto, marketOf, reprice, valuedAt, type Quote } from './quotes';

/* 自動記帳：定期定額、月底快照、月結。都是純計算，什麼時候做由 App 決定 */

/** 每月 31 號遇到小月，就是那個月的最後一天 */
export const buyDay = (month: string, day: number) => `${month}-${pad2(Math.min(day, monthEnd(month).getDate()))}`;
/** 剛設定時從哪個月開始算：這個月的扣款日已經到了，就當作已經買過 */
export const dcaStart = (day: number, now: Date) => (buyDay(monthOf(now), day) <= dayOf(now) ? monthOf(now) : addMonths(monthOf(now), -1));

export interface Buy {
  id: string;
  month: string;
  /** 扣款日 */
  date: string;
  shares: number;
  flow: Flow | null;
}

/** 找出還沒記的定期定額並查好當天價格。扣款日隔天才記，那時當天的收盤價才出來；最多補 12 個月 */
export async function findBuys(assets: Asset[], fx: number, now: Date, quote: typeof getQuotes = getQuotes): Promise<Buy[]> {
  const today = dayOf(now);
  const due = new Map<string, { asset: Asset; month: string }[]>();
  for (const asset of assets) {
    if (!asset.liveDca || !isAuto(asset)) continue;
    let month = addMonths(asset.liveDca.last, 1);
    for (let n = 0; month <= monthOf(now) && n < 12; n++, month = addMonths(month, 1)) {
      const date = buyDay(month, asset.liveDca.day);
      if (date < today) due.set(date, [...(due.get(date) ?? []), { asset, month }]);
    }
  }
  const out: Buy[] = [];
  const stuck = new Set<string>();
  for (const [date, list] of [...due].sort(([x], [y]) => x.localeCompare(y))) {
    const got = await quote(list.map((d) => d.asset), closeOn(date));
    for (const { asset, month } of list) {
      const q = got.get(asset.id);
      const px = q && q !== 'err' ? q.then ?? q.px : 0;
      // 這次查不到價格：這個月和之後的都先等，下次再試
      if (!px || stuck.has(asset.id)) {
        stuck.add(asset.id);
        continue;
      }
      const cost = px * (asset.currency === 'USD' ? fx : 1);
      const tw = marketOf(asset) === 'tw';
      const amount = asset.liveDca!.amount;
      // 台股零股只能買整股，剩下的零頭不算投入
      const shares = tw ? Math.floor(amount / cost) : Math.round((amount / cost) * 1e4) / 1e4;
      out.push({ id: asset.id, month, date, shares, flow: shares > 0 ? { id: `dca-${asset.id}-${month}`, date, amount: tw ? Math.round(shares * cost) : amount, note: `定期定額 ${asset.name}` } : null });
    }
  }
  return out;
}

/** 加股數。已經記過的月份會跳過，重複套用也不會多加；沒東西可加就原樣回傳 */
export function addBuys(assets: Asset[], buys: Buy[]): Asset[] {
  let hit = false;
  const next = assets.map((x) => {
    const mine = buys.filter((b) => b.id === x.id && x.liveDca && b.month > x.liveDca.last).sort((p, q) => p.month.localeCompare(q.month));
    if (!mine.length || !x.liveDca) return x;
    hit = true;
    const shares = mine.reduce((s, b) => s + b.shares, x.liveQty ?? 0);
    return reprice({ ...x, liveQty: Math.round(shares * 1e6) / 1e6, liveDca: { ...x.liveDca, last: mine[mine.length - 1].month } });
  });
  return hit ? next : assets;
}
export const addFlows = (flows: Flow[], buys: Buy[]): Flow[] => {
  const have = new Set(flows.map((f) => f.id));
  const more = buys.map((b) => b.flow).filter((f): f is Flow => f !== null && !have.has(f.id));
  return more.length ? [...more, ...flows].sort((x, y) => y.date.localeCompare(x.date)) : flows;
};

/** 月底那天的持倉市值。base＝新的一個月第一次打開時的持倉，也就是上個月底的樣子 */
export function closingAssets(base: Asset[], got: Map<string, Quote>, buys: Buy[], day: string): Asset[] {
  const at = new Map(
    [...got].map(([id, q]) => {
      if (q.then) return [id, q] as const;
      // 基金查不到歷史淨值：剛過月底就用手上最接近的那個，隔太久則維持當時的市值
      const late = (Date.parse(q.day) - Date.parse(day)) / 864e5;
      return [id, { ...q, then: late <= 0 ? q.px : late <= 5 ? q.prev ?? q.px : undefined }] as const;
    })
  );
  return valuedAt(addBuys(base, buys.filter((b) => b.date <= day)), at);
}

/** 上個月的月結能不能自動做：只差這一個月，而且有月底當天的快照 */
export function autoClose(g: Pick<GrowthDoc, 'records' | 'flows'>, a: Pick<AllocDoc, 'assets' | 'refData' | 'snapshots'>, now: Date): RecordRow | null {
  const last = addMonths(monthOf(now), -1);
  const end = dayOf(monthEnd(last));
  const missing = missingMonths(now, g.records);
  if (missing.length !== 1 || missing[0] !== last || !a.assets.some(isAuto) || !a.snapshots.some((s) => dayOf(snapDate(s)) === end)) return null;
  const p = closePrefill(last, g, a, now);
  if (!(p.total > 0) || p.asOf !== end) return null;
  return { month: last, totalAssets: Math.round(p.total), cashAssets: Math.round(p.cash), otherAssets: Math.round(p.other), netIn: Math.round(p.netIn), netOut: Math.round(p.netOut), liabilities: p.debt, note: '自動月結', asOf: end };
}
