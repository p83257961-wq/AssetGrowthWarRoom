import type { AllocDoc, GrowthDoc } from './types';
import { CASH } from './types';
import {
  closingHeld,
  deviationLevel,
  deviationOf,
  groupHoldings,
  missingMonths,
  monthBaseline,
  totalsOf,
} from './alloc';
import { autoClose } from './auto';
import {
  buildSeries,
  growthOf,
  looseOf,
  movesOf,
  netFlowSince,
  openFlows,
  perfStats,
  recordDay,
  strayMonths,
  typicalInflow,
  yearSummaries,
  type Live,
  type SeriesRow,
} from './calc';
import { isCashLike, typedAt } from './close';
import { evenOut, healFlows, present } from './pair';
import { withGone } from './fuse';
import { addMonths, dateOf, dayOf, mdOf, monthDiff, monthOf } from './format';
import { dividendsIn, monthMoves, partsIn } from './money';
import { isAuto } from './qty';
import { closeText, dayMove, staleAssets, type OddPrice } from './quotes';
import { guessTicker, isFund } from './ticker';
import { buildTodos, lastDays } from './todos';

export type { Todo, TodoAction } from './todos';

/** 上次打開時的總資產。put＝到那時為止一共放進來多少，兩次相減才不會把存錢算成賺錢 */
export interface Seen {
  day: string;
  total: number;
  put: number;
}
export interface Extra {
  lastBackup: number;
  odd?: OddPrice[];
  /** 抓到的匯率差太多，等使用者確認 */
  oddFx?: number | null;
  /** 這次打開沒抓到匯率 */
  fxDown?: boolean;
  /** 這台裝置的日期不對 */
  clockOff?: boolean;
  seen?: Seen | null;
  /** 還沒選過漲跌要用什麼顏色 */
  askGain?: boolean;
}

/** 那個時間點到今天，隔了幾天（看日期，不看幾點） */
const daysSince = (t: number, today: string) =>
  t ? Math.round((dateOf(today).getTime() - dateOf(dayOf(new Date(t))).getTime()) / 864e5) : 0;

/** 550 萬是舊版範例的預設值，不是真的 */
const FAKE_START = 5500000;

/** 由兩份文件推導出所有畫面要用的數字，只有這裡算，各頁不會打架 */
function buildNumbers(g: GrowthDoc, a: AllocDoc, now: Date, extra: Extra) {
  const fx = a.refData.usdToTwd;
  const cur = monthOf(now);
  const today = dayOf(now);
  const y = now.getFullYear();
  const totals = totalsOf(a.assets, fx);
  const groups = groupHoldings(a.assets, fx, a.categoryOrder);
  const hasHoldings = a.assets.length > 0;

  /* 最後一筆月結之後到現在，報酬接著算。總覽和績效用的是同一條 */
  const here: Live | undefined = hasHoldings
    ? { day: today, month: cur, total: totals.total, cash: totals.cash + totals.emergency, other: totals.other }
    : undefined;
  const { books, flows, waiting } = withPending(g, a, cur);
  const series = buildSeries(books, flows, here).map((r) =>
    waiting.includes(r.month) || (r.rough?.length && !r.live) ? { ...r, est: true } : r
  );
  const years = yearSummaries(series);
  const stats = perfStats(series);
  const latest = g.records[g.records.length - 1] ?? null;
  /** 現在的總資產：有持倉就用持倉即時加總，否則用最近一筆月結 */
  const total = hasHoldings ? totals.total : (latest?.totalAssets ?? 0);

  /** 從某個時點到現在，投資賺賠多少：總變化扣掉這段期間的存提款 */
  const since = (value: number, day: string) => {
    const flow = netFlowSince(day, books, flows);
    const inside = books.filter((r) => recordDay(r) > day).map((r) => r.month);
    const mine = flows.filter((f) => (f.in ? inside.includes(f.in) : true));
    const moves = movesOf(flow, mine, day, today);
    const fixed = moves.reduce((s, m) => s + (m.fix ? m.amount : 0), 0);
    const rate = value > 0 ? growthOf(value, moves, day, today, total) : 0;
    const loose = looseOf(value, moves);
    return { change: total - value, flow, fixed, market: total - value - flow - fixed, rate, loose };
  };
  /** 到現在為止一共放進來多少（不含開始記錄時就有的），更正也算在裡面 */
  const put =
    netFlowSince(g.records.length ? recordDay(g.records[0]) : '', g.records, g.flows) +
    g.flows.reduce((s, f) => s + (f.fix ? f.amount : 0), 0);

  /* 本月：和最接近月初的已知數字比 */
  const base = hasHoldings || latest?.month === cur ? monthBaseline(now, g.records, a) : null;
  // 剛好是某一筆月結的那天，就用那一筆的數字：和今年以來同一個起點，才不會差一塊錢
  const from = base && series.find((r) => !r.live && r.day === dayOf(base.date));
  const month = base ? { base, ...since(from ? from.totalAssets : base.value, dayOf(base.date)) } : null;

  /** 月初到現在，一個新的收盤價都還沒有：不能說「沒有變」 */
  const still =
    !!base &&
    a.assets.some((x) => isAuto(x) && x.value > 0) &&
    a.assets.every((x) => !isAuto(x) || !(x.value > 0) || (x.liveDay ?? '') <= dayOf(base.date));

  /* 今年：和「績效」頁的今年是同一列 */
  const yr = years.find((r) => r.year === String(y));
  // 沒有去年的紀錄才用舊版手動填的年初值
  const typed = a.refData.startYearValue === FAKE_START ? 0 : a.refData.startYearValue;
  const whole = (day: string) => day === `${y - 1}-12-31` || day.startsWith(`${y}-01`);
  const ytd =
    yr && yr.months > 0 && yr.startTotal > 0
      ? {
          market: yr.gain,
          flow: yr.flow,
          fixed: yr.fixed,
          rate: yr.twr,
          loose: yr.loose,
          label: whole(yr.startDay) ? '今年以來' : `${mdOf(dateOf(yr.startDay))} 以來`,
          /** 中間有月份還是用暫估價結的 */
          est: series.some((r) => r.est && r.day >= yr.startDay),
        }
      : !yr && typed > 0
        ? { ...since(typed, `${y - 1}-12-31`), label: '今年以來', est: false }
        : null;

  /* 和上次打開時比 */
  const seen = extra.seen && extra.seen.day < today && extra.seen.total > 0 ? extra.seen : null;
  const visit = seen
    ? {
        days: Math.round((dateOf(today).getTime() - dateOf(seen.day).getTime()) / 864e5),
        day: seen.day,
        change: total - seen.total - (put - seen.put),
      }
    : null;

  /* 現金 */
  const cashGroup = groups.find((x) => x.category === CASH);
  const cashTarget = cashGroup?.target ?? 0;
  const cashPct = totals.investable > 0 ? (totals.cash / totals.investable) * 100 : 0;
  const reserve = totals.cash + totals.emergency;
  const runway = g.monthlyExpense > 0 ? reserve / g.monthlyExpense : null;

  const deviation = deviationOf(groups);

  /* 自動股價 */
  const autos = a.assets.filter(isAuto);
  const opened = openFlows(flows);
  const day = dayMove(a.assets, fx, total, now, (d) =>
    opened.filter((f) => f.date > d).reduce((s, f) => s + f.amount, 0)
  );
  const dues = a.assets.filter((x) => x.liveDue);

  /* 自己填的那些是什麼時候填的 */
  const manual = a.assets.filter((x) => !isAuto(x) && x.value > 0);
  /** 最舊的那一項。一項都沒有就是 0 */
  const oldest = (l: typeof manual) => (l.length ? Math.min(...l.map((x) => typedAt(x, a.refData))) : 0);
  const cashAt = oldest(manual.filter(isCashLike));
  /* 一項自動更新的都沒有：填完隔了兩天以上，總資產其實是那一天的，要寫出來 */
  const invest = manual.filter((x) => !isCashLike(x));
  const behindOnes = autos.length ? [] : invest.filter((x) => daysSince(typedAt(x, a.refData), today) >= 2);
  const stuck = oldest(behindOnes)
    ? { day: dayOf(new Date(oldest(behindOnes))), n: behindOnes.length, all: behindOnes.length === invest.length }
    : null;

  /* 這個月每一檔的漲跌，月底價是上個月的才算。刪掉時說「記錯了」的，等於從來沒有這一檔，不列 */
  const wrong = new Set(g.flows.flatMap((f) => (f.fix ? [f.id] : [])));
  const real = withGone(a).filter((x) => !x.gone || !x.ops?.some((o) => o.to === 0 && !o.off && wrong.has(o.id)));
  const moves = base ? monthMoves({ ...a, assets: real }, addMonths(cur, -1), dividendsIn(g.trades, cur)) : null;

  return {
    now,
    cur,
    today,
    fx,
    totals,
    groups,
    hasHoldings,
    series,
    years,
    stats,
    latest,
    total,
    month,
    still,
    moves,
    /** 每一檔賺賠多少，有紀錄的每一年各一份，新的在前面 */
    byAsset: years.flatMap((r) => {
      const x = yearByAsset(series, r.year === String(y) ? moves : null, r.year);
      return x ? [{ year: r.year, ...x }] : [];
    }),
    ytd,
    visit,
    put,
    cashPct,
    cashTarget,
    cashLevel: cashLevelOf(cashPct, cashTarget),
    reserve,
    runway,
    hasTargets: totals.targetSum > 0,
    /** 目標占比有沒有設滿 */
    fullTargets: Math.abs(totals.targetSum - 100) <= 0.5,
    deviation,
    devLevel: deviationLevel(deviation),
    missing: missingMonths(now, g.records),
    autos,
    canAuto: a.assets.filter((x) => !isAuto(x) && x.value > 0 && (guessTicker(x) || isFund(x))),
    manual,
    stale: staleAssets(a.assets, now).filter((x) => x.value > 0),
    closed: closeText(autos.filter((x) => x.value > 0)),
    day,
    dayClosed: day ? closeText(day.from) : '',
    dcaSum: autos.reduce((s, x) => s + (x.liveDca?.amount ?? 0), 0),
    dues,
    dueSum: dues.reduce((s, x) => s + x.liveDue!.cash * (x.currency === 'USD' ? fx : 1), 0),
    goal:
      g.goalValue > 0
        ? { value: g.goalValue, pct: (total / g.goalValue) * 100, left: Math.max(0, g.goalValue - total) }
        : null,
    netWorth: total - (latest?.liabilities ?? 0),
    liabilities: latest?.liabilities ?? 0,
    inflow: typicalInflow(series),
    /** 自己填的數字裡，最舊的那一項是什麼時候填的（或確認過的）；cashAt＝只看現金帳戶 */
    checkedAt: oldest(manual),
    cashAt,
    /** 市值停在哪一天。n＝有幾項，all＝全部都是。自動更新的、這兩天才填過的就是 null */
    stuck,
    /** 這個月快結束了，可以月結 */
    canClose: lastDays(now),
    /** 最後一筆月結和現在隔了幾個月 */
    behind: latest ? monthDiff(latest.month, cur) : null,
    /** 還在等月底價的月份 */
    waiting,
    /** 像是有錢存進來卻沒記的月份：報酬會被算得太高 */
    strays: strayMonths(g.records, g.trades, g.prefs.hide),
  };
}
export type Numbers = ReturnType<typeof buildNumbers>;

/** 還在等月底價的月份：先用暫估的當那個月的月結，今年以來、離高點、績效的表才不會跨到更早的月份去算。
    暫估的那一筆已經把月底前的存提款算進去了，不能再算到這個月 */
function withPending(g: GrowthDoc, a: AllocDoc, cur: string) {
  let h: GrowthDoc = g;
  const waiting: string[] = [];
  for (const c of a.refData.closings ?? []) {
    const month = c.day.slice(0, 7);
    if (c.rough || month >= cur) continue;
    const held = closingHeld(a, month);
    if (!held) continue;
    // 和真的月結時同一個算法（見 auto 的 finish）：每一檔賺賠多少也先有，月初這幾天才不會整個月不見
    const refData = { ...a.refData, usdToTwd: held.rate, fxBase: undefined };
    const moves = monthMoves({ assets: held.assets, refData }, addMonths(month, -1), dividendsIn(h.trades, month));
    const parts = partsIn(moves);
    const done = autoClose(h, held.assets, held.rate, held.day, { parts, now: withGone(a) });
    if (!done) continue;
    h = done.g;
    waiting.push(month);
  }
  return { books: h.records, flows: h.flows, waiting };
}

function cashLevelOf(now: number, target: number): 'low' | 'ok' | 'high' {
  const [low, high] = target > 0 ? [target * 0.6, target * 2 + 5] : [5, 30];
  return now < low ? 'low' : now > high ? 'high' : 'ok';
}

interface YearPart {
  key: string;
  name: string;
  twd: number;
}
/** 今年每一檔賺賠多少：結過的月份加上這個月。月結開始留下每一檔的數字之後才有，from＝從哪個月開始。
    全部加起來要等於那幾個月的賺賠，對不上的（利息、手續費、沒有自動更新價格的）另外列一行 */
function yearByAsset(series: SeriesRow[], moves: ReturnType<typeof monthMoves>, year: string) {
  const rows = series.filter((r) => r.month.startsWith(year) && !r.live && r.parts?.length);
  if (!rows.length && !moves) return null;
  const sum = new Map<string, YearPart>();
  const put = (key: string, name: string, twd: number) =>
    sum.set(key, { key, name, twd: (sum.get(key)?.twd ?? 0) + twd });
  const month = (r: SeriesRow | undefined, list: YearPart[]) => {
    for (const p of list) put(p.key, p.name, p.twd);
    if (r?.cover === 1 && r.gain !== null) put('rest', '其他', r.gain - list.reduce((t, p) => t + p.twd, 0));
  };
  for (const r of rows)
    month(
      r,
      r.parts!.map((p) => ({ key: p.id, name: p.name, twd: p.twd }))
    );
  // 開始記每一檔之後，中間有幾個月是自己填的、沒有逐檔的數字：另外寫一行，加起來才等於全年
  const blank = series.filter(
    (r) => r.month.startsWith(year) && !r.live && !r.parts?.length && r.gain && rows[0] && r.month > rows[0].month
  );
  if (blank.length)
    put(
      'blank',
      `${blank.map((r) => Number(r.month.slice(5))).join('、')} 月沒有每一檔的紀錄`,
      blank.reduce((t, r) => t + (r.gain as number), 0)
    );
  if (moves)
    month(
      series.find((r) => r.live && r.month.startsWith(year)),
      moves.parts
    );
  const parts = [...sum.values()].sort((p, q) => Math.abs(q.twd) - Math.abs(p.twd));
  return { from: rows[0]?.month ?? '', parts, est: rows.filter((r) => r.est).map((r) => r.month) };
}

export function buildModel(doc: GrowthDoc, a: AllocDoc, now: Date, extra: Extra) {
  // 兩台裝置重複記的先扣掉再算；存提款和餘額只送到其中一邊的，先補上或先不算，不然會變成假的賺賠
  const d = healFlows(evenOut({ g: doc, a }));
  const m = buildNumbers(present(d).g, a, now, extra);
  const todos = buildTodos(d.g, a, m, extra);
  return { ...m, todos, count: todos.length };
}
export type Model = ReturnType<typeof buildModel>;
