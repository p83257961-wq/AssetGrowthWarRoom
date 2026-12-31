import type { Asset, Op } from './types';
import { addDays, dayOf, digits } from './format';
import { costOf, fixCostOf, fixOf, twdOf } from './ops';
import { isAuto, qtyOf, reprice } from './qty';
import { okDay, type Quote } from './source';
import { marketOf, type Market } from './ticker';

/* 自動更新：市值＝股數 × 最近收盤價（基金是單位數 × 淨值）。
   所有會寫進價格的地方都要先過「看起來對不對」這一關，不對就停下來問，不自己決定 */

const DAY = 864e5;

/** 市值被別的地方直接改過、和股數 × 價格對不上：以市值為準，把股數換算過來。at＝什麼時候改的 */
export function adoptValue(a: Asset, at?: number): Asset {
  if (!isAuto(a) || !a.livePx) return a;
  const calc = (a.liveQty as number) * a.livePx;
  if (Math.abs(a.value - calc) <= Math.max(1, calc * 0.002)) return a;
  const liveQty = sharesFrom(a.value, a.livePx, marketOf(a));
  if (!liveQty) return stopAuto(a);
  // 差的那些當作買賣，用手上的收盤價算進這個月的成本
  const b = a.liveBase;
  const more = (liveQty - (a.liveQty as number)) * a.livePx;
  const base = b && b.cost > 0 ? { liveBase: { ...b, cost: b.cost + more, twd: b.twd + (more * b.twd) / b.cost } } : {};
  // 編號和時間都從內容來：每次讀到的結果一樣，才不會一直以為有改動
  const op = { id: `v${a.value}`, d: liveQty - (a.liveQty as number), to: liveQty, ...(at ? { w: at } : {}) };
  return { ...a, ...base, liveQty, liveEst: true, ops: [...(a.ops ?? []), op] };
}
/** 跟自動更新有關的欄位全部拿掉，市值留在最後的數字 */
export const stopAuto = (a: Asset): Asset =>
  Object.fromEntries(Object.entries(a).filter(([k]) => !/^(live[A-Z]|ops$)/.test(k))) as unknown as Asset;

export interface OddPrice {
  id: string;
  name: string;
  /** 上次的價格；0＝第一次抓，對不上的是股數 */
  from: number;
  to: number;
  /** 看起來是拆股或配股：股數要乘幾倍 */
  split?: number;
  /** 配過股，不知道多了幾股 */
  bonus?: boolean;
  /** 等他確認的這段時間除過息：一股配多少（扣掉大概的稅）。old＝拆股之前配的，照原本的股數算 */
  due?: { day: string; per: number; old?: boolean };
}
/** 第一次抓到價格，和原本記的市值差多少就要問：多半是股數打錯，或挑錯基金級別 */
export const FIRST = 0.15;
/** 價格不能直接套用，要先請使用者確認。第一次跟手上的市值比；之後看是不是拆股、有沒有突然斷開；
    來源沒有上次那天的資料、比不出來時，才用差幾倍來猜 */
function isOdd(a: Asset, q: Quote): boolean {
  if (!a.livePx) return a.value > 0 && Math.abs(((a.liveQty ?? 0) * q.px) / a.value - 1) > FIRST;
  if (q.split || q.jump || q.bonus) return true;
  if (q.checked) return false;
  const r = q.px / a.livePx;
  const gap = a.liveDay ? (Date.parse(q.day) - Date.parse(a.liveDay)) / DAY : 0;
  return gap > 60 ? r < 0.52 || r > 1.95 : r < 0.62 || r > 1.6;
}
/** 月底價、扣款日價也要過同一關 */
const oddThen = (a: Asset, q: Quote) =>
  !!q.split ||
  !!q.jump ||
  !!q.bonus ||
  (!q.checked && !!a.livePx && !!q.then && (q.then / a.livePx < 0.62 || q.then / a.livePx > 1.6));
/** 匯率一次差這麼多，多半是來源給錯 */
export const oddRate = (from: number, to: number) => from > 0 && Math.abs(to / from - 1) > 0.08;

/* ── 過去某一天的價格 ── */
/** 台灣固定放假、日期不會變的 */
const HOLIDAY = /-(01-01|02-28|04-04|05-01|10-10)$/;
const off = (d: string) => [0, 6].includes(new Date(d).getUTCDay()) || HOLIDAY.test(d);
/** 那天或之後（之前）第一個上班日 */
const workday = (day: string, step: 1 | -1) => {
  let d = day;
  while (off(d)) d = addDays(d, step);
  return d;
};
/** 手上知道的每一天淨值，舊到新。來源沒寫前一筆是哪天的，當成前一個上班日 */
function navs(a: Asset, q: Quote): [string, number][] {
  const m = new Map<string, number>();
  if (q.prev && !q.past) m.set(workday(addDays(q.day, -1), -1), q.prev);
  if (a.livePx && a.liveDay) m.set(a.liveDay, a.livePx);
  for (const [d, px] of q.past ?? []) m.set(d, px);
  m.set(q.day, q.px);
  return [...m].sort(([x], [y]) => x.localeCompare(y));
}
export interface Priced {
  px: number;
  /** 用的是哪一天的 */
  day?: string;
  /** 查不到該用的那一天，用最接近的代替 */
  near?: boolean;
}
/** 月底那天的價格。null＝還沒定案，等下次再試 */
export function priceThen(a: Asset, q: Quote | undefined, day: string): Priced | null {
  if (!q) return null;
  if (marketOf(a) !== 'fund') return q.then && q.sure && !oddThen(a, q) ? { px: q.then, day: q.thenDay } : null;
  if ((a.livePx && isOdd(a, q)) || q.day < day) return null;
  // 月底遇到假日，那個月最後的淨值是前一個上班日的，不能拿下個月第一天的來用
  const list = navs(a, q);
  const want = workday(day, -1);
  const hit = list.filter(([d]) => d <= day).pop();
  if (hit && hit[0] >= want) return { px: hit[1], day: hit[0] };
  // 太久沒打開，那幾天的淨值查不到了：用最接近的，並寫明是哪天的
  const gap = ([d]: [string, number]) => Math.abs(Date.parse(d) - Date.parse(want));
  const best = [...list].sort((x, y) => gap(x) - gap(y))[0];
  return { px: best[1], day: best[0], near: true };
}
/** 扣款日的成交價：遇到假日就是下一個交易日。null＝還沒定案 */
export function priceNext(a: Asset, q: Quote | undefined, day: string): Priced | null {
  if (!q) return null;
  if (marketOf(a) !== 'fund') return q.then && q.sure && !oddThen(a, q) ? { px: q.then, day: q.thenDay } : null;
  if (isOdd(a, q)) return null;
  const hit = navs(a, q).find(([d]) => d >= day);
  return hit ? { px: hit[1], day: hit[0], ...(hit[0] > workday(day, 1) ? { near: true } : {}) } : null;
}

/* ── 套用 ── */
/** 美國對外國人的股息先扣三成 */
const TAX = 0.3;
interface Apply {
  /** 現在的匯率 */
  fx: number;
  /** 上個月，和那個月底的匯率。沒給就不記月底價 */
  last?: string;
  fxEnd?: number;
  /** 月底那天的持倉。換月之後才買賣的，不能算成月底就有 */
  held?: Asset[];
}
const endOfMonth = (m: string) => dayOf(new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0));
/** 這個月從哪裡算起：月底價定案了就用它，還沒就先用那個月最後看到的，等定案再補正 */
function baseOf(a: Asset, q: Quote, o: Apply): Asset['liveBase'] {
  if (!o.last) return a.liveBase;
  const b = a.liveBase?.month === o.last ? a.liveBase : undefined;
  if (b && !b.est) return b;
  const end = endOfMonth(o.last);
  const sure = priceThen(a, q, end);
  const seen = q.day <= end ? q.px : a.liveDay?.startsWith(o.last) ? a.livePx : undefined;
  const px = sure ? sure.px / (q.cut ?? 1) : (b?.px ?? seen);
  if (!px) return undefined;
  const usd = a.currency === 'USD';
  const rate = usd ? (o.fxEnd ?? o.fx) : 1;
  const est = sure ? (sure.near && sure.day ? { near: sure.day } : {}) : { est: true };
  if (b) {
    const move = b.qty * (px - b.px);
    return { month: b.month, px, qty: b.qty, cost: b.cost + move, twd: b.twd + move * rate, ...est };
  }
  const now = a.liveQty as number;
  const held = o.held?.find((x) => x.id === a.id && isAuto(x));
  const was = held?.liveQty ?? now;
  // 換月之後才買賣的，用當時真的花的錢算成本；沒有逐筆記的，用最近的價格估
  const more = laterCost(held, a) ?? {
    cost: (now - was) * (a.livePx ?? px),
    twd: (now - was) * (a.livePx ?? px) * (usd ? o.fx : 1),
  };
  return { month: o.last, px, qty: was, cost: was * px + more.cost, twd: was * px * rate + more.twd, ...est };
}
/** 月底那份之後又買賣了哪幾次，一共花了多少。逐筆記的和股數對不起來就是 null */
export function laterCost(held: Asset | undefined, a: Asset): { cost: number; twd: number } | null {
  if (!held) return null;
  const ops = (a.ops ?? []).filter((o) => !held.ops?.some((p) => p.id === o.id));
  if (Math.abs(qtyOf(held) + ops.reduce((s, o) => s + o.d, 0) - qtyOf(a)) >= 0.01) return null;
  // 月底沒有、之後才更正多出來的（月底那份沒有跟著改），也要算進成本，不然會變成憑空賺的
  const sum = (of: (o: Op) => number) => ops.reduce((s, o) => s + of(o), 0);
  return { cost: sum((o) => costOf(o) + fixCostOf(o)), twd: sum((o) => twdOf(o) + fixOf(o)) };
}
/** 美元現金沒有價格，但匯率會動到它：一樣記下月底有多少、之後進出多少 */
export function baseCash(assets: Asset[], o: Required<Pick<Apply, 'fx' | 'last' | 'fxEnd'>> & Apply): Asset[] {
  let changed = false;
  const next = assets.map((a) => {
    if (a.currency !== 'USD' || isAuto(a) || a.liveBase?.month === o.last) return a;
    changed = true;
    const held = o.held?.find((x) => x.id === a.id && x.currency === a.currency);
    const was = held?.value ?? a.value;
    // 之後的進出，有逐筆記的用當時的匯率
    const more = laterCost(held, a)?.twd ?? (a.value - was) * o.fx;
    return { ...a, liveBase: { month: o.last, px: 1, qty: was, cost: a.value, twd: was * o.fxEnd + more } };
  });
  return changed ? next : assets;
}
/** 月底匯率定案了，把美元標的的台幣成本補正 */
export const refix = (assets: Asset[], last: string, from: number, to: number): Asset[] =>
  from === to
    ? assets
    : assets.map((a) =>
        a.currency === 'USD' && a.liveBase?.month === last
          ? { ...a, liveBase: { ...a.liveBase, twd: a.liveBase.twd + a.liveBase.qty * a.liveBase.px * (to - from) } }
          : a
      );

/** 把抓到的價格套進持倉。回傳新的清單、有問題的標的、以及到底有沒有變 */
export function applyQuotes(
  assets: Asset[],
  got: Map<string, Quote>,
  o: Apply
): { assets: Asset[]; odd: OddPrice[]; changed: boolean } {
  const odd: OddPrice[] = [];
  let changed = false;
  const next = assets.map((a) => {
    const q = got.get(a.id);
    const was = a.liveDay && okDay(a.liveDay) ? a.liveDay : '';
    if (!q || !isAuto(a) || (q.code && q.code !== a.liveCode) || !okDay(q.day) || q.day < was) return a;
    const keep = marketOf(a) === 'us' ? 1 - TAX : 1;
    if (isOdd(a, q)) {
      const { split, bonus, div, cutDay } = q;
      const due =
        div && was ? { day: div.day, per: div.per * keep, ...(cutDay && div.day < cutDay ? { old: true } : {}) } : null;
      odd.push({
        id: a.id,
        name: a.name,
        from: a.livePx ?? 0,
        to: q.px,
        ...(split ? { split } : {}),
        ...(bonus ? { bonus } : {}),
        ...(due ? { due } : {}),
      });
      return a;
    }
    const liveBase = baseOf(a, q, o);
    if (a.livePx === q.px && a.liveDay === q.day && JSON.stringify(liveBase) === JSON.stringify(a.liveBase)) return a;
    changed = true;
    const { livePrev: _p, liveBase: _b, ...rest } = a;
    const qty = a.liveQty as number;
    return reprice({
      ...rest,
      livePx: q.px,
      liveDay: q.day,
      // 新的一天：這時手上有幾股，漲跌就算幾股的
      liveHeld: q.day !== a.liveDay ? qty : (a.liveHeld ?? qty),
      ...(q.prev ? { livePrev: q.prev } : {}),
      ...(liveBase ? { liveBase } : {}),
      ...(q.div && was
        ? {
            liveDue: {
              day: q.div.day,
              cash: Math.round(((a.liveDue?.cash ?? 0) + qty * q.div.per * keep) * 100) / 100,
            },
          }
        : {}),
    });
  });
  return { assets: changed ? next : assets, odd, changed };
}

/** 反推股數：市值 ÷ 那天的價格。加密貨幣留 6 位，股票留 4 位 */
export function sharesFrom(value: number, px: number, market: Market | null): number {
  if (!(value > 0) || !(px > 0)) return 0;
  const k = market === 'coin' ? 1e6 : 1e4;
  return Math.round((value / px) * k) / k;
}
export const sharesText = (n: number) => digits(n, n >= 1000 ? 2 : n >= 1 ? 4 : 6);
export const priceText = (n: number) => digits(n, n < 1 ? 6 : n < 10 ? 4 : 2, n < 1000 ? 2 : 0);
/** 2026-12-22 → 12/22 */
export const dayText = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 「美股 12/22，台股 12/23，基金 12/21–12/23，Bitcoin 12/24」。收盤日不同天要分開寫才不會誤會 */
export function closeText(assets: Asset[]): string {
  const span = new Map<string, [string, string]>();
  const coins = assets.filter((a) => isAuto(a) && marketOf(a) === 'coin');
  const label: Record<Market, string> = {
    us: '美股',
    tw: '台股',
    fund: '基金',
    coin: coins.length === 1 ? coins[0].name : '虛擬貨幣',
  };
  for (const m of ['us', 'tw', 'fund', 'coin'] as const)
    for (const a of assets) {
      if (!isAuto(a) || marketOf(a) !== m || !a.liveDay) continue;
      const [lo, hi] = span.get(label[m]) ?? [a.liveDay, a.liveDay];
      span.set(label[m], [a.liveDay < lo ? a.liveDay : lo, a.liveDay > hi ? a.liveDay : hi]);
    }
  const days = new Map<string, string[]>();
  for (const [name, [lo, hi]] of span) {
    const t = lo === hi ? dayText(hi) : `${dayText(lo)}–${dayText(hi)}`;
    days.set(t, [...(days.get(t) ?? []), name]);
  }
  return [...days].map(([t, names]) => `${names.join('、')} ${t}`).join('，');
}

/** 價格停住沒動的標的。台股遇到農曆年會連休一週以上，標準放寬一點 */
const REST: Record<Market, number> = { us: 5, tw: 12, fund: 8, coin: 2 };
export function staleAssets(assets: Asset[], now: Date): Asset[] {
  const autos = assets.filter((a) => isAuto(a) && a.liveDay);
  const newest: Partial<Record<Market, string>> = {};
  for (const a of autos) {
    const m = marketOf(a) as Market;
    if (!newest[m] || (a.liveDay as string) > (newest[m] as string)) newest[m] = a.liveDay;
  }
  return autos.filter((a) => {
    const m = marketOf(a) as Market;
    const day = Date.parse(a.liveDay as string);
    // 整個市場都沒動可能是連假；同市場別檔有新價格、只有它沒有，就是這一檔的問題
    return (
      now.getTime() - day > (REST[m] + 1) * DAY || (m !== 'fund' && Date.parse(newest[m] as string) - day > 4 * DAY)
    );
  });
}

interface DayMove {
  /** 台幣，不含匯率 */
  change: number;
  pct: number;
  /** 算進去的是哪幾檔 */
  from: Asset[];
  /** 市場休市或來源停住、好幾天沒有新收盤價的：舊的漲跌不能一直重複算，所以沒算進去 */
  idle: Asset[];
  /** 每一檔影響多少，大的在前面 */
  parts: { id: string; name: string; twd: number; pct: number }[];
}
/** 收盤價公布後，中間又過了幾個上班日還沒有新的，就不算「最近一天」。來源本來就會慢一點，美股一天、基金兩天 */
const LATE: Record<Market, number> = { us: 2, tw: 1, fund: 3, coin: 1 };
const isFresh = (a: Asset, today: string) => {
  const m = marketOf(a) as Market;
  let n = 0;
  for (let d = addDays(a.liveDay as string, 1); d < today && n <= 9; d = addDays(d, 1))
    if (m === 'coin' || ![0, 6].includes(new Date(d).getUTCDay())) n++;
  return n <= LATE[m];
};
/** 最近一個交易日漲跌多少：那天手上有幾股就算幾股，收盤後才買賣的不算。
    added＝那天之後又放進來的錢，不能算進分母 */
export function dayMove(
  assets: Asset[],
  fx: number,
  total: number,
  now: Date,
  added: (day: string) => number = () => 0
): DayMove | null {
  const today = dayOf(now);
  /** 今天才賣光的：最近那一天還拿在手上，漲跌也有它的份 */
  const sold = (a: Asset) =>
    !(a.value > 0) &&
    (a.liveHeld ?? 0) > 0 &&
    !!a.ops?.some((o) => !o.off && !o.fix && o.d < 0 && dayOf(new Date(o.w ?? 0)) === today);
  const priced = assets.filter((a) => isAuto(a) && (a.value > 0 || sold(a)) && a.livePx && a.livePrev && a.liveDay);
  const from = priced.filter((a) => isFresh(a, today));
  if (!from.length) return null;
  const parts = from
    .map((a) => {
      const [px, was] = [a.livePx as number, a.livePrev as number];
      const twd = (a.liveHeld ?? (a.liveQty as number)) * (px - was) * (a.currency === 'USD' ? fx : 1);
      return { id: a.id, name: a.name, twd, pct: (px / was - 1) * 100 };
    })
    .sort((x, y) => Math.abs(y.twd) - Math.abs(x.twd));
  const change = parts.reduce((s, x) => s + x.twd, 0);
  // 虛擬貨幣的收盤日永遠是今天，看它的話，今天的存提款就扣不掉
  const stocks = from.filter((a) => marketOf(a) !== 'coin');
  const latest = (stocks.length ? stocks : from).reduce((d, a) => ((a.liveDay as string) > d ? a.liveDay! : d), '');
  const before = total - change - added(latest);
  const idle = priced.filter((a) => a.value > 0 && !from.includes(a));
  return { change, pct: before > 0 ? (change / before) * 100 : 0, from, idle, parts };
}

/** 解析股數。小數可以很多位（金額的解析只留兩位），也看得懂「2張」「2張300股」和 +10、-16 */
export function parseShares(raw: string, base = 0): number | null {
  const s = raw
    .replace(/[０-９．，＋－]/g, (c) => '0123456789.,+-'['０１２３４５６７８９．，＋－'.indexOf(c)])
    .replace(/[\u2212–—]/g, '-')
    .replace(/單位|[,\s股顆]/g, '')
    .replace(/(\d*\.?\d+)張(?=\d)/g, (_, n) => `${Number(n) * 1000}+`)
    .replace(/(\d*\.?\d+)張/g, (_, n) => String(Number(n) * 1000));
  if (/^\d+\.$/.test(s)) return Number(s);
  if (!/^[+-]?\d*\.?\d+([+-]\d*\.?\d+)*$/.test(s)) return null;
  const sum = (s.match(/[+-]?\d*\.?\d+/g) ?? []).reduce((t, x) => t + Number(x), /^[+-]/.test(s) ? base : 0);
  return Math.round(sum * 1e8) / 1e8;
}
