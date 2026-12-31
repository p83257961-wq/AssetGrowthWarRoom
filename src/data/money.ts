import { CASH, type AllocDoc, type Asset, type MonthPart, type Trade } from './types';
import { fromTwd, toTwd } from './alloc';
import { cashFor, isCashLike, mainCash } from './close';
import { add, isAuto } from './qty';

/* 錢不會憑空出現：現金變多、股數變多，一定是外面放進來的，或是帳裡別的地方換來的。
   只有分清楚，報酬率才不會把存錢當成賺錢 */

/** flow＝外面進出，swap＝帳裡互換，gain＝股息、利息、手續費（算投資賺賠的） */
export type Move = 'flow' | 'swap' | 'gain';
export interface Source {
  kind: Move;
  /** 互換的另一邊是哪一檔；空的表示已經自己改好了 */
  with?: string;
}
/** 小於這個金額就不停下來問，用最可能的答案、寫一行說明 */
export const ASK = 10000;

const rate = (a: Asset, fx: number) => (a.currency === 'USD' ? fx : 1);
/** 把一筆台幣加到某一檔上：現金改餘額，自動更新的改股數 */
export const shift = (a: Asset, twd: number, fx: number, id?: string, day?: string): Asset =>
  isAuto(a) && a.livePx
    ? add(a, twd / (a.livePx * rate(a, fx)), fx, id, { day })
    : add(a, fromTwd(twd, a.currency, fx), fx, id);
/** net＝這次改動多出來的錢（台幣，負的是少掉的）。互換就從另一邊扣回來，總資產不變 */
export const settle = (assets: Asset[], net: number, s: Source, fx: number, id?: string, day?: string): Asset[] =>
  s.kind === 'swap' && s.with ? assets.map((x) => (x.id === s.with ? shift(x, -net, fx, id, day) : x)) : assets;

/** 現金進出一筆：先用 first 這幾個帳戶，再來是主要的，還不夠再扣別的。進來的只放第一個 */
export function throughCash(
  list: Asset[],
  twd: number,
  fx: number,
  id: string,
  first: (string | undefined)[] = []
): Asset[] {
  const want = [...first, mainCash(list)?.id];
  const rank = (x: Asset) => (want.includes(x.id) ? want.indexOf(x.id) : want.length);
  const cash = list.filter((q) => q.category === CASH).sort((p, q) => rank(p) - rank(q) || toTwd(q, fx) - toTwd(p, fx));
  if (twd >= 0) return list.map((x) => (x === cash[0] ? shift(x, twd, fx, id) : x));
  let need = -twd;
  const take = new Map<string, number>();
  for (const x of cash) {
    const n = Math.min(need, toTwd(x, fx));
    if (n > 0) take.set(x.id, n);
    need -= n;
  }
  return list.map((x) => (take.has(x.id) ? shift(x, -(take.get(x.id) as number), fx, id) : x));
}

export interface Net {
  /** 現金的餘額變化 */
  cash: number;
  /** 股數變化 × 價格 */
  trade: number;
  /** 手動填市值的投資變了多少：可能是漲跌，也可能是買賣 */
  other: number;
}
/** 這次改動裡，錢動了多少（台幣） */
export function netOf(before: Asset[], after: Asset[], fx: number): Net {
  const old = new Map(before.map((x) => [x.id, x]));
  const net = { cash: 0, trade: 0, other: 0 };
  for (const x of after) {
    const o = old.get(x.id);
    const diff = toTwd(x, fx) - (o ? toTwd(o, fx) : 0);
    if (isCashLike(x)) net.cash += diff;
    else if (o && isAuto(o)) net.trade += ((x.liveQty ?? 0) - (o.liveQty as number)) * (o.livePx ?? 0) * rate(x, fx);
    else net.other += diff;
  }
  return net;
}

/** 有一筆錢要弄清楚來去 */
export interface Need {
  /** 多出來的錢（台幣），負的是少掉的 */
  net: number;
  /** trade＝買賣，cash＝現金自己變了，both＝買賣和餘額都改了、兜不攏的差額 */
  kind: 'trade' | 'cash' | 'both';
  /** 最可能的答案 */
  first: Source;
  /** 帳裡互換的話，另一邊可以選哪些 */
  list: Asset[];
  /** 手動的投資也一起改了：可能兩邊都已經改好 */
  done: boolean;
}
/** skip＝這次已經改過的，不能再當另一邊；by＝買賣的是哪一檔；
    recent＝最近幾天經過這個帳戶買賣了多少錢：餘額差一點點，多半是手續費和稅 */
export function needOf(assets: Asset[], n: Net, fx: number, skip: string[] = [], by?: Asset, recent = 0): Need | null {
  const net = n.cash + n.trade;
  const kind = Math.abs(n.trade) < 1 ? 'cash' : Math.abs(n.cash) < 1 ? 'trade' : 'both';
  // 買賣和餘額剛好對得起來，就沒什麼好問的
  if (Math.abs(net) < (kind === 'both' ? 100 : 1)) return null;
  const rest = assets.filter((x) => !skip.includes(x.id));
  // 錢多出來（買了東西、或賣掉投資換成現金），另一邊要付得起才算
  const enough = (x: Asset) => net < 0 || toTwd(x, fx) >= net * 0.999;
  const list = rest.filter((x) => isCashLike(x) === (kind === 'trade') && enough(x));
  const done =
    kind === 'cash' && Math.sign(n.cash) !== Math.sign(n.other) && Math.abs(n.other) >= Math.abs(n.cash) * 0.5;
  const base = { net, kind, list, done } as const;
  if (kind === 'trade') {
    const pick = [cashFor(rest, by), ...[...list].sort((p, q) => toTwd(q, fx) - toTwd(p, fx))].find(
      (x) => x && list.includes(x)
    );
    return { ...base, first: pick ? { kind: 'swap', with: pick.id } : { kind: 'flow' } };
  }
  // 賣了股票、餘額也改了，差一點點：手續費和稅
  if (kind === 'both')
    return {
      ...base,
      list: [],
      first: {
        kind: Math.sign(n.trade) !== Math.sign(n.cash) && Math.abs(net) <= Math.abs(n.trade) * 0.1 ? 'gain' : 'flow',
      },
    };
  if (done) return { ...base, first: { kind: 'swap', with: '' } };
  // 多出來的錢和還沒入帳的股息差不多，或只多一點點：股息、利息
  const due = assets.reduce((s, x) => s + (x.liveDue ? x.liveDue.cash * rate(x, fx) : 0), 0);
  const fee = Math.abs(net) <= recent * 0.02;
  const gain = fee || (net > 0 && (net < 1000 || (due > 0 && net > due * 0.5 && net < due * 1.6)));
  return { ...base, first: { kind: gain ? 'gain' : 'flow' } };
}

interface Part {
  key: string;
  name: string;
  category: string;
  /** 影響多少台幣，不含匯率 */
  twd: number;
  /** 價格漲跌 % */
  pct?: number;
  /** 查不到月底那天的淨值，是從哪一天算起的 */
  from?: string;
}
/** 留在月結裡的樣子 */
export const partsIn = (m: Moves | null): MonthPart[] | undefined =>
  m?.parts.map((p) => ({ id: p.key, name: p.name, twd: Math.round(p.twd), ...(p.from ? { from: p.from } : {}) }));
interface Moves {
  /** 每一檔的漲跌，照影響大小排；匯率也是其中一列（key 是 fx） */
  parts: Part[];
  /** 從哪個月底算起 */
  from: string;
  /** 有幾檔算得出來 */
  known: number;
  /** 匯率造成的部分 */
  fx: number;
}
/** 那個月每一檔入帳了多少股息（台幣） */
export const dividendsIn = (trades: Trade[], month: string): Map<string, { name: string; twd: number }> => {
  const out = new Map<string, { name: string; twd: number }>();
  for (const t of trades)
    if (!t.qty && t.date.startsWith(month))
      out.set(t.asset, { name: t.name, twd: (out.get(t.asset)?.twd ?? 0) - t.twd });
  return out;
};
/** 這個月每一檔賺賠多少：現在的市值 − 成本（上個月底的市值，加上這個月買的、減掉賣的），再加上這個月入帳的股息 */
export function monthMoves(
  a: Pick<AllocDoc, 'assets' | 'refData'>,
  last: string,
  dividends: ReturnType<typeof dividendsIn> = new Map()
): Moves | null {
  const fx = a.refData.usdToTwd;
  const mine = a.assets.filter((x) => x.liveBase?.month === last);
  const autos = mine.filter(isAuto);
  if (!autos.length) return null;
  // 匯率動到所有美元資產，現金也算
  let swing = mine.reduce((s, x) => s + x.liveBase!.cost * rate(x, fx) - x.liveBase!.twd, 0);
  const was = a.refData.fxBase?.month === last ? a.refData.fxBase.rate : fx;
  for (const x of a.assets) if (x.currency === 'USD' && x.liveBase?.month !== last) swing += x.value * (fx - was);
  const parts = autos
    .map((x): Part => {
      const b = x.liveBase!;
      return {
        key: x.id,
        name: x.name,
        category: x.category,
        twd: (x.value - b.cost) * rate(x, fx) + (dividends.get(x.id)?.twd ?? 0),
        ...(x.livePx ? { pct: (x.livePx / b.px - 1) * 100 } : {}),
        ...(b.near ? { from: b.near } : {}),
      };
    })
    // 這個月賣光、也沒影響的不用列
    .filter((p) => Math.abs(p.twd) >= 0.5 || a.assets.some((x) => x.id === p.key && x.value > 0));
  // 配完息就賣掉、已經不在帳裡的
  for (const [key, d] of dividends)
    if (!a.assets.some((x) => x.id === key)) parts.push({ key, name: d.name, category: '', twd: d.twd });
  if (Math.abs(swing) >= 0.5)
    parts.push({ key: 'fx', name: '美元匯率', category: '', twd: swing, pct: (fx / was - 1) * 100 });
  parts.sort((p, q) => Math.abs(q.twd) - Math.abs(p.twd));
  return { parts, from: last, known: autos.length, fx: swing };
}
