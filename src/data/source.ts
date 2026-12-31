import type { Asset } from './types';
import { addDays, dayOf, isDay, today } from './format';
import { marketOf } from './ticker';

/* 報價從哪裡來。只送出代號，不送股數和金額。
   美股、台股：FinMind 每日收盤價（免註冊、每小時 300 次、限個人非商業用途、需標示來源）
   加密貨幣：Coinbase 公開現價
   基金：投信投顧公會、集保結算所的政府開放資料，由 /api/nav 代查 */

export const SOURCES = 'FinMind、Coinbase、投信投顧公會、集保結算所';

export interface Quote {
  /** 查的是哪個代號。抓到一半使用者換了代號，舊代號的價格就不能用 */
  code?: string;
  px: number;
  /** 前一個交易日的收盤價 */
  prev?: number;
  /** 收盤日 YYYY-MM-DD */
  day: string;
  /** 指定那一天當時的價格，和它實際是哪一天的 */
  then?: number;
  thenDay?: string;
  /** then 是不是定案了：剛好是那一天，或來源已經有更後面的收盤。來源慢一兩天時，手上最後一筆不一定是月底那天的 */
  sure?: boolean;
  /** 和上次存的價格比對過，中間也沒有突然斷開：這段漲跌是真的 */
  checked?: boolean;
  /** 上次抓價之後股數變成幾倍（一拆四＝4）。沒有這回事就沒有這個欄位。cutDay＝台股是哪一天拆的 */
  split?: number;
  cutDay?: string;
  /** 價格突然跳很多，又不像拆股：可能是來源給錯，要先問 */
  jump?: boolean;
  /** then 那天之後拆過股：除以這個數，才能跟現在的價格比 */
  cut?: number;
  /** 上次抓價之後除過息：最後一次是哪天、每股一共配多少 */
  div?: { day: string; per: number };
  /** 上次抓價之後配過股，但來源沒有把配股和配息分開：股數要請使用者照券商的數字填 */
  bonus?: boolean;
  /** 基金最近幾天的淨值，日期都是確定的。境內基金的來源沒有給，只有前一天的 prev */
  past?: [string, number][];
}

async function getJson(url: string): Promise<any> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 12000);
  try {
    // 不附上是從哪一頁來的。瀏覽器照樣會送出網站的網址（Origin），這個擋不掉，但看不到是誰、有多少
    const r = await fetch(url, { signal: c.signal, referrerPolicy: 'no-referrer' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const DAY = 864e5;
/** 來源偶爾會給錯：不是日期、或比明天還晚的一律不採用，不然那一檔會停住不再更新 */
export const okDay = (d: string, now = Date.now()) => isDay(d) && Date.parse(d) <= now + 1.5 * DAY;
type Row = { day: string; px: number; adj?: number };
/** 每日收盤價，舊到新 */
async function closes(market: 'us' | 'tw', ticker: string, from: string, now: number): Promise<Row[]> {
  const q = new URLSearchParams({
    dataset: market === 'us' ? 'USStockPrice' : 'TaiwanStockPrice',
    data_id: market === 'us' ? ticker.replace('.', '-') : ticker,
    start_date: from,
  });
  const d = await getJson(`https://api.finmindtrade.com/api/v4/data?${q}`);
  const rows: Row[] = (Array.isArray(d?.data) ? d.data : []).map((x: Record<string, unknown>) => ({
    day: String(x.date).slice(0, 10),
    px: Number(x.Close ?? x.close),
    adj: Number(x.Adj_Close) || undefined,
  }));
  return rows.filter((x) => x.px > 0 && x.px < 1e9 && okDay(x.day, now)).sort((a, b) => a.day.localeCompare(b.day));
}
/** 上次抓價之後有沒有除息。美股從還原價看：除息那天，之前的還原價會整段往下調；台股查除權息結果 */
async function dividends(
  market: 'us' | 'tw',
  ticker: string,
  rows: Row[],
  since: string
): Promise<Pick<Quote, 'div' | 'split' | 'bonus'>> {
  const last = rows[rows.length - 1].day;
  if (since >= last) return {};
  const hit: { day: string; per: number }[] = [];
  /** 配股：股數一共變成幾倍 */
  let more = 1;
  let bonus = false;
  if (market === 'us')
    rows.forEach((r, i) => {
      const p = rows[i - 1];
      if (!p?.adj || !r.adj || r.day <= since) return;
      const k = r.adj / r.px / (p.adj / p.px);
      // 價格只到小數兩位，便宜的股票四捨五入的誤差比較大
      if (k > 1 + Math.max(5e-4, 0.024 / p.px) && k < 1.3) hit.push({ day: r.day, per: p.px * (1 - 1 / k) });
    });
  else {
    const d = await getJson(
      `https://api.finmindtrade.com/api/v4/data?${new URLSearchParams({ dataset: 'TaiwanStockDividendResult', data_id: ticker, start_date: since })}`
    ).catch(() => null);
    for (const x of Array.isArray(d?.data) ? d.data : []) {
      const day = String(x.date).slice(0, 10);
      const [was, now] = [Number(x.before_price), Number(x.after_price)];
      if (!(day > since && day <= last && now > 0 && was > now && was / now < 1.45)) continue;
      const kind = String(x.stock_or_cache_dividend ?? '');
      // 只配股的，價格少掉的就是股數多出來的；權息一起的分不開
      if (kind.includes('權') && kind.includes('息')) bonus = true;
      else if (kind.includes('權')) more *= was / now;
      else if (kind.includes('息')) hit.push({ day, per: was - now });
    }
  }
  const per = Math.round(hit.reduce((t, h) => t + h.per, 0) * 1e4) / 1e4;
  return {
    ...(hit.length ? { div: { day: hit[hit.length - 1].day, per } } : {}),
    ...(bonus ? { bonus: true } : more > 1.0005 ? { split: Math.round(more * 1e4) / 1e4 } : {}),
  };
}
async function coin(pair: string, day?: string): Promise<number | undefined> {
  const d = await getJson(`https://api.coinbase.com/v2/prices/${pair}/spot${day ? `?date=${day}` : ''}`);
  const v = Number(d?.data?.amount);
  return v > 0 ? v : undefined;
}

/** 要查哪一天的價格：那天以前（含）最後一次收盤；next＝那天以後（含）第一次收盤。
    基金只有最近的淨值，查不到以前的 */
export type Cutoff = Record<'us' | 'tw' | 'coin', string> & { next?: boolean };
/** 某個時間點打開看到的價格：台灣的同一天，美股還沒收盤，看到的是前一天 */
export const seenAt = (t: number): Cutoff => ({
  us: dayOf(new Date(t - DAY)),
  tw: dayOf(new Date(t)),
  coin: dayOf(new Date(t)),
});
/** 某一天的收盤價，月底結算用 */
export const closeOn = (day: string): Cutoff => ({ us: day, tw: day, coin: day });
/** 扣款日的成交價：遇到假日，是下一個交易日才買 */
export const buyOn = (day: string): Cutoff => ({ ...closeOn(day), next: true });

/** 拿這次的報價和上次存的比：是正常漲跌、拆股、還是來源給錯 */
export function compare(
  rows: Row[],
  market: 'us' | 'tw',
  a: Pick<Asset, 'livePx' | 'liveDay'>
): Pick<Quote, 'checked' | 'split' | 'jump' | 'cutDay'> {
  const at = a.livePx && a.liveDay ? rows.findIndex((r) => r.day === a.liveDay) : -1;
  if (!a.livePx || at < 0) return {};
  const ask = (k: number) => (neat(k) ? { split: neat(k) } : { jump: true });
  if (market === 'tw') {
    // 台股來源不回頭改舊價格，但一天最多漲跌 10%，超過就不是漲跌
    const k = jump(rows, at);
    const cut = rows.find((r, i) => i > at && Math.abs(r.px / rows[i - 1].px - 1) > 0.115);
    return Math.abs(k - 1) < 0.05 ? { checked: true } : { ...ask(k), ...(cut ? { cutDay: cut.day } : {}) };
  }
  // 美股來源會回頭修正舊價格：同一天的收盤和我們存的不一樣，差幾倍就是拆幾股
  const k = a.livePx / rows[at].px;
  // 相鄰兩天差四成以上：來源還沒修正的拆股，或根本給錯
  const cliff = rows
    .slice(at + 1)
    .map((r, i) => rows[at + i].px / r.px)
    .find((x) => x < 1 / 1.4 || x > 1 / 0.6);
  if (cliff) return ask(cliff);
  // 差一點點是來源把當天的收盤改正了；差 2% 以上、又不到拆股那麼多的，是配股
  if (Math.abs(k - 1) < 0.02) return { checked: true };
  return k > 1 && k < 1.2 ? { split: Math.round(k * 1e4) / 1e4 } : ask(k);
}
/** 台股從第 i 筆之後，股數一共變成幾倍。中間缺了一個月以上的資料就不能這樣看 */
const jump = (rows: Row[], i: number) =>
  rows.slice(i + 1).reduce((k, r, n) => {
    const was = rows[i + n];
    return Math.abs(r.px / was.px - 1) > 0.115 && Date.parse(r.day) - Date.parse(was.day) < 31 * DAY
      ? (k * was.px) / r.px
      : k;
  }, 1);
/** 常見的拆股比例，例如 3.98 → 4、1.51 → 1.5。都不像就回傳 0 */
function neat(k: number): number {
  const nice: number[] = [1.25, 4 / 3, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 50].flatMap((x) => [x, 1 / x]);
  // 拆股那天本身也有漲跌，留 8% 的空間
  return nice.reduce(
    (p, q) => (Math.abs(Math.log(q / k)) < Math.abs(Math.log((p || 1e9) / k)) && Math.abs(q / k - 1) < 0.08 ? q : p),
    0
  );
}

/** 查一檔的最近收盤價，at 是順便要查的歷史時點。查不到這個代號回傳 null；連線失敗則丟出錯誤 */
export async function getQuote(
  a: Pick<Asset, 'category' | 'currency' | 'liveCode' | 'livePx' | 'liveDay'>,
  at?: Cutoff,
  now = Date.now()
): Promise<Quote | null> {
  const market = marketOf(a);
  if (!market || market === 'fund') return null;
  const code = a.liveCode as string;
  const was = a.liveDay && okDay(a.liveDay, now) ? a.liveDay : undefined;
  if (market === 'coin') {
    const pair = `${code}-${a.currency}`;
    const px = await coin(pair);
    if (!px) return null;
    const [prev, then] = await Promise.all([
      coin(pair, dayOf(new Date(now - DAY))).catch(() => undefined),
      at ? coin(pair, at.coin).catch(() => undefined) : undefined,
    ]);
    return {
      code,
      px,
      prev,
      day: dayOf(new Date(now)),
      then,
      ...(then && at ? { thenDay: at.coin, sure: at.coin < dayOf(new Date(now)) } : {}),
    };
  }
  // 往回多抓幾天：農曆年台股會休市一週以上；也要包含上次抓到的那一天，才比得出有沒有拆股
  const from = Math.min(
    now - 20 * DAY,
    at ? Date.parse(at[market]) - 15 * DAY : Infinity,
    was ? Date.parse(was) - 2 * DAY : Infinity
  );
  const rows = await closes(market, code, dayOf(new Date(from)), now);
  if (!rows.length) return null;
  const last = rows[rows.length - 1];
  const then = !at
    ? undefined
    : at.next
      ? rows.find((r) => r.day >= at[market])
      : [...rows].reverse().find((r) => r.day <= at[market]);
  const move = compare(rows, market, { livePx: a.livePx, liveDay: was });
  const paid = was && now - Date.parse(was) < 60 * DAY ? await dividends(market, code, rows, was) : {};
  const cut = then && market === 'tw' ? jump(rows, rows.indexOf(then)) : 1;
  let prev: number | undefined = rows[rows.length - 2]?.px;
  // 拆股當天的前一天收盤還是舊股數的價格，換算過才能算漲跌
  if (prev && market === 'tw' && Math.abs(last.px / prev - 1) > 0.115)
    prev = move.split ? prev / move.split : undefined;
  return {
    code,
    px: last.px,
    prev,
    day: last.day,
    ...move,
    ...(then && at
      ? {
          then: then.px,
          thenDay: then.day,
          sure: !!at.next || then.day === at[market] || last.day > at[market],
          ...(Math.abs(cut - 1) > 0.05 ? { cut: neat(cut) || cut } : {}),
        }
      : {}),
    ...paid,
  };
}

/** 台灣銀行每個營業日的即期買賣中間價，舊到新。買價賣價差太多的那一列是來源給錯，跳過 */
async function bankRates(from: string): Promise<Row[]> {
  const q = new URLSearchParams({ dataset: 'TaiwanExchangeRate', data_id: 'USD', start_date: from });
  const d = await getJson(`https://api.finmindtrade.com/api/v4/data?${q}`);
  return (Array.isArray(d?.data) ? d.data : [])
    .map((x: Record<string, unknown>) => ({
      day: String(x.date).slice(0, 10),
      buy: Number(x.spot_buy),
      sell: Number(x.spot_sell),
    }))
    .filter((x: { buy: number; sell: number }) => x.buy > 10 && x.sell < 100 && Math.abs(x.sell / x.buy - 1) < 0.05)
    .map((x: { day: string; buy: number; sell: number }): Row => ({ day: x.day, px: (x.buy + x.sell) / 2 }))
    .sort((a: Row, b: Row) => a.day.localeCompare(b.day));
}
/** 現在的美元匯率。force＝不用瀏覽器的快取 */
export async function getRateNow(force = false): Promise<number | null> {
  const live = async () => {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', {
      cache: force ? 'reload' : 'default',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(12000),
    });
    const d = await r.json();
    const at = Number(d?.time_last_update_unix) * 1000;
    const v = Math.round(Number(d?.rates?.TWD) * 100) / 100;
    return v > 10 && v < 100 && !(at > 0 && Date.now() - at > 4 * DAY) ? v : null;
  };
  const got = await live().catch(() => null);
  if (got) return got;
  // 抓不到、或它自己停住了：改用台灣銀行最近一天的
  const last = (await bankRates(addDays(today(), -9)).catch(() => [])).pop();
  return last ? Math.round(last.px * 100) / 100 : null;
}

/** 某一天的美元匯率。那天休市就用前一個營業日；查不到或還沒公布是 null。
    near＝現在用的匯率，差一成以上的也不採用 */
export async function getRate(day: string, near = 0): Promise<number | null> {
  const rows = await bankRates(addDays(day, -14));
  const hit = rows.filter((r) => r.day <= day).pop();
  if (!hit || (hit.day !== day && rows[rows.length - 1].day <= day)) return null;
  if (near && Math.abs(hit.px / near - 1) > 0.1) return null;
  return Math.round(hit.px * 1000) / 1000;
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
  past?: [string, number][];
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
    return (
      (f.cur === currency ? 4 : 0) +
      (/累積|累計/.test(n) ? 1 : 0) -
      (/N類|N級|-N|數位|法人|機構|月配|年配|季配|配息|分派|分配|後收|對沖|避險|RH|[^A-Z][IB]\(|I類|I級|B類|B級|R級|退休/.test(
        n
      )
        ? 3
        : 0) -
      n.length / 200
    );
  };
  return [...list].sort((a, b) => score(b) - score(a))[0];
}
async function fundQuotes(ids: string[]): Promise<(id: string) => Quote | null> {
  const d = await getJson(`/api/nav?id=${ids.join(',')}`);
  if (!d?.funds) throw new Error('bad reply');
  return (id) => {
    const f = d.funds[id] as Fund | undefined;
    if (f)
      return okDay(f.day)
        ? { code: `F:${id}`, px: f.nav, prev: f.prev, day: f.day, ...(f.past ? { past: f.past } : {}) }
        : null;
    if (d.failed?.includes(id[0])) throw new Error('source down');
    return null;
  };
}

/** 一次查一批。null＝查無此檔，'err'＝這次連不上 */
export async function getQuotes(
  list: Pick<Asset, 'id' | 'category' | 'currency' | 'liveCode' | 'livePx' | 'liveDay'>[],
  at?: Cutoff
): Promise<Map<string, Quote | null | 'err'>> {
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
