import { CASH, type Asset, type GrowthDoc, type Trade } from './types';
import { toTwd } from './alloc';
import { closedDay } from './calc';
import { cashFor, touched } from './close';
import { addDays, dayOf, today, uid } from './format';
import { withGone } from './fuse';
import { byDate, missing, opOf, paidBy, type Books } from './pair';
import { throughCash } from './money';
import { aimOf, changed, editOf, hostOf, isAt, KEEP_TRADES, twdOf } from './ops';
import { amend, isAuto, roundQty, stamp } from './qty';
import { eachHeld, waiting } from './roll';

/* 買賣紀錄：記一筆、改一筆、刪一筆。改和刪都要把股數、付錢的帳戶、外面存進來的那筆一起退回去 */

export const rateOf = (a: Pick<Asset, 'currency'>, fx: number) => (a.currency === 'USD' ? fx : 1);
/* ── 買賣紀錄 ── */
/** 最近十天，經過這個帳戶買賣了多少錢（台幣） */
export const recentTrades = (g: Pick<GrowthDoc, 'trades'>, acct: string, since = addDays(today(), -10)) =>
  g.trades.filter((t) => t.acct === acct && t.date >= since).reduce((s, t) => s + Math.abs(t.twd), 0);
interface TradeMark {
  id: string;
  /** 花了多少台幣（負的是拿回來的）。沒給就用收盤價算 */
  twd?: number;
  date?: string;
  acct?: string;
  auto?: boolean;
  /** 成交價（原幣）。沒給就用金額回推 */
  px?: number;
}
/** 比較前後的股數，有差就記一筆 */
export function logTrade(g: GrowthDoc, before: Asset | undefined, after: Asset, fx: number, m: TradeMark): GrowthDoc {
  if (!isAuto(after)) return g;
  const qty = roundQty(after, (after.liveQty as number) - (before && isAuto(before) ? (before.liveQty as number) : 0));
  if (!qty || g.trades.some((t) => t.id === m.id)) return g;
  const rate = rateOf(after, fx);
  const twd = m.twd ?? qty * (after.livePx ?? before?.livePx ?? 0) * rate;
  const date = m.date ?? today();
  const t: Trade = {
    id: m.id,
    date,
    asset: after.id,
    name: after.name,
    qty,
    twd: Math.round(twd),
    ...(m.px || twd ? { px: Math.round((m.px ?? Math.abs(twd) / Math.abs(qty) / rate) * 1e4) / 1e4 } : {}),
    currency: after.currency,
    ...(m.acct ? { acct: m.acct } : {}),
    ...(m.auto ? { auto: true } : {}),
    ...(!m.auto && date <= closedDay(g.records) ? { late: true } : {}),
  };
  const trades = [t, ...g.trades].sort((p, q) => q.date.localeCompare(p.date));
  return { ...g, trades: trades.slice(0, KEEP_TRADES) };
}
/** 錢從哪個帳戶進出。那個帳戶後來移除了，錢早就換到別的現金帳戶去，就算在主要的那個 */
const acctOf = (assets: Asset[], t: Trade) =>
  t.acct ? (assets.find((x) => x.id === t.acct) ?? cashFor(assets, { currency: t.currency })) : undefined;
/** 還在等月結的那幾份，那時就有這一筆的也要一起改 */
const hadTrade = (t: Trade) => (x: Asset) => !!x.ops?.some((o) => o.id === opOf(t) || o.id === t.id);
/** 這筆買賣少買（少賣）這麼多，手上和等著月結的那幾份夠不夠。dq 股、dt 台幣，負的是退回去。
    any＝付錢的帳戶不夠的，差的可以從別的現金帳戶拿 */
function roomFor(d: Books, t: Trade, dq: number, dt: number, any = false): 'shares' | 'cash' | null {
  const fx = d.a.refData.usdToTwd;
  const acct = acctOf(d.a.assets, t)?.id;
  const had = hadTrade(t);
  for (const l of [d.a.assets, ...waiting(d.a, (c) => c.assets.some(had))]) {
    const x = l.find((z) => z.id === t.asset);
    // 那之後拆過股：以前的一股是現在的好幾股
    if (x && dq < 0 && (x.liveQty ?? 0) + dq * changed(x.ops ?? [], t.id).k < -1e-6) return 'shares';
    const pay = l.filter((z) => z.id === acct || (any && acct && z.category === CASH && !z.gone));
    if (pay.length && dt > 0 && pay.reduce((s, z) => s + toTwd(z, fx), 0) - dt < -1) return 'cash';
  }
  return null;
}
/** 這筆買賣為什麼不能改。closed＝已經月結，數字定了；wait＝股數和錢還沒同步過來；gone＝這一檔不在帳裡了；
    turned＝拆過股之後又開關過自動更新，股數已經重新算過；nocash＝沒有現金帳戶可以退 */
export function lockedTrade(d: Books, t: Trade): 'closed' | 'wait' | 'gone' | 'turned' | 'nocash' | null {
  // 月結之後才補記的，股數和錢是記的那天才動的
  const day = t.late && t.o ? dayOf(new Date(t.o)) : t.date;
  if (day <= closedDay(d.g.records)) return 'closed';
  if (missing(t, withGone(d.a))) return 'wait';
  const x = d.a.assets.find((y) => y.id === t.asset);
  if (t.qty && !(x && isAuto(x))) return 'gone';
  if (t.qty && t.o && (x?.since ?? 0) > t.o) return 'turned';
  // 別台剛按了復原，這份紀錄還沒跟著拿掉
  if (x?.ops?.some((o) => o.off && isAt(t.id, o.id))) return 'gone';
  return t.acct && !acctOf(d.a.assets, t) ? 'nocash' : null;
}
/** 整筆刪掉退不退得回去：shares＝買的股數後來又賣掉了，cash＝賣的錢後來又用掉了 */
export const stuckTrade = (d: Books, t: Trade) => roomFor(d, t, -t.qty, -t.twd);
/** 擋住它的是後來的哪幾筆，新的在前面 */
export function laterTrades(d: Books, t: Trade): Trade[] {
  const acct = acctOf(d.a.assets, t)?.id;
  const uses = (x: Trade) => (t.qty > 0 ? x.asset === t.asset && x.qty < 0 : x.acct === acct && x.twd > 0);
  const at = (x: Trade) => `${x.date} ${String(x.o ?? 0).padStart(15, '0')}`;
  return d.g.trades.filter((x) => x.id !== t.id && uses(x) && at(x) >= at(t));
}
/** 把一筆買賣改成別的樣子，null＝刪掉。股數、帳戶、外面存進來的那筆錢，一起照著動。價格和匯率都用當時的 */
function moveTrade(d: Books, t: Trade, to: TradeForm | null, as: string): Books {
  const fx = d.a.refData.usdToTwd;
  // 每次都從本來的樣子算起：兩台各改過一次的話，才知道是改成多少，不是再加多少
  const was = t.was ?? t;
  const goal = to ?? { qty: 0, twd: 0 };
  // 改了日期：平均成本照成交的先後重算
  const day = to && to.date !== t.date ? to.date : undefined;
  const aimed = (x: Asset) => (x.ops ?? []).filter((o) => aimOf(o.id) === t.id);
  // 刪的時候看到的是哪一版：兩份文件是分開送的，可能只有其中一份先到
  const seen = withGone(d.a).flatMap((x) => aimed(x).map((o) => (editOf(o.id) ? (o.w ?? 0) : 0)));
  const v = to ? undefined : Math.max(t.w ?? 0, ...seen);
  const go = (list: Asset[]): Asset[] => {
    const pay = acctOf(
      list.filter((x) => !x.gone),
      t
    )?.id;
    // 帳戶換過的話，之前改的那幾次可能是從別的帳戶進出的
    const others = list.filter((x) => x.id !== pay && x.id !== t.asset).flatMap(aimed);
    const paid = others.reduce((s, o) => s + twdOf(o), 0);
    /** 這個帳戶和那一筆一共要差多少（台幣）、這次要動多少 */
    const due = was.twd - goal.twd - paid;
    const payer = list.find((x) => x.id === pay);
    const had = payer && hostOf(payer.ops, t.id);
    const cur = payer && had ? changed(payer.ops ?? [], t.id).t * rateOf(payer, had.fx ?? fx) : due - t.twd + goal.twd;
    // 賣掉的錢後來用掉了，這裡不夠扣：差的從別的現金帳戶拿
    const lack = to && payer ? Math.round(cur - due - toTwd(payer, had?.fx ?? fx)) : 0;
    const more = lack > 0 ? lack : 0;
    const rest = more
      ? throughCash(
          list.filter((x) => x.id !== pay && !x.gone),
          -more,
          fx,
          as
        )
      : [];
    return list.map((x) => {
      if (x.id === t.asset) {
        // 股息沒有動到股數，也不是花在這一檔上的錢
        if (!t.qty) return x;
        const tc = (goal.twd - was.twd) / rateOf(x, hostOf(x.ops, t.id)?.fx ?? fx);
        return amend(x, as, { t: goal.qty - was.qty, tc, px: t.px, day, all: !to, v }, fx);
      }
      if (x.id !== pay) return rest.find((y) => y.id === x.id) ?? x;
      const o = hostOf(x.ops, t.id);
      const rate = rateOf(x, o?.fx ?? fx);
      // 那一次只買了這一檔：整筆退回去，用當初真的扣掉的數字，才不會差在四捨五入
      // （別台同時動過的話，當初說好的和實際進出的不一樣，要退的是實際的）
      const all = !to && !!o && Math.abs((o.n ?? o.d) * rate + was.twd) < 1 && !others.length;
      return amend(x, as, { t: o && (due + more) / rate, d: (t.twd - goal.twd + more) / rate, all, v }, fx);
    });
  };
  const a = { ...d.a, assets: go(d.a.assets), refData: touched(d.a.refData) };
  return {
    g: { ...d.g, flows: paidBy(d.g.flows, t, goal.twd, stamp(as)) },
    a: eachHeld(a, (list) => (list.some(hadTrade(t)) ? go(list) : list)),
  };
}
/** 刪掉一筆買賣：股數和錢都退回去，像沒發生過 */
export function removeTrade(d: Books, id: string): Books {
  const t = d.g.trades.find((x) => x.id === id);
  if (!t || lockedTrade(d, t) || stuckTrade(d, t)) return d;
  const n = moveTrade(d, t, null, `x-${t.id}`);
  return { ...n, g: { ...n.g, trades: n.g.trades.filter((x) => x.id !== id) } };
}
/** 一筆買賣要改成什麼 */
interface TradeForm {
  /** 正的 */
  qty: number;
  /** 正的，台幣 */
  twd: number;
  date: string;
}
/** 買還是買、賣還是賣 */
const signOf = (t: Trade) => (t.qty < 0 || (!t.qty && t.twd < 0) ? -1 : 1);
/** 改成這樣行不行。shares＝沒有那麼多股可以賣，cash＝付錢的帳戶不夠 */
export const badTrade = (d: Books, t: Trade, to: TradeForm) =>
  roomFor(d, t, t.qty ? signOf(t) * to.qty - t.qty : 0, signOf(t) * Math.round(to.twd) - t.twd, true);
/** 改一筆買賣：股數、實際花了多少、哪一天成交 */
export function editTrade(d: Books, id: string, to: TradeForm, op = uid()): Books {
  const t = d.g.trades.find((x) => x.id === id);
  if (!t || lockedTrade(d, t) || badTrade(d, t, to)) return d;
  const [qty, twd] = [t.qty ? signOf(t) * to.qty : 0, signOf(t) * Math.round(to.twd)];
  if (qty === t.qty && twd === t.twd && to.date === t.date) return d;
  const x = d.a.assets.find((y) => y.id === t.asset);
  const rate = rateOf(t, hostOf(x?.ops, t.id)?.fx ?? d.a.refData.usdToTwd);
  const px = qty ? { px: Math.round(Math.abs(twd / qty / rate) * 1e4) / 1e4 } : {};
  const as = `e-${op}-${t.id}`;
  const n = moveTrade(d, t, { qty, twd, date: to.date }, as);
  const was = t.was ?? { qty: t.qty, twd: t.twd };
  const { late: _, ...rest } = t;
  const late = to.date <= closedDay(d.g.records) ? { late: true } : {};
  const row: Trade = { ...rest, qty, twd, date: to.date, ...px, was, w: stamp(as), ...late };
  const trades = n.g.trades.map((y) => (y.id === id ? row : y)).sort((p, q) => q.date.localeCompare(p.date));
  // 用外面的錢買的，存進來的日期也一起換
  const flows = n.g.flows.map((f) => (!t.acct && f.id === opOf(t) && !f.in ? { ...f, date: to.date } : f));
  return { ...n, g: { ...n.g, trades, flows: byDate(flows) } };
}
