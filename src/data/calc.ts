import type { Flow, MonthPart, RecordRow } from './types';
import { dateOf, dayOf, isDay, isMonth, monthDiff, monthEnd, num } from './format';

/* 績效計算。月報酬＝扣掉存提款之後的漲跌 ÷（期初＋存提款照在場天數加權），再逐月連乘（TWR）；
   另外算把進出時間也算進去的 MWR。所有畫面都用這裡算出來的同一組「有效月報酬」。 */

/** 一筆存提款。t＝從哪一天開始在場（從 1970 算起第幾天，可以是半天） */
export interface Move {
  t: number;
  amount: number;
  /** 更正：從這一段的起點就當作改對了 */
  fix?: boolean;
  /** 什麼時候記的、記的當下（還沒加進去之前）的總資產。大筆的才有，見 growthOf */
  at?: number;
  was?: number;
}
export interface SeriesRow extends RecordRow {
  /** 這個數字是哪一天的 */
  day: string;
  /** 還沒月結：從上次月結到現在 */
  live?: boolean;
  /** 月底價還沒到齊，先用暫估的 */
  est?: boolean;
  invested: number;
  prevTotal: number;
  netFlow: number;
  change: number;
  /** 總資產和上月完全相同（或沒填）＝那個月沒更新，不算報酬，進出金併到下一個有更新的月份 */
  stale: boolean;
  /** 扣掉進出金後的市場損益；首月與沒更新的月份為 null */
  gain: number | null;
  rate: number | null;
  /** 這個報酬其實是幾個月合計的（中間漏記或沒更新） */
  cover: number;
  /** 離最高點多少 %，看的是扣掉存提款的報酬，存錢進來不會把跌幅蓋掉 */
  drawdown: number;
  cumRate: number;
  netWorth: number;
  moves: Move[];
  /** 更正了多少：不算存提款，也不算賺賠 */
  fixed: number;
  /** 有大筆存提款、不知道當天的總資產：報酬是照天數估的 */
  loose: boolean;
  /** 從最高點到這裡，中間有這樣的月份：離最高點多少也是估的 */
  dropLoose: boolean;
}

/** 這個月現金多了一大筆，存進來卻沒記到那麼多，投資的部分也沒有跟著變少（不是賣股票換的）：
    多半是貸款、獎金忘了記成存進來，會被當成投資賺的。回傳多了多少，不像的就是 0。
    sold＝那個月有記錄的賣股票，拿回來多少 */
export function strayCash(
  prev: Pick<RecordRow, 'totalAssets' | 'cashAssets'>,
  r: Pick<RecordRow, 'totalAssets' | 'cashAssets' | 'netIn' | 'netOut'>,
  sold = 0
): number {
  // 以前沒填現金的，不知道多了多少
  if (!(prev.cashAssets > 0)) return 0;
  const more = r.cashAssets - prev.cashAssets - (r.netIn - r.netOut) - Math.max(0, sold);
  const rest = r.totalAssets - r.cashAssets - (prev.totalAssets - prev.cashAssets);
  return more >= Math.max(1e5, prev.totalAssets * 0.05) && rest >= more * -0.3 ? Math.round(more) : 0;
}

/** 哪幾個月像是有錢存進來卻沒記，各多少。中間漏了月份的看不出來；按過「沒問題」的（skip）不算 */
export const strayMonths = (
  records: RecordRow[],
  trades: { date: string; twd: number }[],
  skip: string[] = []
): { month: string; twd: number }[] =>
  records.flatMap((r, i) => {
    const p = records[i - 1];
    if (!p || monthDiff(p.month, r.month) !== 1 || skip.includes(strayKey(r.month))) return [];
    const twd = strayCash(p, r, soldIn(trades, r.month));
    return twd ? [{ month: r.month, twd }] : [];
  });
export const strayKey = (month: string) => `stray-${month}`;
/** 那個月賣股票拿回來多少，扣掉買的 */
export const soldIn = (trades: { date: string; twd: number }[], month: string) =>
  trades.reduce((s, t) => (t.date.startsWith(month) ? s - t.twd : s), 0);

/** 當初從舊檔案匯入時留下的備註，不是使用者寫的 */
export const IMPORTED = '歷史資料導入';
export const yearOf = (m: string) => m.slice(0, 4);
/** 這筆月結的數字代表哪一天 */
export const recordDay = (r: Pick<RecordRow, 'month' | 'asOf'>) => r.asOf ?? dayOf(monthEnd(r.month));
/** 最後一次月結結到哪一天。那天以前的數字已經定了 */
export const closedDay = (records: RecordRow[]) =>
  records.reduce((d, r) => (r.totalAssets > 0 && recordDay(r) > d ? recordDay(r) : d), '');
/** 還沒算進任何一筆月結的存提款。不管日期是哪天，錢都是最後一次月結之後才進到總資產裡的 */
export const openFlows = (flows: Flow[]) => flows.filter((f) => !f.in);
/** 存進來、拿出去各多少。更正的兩邊都不算 */
export const inOf = (f: Flow) => (f.fix ? 0 : Math.max(0, f.amount));
export const outOf = (f: Flow) => (f.fix ? 0 : Math.max(0, -f.amount));
const netOfFlows = (list: Flow[]) => list.reduce((s, f) => s + inOf(f) - outOf(f), 0);
const fixedOf = (list: Move[]) => list.reduce((s, m) => s + (m.fix ? m.amount : 0), 0);

/**
 * 從某一天之後到現在，總共放進來多少（負的是拿出去）。
 * 已經月結的期間用月結上的數字，還沒月結的用存提款紀錄，不會重複也不會漏。
 */
export function netFlowSince(day: string, records: RecordRow[], flows: Flow[]): number {
  const after = records.filter((r) => recordDay(r) > day);
  const closed = closedDay(records);
  // 從月結那天算起，沒算進去的全都在它之後；從更晚的日子算起，才需要看日期
  const open = openFlows(flows).filter((f) => day <= closed || f.date > day);
  return after.reduce((s, r) => s + r.netIn - r.netOut, 0) + netOfFlows(open);
}

export function normalizeRecords(list: unknown): RecordRow[] {
  if (!Array.isArray(list)) return [];
  const map = new Map<string, RecordRow>();
  for (const r of list as Partial<RecordRow>[]) {
    if (!r || !isMonth(r.month)) continue;
    map.set(String(r.month), {
      month: String(r.month),
      totalAssets: num(r.totalAssets),
      cashAssets: num(r.cashAssets),
      otherAssets: num(r.otherAssets),
      netIn: num(r.netIn),
      netOut: num(r.netOut),
      liabilities: num(r.liabilities),
      note: r.note ? String(r.note) : '',
      ...(isDay(r.asOf) ? { asOf: String(r.asOf) } : {}),
      ...(r.auto ? { auto: true } : {}),
      // 以前的自動月結沒有這個記號
      ...(r.fill || r.auto ? { fill: r.auto || r.fill === 'end' ? ('end' as const) : ('now' as const) } : {}),
      ...(Array.isArray(r.rough) && r.rough.length ? { rough: r.rough.map(String).slice(0, 40) } : {}),
      ...(Array.isArray(r.parts) && r.parts.length ? { parts: partsOf(r.parts) } : {}),
    });
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

const partsOf = (list: Partial<MonthPart>[]): MonthPart[] =>
  list
    .filter((x) => x?.id && num(x.twd))
    .map((x) => ({
      id: String(x.id),
      name: String(x.name ?? ''),
      twd: num(x.twd),
      ...(isDay(x.from) ? { from: String(x.from) } : {}),
    }));

const at = (day: string) => dateOf(day).getTime();
export const dayNo = (day: string) => at(day) / 864e5;
const between = (a: string, b: string) => dayNo(b) - dayNo(a);
/** 報酬率的分母：期初的錢，加上這段期間的存提款 × 它在場的時間比例。大筆提領到幾乎歸零時才退回期初 */
function baseOf(start: number, moves: Move[], from: number, to: number): number {
  const all = Math.max(1, to - from);
  // 更正的從一開始就當作改對了，不管是在哪個月改的
  const part = (m: Move) => (m.fix ? 1 : Math.min(1, Math.max(0, (to - m.t) / all)));
  const b = start + moves.reduce((s, m) => s + m.amount * part(m), 0);
  return b > start * 0.2 ? b : start;
}
/** 存提款占總資產這麼多，就記下當天的總資產；多到這樣卻不知道的，報酬只能說「約」 */
export const BIG = 0.05;
const ROUGH = 0.1;
/** 這段期間有大筆存提款、又不知道當天的總資產：報酬只能說「約」 */
export const looseOf = (start: number, moves: Move[]): boolean =>
  moves.some((m) => !m.fix && !m.was && Math.abs(m.amount) >= start * ROUGH);
/** 一段期間的報酬率（%），end＝期末的總資產。大筆存提款有記下當時總資產的，從那裡切開、一段一段算再乘起來，
    放多少錢進來都不影響；其他的照在場的天數加權 */
export function growthOf(start: number, moves: Move[], from: string, to: string, end: number): number {
  const cuts = moves.filter((m) => m.was).sort((p, q) => (p.at ?? 0) - (q.at ?? 0));
  let rest = moves.filter((m) => !m.was);
  let [s, lo, all] = [start, dayNo(from), 0];
  const step = (value: number, day: number, list: Move[]) => {
    const net = list.reduce((t, m) => t + m.amount, 0);
    const r = s + net > 0 ? Math.max(-1, (value - s - net) / baseOf(s, list, lo, day)) : 0;
    all += r + all * r;
  };
  for (const c of cuts) {
    const early = (m: Move) => m.fix || (m.at && c.at ? m.at < c.at : m.t <= c.t);
    step(c.was as number, c.t, rest.filter(early));
    rest = rest.filter((m) => !early(m));
    [s, lo] = [(c.was as number) + c.amount, c.t];
  }
  step(end, dayNo(to), rest);
  return all * 100;
}
/** 這一期的存提款各是哪一天。有記的照記的那天；月結上多填的、沒說是哪天的，當作在期中 */
export function movesOf(net: number, mine: Flow[], from: string, to: string): Move[] {
  const [lo, hi] = [dayNo(from), dayNo(to)];
  const list = mine.map((f): Move => {
    if (f.fix) return { t: lo, amount: f.amount, fix: true };
    // 記下總資產的那種，錢是記的那天才算進來的
    const day = f.was && f.o ? dayOf(new Date(f.o)) : f.date;
    const t = Math.min(hi, Math.max(lo + 1, dayNo(day)));
    return { t, amount: f.amount, ...(f.o ? { at: f.o } : {}), ...(f.was && f.o ? { was: f.was } : {}) };
  });
  const rest = net - list.reduce((s, m) => s + (m.fix ? 0 : m.amount), 0);
  return Math.abs(rest) < 1 ? list : [...list, { t: (lo + hi) / 2, amount: rest }];
}

/** 現在的持倉。接在最後一筆月結後面，報酬才會算到今天 */
export interface Live {
  day: string;
  month: string;
  total: number;
  cash: number;
  other: number;
}
/** 最後一筆月結之後到現在，當成還沒結的一期。這個月先記過一次的，連那次一起算到現在 */
function liveRow(s: RecordRow[], flows: Flow[], live: Live): { rows: RecordRow[]; row: RecordRow } | null {
  const last = s[s.length - 1];
  if (!last || !(last.totalAssets > 0) || last.month > live.month) return null;
  const early = last.month === live.month ? last : null;
  if (early ? s.length < 2 : recordDay(last) >= live.day) return null;
  const open = openFlows(flows);
  const row: RecordRow = {
    month: live.month,
    asOf: live.day,
    note: early?.note ?? '',
    totalAssets: live.total,
    cashAssets: live.cash,
    otherAssets: live.other,
    liabilities: last.liabilities,
    netIn: (early?.netIn ?? 0) + open.reduce((t, f) => t + inOf(f), 0),
    netOut: (early?.netOut ?? 0) + open.reduce((t, f) => t + outOf(f), 0),
  };
  return { rows: early ? s.slice(0, -1) : s, row };
}

export function buildSeries(records: RecordRow[], flows: Flow[] = [], live?: Live): SeriesRow[] {
  const sorted = [...records].sort((a, b) => a.month.localeCompare(b.month));
  const more = live ? liveRow(sorted, flows, live) : null;
  const s = more ? [...more.rows, more.row] : sorted;
  let peak = 1;
  let cum = 1;
  let shaky = false;
  /** 還沒算進任何一期的存提款，和從哪一天開始累積 */
  let pending: Move[] = [];
  let from = s[0] ? recordDay(s[0]) : '';
  let last = s[0]?.month ?? '';
  let was = 0;
  return s.map((r, i) => {
    const prev = was;
    const flow = r.netIn - r.netOut;
    const day = recordDay(r);
    const open = more?.row === r;
    const mine = flows.filter((f) => f.in === r.month || (open && !f.in));
    // 首筆的進出金已經包含在起始值裡
    const moves = i ? movesOf(flow, mine, recordDay(s[i - 1]), day) : [];
    // 沒有大筆提領，總資產卻是 0：那個月沒填好，不是賠光
    const blank = r.totalAssets <= 0 && prev > 0 && flow > -prev / 2 && !open;
    if (!blank) was = r.totalAssets;
    let rate: number | null = null;
    let gain: number | null = null;
    let stale = false;
    let loose = false;
    let cover = 0;
    if (i > 0 && prev > 0) {
      pending = [...pending, ...moves];
      if ((r.totalAssets === prev && !open) || blank) stale = true;
      else {
        gain = r.totalAssets - prev - pending.reduce((t, m) => t + m.amount, 0);
        rate = growthOf(prev, pending, from, day, r.totalAssets);
        loose = looseOf(prev, pending);
        cover = Math.max(1, monthDiff(last, r.month));
        last = r.month;
        from = day;
        pending = [];
      }
    } else {
      pending = [];
      last = r.month;
      from = day;
    }
    if (rate !== null) cum *= Math.max(0, 1 + rate / 100);
    // 創了新高，之前的都不影響
    shaky = cum < peak && (shaky || loose);
    peak = Math.max(peak, cum);
    return {
      ...r,
      day,
      ...(open ? { live: true } : {}),
      invested: Math.max(0, r.totalAssets - r.cashAssets - r.otherAssets),
      prevTotal: prev,
      netFlow: flow,
      change: blank ? 0 : r.totalAssets - prev,
      stale,
      gain,
      rate,
      cover,
      drawdown: (cum / peak - 1) * 100,
      cumRate: (cum - 1) * 100,
      netWorth: r.totalAssets - r.liabilities,
      moves,
      fixed: fixedOf(moves),
      loose,
      dropLoose: shaky,
    };
  });
}
/** 有更新的月份才能當一段期間的起點或終點：沒更新的那個月，漲跌會算到下一次更新 */
const settledRow = (r: SeriesRow, i: number) => i === 0 || r.rate !== null;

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
    const next = r - v / d;
    if (!Number.isFinite(next) || next <= -0.999999) break;
    if (Math.abs(next - r) < 1e-7) return next * 100;
    r = next;
  }
  // 牛頓法在大賠的年份會跳出範圍，改用二分法慢慢夾
  const npv = (x: number) => flows.reduce((s, f) => s + f.amount / Math.pow(1 + x, years(t0, f.date)), 0);
  let lo = -0.9999,
    hi = 100;
  if (!(npv(lo) * npv(hi) < 0)) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid;
    else lo = mid;
  }
  return lo * 100;
}

export interface YearSummary {
  year: string;
  /** 這一年算了幾個月的報酬。第一年從第一筆月結之後才開始算 */
  months: number;
  startTotal: number;
  endTotal: number;
  /** 從哪天算到哪天。年底那個月沒更新的話，只算到最後一次更新，剩下的歸到隔年；live＝到現在 */
  startDay: string;
  endDay: string;
  /** 去年底那個月沒更新，只好從更早的月底算起：這一年其實不只十二個月 */
  wide: boolean;
  /** 沒有算到那一年最後一筆 */
  short: boolean;
  live: boolean;
  change: number;
  flow: number;
  /** 更正了多少 */
  fixed: number;
  gain: number;
  twr: number;
  /** 有大筆存提款、不知道當天的總資產：報酬是估的 */
  loose: boolean;
  mwr: number | null;
  /** 未滿 12 個月：報酬是該期間的實際值，沒有年化 */
  partial: boolean;
  cashRatio: number;
  rows: SeriesRow[];
}

export function yearSummaries(series: SeriesRow[]): YearSummary[] {
  const byYear = new Map<string, { from: number; to: number; rows: SeriesRow[]; twr: number }>();
  /** 最近一次有更新的是第幾筆 */
  let anchor = 0;
  series.forEach((r, i) => {
    const y = yearOf(r.month);
    const g = byYear.get(y) ?? { from: anchor, to: anchor, rows: [], twr: 1 };
    byYear.set(y, g);
    g.rows.push(r);
    if (r.rate !== null) g.twr *= Math.max(0, 1 + r.rate / 100);
    if (settledRow(r, i)) g.to = anchor = i;
  });
  return [...byYear.entries()]
    .map(([year, g]) => {
      const [first, last] = [series[g.from], series[g.to]];
      const start = first.totalAssets;
      const moves = series.slice(g.from + 1, g.to + 1).flatMap((r) => r.moves);
      const fixed = fixedOf(moves);
      const flow = moves.reduce((s, m) => s + m.amount, 0) - fixed;
      const flows: CashFlow[] = [];
      if (start > 0) flows.push({ date: dateOf(first.day), amount: -start });
      for (const m of moves) flows.push({ date: new Date(m.t * 864e5), amount: -m.amount });
      flows.push({ date: dateOf(last.day), amount: last.totalAssets });
      // XIRR 是換算成一年的，乘回實際經過的天數，才是這段期間真的賺多少
      const days = between(first.day, last.day);
      const irr = days > 20 ? xirr(flows) : null;
      const months = monthDiff(first.month, last.month);
      const change = last.totalAssets - start;
      return {
        year,
        months,
        startTotal: start,
        endTotal: last.totalAssets,
        startDay: first.day,
        endDay: last.day,
        wide: first.month < `${Number(year) - 1}-12`,
        short: last !== g.rows[g.rows.length - 1],
        live: !!last.live,
        change,
        flow,
        fixed,
        gain: change - flow - fixed,
        twr: (g.twr - 1) * 100,
        loose: series.slice(g.from + 1, g.to + 1).some((r) => r.loose),
        mwr: irr === null ? null : (Math.pow(1 + irr / 100, days / 365) - 1) * 100,
        partial: months < 12 || !!last.live,
        cashRatio: last.totalAssets > 0 ? (last.cashAssets / last.totalAssets) * 100 : 0,
        rows: g.rows,
      };
    })
    .sort((a, b) => Number(b.year) - Number(a.year));
}

interface PerfStats {
  /** 從哪天到哪天 */
  from: string;
  to: string;
  /** 經過幾個月 */
  months: number;
  cumTwr: number;
  /** 滿一年才換算成一年，不然就是這段期間的報酬 */
  annTwr: number;
  /** 滿一年了 */
  long: boolean;
  /** 近一年的報酬：從最接近一年前的那筆月結算起。資料不滿一年就是從頭到現在 */
  recent: number;
  recentFrom: SeriesRow;
  recentYear: boolean;
  /** 那段期間有大筆存提款、不知道當天的總資產：報酬是估的 */
  recentLoose: boolean;
  loose: boolean;
  /** 現在離最高點多少、跌最深的那次，是不是估的 */
  dropLoose: boolean;
  maxLoose: boolean;
  /** 最近一年的年波動；不到 6 個單月就不算 */
  recentVol: number | null;
  winRate: number;
  wins: number;
  /** 有逐月更新、可以單獨比較的月份 */
  sampled: number;
  /** 另外有幾段是好幾個月合計的 */
  merged: number;
  /** 從高點跌最多的一次，和跌到底是哪個月 */
  maxDrawdown: number;
  bottomMonth: string;
  /** 現在就是跌最深的時候 */
  bottomNow: boolean;
  /** 離最高點多少（含現在）、最高點是哪個月 */
  drawdown: number;
  peakMonth: string;
  best: SeriesRow | null;
  worst: SeriesRow | null;
}

const std = (a: number[]) => {
  if (a.length < 2) return 0;
  const m = a.reduce((x, y) => x + y, 0) / a.length;
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
};

/** 幾年前的今天，最接近的那一筆月結。「近一年」和圖上的「1 年」都從這裡算起，數字才會一樣。
    沒更新過的月份不能當起點 */
export function yearsBack(series: SeriesRow[], n = 1): SeriesRow {
  const last = series[series.length - 1];
  const goal = at(last.day) - 365 * n * 864e5;
  const far = (r: SeriesRow) => Math.abs(at(r.day) - goal);
  return series.filter((r, i) => settledRow(r, i) && r !== last).reduce((a, b) => (far(b) < far(a) ? b : a), series[0]);
}

export function perfStats(series: SeriesRow[]): PerfStats | null {
  // 只有一筆算不出任何報酬
  if (!series.some((r) => r.rate !== null)) return null;
  const first = series[0],
    last = series[series.length - 1];
  // 還沒過完的這個月不拿來和整個月的比
  const done = series.filter((r) => r.rate !== null && !r.live);
  // 價格還沒定案的，數字還會變，先不算
  const single = done.filter((r) => r.cover === 1 && !r.est);
  const rates = single.map((r) => r.rate as number);
  const index = (r: SeriesRow) => 1 + r.cumRate / 100;
  const chain = index(last);
  const days = Math.max(1, between(first.day, last.day));
  const long = days >= 360;
  const goal = at(last.day) - 365 * 864e5;
  const from = yearsBack(series);
  const recent = index(from) > 0 ? chain / index(from) : 1;
  const year = single.filter((r) => r.day > from.day).map((r) => r.rate as number);
  const top = series.reduce((a, b) => (b.cumRate > a.cumRate ? b : a));
  const low = series.reduce((a, b) => (b.drawdown < a.drawdown ? b : a));
  const wins = rates.filter((r) => r > 0).length;
  const pick = (better: (a: number, b: number) => boolean) =>
    single.length ? single.reduce((a, b) => (better(b.rate as number, a.rate as number) ? b : a)) : null;
  return {
    from: first.day,
    to: last.day,
    // 用天數換算：1 號打開的時候，新的那個月才過一天，不能多算一個月
    months: Math.max(1, Math.round(days / 30.4375)),
    cumTwr: (chain - 1) * 100,
    annTwr: (long && chain > 0 ? Math.pow(chain, 365.25 / days) - 1 : chain - 1) * 100,
    long,
    recent: (recent - 1) * 100,
    recentFrom: from,
    recentYear: Math.abs(at(from.day) - goal) < 45 * 864e5,
    recentLoose: series.some((r) => r.loose && r.day > from.day),
    loose: series.some((r) => r.loose),
    dropLoose: last.dropLoose,
    maxLoose: low.dropLoose,
    recentVol: year.length >= 6 ? std(year) * Math.sqrt(12) : null,
    winRate: rates.length ? (wins / rates.length) * 100 : 0,
    wins,
    sampled: rates.length,
    merged: done.length - single.length,
    maxDrawdown: Math.min(0, low.drawdown),
    bottomMonth: low.month,
    bottomNow: low === last && !!last.live,
    drawdown: last.drawdown,
    peakMonth: top.month,
    best: pick((a, b) => a > b),
    worst: pick((a, b) => a < b),
  };
}

const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 例行每月投入：近 12 個月平均，排除一次性的大額進出（貸款入金、買房提領）。還沒過完的這個月不算 */
export function typicalInflow(series: SeriesRow[]): number {
  const flows = series
    .filter((r) => !r.live)
    .slice(-12)
    .map((r) => r.netFlow);
  if (!flows.length) return 0;
  const limit = Math.max(median(flows.map(Math.abs)) * 4, 300000);
  const normal = flows.filter((f) => Math.abs(f) <= limit);
  const basis = normal.length >= Math.min(6, flows.length) ? normal : flows;
  return basis.reduce((a, b) => a + b, 0) / basis.length;
}
