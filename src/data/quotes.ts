import type { Asset } from './types';
import { CASH, EMERGENCY } from './types';
import { dayOf } from './format';

/* 自動更新：市值＝股數 × 最近收盤價（基金是單位數 × 淨值）。
   只送出代號，不送股數和金額。
   美股、台股：FinMind 每日收盤價（免註冊、每小時 300 次、限個人非商業用途、需標示來源）
   加密貨幣：Coinbase 公開現價
   基金：投信投顧公會、集保結算所的政府開放資料，由 /api/nav 代查 */

export type Market = 'us' | 'tw' | 'coin' | 'fund';
export const SOURCES = 'FinMind、Coinbase、投信投顧公會、集保結算所';
const CRYPTO = '虛擬貨幣';
export const FUND = '基金';

export function marketOf(a: Pick<Asset, 'category' | 'currency' | 'liveCode'>): Market | null {
  const t = a.liveCode ?? '';
  if (!t || a.category === CASH || a.category === EMERGENCY) return null;
  if (/^F:[ST]\.[A-Z0-9-]{3,20}$/.test(t)) return 'fund';
  if (a.category === CRYPTO) return /^[A-Z][A-Z0-9]{1,7}$/.test(t) ? 'coin' : null;
  if (a.currency === 'TWD') return /^\d{4,6}[A-Z]?$/.test(t) ? 'tw' : null;
  return /^[A-Z]{1,5}([.-][A-Z])?$/.test(t) ? 'us' : null;
}
const COINS: Record<string, string> = { BITCOIN: 'BTC', 比特幣: 'BTC', ETHEREUM: 'ETH', ETHER: 'ETH', 以太幣: 'ETH', 以太坊: 'ETH', SOLANA: 'SOL', 索拉納: 'SOL', RIPPLE: 'XRP', 瑞波幣: 'XRP', DOGECOIN: 'DOGE', 狗狗幣: 'DOGE', CARDANO: 'ADA', LITECOIN: 'LTC', 萊特幣: 'LTC', TETHER: 'USDT', 泰達幣: 'USDT' };
/** 從名稱認出代號，不必再填一次：VTI、0050、Bitcoin、比特幣、「元大台灣50 0050」 */
export function guessTicker(a: Pick<Asset, 'category' | 'currency' | 'name'>): string {
  const name = a.name.normalize('NFKC').trim();
  const ok = (liveCode: string) => (marketOf({ ...a, liveCode }) ? liveCode : '');
  const words = name.match(/[A-Za-z0-9][A-Za-z0-9.-]*|[\u4e00-\u9fff]+/g) ?? [];
  if (a.category === CRYPTO) {
    const known = [name, ...words].map((w) => COINS[w.toUpperCase()]).find(Boolean);
    if (known) return ok(known);
  }
  const whole = ok(name.toUpperCase());
  if (whole) return whole;
  // 名稱裡夾著代號：只認大寫英文或數字代號，而且剛好一個才算
  const hits = [...new Set(words.filter((w) => w.length > 1 && w === w.toUpperCase() && ok(w)))];
  return hits.length === 1 ? hits[0] : '';
}
/** 基金的名稱看不出代碼，要先去查 */
export const isFund = (a: Pick<Asset, 'category'>) => a.category === FUND;
export const unitOf = (a: Pick<Asset, 'category' | 'currency' | 'liveCode'>) => (isFund(a) || marketOf(a) === 'fund' ? '單位' : a.category === CRYPTO ? '顆' : '股');
export const isAuto = (a: Asset) => (a.liveQty ?? 0) > 0 && marketOf(a) !== null;
export const roundValue = (v: number, currency: string) => (currency === 'USD' ? Math.round(v * 100) / 100 : Math.round(v));
/** 股數或價格變了就重算市值 */
export const reprice = (a: Asset): Asset => (isAuto(a) && a.livePx ? { ...a, value: roundValue((a.liveQty as number) * a.livePx, a.currency) } : a);
/** 關掉自動更新：市值留在最後的數字 */
export function stopAuto(a: Asset): Asset {
  const { liveCode: _t, liveQty: _s, livePx: _p, livePrev: _v, liveDay: _d, liveDca: _c, ...rest } = a;
  return rest;
}

export interface Quote {
  px: number;
  /** 前一個交易日的收盤價 */
  prev?: number;
  /** 收盤日 YYYY-MM-DD */
  day: string;
  /** 指定那一天當時的價格 */
  then?: number;
}

async function getJson(url: string): Promise<any> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const DAY = 864e5;
/** 每日收盤價，舊到新 */
async function closes(market: 'us' | 'tw', ticker: string, from: string) {
  const q = new URLSearchParams({ dataset: market === 'us' ? 'USStockPrice' : 'TaiwanStockPrice', data_id: market === 'us' ? ticker.replace('.', '-') : ticker, start_date: from });
  const d = await getJson(`https://api.finmindtrade.com/api/v4/data?${q}`);
  const rows: { day: string; px: number }[] = (Array.isArray(d?.data) ? d.data : []).map((x: Record<string, unknown>) => ({ day: String(x.date).slice(0, 10), px: Number(x.Close ?? x.close) }));
  return rows.filter((x) => x.px > 0 && /^\d{4}-\d\d-\d\d$/.test(x.day)).sort((a, b) => a.day.localeCompare(b.day));
}
async function coin(pair: string, day?: string): Promise<number | undefined> {
  const d = await getJson(`https://api.coinbase.com/v2/prices/${pair}/spot${day ? `?date=${day}` : ''}`);
  const v = Number(d?.data?.amount);
  return v > 0 ? v : undefined;
}

/** 各市場「那時候看得到的最後一個收盤日」。基金只有最新淨值，查不到以前的 */
export type Cutoff = Record<'us' | 'tw' | 'coin', string>;
/** 某個時間點打開看到的價格：台灣的同一天，美股還沒收盤，看到的是前一天 */
export const seenAt = (t: number): Cutoff => ({ us: dayOf(new Date(t - DAY)), tw: dayOf(new Date(t)), coin: dayOf(new Date(t)) });
/** 某一天的收盤價，月底結算用 */
export const closeOn = (day: string): Cutoff => ({ us: day, tw: day, coin: day });

/** 查一檔的最近收盤價，at 是順便要查的歷史時點。查不到這個代號回傳 null；連線失敗則丟出錯誤 */
export async function getQuote(a: Pick<Asset, 'category' | 'currency' | 'liveCode'>, at?: Cutoff, now = Date.now()): Promise<Quote | null> {
  const market = marketOf(a);
  if (!market || market === 'fund') return null;
  const ticker = a.liveCode as string;
  if (market === 'coin') {
    const pair = `${ticker}-${a.currency}`;
    const px = await coin(pair);
    if (!px) return null;
    const [prev, then] = await Promise.all([coin(pair, dayOf(new Date(now - DAY))).catch(() => undefined), at ? coin(pair, at.coin).catch(() => undefined) : undefined]);
    return { px, prev, day: dayOf(new Date(now)), then };
  }
  // 往回多抓幾天：農曆年台股會休市一週以上
  const rows = await closes(market, ticker, dayOf(new Date(Math.min(now - 20 * DAY, at ? Date.parse(at[market]) - 15 * DAY : Infinity))));
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  const then = at ? [...rows].reverse().find((r) => r.day <= at[market])?.px : undefined;
  return { px: last.px, prev: rows[rows.length - 2]?.px, day: last.day, then };
}

/* ── 基金 ── */
export interface Fund {
  /** S.＝境內、T.＝境外 */
  id: string;
  name: string;
  nav: number;
  prev?: number;
  day: string;
  cur: string;
}
export const fundTicker = (f: Fund) => `F:${f.id}`;
/** 只支援台幣和美元級別，其他幣別沒有匯率可換 */
const usable = (f: Fund) => f.cur === 'TWD' || f.cur === 'USD';
export async function searchFunds(q: string): Promise<Fund[]> {
  const d = await getJson(`/api/nav?q=${encodeURIComponent(q)}`);
  if (!Array.isArray(d?.list)) throw new Error('bad reply');
  // 兩邊都沒找到、而且有一邊沒回應，就不能說「找不到」
  if (!d.list.length && d.failed?.length) throw new Error('source down');
  return (d.list as Fund[]).filter(usable);
}
/** 同一檔基金有很多級別，猜一般人買的那種：同幣別、累積型、不是法人或後收 */
export function pickFund(list: Fund[], currency: string): Fund | undefined {
  const score = (f: Fund) => {
    const n = f.name.normalize('NFKC').replace(/\s/g, '');
    return (f.cur === currency ? 4 : 0) + (/累積|累計/.test(n) ? 1 : 0) - (/N類|N級|-N|數位|法人|機構|月配|年配|季配|配息|分派|分配|後收|對沖|避險|RH|[^A-Z][IB]\(|I類|I級|B類|B級|R級|退休/.test(n) ? 3 : 0) - n.length / 200;
  };
  return [...list].sort((a, b) => score(b) - score(a))[0];
}
async function fundQuotes(ids: string[]): Promise<(id: string) => Quote | null> {
  const d = await getJson(`/api/nav?id=${ids.join(',')}`);
  if (!d?.funds) throw new Error('bad reply');
  return (id) => {
    const f = d.funds[id] as Fund | undefined;
    if (f) return { px: f.nav, prev: f.prev, day: f.day };
    if (d.failed?.includes(id[0])) throw new Error('source down');
    return null;
  };
}

/** 一次查一批。null＝查無此檔，'err'＝這次連不上 */
export async function getQuotes(list: Pick<Asset, 'id' | 'category' | 'currency' | 'liveCode'>[], at?: Cutoff): Promise<Map<string, Quote | null | 'err'>> {
  const out = new Map<string, Quote | null | 'err'>();
  const funds = list.filter((a) => marketOf(a) === 'fund').map((a) => (a.liveCode as string).slice(2));
  const nav = funds.length ? fundQuotes(funds) : null;
  nav?.catch(() => {}); // 下面會逐檔處理
  await Promise.all(
    list.map(async (a) => {
      try {
        out.set(a.id, marketOf(a) === 'fund' ? (await nav!)((a.liveCode as string).slice(2)) : await getQuote(a, at));
      } catch {
        out.set(a.id, 'err');
      }
    })
  );
  return out;
}

export interface OddPrice {
  id: string;
  name: string;
  /** 上次的價格；0＝第一次抓，對不上的是股數 */
  from: number;
  to: number;
}
/** 差太多就先不套用，請使用者確認：跟上次的價格比（多半是股票分割），第一次則跟手上的市值比（多半是股數不對） */
export function isOdd(a: Asset, q: Quote): boolean {
  if (!a.livePx) {
    const r = ((a.liveQty ?? 0) * q.px) / a.value;
    return a.value > 0 && (r < 0.5 || r > 2);
  }
  const gap = a.liveDay ? (Date.parse(q.day) - Date.parse(a.liveDay)) / DAY : 0;
  const r = q.px / a.livePx;
  return gap > 60 ? r < 0.4 || r > 2.5 : r < 0.62 || r > 1.6;
}

/** 把抓到的價格套進持倉。回傳新的清單、有問題的標的、以及到底有沒有變 */
export function applyQuotes(assets: Asset[], got: Map<string, Quote>): { assets: Asset[]; odd: OddPrice[]; changed: boolean } {
  const odd: OddPrice[] = [];
  let changed = false;
  const next = assets.map((a) => {
    const q = got.get(a.id);
    if (!q || !isAuto(a) || (a.liveDay && q.day < a.liveDay)) return a;
    if (isOdd(a, q)) {
      odd.push({ id: a.id, name: a.name, from: a.livePx ?? 0, to: q.px });
      return a;
    }
    if (a.livePx === q.px && a.liveDay === q.day) return a;
    changed = true;
    return reprice({ ...a, livePx: q.px, liveDay: q.day, ...(q.prev ? { livePrev: q.prev } : {}) });
  });
  return { assets: changed ? next : assets, odd, changed };
}

/** 用某個時間點的價格重算持倉，給月底快照用；查不到的維持原本市值 */
export const valuedAt = (assets: Asset[], got: Map<string, Quote>): Asset[] =>
  assets.map((a) => {
    const then = got.get(a.id)?.then;
    return isAuto(a) && then ? { ...a, value: roundValue((a.liveQty as number) * then, a.currency) } : a;
  });

/** 反推股數：市值 ÷ 那天的價格。加密貨幣留 6 位，股票留 4 位 */
export function sharesFrom(value: number, px: number, market: Market | null): number {
  if (!(value > 0) || !(px > 0)) return 0;
  const k = market === 'coin' ? 1e6 : 1e4;
  return Math.round((value / px) * k) / k;
}
export const sharesText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 2 : n >= 1 ? 4 : 6 });
export const priceText = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: n < 1000 ? 2 : 0, maximumFractionDigits: 2 });
/** 2026-12-22 → 12/22 */
export const dayText = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 「美股 12/22、台股 12/23」。兩邊收盤日常常不同天，分開寫才不會誤會；加密貨幣沒有收盤，不列 */
export function closeText(assets: Asset[]): string {
  const at = { us: '', tw: '', fund: '' };
  for (const a of assets) {
    const m = isAuto(a) ? marketOf(a) : null;
    if (m && m !== 'coin' && a.liveDay && a.liveDay > at[m]) at[m] = a.liveDay;
  }
  return [at.us && `美股 ${dayText(at.us)}`, at.tw && `台股 ${dayText(at.tw)}`, at.fund && `基金 ${dayText(at.fund)}`].filter(Boolean).join('、');
}

export interface DayMove {
  /** 台幣 */
  change: number;
  pct: number;
}
/** 最近一個交易日，自動更新的這些標的合計漲跌多少。價格太舊就不顯示 */
export function dayMove(assets: Asset[], fx: number, total: number, now: Date): DayMove | null {
  let change = 0;
  let n = 0;
  for (const a of assets) {
    if (!isAuto(a) || !a.livePx || !a.livePrev || !a.liveDay) continue;
    if (now.getTime() - Date.parse(a.liveDay) > 7 * DAY) continue;
    change += (a.liveQty as number) * (a.livePx - a.livePrev) * (a.currency === 'USD' ? fx : 1);
    n++;
  }
  if (!n) return null;
  const before = total - change;
  return { change, pct: before > 0 ? (change / before) * 100 : 0 };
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
