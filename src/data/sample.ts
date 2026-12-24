import type { AllocDoc, Asset, GrowthDoc, RecordRow } from './types';
import { reprice, sharesFrom } from './quotes';
import { addMonths, dayOf, monthOf } from './format';
import { emptyGrowth } from './docs';

/* 示範資料：全部是虛構的數字 */
export function sampleData(now = new Date()): { growth: GrowthDoc; alloc: AllocDoc } {
  const cur = monthOf(now);
  const r = [0, 2.1, -1.4, 3.2, 1.1, 4.0, -2.6, 0.8, 5.1, 2.4, -3.3, 1.9, 6.2, -0.7, 2.8, 3.6, -4.9, 1.2, 4.4, 2.0, 0.6, 5.3, -1.8, 3.1, 2.7, -6.4, 4.8, 1.5, 3.9, -7.2];
  const notes: Record<number, string> = { 12: 'AI 行情', 16: '市場回檔', 25: '關稅消息', 29: '科技股修正' };
  const records: RecordRow[] = [];
  let v = 1850000;
  r.forEach((x, i) => {
    const netIn = i === 0 ? 0 : i === 14 ? 300000 : 45000;
    const netOut = i === 20 ? 120000 : 0;
    if (i) v = Math.round(v * (1 + x / 100) + netIn - netOut);
    records.push({ month: addMonths(cur, i - r.length), totalAssets: v, cashAssets: Math.round(v * (0.09 - i * 0.0022)), otherAssets: 0, netIn, netOut, liabilities: 0, note: notes[i] ?? '' });
  });
  const total = v * 0.985;
  const fx = 32.6;
  const w: [string, string, 'TWD' | 'USD', number, number, object?][] = [
    ['美股ETF', 'VTI', 'USD', 18.2, 24], ['美股ETF', 'VXUS', 'USD', 5.1, 12], ['美股ETF', 'QQQM', 'USD', 7.0, 9],
    ['美股', 'TSLA', 'USD', 12.4, 10, { cap: 12, noBuy: true }], ['美股', 'PLTR', 'USD', 15.8, 6, { cap: 8, noBuy: true, sellLimit: 2400 }], ['美股', 'NVDA', 'USD', 3.1, 4],
    ['台股', '0050', 'TWD', 20.3, 15],
    ['基金', '乾淨能源基金', 'TWD', 4.6, 4], ['基金', '中國 A 股基金', 'TWD', 5.4, 4], ['基金', '台灣科技基金', 'TWD', 4.1, 4],
    ['現金', '台幣活存', 'TWD', 1.4, 5], ['現金', '美元現金', 'USD', 0.2, 0],
    ['虛擬貨幣', 'BTC', 'USD', 2.4, 3],
  ];
  // 示範股價也是虛構的，不會連線去抓
  const px: Record<string, [number, number]> = { 乾淨能源基金: [18.42, 18.31], '中國 A 股基金': [21.06, 21.4], 台灣科技基金: [88.3, 87.1], VTI: [351.2, 349.1], VXUS: [76.4, 76.1], QQQM: [268.3, 265.2], TSLA: [388.5, 394.6], PLTR: [198.2, 193.9], NVDA: [141.6, 139.8], '0050': [88.4, 87.6], BTC: [47200, 46350] };
  const last = new Date(now.getTime() - 864e5);
  while (last.getDay() === 0 || last.getDay() === 6) last.setDate(last.getDate() - 1);
  const assets = w.map(([category, name, currency, p, targetPercent, x], i): Asset => {
    const value = currency === 'USD' ? Math.round((total * p) / 100 / fx) : Math.round((total * p) / 100);
    const q = px[name];
    return reprice({ id: `d${i}`, category, name, currency, targetPercent, value, ...(q ? { liveCode: category === '基金' ? `F:S.DEMO${i}` : name, liveQty: sharesFrom(value, q[0], name === 'BTC' ? 'coin' : 'us'), livePx: q[0], livePrev: q[1], liveDay: dayOf(last) } : {}), ...x });
  });
  const mix = [[22, 21, 18, 17, 5, 8.5, 0], [24, 22, 17.6, 17, 4.2, 7, 0], [25, 24, 18.6, 16.6, 4, 5.6, 0], [26, 27, 19, 16, 3.6, 3.4, 0], [28, 29, 19.6, 15, 3, 2.4, 0]];
  const cats = ['美股ETF', '美股', '台股', '基金', '虛擬貨幣', '現金'];
  const snapshots = mix.map((row, i) => {
    const mo = addMonths(cur, i - mix.length + 1);
    const t = records[records.length - mix.length + i]?.totalAssets ?? v;
    const s = row.slice(0, 6).reduce((a, b) => a + b, 0);
    return { id: `ds${i}`, date: `${mo}-01T02:00:00.000Z`, monthKey: mo, totalValue: t, usdToTwd: fx, assetCount: 13, categoryBreakdown: cats.map((category, k) => ({ category, value: Math.round((t * row[k]) / s), percent: Number(((row[k] / s) * 100).toFixed(1)) })) };
  });
  return {
    growth: {
      ...emptyGrowth(),
      records,
      goalValue: 10000000,
      fireExpense: 900000,
      monthlyExpense: 42000,
      scenarioEvents: [{ id: 'de1', at: addMonths(cur, 26), amount: -1500000, label: '頭期款' }],
      flows: [{ id: 'df1', date: dayOf(new Date(now.getFullYear(), now.getMonth(), Math.min(5, now.getDate()))), amount: 45000, note: '定期定額' }],
    },
    alloc: { assets, refData: { usdToTwd: fx, lastMonthValue: 0, startYearValue: 0, fxAt: now.getTime(), valuesAt: now.getTime() - 3 * 864e5 }, snapshots: snapshots.reverse(), categoryOrder: ['美股ETF', '美股', '台股', '基金', '現金', '虛擬貨幣', '緊急備用金', '其他'] },
  };
}
