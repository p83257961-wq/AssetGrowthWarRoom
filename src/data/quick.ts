import type { Asset, Order } from './types';
import { fromTwd, toTwd } from './alloc';
import { isCashLike } from './close';
import { applyTrades, ledger, recentTrades, type Books, type Change } from './edit';
import { netOfChanges, readEntry, type Entry, type How } from './entry';
import { farOff, gap, today } from './format';
import { needOf, type Move, type Need, type Source } from './money';
import { isAuto } from './qty';
import { handOver } from './targets';

/* 「記一筆」「存提款」「成交了哪些」按下儲存時做的事：畫面上填了什麼 → 整本帳變成什麼樣子。
   畫面只管排版，錢怎麼算都在這裡，測試走的是同一條路 */

/** 錢從哪來、去哪了。fix＝只是把股數改正確 */
export type Answer = Omit<Source, 'kind'> & { kind: Move | 'fix' };

/* ── 記一筆 ── */
export interface Typed {
  /** 每一格打的字 */
  text: Record<string, string>;
  /** 打的股數是買、賣、還是現在的總數 */
  how: Record<string, How>;
  /** 實際花了、拿回多少（原幣） */
  paid: Record<string, string>;
  /** 哪一天買賣的，沒選就是今天 */
  days: Record<string, string>;
  /** 那一天的收盤價。沒填實際金額的，用它乘股數 */
  closes: Record<string, { day: string; px: number }>;
  /** 又存錢又買賣時，買賣的錢從那個帳戶進出 */
  viaTill: boolean;
  /** 賣光了，目標占比還是要留著的 */
  keepAim: Record<string, boolean>;
}
export const NOTHING: Typed = { text: {}, how: {}, paid: {}, days: {}, closes: {}, viaTill: true, keepAim: {} };

/** 每一格是什麼意思，錢一共差多少、要不要問來去 */
export function readQuick({ g, a }: Books, t: Typed) {
  const fx = a.refData.usdToTwd;
  const cells = a.assets.map((x) => {
    const at = t.closes[x.id];
    const px = at && at.day === t.days[x.id] ? at.px : undefined;
    return { x, e: readEntry(x, t.text[x.id] ?? '', fx, t.how[x.id], t.paid[x.id], px) };
  });
  const changed = cells.filter((c): c is { x: Asset; e: Entry & { change: Change } } => !!c.e.change && !c.e.bad);
  const bad = cells.filter((c) => c.e.bad);
  const asking = cells.filter((c) => c.e.ask);
  const typed = changed.map(({ x, e: { change: c } }): Change => {
    return isAuto(x) && !c.fix && t.days[x.id] ? { ...c, day: t.days[x.id] } : c;
  });
  const trades = changed.filter((c) => isAuto(c.x) && !c.e.change.fix).map((c) => c.x);
  /** 記到還沒到的日子去了 */
  const early = trades.filter((x) => (t.days[x.id] ?? '') > today());
  const far = changed.filter((c) => c.e.change.to !== undefined && !isAuto(c.x) && farOff(c.e.n, c.x.value));
  /** 這次賣光、還有目標占比的 */
  const emptied = changed.filter((c) => c.e.all && c.x.targetPercent > 0).map((c) => c.x.id);

  /* 同一次又存錢（打 +300000）又買股票：買股票的錢多半就從那個帳戶扣，不然總資產會多算 */
  const spent = netOfChanges(a.assets, typed, fx).trade;
  const tills = changed.filter((c) => isCashLike(c.x));
  const one = tills.length === 1 && Math.abs(spent) >= 1 ? tills[0] : undefined;
  const till = one?.e.change.add !== undefined ? one.x : undefined;
  /** 那個帳戶這次存提了多少，買賣之後剩多少（原幣） */
  const put = till ? (one?.e.change.add as number) : 0;
  const after = till ? till.value + put - fromTwd(spent, till.currency, fx) : 0;
  const linked = !!till && t.viaTill && after >= 0;
  const list = typed.map((c) =>
    linked && c.id === till.id ? { ...c, add: put - fromTwd(spent, till.currency, fx) } : c
  );

  /* 錢從哪來。還沒有任何月結或快照時沒有報酬率可算，不用問 */
  const tracked = g.records.length > 0 || a.snapshots.length > 0;
  const net = netOfChanges(a.assets, list, fx);
  const ids = list.map((c) => c.id);
  const recent = changed.length === 1 ? recentTrades(g, changed[0].x.id) : 0;
  const q: Need | null =
    tracked && !till && !bad.length && !asking.length ? needOf(a.assets, net, fx, ids, trades[0], recent) : null;
  /** 同一次有買也有賣：說的是相抵之後的數字 */
  const mixed =
    new Set(changed.filter((c) => trades.includes(c.x)).map((c) => Math.sign(c.e.change.add ?? 0))).size > 1;
  const names = trades.slice(0, 2).map((x) => x.name);
  const what = trades.length
    ? trades.length > 2
      ? `${gap(names.join('、'))}等 ${trades.length} 檔`
      : names.join('、')
    : changed.length === 1
      ? changed[0].x.name
      : '現金';
  return {
    cells,
    changed,
    bad,
    asking,
    trades,
    early,
    far,
    emptied,
    spent,
    till,
    put,
    after,
    linked,
    list,
    net,
    q,
    tracked,
    mixed,
    what,
  };
}
export type Reading = ReturnType<typeof readQuick>;

/** 照填的改整本帳。ans＝錢的來去 */
export function applyQuick(d: Books, r: Reading, ans: Answer, keepAim: Typed['keepAim'], id: string): Books {
  const { list, till, q, trades, linked, spent, net } = r;
  // 選了「更正股數」：不是買賣，直接改成那個數字
  const fixed = list.map((c): Change => {
    const x = d.a.assets.find((y) => y.id === c.id);
    return x && isAuto(x) && c.add !== undefined ? { id: c.id, to: (x.liveQty as number) + c.add, fix: true } : c;
  });
  const money = till
    ? { net: net.cash + net.trade, src: { kind: 'flow' as const } }
    : q && ans.kind !== 'fix'
      ? { net: q.net, src: { kind: ans.kind, with: ans.with } }
      : undefined;
  const side = r.mixed ? '買賣' : spent > 0 ? '買' : '賣';
  const note = trades.length && !linked ? `${side} ${r.what}` : '更新餘額';
  const n = ledger(d, ans.kind === 'fix' ? fixed : list, note, r.tracked ? money : undefined, id);
  const drop = r.emptied.filter((x) => !keepAim[x]);
  return drop.length ? { ...n, a: { ...n.a, assets: handOver(n.a.assets, drop) } } : n;
}

/* ── 存提款 ── */
/** 存進來是正的，拿出去是負的 */
export const signedFlow = (dir: 'in' | 'out', n: number) => Math.round(dir === 'in' ? n : -n);

/* ── 成交了哪些 ── */
export interface DoneRow {
  id: string;
  /** 賣是 −1，買是 1 */
  sign: 1 | -1;
  /** 幾股；手動填市值的沒有 */
  qty?: number;
  /** 台幣，一律寫正的 */
  twd: number;
}
/** 外面進出多少錢。提領：賣掉的錢拿出去；投入：外面的錢進來。先留在帳裡、早就在帳裡的不算；
    一筆都沒成交就沒有，只有存錢進來可以先存著 */
export const orderFlow = (o: Order, count: number, inside: boolean) =>
  inside || (!count && o.mode !== 'in') ? 0 : o.flow;
/** 照成交的改整本帳。left＝沒成交、繼續留著的 */
export const applyDone = (
  d: Books,
  o: Order,
  rows: DoneRow[],
  how: { flow: number; left: Order['list']; day: string; acct: (x: Asset) => string | undefined },
  op?: string
): Books =>
  applyTrades(
    d,
    rows.map((r) => ({ id: r.id, twd: r.sign * r.twd, ...(r.qty !== undefined ? { qty: r.sign * r.qty } : {}) })),
    how.flow,
    how.flow < 0 ? '照試算賣出' : '照試算買進',
    op,
    { left: how.left, at: o.at, day: how.day, acct: how.acct }
  );
/** 每個現金帳戶多多少、少多少（台幣） */
export function cashMoves(was: Asset[], now: Asset[], fx: number): { name: string; d: number }[] {
  return now.flatMap((x) => {
    const y = was.find((z) => z.id === x.id);
    const d = y && isCashLike(x) ? toTwd(x, fx) - toTwd(y, fx) : 0;
    return Math.abs(d) >= 1 ? [{ name: x.name, d }] : [];
  });
}
