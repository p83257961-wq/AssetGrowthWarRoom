import type { Flow, RecordRow } from './types';
import { dayOf, monthEnd, monthDiff, num } from './format';

/* 績效計算。演算法沿用原本網站（TWR 用月報酬連乘、MWR 用 XIRR），
   所以歷史數字不會變；差別是所有畫面統一使用同一個「有效月報酬」。 */

export interface SeriesRow extends RecordRow {
  invested: number;
  prevTotal: number;
  netFlow: number;
  change: number;
  /** 總資產和上月完全相同＝那個月沒更新，不算報酬，進出金併到下一個有更新的月份 */
  stale: boolean;
  /** 扣掉進出金後的市場損益；首月與沒更新的月份為 null */
  gain: number | null;
  rate: number | null;
  drawdown: number;
  cumRate: number;
  netWorth: number;
}

export const yearOf = (m: string) => m.slice(0, 4);
/** 這筆月結的數字代表哪一天 */
export const recordDay = (r: Pick<RecordRow, 'month' | 'asOf'>) => r.asOf ?? dayOf(monthEnd(r.month));

/**
 * 從某一天之後到現在，總共放進來多少（負的是拿出去）。
 * 已經月結的期間用月結上的數字，月結之後的用存提款紀錄，不會重複也不會漏。
 */
export function netFlowSince(day: string, records: RecordRow[], flows: Flow[]): number {
  const after = records.filter((r) => recordDay(r) > day);
  const last = after.reduce((d, r) => (recordDay(r) > d ? recordDay(r) : d), day);
  return after.reduce((s, r) => s + r.netIn - r.netOut, 0) + flows.reduce((s, f) => (f.date > last ? s + f.amount : s), 0);
}

export function normalizeRecords(list: unknown): RecordRow[] {
  if (!Array.isArray(list)) return [];
  const map = new Map<string, RecordRow>();
  for (const r of list as Partial<RecordRow>[]) {
    if (!r || !/^\d{4}-\d{2}$/.test(String(r.month ?? ''))) continue;
    map.set(String(r.month), {
      month: String(r.month),
      totalAssets: num(r.totalAssets),
      cashAssets: num(r.cashAssets),
      otherAssets: num(r.otherAssets),
      netIn: num(r.netIn),
      netOut: num(r.netOut),
      liabilities: num(r.liabilities),
      note: r.note ? String(r.note) : '',
      ...(/^\d{4}-\d{2}-\d{2}$/.test(String(r.asOf ?? '')) ? { asOf: String(r.asOf) } : {}),
    });
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export function buildSeries(records: RecordRow[]): SeriesRow[] {
  const s = [...records].sort((a, b) => a.month.localeCompare(b.month));
  let peak = 0;
  let cum = 1;
  let pending = 0;
  return s.map((r, i) => {
    const prev = i > 0 ? s[i - 1].totalAssets : 0;
    const flow = r.netIn - r.netOut;
    let rate: number | null = null;
    let gain: number | null = null;
    let stale = false;
    if (i > 0 && prev > 0) {
      if (r.totalAssets === prev) {
        stale = true;
        pending += flow;
      } else {
        gain = r.totalAssets - prev - (pending + flow);
        rate = (gain / prev) * 100;
        pending = 0;
      }
    } else {
      pending = 0;
    }
    if (rate !== null) cum *= 1 + rate / 100;
    peak = Math.max(peak, r.totalAssets);
    return {
      ...r,
      invested: Math.max(0, r.totalAssets - r.cashAssets - r.otherAssets),
      prevTotal: prev,
      netFlow: flow,
      change: r.totalAssets - prev,
      stale,
      gain,
      rate,
      drawdown: peak === 0 ? 0 : ((r.totalAssets - peak) / peak) * 100,
      cumRate: (cum - 1) * 100,
      netWorth: r.totalAssets - r.liabilities,
    };
  });
}

/* ── XIRR ── */
interface CashFlow {
  date: Date;
  amount: number;
}
const years = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 864e5 / 365;

export function xirr(flows: CashFlow[], guess = 0.1): number | null {
  if (flows.length < 2 || !flows.some((f) => f.amount > 0) || !flows.some((f) => f.amount < 0)) return null;
  const t0 = flows[0].date;
  let r = guess;
  for (let i = 0; i < 100; i++) {
    let v = 0;
    let d = 0;
    for (const f of flows) {
      const e = years(t0, f.date);
      v += f.amount / Math.pow(1 + r, e);
      d += (-e * f.amount) / Math.pow(1 + r, e + 1);
    }
    if (!Number.isFinite(v) || !Number.isFinite(d) || d === 0) return null;
    const next = r - v / d;
    if (!Number.isFinite(next) || next <= -0.999999) return null;
    if (Math.abs(next - r) < 1e-7) return next * 100;
    r = next;
  }
  return null;
}

export interface YearSummary {
  year: string;
  months: number;
  startTotal: number;
  endTotal: number;
  change: number;
  flow: number;
  gain: number;
  twr: number;
  mwr: number | null;
  /** 未滿 12 個月：報酬是該期間的實際值，沒有年化 */
  partial: boolean;
  cashRatio: number;
  rows: SeriesRow[];
}

export function yearSummaries(series: SeriesRow[]): YearSummary[] {
  const byYear = new Map<string, { start: number; first: boolean; rows: SeriesRow[]; flow: number; twr: number }>();
  series.forEach((r, i) => {
    const y = yearOf(r.month);
    let g = byYear.get(y);
    if (!g) {
      // 起始值＝上一年最後一筆；資料第一年則是首筆本身
      g = { start: i === 0 ? r.totalAssets : series[i - 1].totalAssets, first: i === 0, rows: [], flow: 0, twr: 1 };
      byYear.set(y, g);
    }
    // 首筆的進出金已經包含在起始值裡，不重複計
    if (i > 0) g.flow += r.netFlow;
    if (r.rate !== null) g.twr *= 1 + r.rate / 100;
    g.rows.push(r);
  });
  return [...byYear.entries()]
    .map(([year, g]) => {
      const last = g.rows[g.rows.length - 1];
      const flows: CashFlow[] = [];
      if (g.start > 0)
        flows.push({ date: g.first ? monthEnd(g.rows[0].month) : new Date(Number(year), 0, 1), amount: -g.start });
      g.rows.forEach((r, i) => {
        if (g.first && i === 0) return;
        if (r.netFlow !== 0) flows.push({ date: monthEnd(r.month), amount: -r.netFlow });
      });
      flows.push({ date: monthEnd(last.month), amount: last.totalAssets });
      let mwr = xirr(flows);
      const partial = g.rows.length < 12;
      if (partial && mwr !== null) {
        const span = Math.max(1, Number(last.month.slice(5)) - Number(g.rows[0].month.slice(5)) + 1);
        mwr = (Math.pow(1 + mwr / 100, span / 12) - 1) * 100;
      }
      const change = last.totalAssets - g.start;
      return {
        year,
        months: g.rows.length,
        startTotal: g.start,
        endTotal: last.totalAssets,
        change,
        flow: g.flow,
        gain: change - g.flow,
        twr: (g.twr - 1) * 100,
        mwr,
        partial,
        cashRatio: last.totalAssets > 0 ? (last.cashAssets / last.totalAssets) * 100 : 0,
        rows: g.rows,
      };
    })
    .sort((a, b) => Number(b.year) - Number(a.year));
}

export interface PerfStats {
  months: number;
  cumTwr: number;
  annTwr: number;
  /** 近 12 個有效月份的年化報酬（幾何）與年波動 */
  recentAnn: number;
  recentVol: number;
  recentMonths: number;
  winRate: number;
  sampled: number;
  volatility: number;
  maxDrawdown: number;
  peak: number;
  peakMonth: string;
  best: SeriesRow | null;
  worst: SeriesRow | null;
}

const std = (a: number[]) => {
  if (!a.length) return 0;
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length);
};

export function perfStats(series: SeriesRow[]): PerfStats | null {
  if (!series.length) return null;
  const rated = series.filter((r) => r.rate !== null);
  const rates = rated.map((r) => r.rate as number);
  const chain = rates.reduce((f, r) => f * (1 + r / 100), 1);
  const span = Math.max(1, monthDiff(series[0].month, series[series.length - 1].month));
  const recent = rates.slice(-12);
  const rc = recent.reduce((f, r) => f * (1 + r / 100), 1);
  const peakRow = series.reduce((a, b) => (b.totalAssets > a.totalAssets ? b : a));
  return {
    months: series.length,
    cumTwr: (chain - 1) * 100,
    annTwr: chain > 0 ? (Math.pow(chain, 12 / span) - 1) * 100 : 0,
    recentAnn: recent.length && rc > 0 ? (Math.pow(rc, 12 / recent.length) - 1) * 100 : 0,
    recentVol: std(recent) * Math.sqrt(12),
    recentMonths: recent.length,
    winRate: rates.length ? (rates.filter((r) => r > 0).length / rates.length) * 100 : 0,
    sampled: rates.length,
    volatility: std(rates),
    maxDrawdown: Math.min(0, ...series.map((r) => r.drawdown)),
    peak: peakRow.totalAssets,
    peakMonth: peakRow.month,
    best: rated.length ? rated.reduce((a, b) => ((b.rate as number) > (a.rate as number) ? b : a)) : null,
    worst: rated.length ? rated.reduce((a, b) => ((b.rate as number) < (a.rate as number) ? b : a)) : null,
  };
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 例行每月投入：近 12 個月平均，排除一次性的大額進出（貸款入金、買房提領） */
export function typicalInflow(series: SeriesRow[]): number {
  const flows = series.slice(-12).map((r) => r.netFlow);
  if (!flows.length) return 0;
  const limit = Math.max(median(flows.map(Math.abs)) * 4, 300000);
  const normal = flows.filter((f) => Math.abs(f) <= limit);
  const basis = normal.length >= Math.min(6, flows.length) ? normal : flows;
  return basis.reduce((a, b) => a + b, 0) / basis.length;
}
