import type { Asset } from './types';
import { toTwd } from './alloc';
import { applyChange, type Change } from './edit';
import { digits, gap, lead, monthName, native, parseAmount, secret, today, ymdOf } from './format';
import { netOf, type Net } from './money';
import { isAuto } from './qty';
import { parseShares, sharesText } from './quotes';
import { unitOf } from './ticker';

/* 「記一筆」：把每一格打的字變成一筆改動。看不出是買、是賣、還是總數的，一律問，不猜 */

export type How = 'buy' | 'sell' | 'total';
export interface Entry {
  /** 打的數字（不含正負） */
  n: number;
  how?: How;
  change?: Change;
  /** 只打了股數，還沒說是買、賣、還是現在的總數 */
  ask?: boolean;
  /** 全部賣掉：填 0，或賣的剛好是全部 */
  all?: boolean;
  /** 打的就是 0：不用再問是買是賣 */
  zero?: boolean;
  bad?: string;
}
const SIGN = /^[+\-−＋－]/;
/** 只打了一個加號或減號，數字還沒打 */
const LONE = /^[+\-−＋－]$/;
const LOST = '的數字看不懂，寫法像 12.5 萬、30000、+5000';
const LOST_QTY = '的股數看不懂，寫法像 10、+10、−3.5';
const rate = (x: Asset, fx: number) => (x.currency === 'USD' ? fx : 1);

/** 現金和手動填的：打的是新的餘額；開頭有 + − 的是加減 */
function readBalance(x: Asset, s: string): Entry {
  const n = parseAmount(s, x.value);
  const signed = SIGN.test(s);
  if (n === null) return { n: 0, bad: LOST };
  if (n < 0) return { n, bad: signed ? `只有 ${secret(digits(x.value, 2))}，不夠扣` : '的餘額不能是負的' };
  if (n === x.value) return { n };
  return { n, change: signed ? { id: x.id, add: n - x.value } : { id: x.id, to: n } };
}
/** 自動更新的：打的是股數。how＝使用者選的；paid＝實際花了（拿回）多少原幣，沒填就用那天的收盤價 each，再沒有用最近的 */
function readShares(x: Asset, s: string, fx: number, how?: How, paid = '', each?: number): Entry {
  const k = parseShares(s, 0);
  const q = x.liveQty as number;
  if (k === null) return { n: 0, bad: LOST_QTY };
  const n = Math.abs(k);
  // 填 0 只可能是賣光了
  if (!n && !how) return q > 0 ? { ...sold(x, q, fx, paid, each), all: true, zero: true } : { n };
  const mode = how ?? (SIGN.test(s) ? (k < 0 ? 'sell' : 'buy') : undefined);
  if (!mode) return n === q ? { n } : { n, ask: true };
  if (mode === 'sell' && n > q + 1e-9)
    return { n, how: mode, bad: `只有 ${secret(sharesText(q))}\u00a0${unitOf(x)}，不夠賣` };
  if (mode === 'sell' && q > 0 && Math.abs(n - q) < 1e-9) return { ...sold(x, q, fx, paid, each), all: true };
  const add = mode === 'buy' ? n : mode === 'sell' ? -n : n - q;
  if (!add) return { n, how: mode };
  // 股數本來是推算的，改成確切的數字不是買賣
  if (mode === 'total' && x.liveEst) return { n, how: mode, change: { id: x.id, to: n, fix: true } };
  return traded(x, n, add, mode, fx, paid, each);
}
/** 一筆買賣。有填實際成交金額的照實際的算 */
function traded(x: Asset, n: number, add: number, how: How, fx: number, paid: string, each?: number): Entry {
  const cost = paid.trim() ? parseAmount(paid) : each && Math.abs(add) * each;
  if (cost === null || (cost !== undefined && cost <= 0)) return { n, how, bad: '的成交金額看不懂，寫法像 3500、6 萬' };
  return { n, how, change: { id: x.id, add, ...(cost ? { paid: cost * rate(x, fx) } : {}) } };
}
const sold = (x: Asset, q: number, fx: number, paid: string, each?: number) => traded(x, q, -q, 'sell', fx, paid, each);
export function readEntry(x: Asset, raw: string, fx: number, how?: How, paid?: string, each?: number): Entry {
  const s = raw.trim();
  if (!s || LONE.test(s)) return { n: 0 };
  return isAuto(x) ? readShares(x, s, fx, how, paid, each) : readBalance(x, s);
}

/** 這次改動裡，錢動了多少。更正股數不算；有填實際成交金額的照實際的算 */
export function netOfChanges(assets: Asset[], list: Change[], fx: number): Net {
  const real = list.filter((c) => !c.fix);
  const net = netOf(
    assets,
    assets.map((x) => {
      const c = real.find((y) => y.id === x.id);
      return c ? applyChange(x, c, fx, 'try') : x;
    }),
    fx
  );
  for (const c of real) {
    const x = assets.find((y) => y.id === c.id);
    if (!c.paid || !c.add || !x) continue;
    net.trade += Math.sign(c.add) * c.paid - c.add * (x.livePx ?? 0) * rate(x, fx);
  }
  return net;
}

/** 變動大到值得再看一眼：和原本差三成以上，而且不是小錢 */
export function bigChange(x: Asset, next: Asset, fx: number): number | null {
  const was = toTwd(x, fx);
  const d = toTwd(next, fx) - was;
  return was > 0 && Math.abs(d) >= 10000 && Math.abs(d / was) > 0.3 ? (d / was) * 100 : null;
}

/** 存好之後，用一句話說做了什麼。now＝存好之後的整份持倉：同一次可能又存錢又買股票，餘額要寫最後剩多少 */
export function tellEntries(list: { x: Asset; e: Entry }[], now: Asset[]): string {
  const one = ({ x, e }: { x: Asset; e: Entry }) => {
    const c = e.change as Change;
    if (!isAuto(x))
      return `${gap(x.name)}變成 ${secret(native(now.find((y) => y.id === x.id)?.value ?? e.n, x.currency))}`;
    if (c.fix) return `${gap(x.name)}更正成 ${secret(sharesText(e.n))}\u00a0${unitOf(x)}`;
    const add = c.add as number;
    if (e.all) return `賣光${lead(x.name)}`;
    return `${gap(x.name)}${add > 0 ? '買' : '賣'} ${secret(sharesText(Math.abs(add)))}\u00a0${unitOf(x)}`;
  };
  return `${list.slice(0, 2).map(one).join('、')}${list.length > 2 ? `，共 ${list.length} 項` : ''}`;
}

/** 補記的日期還沒到 */
export const TOO_SOON = '日期還沒到，選今天或更早的';
/** 補記的那天所在的月份已經結了：數字定了，股數和錢只能從現在算 */
export function closedNote(date: string): string {
  const now = today();
  const y = Number(now.slice(0, 4));
  const when = date.slice(0, 7) === now.slice(0, 7) ? '下一次月結' : '這個月';
  return `${monthName(date.slice(0, 7), y)}已經月結，數字不會變。這筆寫 ${ymdOf(date, y)}，但算在${when}`;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s()（）·.\-_/]/g, '');
/** 「名稱 數字」一行一個。對不到的、兩行都像同一個帳戶的不亂猜，列出來讓使用者自己填 */
export function matchLines(text: string, assets: Asset[]): { hits: Record<string, string>; misses: string[] } {
  const lines = text
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(
        /^(.*?)[\s:：,，\t]+(?:NT\$|US\$|\$|TWD|USD)?\s*([\d,]+(?:\.\d+)?)\s*([萬億]?)\s*(?:元|TWD|USD)?$/i
      );
      const name = m ? norm(m[1]) : '';
      const n = m ? m[2] + m[3] : '';
      if (!m || !name || parseAmount(n) === null) return { s };
      const same = assets.filter((a) => norm(a.name) === name);
      const near = assets.filter((a) => norm(a.name) && (norm(a.name).includes(name) || name.includes(norm(a.name))));
      const hit = same.length === 1 ? same[0] : near.length === 1 ? near[0] : undefined;
      return { s, n, id: hit?.id, exact: same.length === 1 };
    });
  const hits: Record<string, string> = {};
  const misses: string[] = [];
  for (const x of lines) {
    const rivals = lines.filter((y) => y !== x && y.id && y.id === x.id);
    const clear = x.id && (!rivals.length || (x.exact && !rivals.some((y) => y.exact)));
    if (x.id && x.n && clear) hits[x.id] = x.n;
    else misses.push(x.s);
  }
  return { hits, misses };
}
