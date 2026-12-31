import { KEYS, ls } from '../config';
import { addDays } from './format';

/* 同一段時間如果都買大盤會怎樣。含息、換算成台幣，才能跟自己的報酬比。
   0050 用收盤價加上除息、分割的調整；VTI 用還原股價乘上當天匯率。留每天的，才能和月結的那一天對得上 */

export interface Bench {
  key: string;
  name: string;
  /** 每個交易日的指數，舊到新。基準是任意值，看的是比例 */
  line: [day: string, v: number][];
}
type Row = Record<string, unknown>;
type Px = { day: string; px: number };
const KEEP = 12 * 36e5;

async function get(dataset: string, id: string, from: string): Promise<Row[]> {
  const r = await fetch(
    `https://api.finmindtrade.com/api/v4/data?${new URLSearchParams({ dataset, data_id: id, start_date: from })}`,
    { signal: AbortSignal.timeout(20000), referrerPolicy: 'no-referrer' }
  );
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  return Array.isArray(d?.data) ? d.data : [];
}
const num = (v: unknown) => (Number(v) > 0 ? Number(v) : 0);
const byDay = (rows: Row[], px: (r: Row) => number): Px[] =>
  rows
    .map((r) => ({ day: String(r.date).slice(0, 10), px: px(r) }))
    .filter((r) => r.px > 0)
    .sort((a, b) => a.day.localeCompare(b.day));

/** 台股一天最多漲跌一成。超過了，就是分割、減資的資料還沒到 */
const LIMIT = 0.115;
/** 含息指數：除息或分割那天，先把前一天的價格換算成同一個基準再比。
    有一天跳得不合理、又沒有對應的事件，整條都不能用：寧可先不比，也不要寫出「0050 跌了六成」 */
export function totalReturn(prices: Px[], events: { day: string; k: number }[]): Bench['line'] {
  const k = new Map<string, number>();
  for (const e of events) if (e.k > 0) k.set(e.day, (k.get(e.day) ?? 1) * e.k);
  let v = 100;
  let odd = false;
  const line = prices.map((r, i): [string, number] => {
    if (i) {
      const move = r.px / (prices[i - 1].px * (k.get(r.day) ?? 1));
      odd ||= Math.abs(move - 1) > LIMIT;
      v *= move;
    }
    return [r.day, v];
  });
  return odd ? [] : line;
}
/** 美元資產換成台幣：每天的價格乘上那天（或前一個營業日）的匯率 */
export function inTwd(prices: Px[], fx: Px[]): Bench['line'] {
  const out: Bench['line'] = [];
  let j = -1;
  for (const r of prices) {
    while (j + 1 < fx.length && fx[j + 1].day <= r.day) j++;
    if (j >= 0) out.push([r.day, r.px * fx[j].px]);
  }
  return out;
}
/** 某一天（休市就用前一個交易日）的指數；離得太遠就當作沒有 */
export function valueOn(b: Bench, day: string): number | null {
  let lo = 0,
    hi = b.line.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (b.line[mid][0] <= day) lo = mid + 1;
    else hi = mid;
  }
  const hit = b.line[lo - 1];
  return hit && Date.parse(day) - Date.parse(hit[0]) < 15 * 864e5 ? hit[1] : null;
}
/** 從某一天到某一天漲跌多少 % */
export const benchReturn = (b: Bench, from: string, to: string): number | null => {
  const [x, y] = [valueOn(b, from), valueOn(b, to)];
  return x && y ? (y / x - 1) * 100 : null;
};

/** since＝自己的第一筆紀錄是哪一天 */
export async function loadBench(since: string): Promise<Bench[]> {
  const hit = ls.json<{ at: number; since: string; list: Bench[] }>(KEYS.bench);
  if (hit && hit.since === since && Date.now() - hit.at < KEEP && hit.list.every((b) => Array.isArray(b.line)))
    return hit.list;
  const from = addDays(since, -16);
  const one = async (key: string, f: () => Promise<Bench['line']>): Promise<Bench | null> => {
    try {
      // 留四位有效數字以上就夠比，存起來小一半
      const b = { key, name: key, line: (await f()).map(([d, v]): [string, number] => [d, Number(v.toPrecision(7))]) };
      return valueOn(b, since) ? b : null;
    } catch {
      return null;
    }
  };
  const list = (
    await Promise.all([
      one('0050', async () => {
        const [px, div, cut] = await Promise.all([
          get('TaiwanStockPrice', '0050', from),
          get('TaiwanStockDividendResult', '0050', from),
          get('TaiwanStockSplitPrice', '0050', from),
        ]);
        const ev = [...div, ...cut].map((r) => ({
          day: String(r.date).slice(0, 10),
          k: num(r.after_price) / (num(r.before_price) || 1),
        }));
        return totalReturn(
          byDay(px, (r) => num(r.close)),
          ev
        );
      }),
      one('VTI', async () => {
        const [px, fx] = await Promise.all([get('USStockPrice', 'VTI', from), get('TaiwanExchangeRate', 'USD', from)]);
        return inTwd(
          byDay(px, (r) => num(r.Adj_Close)),
          byDay(fx, (r) => (num(r.spot_buy) + num(r.spot_sell)) / 2)
        );
      }),
    ])
  ).filter((x): x is Bench => x !== null);
  // 一邊沒抓到就不存，下次再試
  if (list.length === 2) ls.set(KEYS.bench, JSON.stringify({ at: Date.now(), since, list }));
  return list;
}
