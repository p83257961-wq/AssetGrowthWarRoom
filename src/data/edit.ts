import type { AllocDoc, Asset, Flow, Order, RecordRow, RefData, Trade } from './types';
import { CASH, EMERGENCY } from './types';
import { toTwd } from './alloc';
import { recordDay } from './calc';
import { cashFor, mainCash, touched } from './close';
import { addMonths, dayOf, lead, monthOf, today, uid } from './format';
import { addFlowTo, dropFlow, KEEP_GONE, withGone } from './fuse';
import { settle, shift, throughCash, type Source } from './money';
import { byDate, loosen, missing, type Books } from './pair';
import { fixId, fixOf, isAt, KEEP_TRADES, splitSince, timesOf, valueId } from './ops';
import { add, amend, bury, exchange, isAuto, isMoney, put, qtyOf, recast, reprice, split, stamp } from './qty';
import { stopAuto } from './quotes';
import { eachClosing, eachHeld, waiting } from './roll';
import { logTrade, rateOf } from './trades';

export type { Books };
export * from './roll';
export * from './trades';

/* 所有會動到錢的動作都在這裡：餘額、股數、存提款、月結要一起改，少改一邊報酬率就會錯。
   每個動作都是「整本帳 → 整本帳」，不碰畫面，才測得到 */

/* ── 存提款 ── */
/** 帳戶加減一筆；還在等月結的月底持倉，日期對得上也要一起改。back＝把哪一筆退回去：用當時的匯率 */
function moveCash(a: AllocDoc, acct: string, twd: number, id: string, day: string, back?: string): AllocDoc {
  const fx = a.refData.usdToTwd;
  const go = (x: Asset) => {
    if (x.id !== acct) return x;
    const o = back ? x.ops?.find((y) => y.id === back) : undefined;
    if (!o) return shift(x, twd, fx, id);
    const rate = o.fx ?? 1;
    return amend(x, id, { t: Math.abs(o.d * rate + twd) < 1 ? -o.d : twd / rate }, fx);
  };
  const next = { ...a, assets: a.assets.map(go), refData: touched(a.refData) };
  return eachClosing(next, go, (c) => !c.rough && day <= c.day);
}

interface NewFlow {
  /** 實際發生的日期 */
  day: string;
  /** 台幣，負的是拿出去 */
  amount: number;
  note: string;
  /** 一起改哪個帳戶的餘額；沒有就是餘額早就改好了 */
  acct?: string;
}
/** 餘額早就改好的存提款，會併進哪一筆月結。沒有＝那天之後還沒月結 */
export const closedInto = (records: RecordRow[], day: string) => records.find((r) => recordDay(r) >= day);
/** 記一筆存提款。餘額現在才改：不管是哪天發生的，錢都是現在才進到總資產，算在還沒月結的這一期。
    餘額早就改好了：那天所在的月份如果已經月結，就併進那一筆，報酬才會對 */
export function addFlow(d: Books, x: NewFlow, id = uid()): Books {
  const amount = Math.round(x.amount);
  const acct = d.a.assets.some((y) => y.id === x.acct) ? x.acct : undefined;
  const f: Flow = { id, date: x.day, amount, note: x.note, ...(acct ? { acct } : {}) };
  const r = acct ? undefined : closedInto(d.g.records, x.day);
  return {
    g: {
      ...d.g,
      flows: byDate([r ? { ...f, in: r.month } : f, ...d.g.flows]),
      records: r ? d.g.records.map((y) => (y === r ? addFlowTo(y, amount) : y)) : d.g.records,
    },
    a: acct ? moveCash(d.a, acct, amount, id, x.day) : d.a,
  };
}
/** 這筆存提款算在哪一筆月結裡 */
export const countedIn = (records: RecordRow[], f: Flow): RecordRow | undefined =>
  f.in ? records.find((r) => r.month === f.in) : undefined;
/** 這筆錢在哪個帳戶。那個帳戶後來移除了，錢早就換到別的現金帳戶去，就算在主要的那個，和買賣一樣 */
export const flowAcct = (a: Pick<AllocDoc, 'assets'>, f: Flow): Asset | undefined =>
  f.acct ? (a.assets.find((x) => x.id === f.acct) ?? mainCash(a.assets)) : undefined;
/** 把這筆的錢退回去，帳戶還缺多少（台幣）。0＝夠退。等著月結的那幾份也要夠退，不然那個月的總資產會錯 */
export function shortBy(a: AllocDoc, f: Flow): number {
  const lists = [a.assets, ...waiting(a, (c) => f.date <= c.day)];
  const acct = flowAcct(a, f)?.id;
  if (!(f.amount > 0) || !acct) return 0;
  const have = lists.flatMap((l) => l.filter((x) => x.id === acct).map((x) => toTwd(x, a.refData.usdToTwd)));
  return Math.max(0, Math.round(f.amount - Math.min(...have)));
}
/** 刪掉一筆存提款。back＝帳戶的餘額也退回去（根本沒有這筆錢）：之後月結的總資產一起扣，任何一個月的賺賠都不會變 */
export function removeFlow(d: Books, id: string, back: boolean): Books {
  const f = d.g.flows.find((x) => x.id === id);
  // 餘額還沒同步過來：現在刪，錢退不回去
  if (!f || missing(f, withGone(d.a))) return d;
  const r = countedIn(d.g.records, f);
  const acct = flowAcct(d.a, f)?.id;
  const undo = back && !!acct && !shortBy(d.a, f);
  const records = d.g.records.map((x) => {
    if (!r || x.month < r.month) return x;
    const y = x === r && !f.fix ? dropFlow(x, f.amount) : x;
    return undo
      ? {
          ...y,
          totalAssets: Math.max(0, y.totalAssets - f.amount),
          cashAssets: Math.max(0, y.cashAssets - f.amount),
        }
      : y;
  });
  return {
    g: {
      ...d.g,
      flows: loosen(
        d.g.flows.filter((x) => x.id !== id),
        undo ? f : undefined
      ),
      records,
    },
    a: undo ? moveCash(d.a, acct as string, -f.amount, `x-${id}`, f.date, id) : unlink(d.a, id),
  };
}
/** 這筆存提款能不能直接改：已經算進月結的、系統自己補的、跟著買賣走的都不行。退回去再重記，要夠退 */
export const flowEditable = (d: Books, f: Flow): boolean =>
  !f.in &&
  !f.fix &&
  !f.id.startsWith('less-') &&
  !d.g.trades.some((t) => isAt(t.id, f.id)) &&
  !missing(f, withGone(d.a)) &&
  !shortBy(d.a, f);
/** 改一筆存提款：先當作沒有這一筆，再照新的記。帳戶的餘額一起跟著動 */
export function editFlow(d: Books, id: string, to: NewFlow, op = uid()): Books {
  const f = d.g.flows.find((x) => x.id === id);
  if (!f || !flowEditable(d, f)) return d;
  return addFlow(removeFlow(d, id, !!f.acct), to, op);
}
/** 只拿掉紀錄、錢沒有動：持倉那邊也不用再等這一筆 */
function unlink(a: AllocDoc, id: string): AllocDoc {
  const go = (x: Asset): Asset =>
    x.ops?.some((o) => o.r === id) ? { ...x, ops: x.ops.map(({ r, ...o }) => (r === id || !r ? o : { ...o, r })) } : x;
  return { ...a, assets: a.assets.map(go), removed: a.removed.map(go) };
}

/** 更正：把記錯的數字改對，總資產會跟著變，但不是存提款、也不是賺賠。另外記一筆，每一段期間才都不會算錯 */
function noteFix(d: Books, amount: number, note: string, id: string, date = today()): Books {
  const twd = Math.round(amount);
  if (Math.abs(twd) < 1 || !d.g.records.length) return d;
  // 這一期大筆存提款當時的總資產，也要用改對之後的
  const flows = d.g.flows.map((f) => (f.was && !f.in ? { ...f, was: f.was + twd } : f));
  return { ...d, g: { ...d.g, flows: byDate([{ id, date, amount: twd, note, fix: true }, ...flows]) } };
}
/** 記下這一次更正了哪幾檔、一共差多少。還在等月結的那份也改到的，就算在那個月；沒改到的算在現在這一期。
    was＝改之前的持倉。上一筆月結是自己填的總資產：它不是用股數算的，股數錯了它也沒有跟著錯，
    所以差多少就是這一期少算（多算）了多少，不用另外記更正。這一期買賣過又不是推算的，錯的是那幾筆買賣，還是要記 */
const noteFixed = (d: Books, op: string, was: Asset[]): Books => {
  type Row = { id: string; name: string; twd: number };
  const sure = (l: Row[], month?: string) => {
    const last = [...d.g.records].reverse().find((r) => !month || r.month < month);
    if (!last || last.fill || last.auto || last.parts?.length) return l;
    const from = recordDay(last);
    const when = (t: Trade) => (t.o ? dayOf(new Date(t.o)) : t.date);
    const deal = (id: string) => d.g.trades.some((t) => t.asset === id && !!t.qty && when(t) > from);
    return l.filter((x) => deal(x.id) && !was.find((y) => y.id === x.id)?.liveEst);
  };
  const of = (l: Asset[]) =>
    l.flatMap((x) =>
      (x.ops ?? []).filter((o) => o.id === op && o.fix).map((o): Row => ({ id: x.id, name: x.name, twd: fixOf(o) }))
    );
  const held = d.a.refData.closings?.find((c) => !c.rough && of(c.assets).length);
  const then = held ? of(held.assets) : [];
  const now = of(d.a.assets).filter((x) => !then.some((y) => y.id === x.id));
  // 算在上個月的，照那個月的價格算：現在這份也寫一樣的價格，之後對帳才不會以為記錯了
  const priceOf = (id: string) => held?.assets.find((y) => y.id === id)?.ops?.find((o) => o.id === op && o.fix);
  const alike = (x: Asset): Asset => {
    const h = priceOf(x.id);
    if (!h || !x.ops) return x;
    const how = { ...(h.px ? { px: h.px } : {}), ...(h.fx ? { fx: h.fx } : {}) };
    return { ...x, ops: x.ops.map((o) => (o.id === op && o.fix ? { ...o, ...how } : o)) };
  };
  const all = then.length ? { ...d, a: { ...d.a, assets: d.a.assets.map(alike) } } : d;
  const put = (to: Books, l: Row[], id: string, day?: string) => {
    const names = l.map((x) => x.name);
    const note = `更正股數：${names.slice(0, 2).join('、')}${names.length > 2 ? `等 ${names.length} 檔` : ''}`;
    const twd = l.reduce((s, x) => s + x.twd, 0);
    const n = noteFix(to, twd, note, id, day);
    if (n === to) return to;
    // 算在這一筆裡的是哪幾檔，寫在它們身上：對帳、補上只送到一半的，都只看這幾檔
    const tag = (x: Asset): Asset =>
      l.some((y) => y.id === x.id) && x.ops
        ? { ...x, ops: x.ops.map((o) => (o.id === op && o.fix ? { ...o, r: id } : o)) }
        : x;
    const closings = n.a.refData.closings?.map((c) => (c.day === day ? { ...c, assets: c.assets.map(tag) } : c));
    const refData = closings ? { ...n.a.refData, closings } : n.a.refData;
    return { ...n, a: { ...n.a, assets: n.a.assets.map(tag), refData } };
  };
  // 同一次可能也記了存提款，編號不能一樣，不然同步時會被當成同一筆
  const pending = d.a.refData.closings?.some((c) => !c.rough);
  const [old, cur] = [sure(then, held?.day.slice(0, 7)), pending ? now : sure(now)];
  return put(put(all, old, fixId(op), held?.day), cur, fixId(op, old.length > 0));
};
/** 弄清楚一筆錢的來去：互換就改另一邊，外面進出就記一筆。
    acct＝這筆存提款就是那個帳戶的餘額變了多少；via＝賣掉（買進）投資換的，錢進出哪個帳戶 */
function explain(
  d: Books,
  m: { net: number; src: Source } | undefined,
  note: string,
  id: string,
  { acct, via = acct, day = today() }: { acct?: string; via?: string; day?: string } = {}
): Books {
  if (!m || Math.abs(m.net) < 1) return d;
  const fx = d.a.refData.usdToTwd;
  if (m.src.kind === 'flow') {
    const f: Flow = { id, date: day, amount: Math.round(m.net), note, ...(acct ? { acct } : {}) };
    return { ...d, g: { ...d.g, flows: byDate([f, ...d.g.flows]) } };
  }
  let g = d.g;
  const assets = settle(d.a.assets, m.net, m.src, fx, id, day).map((x, i) => {
    if (x.id !== m.src.with || !isAuto(x)) return x;
    // 只知道金額，股數是用收盤價換算的
    g = logTrade(g, d.a.assets[i], x, fx, { id: `${id}-${x.id}`, date: day, twd: -m.net, acct: via });
    return { ...x, liveEst: true };
  });
  return { g, a: { ...d.a, assets } };
}

/* ── 記一筆 ── */
export interface Change {
  id: string;
  /** 加減多少（股數或金額） */
  add?: number;
  /** 整個重填成多少 */
  to?: number;
  /** 只是把數字改正確，不是買賣 */
  fix?: boolean;
  /** 買賣實際花了（拿回）多少台幣，一律寫正的。沒填就用收盤價估 */
  paid?: number;
  /** 哪一天買賣的。沒寫就是這一次記的那天 */
  day?: string;
}
export function applyChange(a: Asset, c: Change, fx: number, id: string, end?: RefData['fxBase']): Asset {
  // 手動填的市值變了多少是漲跌，不是錢進出：編號另外取，對帳時才不會算進同一次記的存提款
  const op = isAuto(a) || isMoney(a) ? id : valueId(id, a.id);
  if (c.add !== undefined) {
    const px = c.paid && isAuto(a) ? c.paid / Math.abs(c.add) / rateOf(a, fx) : undefined;
    // 現金的加減和存提款是同一個編號，月結才對得上；股票是「編號-哪一檔」，和買賣紀錄同一個
    return add(a, c.add, fx, isAuto(a) ? `${id}-${a.id}` : op, { px, day: c.day });
  }
  const fxEnd = end && end.month === a.liveBase?.month ? end.rate : undefined;
  const { liveEst: _, ...sure } = put(a, c.to as number, fx, c.fix, op, undefined, fxEnd);
  return sure;
}
/** 等著月結的那份也更正同樣的股數。now＝現在這一份：那之後才拆股的，換算成那時候的股數 */
const mendHeld = (x: Asset, more: number, now: Asset, fx: number, id: string, end: RefData['fxBase']): Asset => {
  const d = more / splitSince(x.ops, now.ops);
  if (!d || qtyOf(x) <= 0 || qtyOf(x) + d <= -1e-9) return x;
  return applyChange(x, { id: x.id, to: Math.max(0, qtyOf(x) + d), fix: true }, fx, id, end);
};
/** 一次改好幾項：買賣、餘額、手動的市值。money 是兜不攏的那筆錢怎麼來的 */
export function ledger(
  d: Books,
  list: Change[],
  note: string,
  money?: { net: number; src: Source },
  id = uid(),
  /** 哪一天的事。以前的也可以補，還沒到的日子不行：那筆錢會一直等不到算進哪個月 */
  on = today()
): Books {
  const past = (x: string) => (x > today() ? today() : x);
  const dayOf = (c: Change) => past(c.day ?? on);
  /** 錢進出算在最早的那天 */
  const day = list.reduce((x, c) => (dayOf(c) < x ? dayOf(c) : x), list.some((c) => c.day) ? today() : past(on));
  const { usdToTwd: fx, fxBase } = d.a.refData;
  /** 這次餘額也自己改好的帳戶，各變了多少 */
  const cash = d.a.assets.flatMap((x) => {
    const c = isMoney(x) && list.find((y) => y.id === x.id);
    return c ? [{ id: x.id, twd: toTwd(applyChange(x, c, fx, id), fx) - toTwd(x, fx) }] : [];
  });
  const payer = money?.src.kind === 'swap' ? money.src.with : undefined;
  /** 買賣的錢是從哪個帳戶進出的。只改了一個就是它；好幾個的話，挑方向對、動得最多的，之後刪掉才知道退到哪裡 */
  const acctOf = (twd: number) =>
    cash.length === 1
      ? cash[0].id
      : cash.filter((c) => c.twd * twd < 0).sort((p, q) => Math.abs(q.twd) - Math.abs(p.twd))[0]?.id;
  let g = d.g;
  const assets = d.a.assets.map((x) => {
    const c = list.find((y) => y.id === x.id);
    if (!c) return x;
    const n = applyChange(x, { ...c, day: dayOf(c) }, fx, id, fxBase);
    if (!isAuto(x)) return n;
    if (!c.fix) {
      const sign = (n.liveQty ?? 0) < (x.liveQty ?? 0) ? -1 : 1;
      const date = dayOf(c);
      const acct = payer ?? acctOf(sign);
      g = logTrade(g, x, n, fx, { id: `${id}-${x.id}`, date, acct, ...(c.paid ? { twd: sign * c.paid } : {}) });
      // 比最近收盤日還早買賣的，那天的漲跌也有它的份
      if (x.liveDay && date < x.liveDay) n.liveHeld = Math.max(0, (x.liveHeld ?? qtyOf(x)) + qtyOf(n) - qtyOf(x));
    }
    // 記住這一檔的錢從哪個帳戶進出，下次先選好
    return payer ? { ...n, payer } : n;
  });
  const fix = list.filter((x) => x.fix);
  const next: AllocDoc = { ...d.a, assets, refData: touched(d.a.refData) };
  // 月底那份之後可能又買賣過：差幾股就改幾股，不是改成一樣的股數。
  // 那時候沒有、或不夠扣的，錯的是之後記的那幾次：月底那份不動
  const a = !fix.length
    ? next
    : eachClosing(next, (x) => {
        const n = fix.find((y) => y.id === x.id);
        const cur = d.a.assets.find((y) => y.id === x.id);
        return n && cur ? mendHeld(x, (n.to as number) - qtyOf(cur), cur, fx, id, fxBase) : x;
      });
  const n = explain({ g, a }, money, note, id, {
    acct: cash.length === 1 && list.length === 1 ? cash[0].id : undefined,
    via: money && acctOf(-money.net),
    day,
  });
  if (fix.length) return noteFixed(n, id, d.a.assets);
  // 上個月還沒結，補的是上個月的：等著月結的那份也要有。同一次記的可能有幾筆是這個月的，只算到月底為止的那幾筆
  const costOf = (c: Change) => {
    const x = d.a.assets.find((y) => y.id === c.id);
    const add = c.add ?? 0;
    return x && isAuto(x) ? (c.paid ? Math.sign(add) * c.paid : add * (x.livePx ?? 0) * rateOf(x, fx)) : 0;
  };
  const go = (l: Asset[], end: string) => {
    const mine = list.filter((c) => dayOf(c) <= end);
    if (!mine.length) return l;
    const next = l.map((x) => {
      const c = mine.find((y) => y.id === x.id);
      // 沒填實際金額的，照現在算出來的那個數字：月底那份上面的收盤價比較舊，兩邊會對不起來
      const paid = c && isAuto(x) && c.add !== undefined ? { paid: Math.abs(costOf(c)) } : {};
      return c ? applyChange(x, { ...c, ...paid, day: dayOf(c) }, fx, id) : x;
    });
    if (!payer || !money) return next;
    const net = mine.length === list.length ? money.net : mine.reduce((s, c) => s + costOf(c), 0);
    return settle(next, net, money.src, fx, id);
  };
  return { ...n, a: eachHeld(n.a, go) };
}

/** 核對過的股數：不一樣的更正（不是買賣，月底的股數一起改），一樣的拿掉「推算」的記號。
    avg＝平均成本，null 是清掉，沒給就不動；loose＝只記了成本，股數還沒核對，「推算」的記號留著 */
export function setCounts(
  d: Books,
  list: { id: string; qty: number; avg?: number | null; loose?: boolean }[],
  op = uid()
): Books {
  const fix = list
    .filter((y) => {
      const x = d.a.assets.find((z) => z.id === y.id);
      return x && isAuto(x) && Math.abs((x.liveQty as number) - y.qty) > 1e-9;
    })
    .map((y): Change => ({ id: y.id, to: y.qty, fix: true }));
  const n = fix.length ? ledger(d, fix, '', undefined, op) : d;
  const assets = n.a.assets.map((x) => {
    const y = list.find((z) => z.id === x.id);
    if (!y || (!x.liveEst && y.avg === undefined)) return x;
    const { liveEst, liveAvg, ...rest } = x;
    const avg = y.avg === undefined ? liveAvg : y.avg;
    return { ...rest, ...(liveEst && y.loose ? { liveEst } : {}), ...(avg ? { liveAvg: avg } : {}) };
  });
  return { ...n, a: { ...n.a, assets } };
}

/* ── 單一資產 ── */
const PLAIN = [
  'category',
  'name',
  'currency',
  'targetPercent',
  'cap',
  'sellLimit',
  'noBuy',
  'hold',
  'noTarget',
] as const;
export interface Form extends Pick<Asset, (typeof PLAIN)[number]> {
  /** 股數或市值 */
  qty: number;
  /** 打的是 +10 這種加減 */
  delta?: number;
  /** 只是更正，不是買賣 */
  fix?: boolean;
  /** 自動更新的代號和查到的價格 */
  live?: { code: string; px: number; prev?: number; day: string; est?: boolean };
  /** 價格怪怪的、使用者確認過了：拆股就給倍數，價格沒錯就給 1 */
  sure?: number;
  /** 確認之前剛好除過息 */
  due?: { day: string; per: number; old?: boolean };
  dca?: { day: number; amount: number; start: string; from?: string } | null;
  /** 平均成本（原幣）。沒給＝表單上沒動過 */
  avg?: number | null;
  /** 新買的一檔，實際花了多少（原幣）。沒給就用收盤價算 */
  paid?: number;
  /** 新買的一檔，是哪一天買的 */
  day?: string;
}
/** 只改表單上真的動過的欄位：打開表單這段時間，別台裝置改的都留著 */
function plainFields(x: Asset, old: Asset | undefined, f: Form): Asset {
  const out = { ...x } as Record<string, unknown>;
  for (const k of PLAIN) {
    if (old && old[k] === f[k]) continue;
    if (f[k] === undefined || f[k] === false) delete out[k];
    else out[k] = f[k];
  }
  const a = out as unknown as Asset;
  return a.category === EMERGENCY ? { ...a, targetPercent: 0 } : a;
}
/** 拆過股又開關自動更新：換算之後看不出拆過幾倍了，記下時間。另一台照舊的股數記的那幾筆要照金額換算，之前的買賣也不能再改 */
const turned = (x: Asset, op: string): Pick<Asset, 'since'> =>
  x.ops?.some((o) => timesOf(o) !== 1) ? { since: stamp(op) } : {};
/** 確認過的新價格。拆股之後，前一天的收盤也要換算，不然最近一天會算成大跌。
    上次看到的是好幾天前的，就不能當成前一天：寧可不寫，也不要把好幾天的漲跌算成一天 */
function newPrice(x: Asset, old: Asset, live: NonNullable<Form['live']>, k: number): Asset {
  const { livePrev: _, ...rest } = x;
  const near = !!old.liveDay && old.liveDay < live.day && Date.parse(live.day) - Date.parse(old.liveDay) <= 4 * 864e5;
  const seen = old.livePx && near ? old.livePx / k : undefined;
  const prev = live.prev ?? (k !== 1 ? seen : undefined);
  return reprice({ ...rest, livePx: live.px, liveDay: live.day, ...(prev ? { livePrev: prev } : {}) });
}
/** 存一項資產。old＝打開表單時的樣子：只動真的改過的欄位，這段時間別台裝置或自動更新改的都留著。
    回傳 null＝這一項已經在別的地方被刪掉了 */
export function saveAsset(
  d: Books,
  id: string,
  old: Asset | undefined,
  f: Form,
  money?: { net: number; src: Source },
  now = new Date(),
  op = uid()
): Books | null {
  const { usdToTwd: fx, fxBase } = d.a.refData;
  const day = f.day && f.day < today() ? f.day : today();
  const cur = d.a.assets.find((x) => x.id === id);
  if (old && !cur) return null;
  const blank: Asset = { id, category: f.category, name: f.name, value: 0, currency: f.currency, targetPercent: 0 };
  let x = plainFields(cur ?? blank, old, f);
  const swapped = !!cur && x.currency !== cur.currency;
  if (cur && swapped) {
    x = exchange({ ...x, currency: cur.currency }, x.currency, fx);
    // 從換的那一刻起，匯率才開始影響它
    if (x.currency === 'USD' && !isAuto(x))
      x.liveBase = { month: addMonths(monthOf(now), -1), px: 1, qty: 0, cost: x.value, twd: x.value * fx };
  }
  let changed = !old;
  /** 等著月結的那份也要照做的事 */
  let twin: ((y: Asset) => Asset) | undefined;
  let traded = !old && !!money;
  const live = f.live;
  if (live && old && cur && !swapped && isAuto(old) && isAuto(cur) && cur.liveCode === live.code) {
    // 本來就在自動更新：價格由每天的抓價負責，這裡只改股數。只有使用者確認過的拆股和跳價例外
    const was = old.liveQty as number;
    // 表單開著的時候，別台已經確認過同一次拆股：股數、成本、價格都換算好了，不能再拆一次
    const had = (x.ops ?? []).some((o) => timesOf(o) !== 1 && !old.ops?.some((p) => p.id === o.id));
    if (had && f.sure && f.sure !== 1) {
      const c: Change = { id, to: f.qty, fix: true };
      if (Math.abs(f.qty - (x.liveQty as number)) > 1e-6) {
        const now = x;
        const d = f.qty - (x.liveQty as number);
        x = applyChange(x, c, fx, op, fxBase);
        twin = (y) => mendHeld(y, d, now, fx, op, fxBase);
      }
    } else if (f.sure && f.sure !== 1) {
      const k = f.sure;
      x = split(x, k, f.qty, op);
      // 等著月結的那份，價格也要跟著換算，不然會被當成還沒確認過
      twin = (y) => {
        const z = split(y, k, (y.liveQty ?? 0) * k, op);
        const px = (p: number | undefined) => p && p / k;
        return reprice({ ...z, livePx: px(z.livePx), ...(z.livePrev ? { livePrev: px(z.livePrev) } : {}) });
      };
    } else if (f.delta !== undefined || f.qty !== was) {
      const c: Change =
        f.delta !== undefined ? { id, add: f.delta } : f.fix ? { id, to: f.qty, fix: true } : { id, add: f.qty - was };
      const now = x;
      const d = f.qty - qtyOf(x);
      x = applyChange(x, c, fx, op, fxBase);
      if (c.fix) twin = (y) => mendHeld(y, d, now, fx, op, fxBase);
      else traded = true;
    }
    if (f.delta === undefined && f.qty !== was) delete x.liveEst;
    if (f.sure && !had) x = newPrice(x, old, live, f.sure);
    if (f.sure && f.due && !had) {
      const cash = (x.liveDue?.cash ?? 0) + f.due.per * (f.due.old ? was : (x.liveQty ?? 0));
      x.liveDue = { day: f.due.day, cash: Math.round(cash * 100) / 100 };
    }
    changed = changed || f.qty !== was || !!f.sure;
  } else if (live) {
    // 新的、剛打開自動更新的、換了代號的：整組換掉
    x = reprice({
      ...stopAuto(x),
      liveCode: live.code,
      liveQty: old ? f.qty : 0,
      livePx: live.px,
      liveDay: live.day,
      liveHeld: old ? f.qty : 0,
      ...turned(x, op),
      // 同一檔只是換了計價的幣別：股數沒有變，不用換算
      ops: cur && isAuto(cur) && cur.liveCode === live.code ? x.ops : recast(x.ops, live.px, old ? f.qty : 0),
      ...(live.prev ? { livePrev: live.prev } : {}),
      ...(live.est ? { liveEst: true } : {}),
      // 今天才加進來的，從現在的價格開始算賺賠；本來就有的，下次抓價會補上月底的
      ...(old ? {} : { liveBase: { month: addMonths(monthOf(now), -1), px: live.px, qty: 0, cost: 0, twd: 0 } }),
    });
    // 新的那幾股也是一筆買賣，和買賣紀錄同一個編號，之後才改得了、退得回去
    if (!old) x = add(x, f.qty, fx, `${op}-${id}`, { day, ...(f.paid ? { px: f.paid / f.qty } : {}) });
    changed = true;
  } else {
    const off = isAuto(x) ? { ...stopAuto(x), ...turned(x, op), ops: recast(x.ops, 1, x.value) } : x;
    // 關掉自動更新時，表單上帶的就是現在的市值：沒改過就不算重填。換了幣別的，表單上是換算過的數字
    const was = old && (old.currency === x.currency ? old.value : exchange(old, x.currency, fx).value);
    if (f.delta !== undefined) x = add(off, f.delta, fx, op);
    else x = f.qty === was ? off : put(off, f.qty, fx, false, op);
    changed = changed || x.value !== cur?.value;
  }
  if (f.dca === null || !live) delete x.liveDca;
  else if (f.dca) {
    const { day, amount, from, start } = f.dca;
    // 改日期時不能往回推，已經記過的月份不會再記一次
    x.liveDca = {
      day,
      amount,
      last: [cur?.liveDca?.last ?? '', old?.liveDca?.day === day ? '' : start].sort().pop() as string,
      ...(from ? { from } : {}),
    };
  }
  if (f.avg === null) delete x.liveAvg;
  else if (f.avg && isAuto(x)) x.liveAvg = f.avg;
  const payer = money?.src.kind === 'swap' ? money.src.with : undefined;
  if (payer && isAuto(x)) x.payer = payer;
  const spent = !old && f.paid ? { twd: f.paid * rateOf(x, fx) } : {};
  const g = traded ? logTrade(d.g, cur, x, fx, { id: `${op}-${id}`, date: day, acct: payer, ...spent }) : d.g;
  const a: AllocDoc = {
    ...d.a,
    assets: cur ? d.a.assets.map((y) => (y.id === id ? x : y)) : [...d.a.assets, x],
    categoryOrder: d.a.categoryOrder.includes(f.category) ? d.a.categoryOrder : [...d.a.categoryOrder, f.category],
    refData: changed ? touched(d.a.refData) : d.a.refData,
  };
  const go = twin;
  const n = explain(
    { g, a: go ? eachClosing(a, (y) => (y.id === id ? go(y) : y)) : a },
    money,
    old ? x.name : `新增${lead(x.name)}`,
    op,
    { acct: !live && old ? id : undefined, day }
  );
  return go ? noteFixed(n, op, d.a.assets) : n;
}
/** 移除一項。src＝裡面的錢去哪了 */
export function removeAsset(d: Books, id: string, src?: Source, wrong = false, op = uid()): Books {
  const x = d.a.assets.find((y) => y.id === id);
  if (!x) return d;
  const fx = d.a.refData.usdToTwd;
  const worth = toTwd(x, fx);
  const acct = src?.kind === 'swap' ? src.with : undefined;
  const g = src && !wrong ? logTrade(d.g, x, { ...x, liveQty: 0 }, fx, { id: `${op}-${id}`, twd: -worth, acct }) : d.g;
  // 定期定額本來從這裡扣的，改從接手的帳戶扣；沒有接手的，要處理的事會提醒他選一個
  const heir = isMoney(x) && d.a.assets.some((y) => y.id === acct && isMoney(y)) ? acct : undefined;
  const plan = (y: Asset): Asset =>
    heir && y.liveDca?.from === id ? { ...y, liveDca: { ...y.liveDca, from: heir } } : y;
  const a: AllocDoc = {
    ...d.a,
    assets: d.a.assets.filter((y) => y.id !== id).map(plan),
    removed: [...d.a.removed.slice(1 - KEEP_GONE), bury(x, fx, op)],
    refData: touched(d.a.refData),
  };
  // 根本沒有這一項：從這一期的起點就當作沒有
  if (wrong) {
    const held = waiting(d.a, () => true)
      .flatMap((l) => l.filter((y) => y.id === id))
      .pop();
    const was = held ? toTwd(held, fx) : (x.liveBase?.twd ?? worth);
    return noteFix({ g, a }, -was, `更正：沒有${lead(x.name)}`, op);
  }
  return explain({ g, a }, src ? { net: -worth, src } : undefined, `刪除${lead(x.name)}`, op);
}

/* ── 股息 ── */
/** 股息入帳：算投資賺的，不是存進來的錢。編號看是哪一次除息，兩台各記一次也只算一次 */
export function takeDividends(
  d: Books,
  list: { id: string; /** 台幣；0＝沒有這筆 */ twd: number; acct?: string }[]
): Books {
  const fx = d.a.refData.usdToTwd;
  let [g, assets, paid] = [d.g, d.a.assets, false];
  for (const y of list) {
    const x = assets.find((z) => z.id === y.id);
    if (!x?.liveDue) continue;
    const id = `div-${x.liveDue.day}-${x.id}`;
    assets = assets.map((z) => {
      if (z.id === y.acct && y.twd > 0) return shift(z, y.twd, fx, id);
      if (z !== x) return z;
      const { liveDue: _, ...rest } = z;
      return rest;
    });
    if (!(y.twd > 0) || g.trades.some((t) => t.id === id)) continue;
    const t = { id, date: today(), asset: x.id, name: x.name, qty: 0, currency: x.currency };
    const row: Trade = { ...t, twd: -Math.round(y.twd), ...(y.acct ? { acct: y.acct } : {}) };
    g = { ...g, trades: [row, ...g.trades].slice(0, KEEP_TRADES) };
    paid ||= !!y.acct;
  }
  return { g, a: { ...d.a, assets, refData: paid ? touched(d.a.refData) : d.a.refData } };
}

/* ── 調整後的成交 ── */
interface Done {
  id: string;
  /** 台幣，負的是賣 */
  twd: number;
  /** 幾股，負的是賣。手動填市值的沒有 */
  qty?: number;
}
/** 成交之後還要等的。是存著的那張：剩下沒成交的，錢進出的部分已經記了，只是帳裡互換。
    是另外試算的：存著的那張留著，只拿掉這次已經動過的那幾檔 */
function waitingOrder(had: Order | null, done: Done[], left: Order['list'], at: number | undefined): Order | null {
  if (!had || had.at === at)
    return left.length ? { at: had?.at ?? Date.now(), mode: 'rebalance', flow: 0, list: left } : null;
  const rest = had.list.filter((t) => ![...done, ...left].some((y) => y.id === t.id));
  return rest.length + left.length ? { ...had, list: [...rest, ...left] } : null;
}
/** 這張單子這一次成交的編號：兩台各按一次「成交了」只算一次。先成交一部分的，剩下的是另一個編號 */
export const orderKey = (o: Order) =>
  `ord${o.at.toString(36)}_${Math.round(o.list.reduce((s, t) => s + Math.abs(t.twd), 0)).toString(36)}`;
interface HowDone {
  /** 還沒成交、要繼續留著的 */
  left?: Order['list'];
  /** 這次成交的是哪一張單子。不是存著的那張，存著的就要留著 */
  at?: number;
  /** 哪一天成交的 */
  day?: string;
  /** 每一檔的錢從哪個帳戶進出。沒給就看上次用哪個、再看幣別 */
  acct?: (x: Asset) => string | undefined;
}
/** 照成交的結果更新：每一檔買賣多少，和外面進出的錢，都從現金進出。每一檔和它的錢是同一個編號，
    兩台各成交了其中幾檔也對得起來 */
export function applyTrades(
  d: Books,
  trades: Done[],
  flow: number,
  note: string,
  op = uid(),
  { left = [], at = d.g.order?.at, day = today(), acct = (x) => cashFor(d.a.assets, x)?.id }: HowDone = {}
): Books {
  const fx = d.a.refData.usdToTwd;
  let g = d.g;
  /** 現金不夠扣的，差的只能是外面另外付的；沒有現金帳戶可以放的，就是拿出去了。一起算進存提款，不能變成憑空賺賠的 */
  let lack = 0;
  const cashIn = (l: Asset[]) => l.reduce((s, x) => (x.category === CASH ? s + toTwd(x, fx) : s), 0);
  const go = (list: Asset[], now: boolean): Asset[] => {
    const pay = (l: Asset[], twd: number, id: string, first?: (string | undefined)[]) => {
      const n = throughCash(l, twd, fx, id, first);
      const less = cashIn(n) - cashIn(l) - twd;
      if (now && Math.abs(less) > 2) lack += less;
      return n;
    };
    // 先收錢、賣掉的，再買，現金才夠
    let assets = flow > 0 ? pay(list, flow, op) : list;
    const got = new Set<string>();
    for (const t of [...trades].sort((p, q) => p.twd - q.twd)) {
      const x = assets.find((y) => y.id === t.id);
      if (!x) continue;
      const id = `${op}-${x.id}`;
      const auto = isAuto(x) && !!t.qty;
      const px = auto ? Math.abs(t.twd / (t.qty as number)) / rateOf(x, fx) : undefined;
      const n = auto ? add(x, t.qty as number, fx, id, { px, day }) : shift(x, t.twd, fx, id, day);
      const via = acct(x);
      if (via && t.twd < 0) got.add(via);
      if (auto && now) g = logTrade(g, x, n, fx, { id, date: day, twd: t.twd, acct: via });
      assets = pay(
        assets.map((y) => (y === x ? n : y)),
        -t.twd,
        id,
        [via]
      );
    }
    // 要拿出去的，從剛剛收到錢的帳戶拿
    return flow < 0 ? pay(assets, flow, op, [...got]) : assets;
  };
  const assets = go(d.a.assets, true);
  const net = Math.round(flow + lack);
  const moved: Flow[] = Math.abs(net) < 1 ? [] : [{ id: op, date: day, amount: net, note }];
  return {
    g: {
      ...g,
      order: waitingOrder(g.order, trades, left, at),
      flows: byDate([...moved, ...g.flows]),
    },
    // 上個月成交、現在才記，那個月又還沒結：等著月結的那份也要有
    a: eachHeld({ ...d.a, assets, refData: touched(d.a.refData) }, (l, end) => (day <= end ? go(l, false) : l)),
  };
}
