import type { Asset, Order } from './types';
import { CASH, EMERGENCY } from './types';
import { deviationOf, fromTwd, groupHoldings, toTwd } from './alloc';
import { isCashLike } from './close';
import { isAuto } from './qty';
import { marketOf } from './ticker';

/* 調倉試算
   提領：從超過目標最多的開始賣，一檔賣到目標為止再換下一檔（筆數最少）
   投入：從缺最多的開始買
   再平衡：超標的賣回目標，賣得的錢補到不足的
   每檔可以設「最多賣多少」「不再加碼」，會被遵守。算出來的一律是下得了單的股數 */

export type PlanMode = 'withdraw' | 'invest' | 'rebalance';
interface PlanInput {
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
  /** 只有這次試算先不動的 */
  lock?: string[];
  /** 只處理這一檔：多了就賣掉多的，少了就補到目標（只有再平衡用得到） */
  only?: string;
}
export interface PlanTrade {
  asset: Asset;
  side: 'sell' | 'buy';
  /** 幾股。手動填市值的沒有 */
  qty?: number;
  twd: number;
  native: number;
  beforePct: number;
  afterPct: number;
}
export interface PlanResult {
  trades: PlanTrade[];
  sold: number;
  bought: number;
  /** 提領或投入沒辦法完全滿足的差額 */
  shortfall: number;
  /** 為了湊足金額，被賣到低於目標的標的 */
  belowTarget: string[];
  before: number;
  after: number;
  stillOverCap: { name: string; pct: number; cap: number }[];
  /** 湊成整股之後的零頭，放進現金（負的是從現金補） */
  rest: number;
  /** 套用後的持倉（原幣市值） */
  next: Asset[];
}

/** 照這張單子買賣完，美元還差多少要先換（原幣）。賣美股拿回來的、帳戶裡有的都先用掉 */
export function usdShort(r: PlanResult, assets: Asset[]): number {
  const cash = assets.reduce((s, x) => (x.category === CASH && x.currency === 'USD' ? s + x.value : s), 0);
  const net = r.trades.reduce(
    (s, t) => (t.asset.currency === 'USD' && !isCashLike(t.asset) ? s + (t.side === 'buy' ? t.native : -t.native) : s),
    0
  );
  return Math.max(0, net - cash);
}

const EPS = 0.5;
interface Row {
  a: Asset;
  v: number;
  /** 目標是多少錢 */
  ideal: number;
  /** 要買（正）賣（負）多少 */
  delta: number;
  maxSell: number;
  canBuy: boolean;
}

/** 下得了單的數量：台股一股、美股十股以上用整股、基金和加密貨幣留小數。
    賣的往上湊、買的往下湊，錢才不會不夠 */
export function lotOf(a: Asset, native: number, side: 'sell' | 'buy', max = Infinity): number {
  const px = a.livePx as number;
  const n = native / px;
  const market = marketOf(a);
  const step = market === 'tw' ? 1 : market === 'coin' ? 1e-4 : market === 'fund' ? 0.01 : n >= 10 ? 1 : 0.1;
  const down = Math.floor(n / step + 1e-6);
  const up = Math.ceil(n / step - 1e-6);
  const q = (k: number) => Math.round(k * step * 1e6) / 1e6;
  if (side === 'buy') return q(down);
  // 差不多是全部了，就整個賣掉，不要留零頭。市值是四捨五入過的，差一點點不算超過
  const held = a.liveQty as number;
  const ok = (k: number) => k * px <= max * 1.0001 + 1;
  if (q(up) >= held * 0.99) return ok(held) ? held : q(down);
  return ok(q(up)) ? q(up) : q(down);
}

/** 錢怎麼搬。所有動作都是改每一列的 delta */
class Desk {
  readonly belowTarget: string[] = [];
  readonly cash: Row[];
  /** 現金帳戶常有好幾個，只有一個設目標。整類一起看，才不會叫你在帳戶間搬錢 */
  readonly cashMain: Row | undefined;
  private readonly cashIdeal: number;
  private readonly cashNow: number;
  constructor(
    readonly rows: Row[],
    private readonly total: number
  ) {
    this.cash = rows.filter((r) => r.a.category === CASH);
    this.cashIdeal = this.cash.reduce((s, r) => s + r.ideal, 0);
    this.cashNow = this.cash.reduce((s, r) => s + r.v, 0);
    this.cashMain = this.cash.find((r) => r.a.targetPercent > 0) ?? this.cash[0];
  }
  excess(r: Row): number {
    if (r.a.category !== CASH) return Math.max(0, r.v - r.ideal);
    return this.cashNow > 0 ? Math.max(0, this.cashNow - this.cashIdeal) * (r.v / this.cashNow) : 0;
  }
  deficit(r: Row): number {
    if (r.a.category !== CASH) return Math.max(0, r.ideal - r.v);
    return r === this.cashMain ? Math.max(0, this.cashIdeal - this.cashNow) : 0;
  }
  sellable = (r: Row) => Math.min(this.excess(r), r.maxSell) + Math.min(0, r.delta);

  /** 從超標最多的開始賣，湊到需要的金額。回傳還差多少 */
  takeExcess(need: number): number {
    for (const r of [...this.rows].sort((a, b) => this.excess(b) - this.excess(a))) {
      if (need <= EPS) break;
      const x = Math.min(this.sellable(r), need);
      if (x <= EPS) continue;
      r.delta -= x;
      need -= x;
    }
    return need;
  }
  /** 賣到目標以下：從相對最充足的開始，每檔先最多砍四分之一，不夠才再多砍 */
  takeBelow(need: number): number {
    const hit = new Set<Row>();
    const ratio = (r: Row) => (r.ideal > 0 ? (r.v + r.delta) / r.ideal : 9);
    for (const share of [0.25, 0.5, 0.75, 1])
      for (const r of [...this.rows].sort((a, b) => ratio(b) - ratio(a) || b.v - a.v)) {
        if (need <= EPS) break;
        const x = Math.min(r.v + r.delta - r.ideal * (1 - share), r.maxSell + Math.min(0, r.delta), need);
        if (x <= EPS) continue;
        r.delta -= x;
        need -= x;
        hit.add(r);
      }
    hit.forEach((r) => r.v + r.delta < r.ideal - 1000 && this.belowTarget.push(r.a.name));
    return Math.max(0, need);
  }
  /** 從缺最多的開始補。回傳沒用完的錢 */
  give(have: number): number {
    const room = (r: Row) => (r.canBuy ? this.deficit(r) - Math.max(0, r.delta) : 0);
    for (const r of [...this.rows].sort((a, b) => room(b) - room(a))) {
      if (have <= EPS) break;
      const x = Math.min(room(r), have);
      if (x <= EPS) continue;
      r.delta += x;
      have -= x;
    }
    return Math.max(0, have);
  }
  /** 投入的錢一定要有去處：缺口補滿後照目標比例分，但不買到超過上限 */
  spread(have: number): number {
    for (let round = 0; have > EPS && round < 12; round++) {
      const spare = (r: Row) => (r.a.cap === undefined ? Infinity : (r.a.cap / 100) * this.total - r.v - r.delta);
      const ok = this.rows.filter((r) => r.canBuy && r.a.category !== CASH && spare(r) > EPS);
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
  }
  /** 放進現金。沒有現金帳戶、或現金鎖住了，就回傳放不下的 */
  bank(have: number, locked = false): number {
    if (have <= EPS || !this.cashMain || locked) return have;
    this.cashMain.delta += have;
    return 0;
  }
  /** 錢沒地方去：少賣一點 */
  sellLess(left: number): number {
    for (const r of [...this.rows].sort((a, b) => this.excess(a) - this.excess(b))) {
      if (left <= EPS) break;
      const x = Math.min(Math.max(0, -r.delta), left);
      r.delta += x;
      left -= x;
    }
    return left;
  }
  /** 太小的交易併到同方向最大的那筆，不讓你為了幾千塊多下一張單 */
  merge(min: number) {
    for (const side of [-1, 1]) {
      const list = this.rows.filter((r) => Math.sign(r.delta) === side && Math.abs(r.delta) > EPS);
      const big = list.filter((r) => Math.abs(r.delta) >= min).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
      for (const s of big.length ? list.filter((r) => Math.abs(r.delta) < min) : []) {
        const host = big.find((r) => side > 0 || r.maxSell + r.delta >= Math.abs(s.delta));
        if (!host) continue;
        host.delta += s.delta;
        s.delta = 0;
      }
    }
  }
}

/** 決定每一檔要動多少。回傳沒辦法滿足的差額 */
function decide(d: Desk, o: PlanInput, signed: number): number {
  const locked = !!d.cashMain && (!!d.cashMain.a.hold || !!o.lock?.includes(d.cashMain.a.id));
  const one = o.mode === 'rebalance' ? d.rows.find((r) => r.a.id === o.only) : undefined;
  if (one) {
    const need = d.deficit(one);
    if (need > EPS) one.delta += need - d.takeExcess(need);
    else {
      const x = Math.min(d.excess(one), one.maxSell);
      one.delta -= x;
      d.bank(d.give(x), locked);
    }
    return 0;
  }
  if (o.mode !== 'rebalance' && !o.full) {
    if (signed > 0) return d.bank(d.spread(d.give(signed)), locked);
    // 超標的賣完還不夠，只好動到目標以內的部分
    const need = d.takeExcess(-signed);
    return need > EPS ? d.takeBelow(need) : 0;
  }
  // 先決定要賣多少，再把「賣得的錢＋新投入−提領」拿去補
  for (const r of d.rows) r.delta = -Math.max(0, Math.min(d.excess(r), r.maxSell));
  const have = d.rows.reduce((s, r) => s - r.delta, 0) + signed;
  if (have < 0) return d.takeBelow(-have);
  const given = d.give(have);
  // 再平衡不硬塞，剩下的留在現金，免得叫你去買已經達標的
  const left = d.sellLess(d.bank(o.mode === 'invest' ? d.spread(given) : given));
  return o.mode === 'invest' ? Math.max(0, left) : 0;
}

export function makePlan(input: PlanInput): PlanResult {
  const { assets, fx, order, mode } = input;
  const amount = mode === 'rebalance' ? 0 : Math.max(0, input.amount || 0);
  const signed = mode === 'withdraw' ? -amount : amount;
  const inPlay = assets.filter((a) => a.category !== EMERGENCY);
  const V = inPlay.reduce((s, a) => s + toTwd(a, fx), 0);
  const V2 = Math.max(0, V + signed);
  const T = inPlay.reduce((s, a) => s + a.targetPercent, 0) || 1;
  const rate = (a: Asset) => (a.currency === 'USD' ? fx : 1);

  const rows = inPlay.map((a): Row => {
    const v = toTwd(a, fx);
    // 自己鎖住的、這次先不動的、還沒決定目標的
    const still = a.hold || a.noTarget || input.lock?.includes(a.id);
    return {
      a,
      v,
      ideal: (a.targetPercent / T) * V2,
      delta: 0,
      maxSell: still ? 0 : Math.min(v, a.sellLimit === undefined ? v : a.sellLimit * rate(a)),
      canBuy: !still && !a.noBuy && a.targetPercent > 0,
    };
  });
  const desk = new Desk(rows, V2);
  const shortfall = decide(desk, input, signed);
  // 太小的單不值得下：提領／投入看金額的 3%，再平衡看總額的 0.3%
  desk.merge(input.minTrade ?? Math.max(5000, amount ? amount * 0.03 : V * 0.003));

  /* 湊成下得了單的股數，差的零頭從現金進出 */
  const qty = new Map<string, number>();
  let rest = 0;
  for (const r of rows) {
    if (Math.abs(r.delta) <= EPS || !isAuto(r.a) || !r.a.livePx) continue;
    const side = r.delta < 0 ? 'sell' : 'buy';
    const q = lotOf(r.a, Math.abs(r.delta) / rate(r.a), side, r.maxSell / rate(r.a));
    const real = Math.sign(r.delta) * q * r.a.livePx * rate(r.a);
    rest += r.delta - real;
    r.delta = real;
    qty.set(r.a.id, q);
  }

  // 賣的受限制只能往下湊的時候，現金可能不夠付：買的跟著少買一點
  let lack = -(desk.cash.reduce((s, r) => s + r.v + r.delta, 0) + rest);
  for (const r of desk.cash.length ? [...rows].sort((x, y) => y.delta - x.delta) : []) {
    if (lack <= EPS || r.delta <= EPS) break;
    if (r.a.category === CASH) continue;
    const px = isAuto(r.a) && r.a.livePx ? r.a.livePx * rate(r.a) : 0;
    const want = Math.max(0, r.delta - lack);
    const q = px ? lotOf(r.a, want / rate(r.a), 'buy') : 0;
    const real = px ? q * px : want;
    if (px) qty.set(r.a.id, q);
    lack -= r.delta - real;
    rest += r.delta - real;
    r.delta = real;
  }

  const bank = desk.cashMain;
  if (bank) bank.delta += rest;
  // 主要的帳戶不夠扣，從別的現金帳戶補
  for (const r of desk.cash) {
    const short = bank ? -(bank.v + bank.delta) : 0;
    if (!bank || short <= EPS) break;
    const x = r === bank ? 0 : Math.min(short, r.v + r.delta);
    if (x <= EPS) continue;
    r.delta -= x;
    bank.delta += x;
  }
  const move = new Map(rows.map((r) => [r.a.id, Math.abs(r.delta) > EPS ? r.delta : 0]));
  const next = assets.map((a) => {
    const d = move.get(a.id) || 0;
    if (!d) return a;
    const v = Math.max(0, a.value + fromTwd(d, a.currency, fx));
    return { ...a, value: a.currency === 'USD' ? Math.round(v * 100) / 100 : Math.round(v) };
  });
  const before = groupHoldings(assets, fx, order);
  const after = groupHoldings(next, fx, order);
  /* 現金有好幾個帳戶時合成一列：實際進出哪一個，成交的時候才選 */
  const many = bank !== undefined && desk.cash.length > 1;
  const pctIn = (gs: typeof before, a: Asset) =>
    many && a.id === bank.a.id
      ? (gs.find((g) => g.category === CASH)?.pct ?? 0)
      : (gs.flatMap((g) => g.rows).find((r) => r.asset.id === a.id)?.pct ?? 0);
  const moves = rows.map((r) => ({ a: r.a, delta: move.get(r.a.id) ?? 0 }));
  const held = desk.cash.reduce((s, r) => s + r.v, 0);
  const trades = (
    many
      ? [
          ...moves.filter((r) => r.a.category !== CASH),
          {
            a: { ...bank.a, name: CASH, currency: 'TWD' as const, value: Math.round(held), sellLimit: undefined },
            delta: moves.reduce((s, r) => s + (r.a.category === CASH ? r.delta : 0), 0),
          },
        ]
      : moves
  )
    // 湊成整股之後多出來（或不夠）的零頭，也要算在現金那一列：賣的一定等於買的加留下的
    .filter((r) => Math.abs(r.delta) > EPS)
    .map((r): PlanTrade => ({
      asset: r.a,
      side: r.delta < 0 ? 'sell' : 'buy',
      ...(qty.has(r.a.id) ? { qty: qty.get(r.a.id) } : {}),
      twd: Math.abs(r.delta),
      native: Math.abs(fromTwd(r.delta, r.a.currency, fx)),
      beforePct: pctIn(before, r.a),
      afterPct: pctIn(after, r.a),
    }))
    .sort((a, b) => (a.side === b.side ? b.twd - a.twd : a.side === 'sell' ? -1 : 1));
  const sum = (side: PlanTrade['side']) => trades.filter((t) => t.side === side).reduce((s, t) => s + t.twd, 0);

  return {
    trades,
    sold: sum('sell'),
    bought: sum('buy'),
    shortfall,
    belowTarget: [...new Set(desk.belowTarget)],
    before: deviationOf(before),
    after: deviationOf(after),
    stillOverCap: after
      .flatMap((g) => g.rows)
      .filter((r) => r.overCap)
      .map((r) => ({ name: r.asset.name, pct: r.pct, cap: r.asset.cap as number })),
    rest,
    next,
  };
}

/** 已經有一張等著成交的，再加一張進去：同一檔用新的那筆，錢進出的加在一起 */
export function joinOrders(a: Order, b: Order): Order {
  const flow = a.flow + b.flow;
  const list = [...a.list.filter((t) => !b.list.some((y) => y.id === t.id)), ...b.list];
  return { at: b.at, flow, mode: flow > 0 ? 'in' : flow < 0 ? 'out' : 'rebalance', list };
}
/** 試算的結果變成一張等著成交的單子。現金那一列不用下單，成交後自動算 */
export function orderOf(r: PlanResult, mode: PlanMode, amount: number, at = Date.now()): Order {
  const real = Math.round(Math.max(0, amount - r.shortfall));
  return {
    at,
    mode: mode === 'rebalance' ? 'rebalance' : mode === 'invest' ? 'in' : 'out',
    flow: mode === 'rebalance' ? 0 : mode === 'invest' ? real : -real,
    list: r.trades
      .filter((t) => !isCashLike(t.asset))
      .map((t) => ({
        id: t.asset.id,
        name: t.asset.name,
        twd: Math.round(t.side === 'sell' ? -t.twd : t.twd),
        ...(t.qty ? { qty: t.side === 'sell' ? -t.qty : t.qty } : {}),
      })),
  };
}
