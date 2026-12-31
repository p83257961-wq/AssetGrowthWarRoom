import type { AllocDoc, Asset, GrowthDoc, RecordRow } from './types';
import { reprice } from './qty';
import { sharesFrom } from './quotes';
import { addMonths, dayOf, monthOf } from './format';
import { emptyGrowth } from './docs';

/* 示範資料：標的、價格、占比全部是虛構的，不會連線去抓 */
const HOLD: [
  category: string,
  name: string,
  cur: 'TWD' | 'USD',
  now: number,
  target: number,
  px?: [last: number, prev: number, monthEnd: number],
  more?: Partial<Asset>,
][] = [
  ['美股ETF', 'VT', 'USD', 21.4, 26, [128.4, 127.6, 125.9]],
  ['美股ETF', 'SCHD', 'USD', 8.2, 10, [27.9, 27.8, 28.1]],
  ['美股ETF', 'QQQ', 'USD', 9.6, 8, [612.5, 607.9, 598.4]],
  ['美股', 'NVDA', 'USD', 13.8, 8, [186.3, 183.2, 177.0], { cap: 10, noBuy: true }],
  ['美股', 'AAPL', 'USD', 7.1, 6, [251.7, 253.4, 259.8]],
  ['美股', 'COST', 'USD', 3.2, 4, [921, 915.2, 934.5]],
  ['台股', '2330', 'TWD', 12.9, 10, [1465, 1450, 1420]],
  ['台股', '0056', 'TWD', 6.4, 8, [36.2, 36, 35.8]],
  ['基金', '全球債券基金', 'TWD', 5.2, 6, [12.43, 12.41, 12.36]],
  ['基金', '日本股票基金', 'TWD', 4.9, 4, [31.06, 31.4, 30.2]],
  ['虛擬貨幣', 'BTC', 'USD', 3.1, 4, [88400, 87150, 91200]],
  ['現金', '台幣活存', 'TWD', 3.6, 6],
  ['現金', '美元現金', 'USD', 0.6, 0],
];
const RATE = [
  0, 2.1, -1.4, 3.2, 1.1, 4, -2.6, 0.8, 5.1, 2.4, -3.3, 1.9, 6.2, -0.7, 2.8, 3.6, -4.9, 1.2, 4.4, 2, 0.6, 5.3, -1.8,
  3.1, 2.7, -6.4, 4.8, 1.5, 3.9, -2.2,
];
const NOTE: Record<number, string> = { 12: '年終獎金進場', 16: '市場回檔', 25: '關稅消息' };
const SAFE = 420000;

export function sampleData(now = new Date()): { growth: GrowthDoc; alloc: AllocDoc } {
  const cur = monthOf(now);
  const last = addMonths(cur, -1);
  const records: RecordRow[] = [];
  let v = 1850000;
  RATE.forEach((x, i) => {
    const netIn = i === 0 ? 0 : i === 12 ? 260000 : 38000;
    const netOut = i === 20 ? 120000 : 0;
    if (i) v = Math.round(v * (1 + x / 100) + netIn - netOut);
    records.push({
      month: addMonths(cur, i - RATE.length),
      totalAssets: v,
      cashAssets: Math.round(v * (0.17 - i * 0.0016)),
      otherAssets: 0,
      netIn,
      netOut,
      liabilities: 0,
      note: NOTE[i] ?? '',
    });
  });
  const fx = 31.8,
    fxEnd = 31.62;
  const pool = v * 1.021 - SAFE;
  const day = new Date(now.getTime() - 864e5);
  while (day.getDay() === 0 || day.getDay() === 6) day.setDate(day.getDate() - 1);
  const assets = HOLD.map(([category, name, currency, p, targetPercent, px, more], i): Asset => {
    const value = Math.round((pool * p) / 100 / (currency === 'USD' ? fx : 1));
    const live = px && {
      liveCode: category === '基金' ? `F:S.DEMO${i}` : name,
      liveQty: sharesFrom(
        value,
        px[0],
        name === 'BTC' ? 'coin' : currency === 'TWD' && category === '台股' ? 'tw' : 'us'
      ),
      livePx: px[0],
      livePrev: px[1],
      liveDay: dayOf(day),
    };
    const qty = live ? live.liveQty : 0;
    const base = px && {
      liveBase: { month: last, px: px[2], qty, cost: qty * px[2], twd: qty * px[2] * (currency === 'USD' ? fxEnd : 1) },
    };
    return reprice({ id: `d${i}`, category, name, currency, targetPercent, value, ...live, ...base, ...more });
  });
  assets[0] = { ...assets[0], liveDca: { day: 6, amount: 12000, last: cur } };
  assets.push({ id: 'safe', category: '緊急備用金', name: '定存', currency: 'TWD', value: SAFE, targetPercent: 0 });

  // 一年份的配置：從頭到尾慢慢變成現在的樣子
  const cats = [...new Set(HOLD.map((h) => h[0]))];
  const from: Record<string, number> = { 美股ETF: 31, 美股: 17, 台股: 26, 基金: 14, 虛擬貨幣: 2, 現金: 10 };
  const snapshots = Array.from({ length: 12 }, (_, i) => {
    const month = addMonths(cur, i - 12),
      t = (records.find((r) => r.month === month)?.totalAssets ?? v) - SAFE;
    const part = cats.map((c) => {
      const to = HOLD.filter((h) => h[0] === c).reduce((s, h) => s + h[3], 0);
      const k = i / 11 + Math.sin(i * 1.7 + c.length) * 0.05;
      return { category: c, w: Math.max(0.4, from[c] + (to - from[c]) * k) };
    });
    const sum = part.reduce((s, x) => s + x.w, 0);
    const day1 = `${addMonths(month, 1)}-01T02:00:00.000Z`;
    return {
      id: `ds${i}`,
      date: day1,
      monthKey: addMonths(month, 1),
      totalValue: Math.round(t + SAFE),
      usdToTwd: fx,
      assetCount: assets.length,
      categoryBreakdown: [
        ...part.map((x) => ({
          category: x.category,
          value: Math.round((t * x.w) / sum),
          percent: Number((((t * x.w) / sum / (t + SAFE)) * 100).toFixed(1)),
        })),
        { category: '緊急備用金', value: SAFE, percent: Number(((SAFE / (t + SAFE)) * 100).toFixed(1)) },
      ],
    };
  });
  return {
    growth: {
      ...emptyGrowth(),
      records,
      goalValue: 10000000,
      fireExpense: 900000,
      monthlyExpense: 42000,
      scenarioEvents: [{ id: 'de1', at: addMonths(cur, 26), amount: -1500000, label: '頭期款' }],
      flows: [
        {
          id: 'df1',
          date: dayOf(new Date(now.getFullYear(), now.getMonth(), Math.min(7, now.getDate()))),
          amount: 12000,
          note: '定期定額 VT',
        },
      ],
    },
    alloc: {
      assets,
      removed: [],
      refData: {
        usdToTwd: fx,
        fxBase: { month: last, rate: fxEnd },
        lastMonthValue: 0,
        startYearValue: 0,
        fxAt: now.getTime(),
        manualAt: now.getTime() - 3 * 864e5,
        valuesAt: now.getTime() - 3 * 864e5,
      },
      snapshots: snapshots.reverse(),
      categoryOrder: ['美股ETF', '美股', '台股', '基金', '虛擬貨幣', '現金', '緊急備用金', '其他'],
      clashes: [],
    },
  };
}
