import type { Asset } from './types';
import { CASH, EMERGENCY } from './types';
import { deviationOf, fromTwd, groupHoldings, toTwd } from './alloc';

/* 調倉試算
   提領：從超過目標最多的開始賣，一檔賣到目標為止再換下一檔（筆數最少）
   投入：從缺最多的開始買
   再平衡：超標的賣回目標，賣得的錢補到不足的
   每檔可以設「最多賣多少」「不再加碼」，會被遵守 */

export type PlanMode = 'withdraw' | 'invest' | 'rebalance';
export interface PlanInput {
  assets: Asset[];
  fx: number;
  order: string[];
  mode: PlanMode;
  /** 台幣金額（正數）；再平衡時忽略 */
  amount: number;
  /** 提領或投入時，順便把其他超標、不足的也調回來 */
  full?: boolean;
  /** 低於這個金額的交易不列 */
  minTrade?: number;
}
export interface Trade {
  asset: Asset;
  side: 'sell' | 'buy';
  twd: number;
  native: number;
  beforePct: number;
  afterPct: number;
}
export interface PlanResult {
  trades: Trade[];
  sold: number;
  bought: number;
  /** 提領或投入沒辦法完全滿足的差額 */
  shortfall: number;
  /** 為了湊足金額，被賣到低於目標的標的 */
  belowTarget: string[];
  before: number;
  after: number;
  stillOverCap: { name: string; pct: number; cap: number }[];
  /** 套用後的持倉（原幣市值） */
  next: Asset[];
}

const EPS = 0.5;

export function makePlan(input: PlanInput): PlanResult {
  const { assets, fx, order, mode } = input;
  const amount = mode === 'rebalance' ? 0 : Math.max(0, input.amount || 0);
  const signed = mode === 'withdraw' ? -amount : amount;
  const full = mode === 'rebalance' || !!input.full;

  const inPlay = assets.filter((a) => a.category !== EMERGENCY);
  const V = inPlay.reduce((s, a) => s + toTwd(a, fx), 0);
  const V2 = Math.max(0, V + signed);
  // 太小的單不值得下：提領／投入看金額的 3%，再平衡看總額的 0.3%
  const minTrade = input.minTrade ?? Math.max(5000, amount ? amount * 0.03 : V * 0.003);
  const T = inPlay.reduce((s, a) => s + a.targetPercent, 0) || 1;

  type Row = { a: Asset; v: number; ideal: number; delta: number; maxSell: number; canBuy: boolean };
  const rows: Row[] = inPlay.map((a) => {
    const v = toTwd(a, fx);
    return {
      a,
      v,
      ideal: (a.targetPercent / T) * V2,
      delta: 0,
      maxSell: a.hold ? 0 : Math.min(v, a.sellLimit === undefined ? v : (a.currency === 'USD' ? a.sellLimit * fx : a.sellLimit)),
      canBuy: !a.hold && !a.noBuy && a.targetPercent > 0,
    };
  });
  // 現金帳戶常有好幾個，只有一個設目標。整類一起看，才不會叫你在帳戶間搬錢
  const cash = rows.filter((r) => r.a.category === CASH);
  const cashIdeal = cash.reduce((s, r) => s + r.ideal, 0);
  const cashNow = cash.reduce((s, r) => s + r.v, 0);
  const cashMain = cash.find((r) => r.a.targetPercent > 0) ?? cash[0];
  const excessOf = (r: Row) =>
    r.a.category === CASH ? (cashNow > 0 ? Math.max(0, cashNow - cashIdeal) * (r.v / cashNow) : 0) : Math.max(0, r.v - r.ideal);
  const deficitOf = (r: Row) =>
    r.a.category === CASH ? (r === cashMain ? Math.max(0, cashIdeal - cashNow) : 0) : Math.max(0, r.ideal - r.v);

  const sellable = (r: Row) => Math.min(excessOf(r), r.maxSell) + Math.min(0, r.delta);
  const belowTarget: string[] = [];

  const takeExcess = (need: number) => {
    for (const r of [...rows].sort((a, b) => excessOf(b) - excessOf(a))) {
      if (need <= EPS) break;
      const x = Math.min(sellable(r), need);
      if (x <= EPS) continue;
      r.delta -= x;
      need -= x;
    }
    return need;
  };
  /** 賣到目標以下：從相對最充足的開始，每檔先最多砍四分之一，不夠才再多砍 */
  const takeBelow = (need: number) => {
    const hit = new Set<Row>();
    for (const share of [0.25, 0.5, 0.75, 1]) {
      const ratio = (r: Row) => (r.ideal > 0 ? (r.v + r.delta) / r.ideal : 9);
      for (const r of [...rows].sort((a, b) => ratio(b) - ratio(a) || b.v - a.v)) {
        if (need <= EPS) break;
        const x = Math.min(r.v + r.delta - r.ideal * (1 - share), r.maxSell + Math.min(0, r.delta), need);
        if (x <= EPS) continue;
        r.delta -= x;
        need -= x;
        hit.add(r);
      }
    }
    hit.forEach((r) => r.v + r.delta < r.ideal - 1000 && belowTarget.push(r.a.name));
    return Math.max(0, need);
  };
  const giveDeficit = (have: number) => {
    const room = (r: Row) => (r.canBuy ? deficitOf(r) - Math.max(0, r.delta) : 0);
    for (const r of [...rows].sort((a, b) => room(b) - room(a))) {
      if (have <= EPS) break;
      const x = Math.min(room(r), have);
      if (x <= EPS) continue;
      r.delta += x;
      have -= x;
    }
    // 投入的錢一定要有去處：缺口補滿後照目標比例分，但不買到超過上限。
    // 再平衡則不硬塞，剩下的留在現金，免得叫你去買已經達標的
    for (let round = 0; mode === 'invest' && have > EPS && round < 12; round++) {
      const spare = (r: Row) => (r.a.cap === undefined ? Infinity : (r.a.cap / 100) * V2 - r.v - r.delta);
      const ok = rows.filter((r) => r.canBuy && r.a.category !== CASH && spare(r) > EPS);
      const w = ok.reduce((s, r) => s + r.a.targetPercent, 0);
      if (!w) break;
      const pool = have;
      for (const r of ok) {
        const x = Math.min((pool * r.a.targetPercent) / w, spare(r));
        r.delta += x;
        have -= x;
      }
    }
    return Math.max(0, have);
  };

  let shortfall = 0;
  if (!full) {
    if (signed < 0) {
      let need = takeExcess(-signed);
      if (need > EPS) {
        // 超標的賣完還不夠，只好動到目標以內的部分
        need = takeBelow(need);
      }
      shortfall = need > EPS ? need : 0;
    } else if (signed > 0) {
      shortfall = giveDeficit(signed);
      // 沒有標的可以買：先放現金
      if (shortfall > EPS && cashMain && !cashMain.a.hold) {
        cashMain.delta += shortfall;
        shortfall = 0;
      }
    }
  } else {
    // 先決定要賣多少，再把「賣得的錢＋新投入−提領」拿去補
    rows.forEach((r) => (r.delta = -Math.max(0, Math.min(excessOf(r), r.maxSell))));
    const sold = rows.reduce((s, r) => s - r.delta, 0);
    const cashIn = sold + signed;
    if (cashIn >= 0) {
      let left = giveDeficit(cashIn);
      // 沒有可以買的標的：先留在現金；連現金帳戶都沒有，就少賣一點
      if (left > EPS && cashMain) {
        cashMain.delta += left;
        left = 0;
      }
      for (const r of [...rows].sort((a, b) => excessOf(a) - excessOf(b))) {
        if (left <= EPS) break;
        const x = Math.min(Math.max(0, -r.delta), left);
        r.delta += x;
        left -= x;
      }
      if (mode === 'invest') shortfall = Math.max(0, left);
    } else {
      shortfall = takeBelow(-cashIn);
    }
  }

  // 太小的交易併到同方向最大的那筆，不讓你為了幾千塊多下一張單
  for (const side of [-1, 1]) {
    const list = rows.filter((r) => Math.sign(r.delta) === side && Math.abs(r.delta) > EPS);
    const big = list.filter((r) => Math.abs(r.delta) >= minTrade).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const small = list.filter((r) => Math.abs(r.delta) < minTrade);
    if (!big.length) continue;
    for (const s of small) {
      const host = big.find((r) => side > 0 || r.maxSell + r.delta >= Math.abs(s.delta));
      if (!host) continue;
      host.delta += s.delta;
      s.delta = 0;
    }
  }

  const deltaById = new Map(rows.map((r) => [r.a.id, Math.abs(r.delta) > EPS ? r.delta : 0]));
  const next = assets.map((a) => {
    const d = deltaById.get(a.id) || 0;
    if (!d) return a;
    const v = Math.max(0, a.value + fromTwd(d, a.currency, fx));
    return { ...a, value: a.currency === 'USD' ? Math.round(v * 100) / 100 : Math.round(v) };
  });

  const gBefore = groupHoldings(assets, fx, order);
  const gAfter = groupHoldings(next, fx, order);
  const pctIn = (gs: typeof gBefore, id: string) => gs.flatMap((g) => g.rows).find((r) => r.asset.id === id)?.pct ?? 0;
  const trades: Trade[] = rows
    .filter((r) => Math.abs(r.delta) > EPS)
    .map((r) => ({
      asset: r.a,
      side: r.delta < 0 ? ('sell' as const) : ('buy' as const),
      twd: Math.abs(r.delta),
      native: Math.abs(fromTwd(r.delta, r.a.currency, fx)),
      beforePct: pctIn(gBefore, r.a.id),
      afterPct: pctIn(gAfter, r.a.id),
    }))
    .sort((a, b) => (a.side === b.side ? b.twd - a.twd : a.side === 'sell' ? -1 : 1));

  return {
    trades,
    sold: trades.filter((t) => t.side === 'sell').reduce((s, t) => s + t.twd, 0),
    bought: trades.filter((t) => t.side === 'buy').reduce((s, t) => s + t.twd, 0),
    shortfall,
    belowTarget: [...new Set(belowTarget)],
    before: deviationOf(gBefore),
    after: deviationOf(gAfter),
    stillOverCap: gAfter.flatMap((g) => g.rows).filter((r) => r.overCap).map((r) => ({ name: r.asset.name, pct: r.pct, cap: r.asset.cap as number })),
    next,
  };
}
