import type { Asset, Currency, Op } from './types';
import { CASH, EMERGENCY } from './types';
import { uid } from './format';
import { aimOf, averageOf, changed, costOf, dayIn, editOf, KEEP, timesOf, twdOf } from './ops';
import { marketOf } from './ticker';

/* 數量：自動更新的標的是股數，其他的（現金、手動填的）是市值。
   改數量只有兩種方式：add 加減一筆、put 整個重填。所有會動到錢的地方都走這裡，每次都留下編號，
   兩台裝置合併（見 fuseqty）、復原、「這個月誰在漲跌」才分得清楚發生了什麼事 */

/** 有代號、有股數就是自動更新的。賣光了股數是 0，下次再買還是填股數 */
export const isAuto = (a: Asset) => a.liveQty !== undefined && marketOf(a) !== null;
export const roundValue = (v: number, currency: string) =>
  currency === 'USD' ? Math.round(v * 100) / 100 : Math.round(v);
/** 股數留幾位：虛擬貨幣八位，其他六位 */
export const roundQty = (a: Pick<Asset, 'category' | 'currency' | 'liveCode'>, q: number) => {
  const k = marketOf(a) === 'coin' ? 1e8 : 1e6;
  return Math.round(q * k) / k;
};
export const qtyOf = (a: Asset) => (isAuto(a) ? (a.liveQty as number) : a.value);
/** 一股、或一塊錢的原幣價格 */
export const unitPx = (a: Asset) => (isAuto(a) ? (a.livePx ?? 0) : 1);
/** 差這麼一點點算一樣 */
export const tiny = (a: Asset) => (isAuto(a) ? 1e-6 : a.currency === 'USD' ? 0.01 : 1);
/** 股數或價格變了就重算市值 */
export const reprice = (a: Asset): Asset =>
  isAuto(a) && a.livePx ? { ...a, value: roundValue((a.liveQty as number) * a.livePx, a.currency) } : a;
export const withQty = (a: Asset, q: number, auto = isAuto(a)): Asset => {
  if (!auto) return { ...a, value: Math.max(0, roundValue(q, a.currency)) };
  const liveQty = roundQty(a, Math.max(0, q));
  return liveQty > 0 && a.livePx ? reprice({ ...a, liveQty }) : { ...a, liveQty, value: liveQty > 0 ? a.value : 0 };
};
export type Base = NonNullable<Asset['liveBase']>;
/** 這個月的成本跟著買賣走 */
export const paid = (b: Base | undefined, native: number, twd: number): Partial<Asset> =>
  b ? { liveBase: { ...b, cost: b.cost + native, twd: b.twd + twd } } : {};
/** 更正股數：月底的股數也一起變。只加減差的那幾股，照月底那天的價格和匯率算；
    整個乘倍數的話，這個月已經賣掉的那些也會跟著變多 */
export const mend = (b: Base | undefined, d: number, px: number, fx: number): Partial<Asset> =>
  b ? { liveBase: { ...b, qty: b.qty + d, cost: b.cost + d * px, twd: b.twd + d * px * fx } } : {};
/** 用什麼價格、什麼匯率換的 */
export const priced = (a: Asset, px: number, fx: number): Pick<Op, 'px' | 'fx'> => ({
  ...(isAuto(a) && px > 0 ? { px } : {}),
  ...(a.currency === 'USD' ? { fx } : {}),
});
/** 平均成本。沒填過的就沒有 */
export const avg = (n: number | undefined): Partial<Asset> => (n ? { liveAvg: n } : {});
/** 賣掉的時候：記下當時的平均成本 */
const soldAt = (a: Asset, next: Asset): Pick<Op, 'avg'> =>
  a.liveAvg && isAuto(a) && qtyOf(next) < qtyOf(a) ? { avg: a.liveAvg } : {};

/* 改動的先後要每一檔都一樣，兩台合起來才不會兜圈子：同一個動作在每一檔上是同一個時間，
   而且比帳裡已經有的都晚（別台的時鐘可能比較快） */
const turn = { last: 0, of: new Map<string, number>() };
/** 動手之前先看過帳裡最晚的那一筆。seen＝買賣紀錄裡最晚改的 */
export function tick(list: Asset[], seen = 0): void {
  turn.last = Math.max(turn.last, seen);
  for (const a of list) for (const o of a.ops ?? []) turn.last = Math.max(turn.last, o.w ?? 0);
}
export const stamp = (id: string): number => {
  const had = turn.of.get(id);
  if (had) return had;
  turn.last = Math.max(Date.now(), turn.last + 1);
  if (turn.of.size > 400) turn.of.clear();
  turn.of.set(id, turn.last);
  return turn.last;
};
/** 記在最後面 */
export const keep = (a: Asset, o: Op): Op[] => {
  const last = a.ops?.length ? (a.ops[a.ops.length - 1].w ?? 0) : 0;
  return [...(a.ops ?? []), { ...o, w: Math.max(o.w ?? 0, last + 1) }].slice(-KEEP);
};

interface Deal {
  /** 成交價。沒給就用手上最近的收盤價 */
  px?: number;
  /** 一共花了（拿回）多少原幣。和股數 × 成交價不一樣時才要給：改以前那筆的金額，股數可能根本沒變 */
  cost?: number;
  w?: number;
  /** 哪一天成交的 */
  day?: string;
  /** 改、刪以前的某一筆時：整筆不要了、看到的是哪一版 */
  all?: boolean;
  v?: number;
}
/** 加減一筆。同一個編號只會算一次 */
export function add(a: Asset, d: number, fx: number, id = uid(), deal: Deal = {}): Asset {
  const { px = unitPx(a), cost, w = stamp(id) } = deal;
  const c = cost === undefined ? 0 : cost - d * (px || 1);
  const more = Math.abs(c) * (a.currency === 'USD' ? fx : 1) >= 1;
  // 刪掉、復原、又再刪掉：編號一樣，用新的這一次
  const had = (a.ops ?? []).filter((o) => o.id !== id || !o.off);
  // 只改了日期也要留下記號：別台同時刪掉它的話，才知道這一筆還要
  if ((!d && !more && !editOf(id)) || had.some((o) => o.id === id && !o.off)) return a;
  const next = withQty(a, qtyOf(a) + d);
  const real = qtyOf(next) - qtyOf(a);
  // 改日期的那一次一定要寫：以前記的可能是別天
  const day = deal.day && isAuto(a) && (editOf(id) || deal.day !== dayIn({ w })) ? { day: deal.day } : {};
  const op: Op = { id, d: real, ...(more ? { c } : {}), ...priced(a, px, fx), ...soldAt(a, next), w, ...day };
  const aim = aimOf(id);
  if (aim) {
    const was = changed(had, aim);
    Object.assign(op, { t: was.t + real / was.k, tc: was.c + costOf(op) });
    Object.assign(op, deal.all ? { all: true } : {}, deal.v ? { v: deal.v } : {});
  }
  return {
    ...next,
    ...avg(averageOf(a, had, [...had, op])),
    ...paid(a.liveBase, costOf(op), twdOf(op)),
    ops: keep({ ...a, ops: had }, op),
  };
}

/** 整個重填。fix＝只是把數字改正確，不是買賣：月底的股數也一起改，不會冒出假的賺賠。fxEnd＝月底那天的匯率 */
export function put(a: Asset, q: number, fx: number, fix = false, id = uid(), w = stamp(id), fxEnd?: number): Asset {
  const next = withQty(a, q);
  const was = qtyOf(a);
  const to = qtyOf(next);
  const b = a.liveBase;
  // 月底已經賣光的沒有月底的價格，用現在的
  const px = b?.px || unitPx(a);
  if (fix && isAuto(a) && px > 0) {
    const d = to - was;
    const rate = a.currency === 'USD' ? (fxEnd ?? (b && b.cost > 0 ? b.twd / b.cost : fx)) : 1;
    const ops = keep(a, { id, d, w, to, fix: true, ...priced(a, px, rate) });
    return { ...next, liveHeld: Math.max(0, (a.liveHeld ?? was) + d), ...mend(b, d, px, rate), ops };
  }
  const op: Op = { id, d: to - was, ...priced(a, unitPx(a), fx), ...soldAt(a, next), w, to };
  return {
    ...next,
    ...avg(averageOf(a, a.ops ?? [], [...(a.ops ?? []), op])),
    ...paid(a.liveBase, costOf(op), twdOf(op)),
    ops: keep(a, op),
  };
}

/** 移除一項：不是直接刪掉，是歸零之後收起來。別台裝置同時買賣、存提過它的話，合起來才對得上 */
export function bury(a: Asset, fx: number, id: string): Asset {
  const { liveDca: _d, liveDue: _u, ...rest } = put(a, 0, fx, false, id);
  return { ...rest, targetPercent: 0, gone: true };
}

/** 拆股：股數變 k 倍、價格變 k 分之一，成本不變。q 是使用者確認過的新股數 */
export function split(a: Asset, k: number, q = (a.liveQty ?? 0) * k, id = uid(), w = stamp(id)): Asset {
  const b = a.liveBase;
  const was = a.liveQty ?? 0;
  const liveQty = roundQty(a, q);
  // 剛好是整倍數的只記倍數：另一台同時買的那幾股也會跟著拆
  const how = Math.abs(was * k - liveQty) < 1e-6 ? { k } : { to: liveQty };
  return {
    ...a,
    liveQty,
    ops: keep(a, { id, d: liveQty - was, w, ...how, fix: true }),
    liveHeld: (a.liveHeld ?? was) * k,
    ...(a.liveAvg ? { liveAvg: a.liveAvg / k } : {}),
    ...(b ? { liveBase: { ...b, px: b.px / k, qty: b.qty * k } } : {}),
  };
}
/** 現金和備用金：重填餘額就是存提款；手動填市值的投資，重填只是漲跌 */
export const isMoney = (a: Asset) => a.category === CASH || a.category === EMERGENCY;

/** 按了復原：這一次不算了，只留編號。之後又重做同一件事，時間要重新算 */
export const turnOff = ({ id, w = 0 }: Op): Op => {
  turn.of.delete(id);
  return { id, d: 0, off: true, w: Math.max(stamp(`off-${id}`), w + 1) };
};
/** 開關自動更新、換代號之後，數量的單位不一樣了：以前改過的那幾次照金額換算過來。
    編號留著，另一台沒換到的那幾筆才補得上；更正也留著，月結才知道那筆錢已經在帳裡。拆股就不用了。
    q＝換好之後一共有多少：核對過的那次「當時應該有多少」要跟著換，不然別台之後刪掉更早的一筆，會少掉那幾股 */
export function recast(ops: Op[] | undefined, px: number, q: number): Op[] {
  const out = (ops ?? []).flatMap((o): Op[] => {
    if (o.off) return [o];
    if (o.fix && (!o.px || timesOf(o) !== 1)) return [];
    const { id, d, fx, w, day, c, t, tc, all, v, r, fix, to, n } = o;
    const k = (o.px ?? 1) / px;
    const aim = t === undefined ? {} : { t: t * k, tc, ...(all ? { all } : {}), ...(v ? { v } : {}) };
    const rest = {
      ...(c ? { c } : {}),
      ...aim,
      ...(fx ? { fx } : {}),
      ...(w ? { w } : {}),
      ...(day ? { day } : {}),
      ...(r ? { r } : {}),
    };
    const said =
      fix && to !== undefined ? { fix, to: 0, ...(n === undefined ? {} : { n: n * k }) } : fix ? { fix } : {};
    return [{ id, d: d * k, px, ...rest, ...said }];
  });
  let at = q - out.reduce((s, o) => s + o.d, 0);
  return out.map((o) => {
    at += o.d;
    return o.to === undefined ? o : { ...o, to: at };
  });
}

/** 一筆紀錄換成別的幣別：k＝原本的一塊是新的幾塊。fx＝換成美元的話，用的匯率 */
export function inCurrency(o: Op, k: number, shares: boolean, fx?: number): Op {
  const { fx: _, ...rest } = o;
  const out: Op = { ...rest, ...(fx ? { fx } : {}) };
  // 股數不變，價格和金額要換；帳戶和手動填的，數量就是金額
  for (const key of shares ? (['px', 'c', 'tc', 'avg'] as const) : (['d', 'c', 't', 'tc', 'to', 'n', 's'] as const))
    if (out[key] !== undefined) out[key] = (out[key] as number) * k;
  return out;
}
/** 換了幣別：現在的數字照現在的匯率換；以前的每一筆照當時記的台幣價值換，之後要退、要改才對得上 */
export function exchange(a: Asset, to: Currency, fx: number): Asset {
  if (a.currency === to) return a;
  const [from, rate] = [a.currency, to].map((c) => (c === 'USD' ? fx : 1));
  const auto = isAuto(a);
  const go = (v: number) => (v * from) / rate;
  const { liveBase: _, ops, livePx, livePrev, liveAvg, ...rest } = a;
  return {
    ...rest,
    currency: to,
    crossed: fx,
    value: roundValue(go(a.value), to),
    ...(livePx ? { livePx: go(livePx) } : {}),
    ...(livePrev ? { livePrev: go(livePrev) } : {}),
    ...(liveAvg ? { liveAvg: go(liveAvg) } : {}),
    ...(ops ? { ops: ops.map((o) => inCurrency(o, (o.fx ?? from) / rate, auto, to === 'USD' ? fx : undefined)) } : {}),
  };
}
/** 改、刪以前記過的某一次。t＝改完之後，和那一次本來的樣子一共差多少（照當時的單位）、tc＝原幣金額一共差多少；
    d＝那一次不在這裡，只知道這次差多少；all＝整筆不要了。用當時的價格和匯率，退的才會跟當初進出的一樣多 */
export function amend(
  a: Asset,
  as: string,
  goal: { t?: number; d?: number; tc?: number; px?: number; day?: string; all?: boolean; v?: number },
  fx: number
): Asset {
  const had = changed(a.ops ?? [], aimOf(as));
  const { host } = had;
  const whole = goal.all && host;
  const t = whole ? -host.d : goal.t;
  const tc = whole ? -costOf(host) : goal.tc;
  return add(a, (t === undefined ? (goal.d ?? 0) : t - had.t) * had.k, host?.fx ?? fx, as, {
    px: (goal.px ?? host?.px ?? unitPx(a)) / had.k,
    cost: tc === undefined ? undefined : tc - had.c,
    ...(whole ? { all: true } : {}),
    v: goal.v,
    day: goal.day,
  });
}
